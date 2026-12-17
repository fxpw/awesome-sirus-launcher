import { createWriteStream } from 'node:fs'
import { rm } from 'node:fs/promises'
import { type Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { sirusCatalogUrl, sirusSlug } from '@core/addons/sirusCatalog'
import { createGitHubNetworkError } from '@core/github/githubErrors'
import { hasZipSignature } from '@main/downloads/zipSignature'
import { LauncherError } from '@shared/errors'

export interface ArchiveReply {
	status: number
	location?: string
	contentType?: string
	body?: Readable
}

type RequestArchive = (
	url: URL,
	method: 'GET' | 'HEAD',
	signal: AbortSignal
) => Promise<ArchiveReply>

const assetHosts = new Set([
	'release-assets.githubusercontent.com',
	'objects.githubusercontent.com'
])
const apiPrefix = sirusCatalogUrl + '/download/'
const releaseProbe =
	'https://github.com/sirus-addons/BadBoy_CCleaner/releases/latest/download/BadBoy_CCleaner.zip'

function unexpectedRedirect() {
	return new LauncherError('Сервер вернул неожиданную ссылку на архив.', 'SIRUS_REDIRECT')
}

function nextLocation(from: URL, location: string, slug: string): URL {
	const next = URL.parse(location, from)
	if (!next || next.protocol !== 'https:' || next.username || next.password || next.port)
		throw unexpectedRedirect()
	const repo = '/sirus-addons/' + slug.toLowerCase() + '/'
	const path = next.pathname.toLowerCase()
	if (assetHosts.has(next.hostname)) return next
	if (!path.startsWith(repo)) throw unexpectedRedirect()
	const suffix = path.slice(repo.length)
	if (next.hostname === 'github.com' && suffix.startsWith('releases/download/')) return next
	const archive = /^archive\/(?:refs\/(?:heads|tags)\/)?[a-z0-9][a-z0-9_.-]*\.zip$/
	if (from.hostname === 'sirus.su' && next.hostname === 'github.com' && archive.test(suffix))
		return next
	if (
		next.hostname === 'codeload.github.com' &&
		(from.hostname === 'sirus.su' ||
			from.pathname.toLowerCase().startsWith(repo + 'archive/')) &&
		/^zip\/(?:refs\/(?:heads|tags)\/)?[a-z0-9][a-z0-9_.-]*$/.test(suffix)
	)
		return next
	throw unexpectedRedirect()
}

function backupFor(url: URL, slug: string): URL | undefined {
	if (url.hostname !== 'github.com') return
	const parts = url.pathname.split('/')
	const tag = parts[5]
	if (
		parts.length !== 7 ||
		!/^[a-z0-9][a-z0-9_.-]*$/i.test(tag) ||
		parts[6].toLowerCase() !== (slug + '.zip').toLowerCase() ||
		parts[3] !== 'releases' ||
		parts[4] !== 'download'
	)
		return
	return new URL('https://codeload.github.com/sirus-addons/' + slug + '/zip/refs/tags/' + tag)
}

function failure(error: unknown, host: string, proxy: boolean): LauncherError {
	if (error instanceof LauncherError && error.code === 'DOWNLOAD_WRITE_FAILED') return error
	const reason =
		error instanceof LauncherError
			? error
			: createGitHubNetworkError(error, { usingProxy: proxy })
	const message =
		host === 'sirus.su' ? reason.message.replaceAll('GitHub', 'Sirus') : reason.message
	return new LauncherError(host + (proxy ? ' (прокси)' : '') + ' — ' + message, reason.code)
}

function canRetry(error: LauncherError) {
	return [
		'GITHUB_TIMEOUT',
		'GITHUB_CONNECTION_RESET',
		'GITHUB_DNS_FAILED',
		'GITHUB_UNAVAILABLE',
		'GITHUB_NETWORK_ERROR',
		'SIRUS_BAD_ZIP',
		'SIRUS_HTTP_TRANSIENT'
	].includes(error.code)
}

function checkStatus(status: number) {
	if (status === 200) return
	const retry = status === 408 || status >= 500
	throw new LauncherError(
		'Ошибка HTTP ' + status + '.',
		retry ? 'SIRUS_HTTP_TRANSIENT' : 'SIRUS_HTTP_ERROR'
	)
}

async function saveZip(body: Readable, path: string, signal: AbortSignal, reset: () => void) {
	try {
		await pipeline(
			body,
			new Transform({
				transform(chunk, _encoding, callback) {
					reset()
					callback(null, chunk)
				}
			}),
			createWriteStream(path),
			{ signal }
		)
		if (!(await hasZipSignature(path)))
			throw new LauncherError('Вместо ZIP получен некорректный файл.', 'SIRUS_BAD_ZIP')
	} catch (error) {
		await rm(path, { force: true }).catch(() => undefined)
		if (
			error instanceof Error &&
			'code' in error &&
			['ENOSPC', 'EACCES', 'EPERM', 'EDQUOT', 'ENOENT', 'EISDIR', 'EBUSY'].includes(
				String(error.code)
			)
		)
			throw new LauncherError(
				'Не удалось сохранить архив. Проверь свободное место и права доступа.',
				'DOWNLOAD_WRITE_FAILED'
			)
		throw error
	}
}

export function createSirusDownloader(request: RequestArchive, usingProxy: boolean) {
	async function attempt(start: URL, slug: string, path?: string, retry = false): Promise<void> {
		let url = start
		let backup: URL | undefined
		const controller = new AbortController()
		const timeout = path ? 30000 : 12000
		const timer = setTimeout(() => controller.abort(), timeout)
		try {
			for (let count = 0; count < 5; count++) {
				const result = await request(url, path ? 'GET' : 'HEAD', controller.signal)
				timer.refresh()
				if (result.location && [301, 302, 303, 307, 308].includes(result.status)) {
					result.body?.destroy()
					url = nextLocation(url, result.location, slug)
					backup = backupFor(url, slug) ?? backup
					continue
				}
				try {
					checkStatus(result.status)
					if (/text\/html|application\/json/i.test(result.contentType ?? ''))
						throw new LauncherError(
							'Сервер вернул страницу вместо ZIP. Проверь подключение.',
							'SIRUS_BAD_ZIP'
						)
					if (!path) {
						if (
							!assetHosts.has(url.hostname) ||
							!/application\/(octet-stream|zip|x-zip-compressed)/i.test(
								result.contentType ?? ''
							)
						)
							throw new LauncherError(
								'Не удалось подтвердить доступ к архивам релизов.',
								'SIRUS_BAD_ZIP'
							)
						return
					}
					if (!result.body)
						throw new LauncherError('Сервер вернул пустой архив.', 'SIRUS_BAD_ZIP')
					await saveZip(result.body, path, controller.signal, () => timer.refresh())
					return
				} finally {
					result.body?.destroy()
				}
			}
			throw unexpectedRedirect()
		} catch (error) {
			const first = failure(
				controller.signal.aborted ? new DOMException('Timeout', 'TimeoutError') : error,
				url.hostname,
				usingProxy && url.hostname !== 'sirus.su'
			)
			if (!retry || !canRetry(first)) throw first
			clearTimeout(timer)
			console.warn(
				'[addons] Повторная загрузка Sirus',
				url.hostname,
				first.code,
				(backup ?? start).hostname
			)
			try {
				await attempt(backup ?? start, slug, path)
			} catch (second) {
				if (
					!(second instanceof LauncherError) ||
					!backup ||
					second.code === 'DOWNLOAD_WRITE_FAILED'
				)
					throw second
				throw new LauncherError(
					first.message + ' Запасная загрузка тоже не удалась. ' + second.message,
					second.code
				)
			}
		} finally {
			clearTimeout(timer)
		}
	}

	return {
		async download(source: string, path: string) {
			if (!source.startsWith(apiPrefix)) throw unexpectedRedirect()
			const slug = source.slice(apiPrefix.length)
			if (sirusSlug(slug) !== slug) throw unexpectedRedirect()
			await attempt(new URL(source), slug, path, true)
		},
		async testConnection() {
			await attempt(new URL(releaseProbe), 'BadBoy_CCleaner')
		}
	}
}
