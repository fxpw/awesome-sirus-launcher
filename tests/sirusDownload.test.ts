import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { createSirusDownloader, type ArchiveReply } from '../src/main/addons/sirusDownload'
import { sirusCatalogUrl } from '../src/core/addons/sirusCatalog'

const source = sirusCatalogUrl + '/download/Gatherer'
const release =
	'https://github.com/sirus-addons/Gatherer/releases/download/5ae3c56-202612080948/Gatherer.zip'
const asset = 'https://release-assets.githubusercontent.com/path/file?sig=private'
const backup =
	'https://codeload.github.com/sirus-addons/Gatherer/zip/refs/tags/5ae3c56-202612080948'
const zip = Buffer.from([0x50, 0x4b, 3, 4, 0, 1, 2])
const redirect = (location: string) => ({ status: 302, location })
const archive = (): ArchiveReply => ({ status: 200, body: Readable.from([zip]) })
const reset = () =>
	new TypeError('fetch failed', {
		cause: Object.assign(new Error(asset), { code: 'ECONNRESET' })
	})

function route() {
	return vi
		.fn<Parameters<typeof createSirusDownloader>[0]>()
		.mockResolvedValueOnce(redirect(release))
		.mockResolvedValueOnce(redirect(asset))
}

describe('Sirus addon download', () => {
	let dir: string
	let file: string
	beforeEach(async () => {
		dir = await mkdtemp(join(tmpdir(), 'asl-archive-'))
		file = join(dir, 'archive.zip')
		vi.spyOn(console, 'warn').mockImplementation(() => undefined)
	})
	afterEach(async () => {
		vi.useRealTimers()
		vi.restoreAllMocks()
		await rm(dir, { recursive: true, force: true })
	})
	it('follows the API link, preserves signed parameters and streams the release ZIP', async () => {
		const send = route().mockResolvedValueOnce(archive())
		await createSirusDownloader(send, false).download(source, file)
		expect(send.mock.calls.map(([url, method]) => [url.href, method])).toEqual([
			[source, 'GET'],
			[release, 'GET'],
			[asset, 'GET']
		])
		expect(await readFile(file)).toEqual(zip)
	})
	it('uses precisely the release tag after a reset, without leaking signed URLs', async () => {
		const send = route().mockRejectedValueOnce(reset()).mockResolvedValueOnce(archive())
		await createSirusDownloader(send, true).download(source, file)
		expect(send.mock.calls.map(([url]) => url.href)).toEqual([source, release, asset, backup])
		expect(await readFile(file)).toEqual(zip)
		expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain('private')
	})
	it('accepts a source archive only when the official API explicitly selects it', async () => {
		const branch = 'https://github.com/sirus-addons/Gatherer/archive/refs/heads/master.zip'
		const repoZip = 'https://codeload.github.com/sirus-addons/Gatherer/zip/refs/heads/master'
		const send = vi
			.fn()
			.mockResolvedValueOnce(redirect(branch))
			.mockResolvedValueOnce(redirect(repoZip))
			.mockResolvedValueOnce(archive())
		await createSirusDownloader(send, false).download(source, file)
		expect(send.mock.calls.map(([url]) => url.href)).toEqual([source, branch, repoZip])
		send.mockResolvedValueOnce(redirect(release)).mockResolvedValueOnce(redirect(repoZip))
		await expect(
			createSirusDownloader(send, false).download(source, file)
		).rejects.toMatchObject({ code: 'SIRUS_REDIRECT' })
	})
	it('supports direct Sirus zip responses and retries a transient Sirus failure just once', async () => {
		const send = vi.fn().mockResolvedValueOnce({ status: 503 }).mockResolvedValueOnce(archive())
		await createSirusDownloader(send, false).download(source, file)
		expect(send.mock.calls.map(([url]) => url.href)).toEqual([source, source])
		expect(await readFile(file)).toEqual(zip)
	})
	it('reports both hosts and safe causes if neither route is reachable', async () => {
		const send = route()
			.mockRejectedValueOnce(reset())
			.mockRejectedValueOnce(
				Object.assign(new Error(asset), { code: 'ERR_NAME_NOT_RESOLVED' })
			)
		const error = await createSirusDownloader(send, true)
			.download(source, file)
			.catch((e) => e)
		expect(error.message).toContain('release-assets.githubusercontent.com')
		expect(error.message).toContain('codeload.github.com')
		expect(error.message).toContain('DNS')
		expect(error.message).toContain('прокси')
		expect(error.message).not.toContain('private')
		expect(error.message).not.toContain('fetch failed')
		expect(send).toHaveBeenCalledTimes(4)
		expect(existsSync(file)).toBe(false)
	})
	it.each([
		'https://github.com.example.com/x',
		'https://github.com/another/Gatherer/releases/download/x/a.zip',
		'http://github.com/sirus-addons/Gatherer/releases/download/x/Gatherer.zip',
		'https://me:secret@github.com/sirus-addons/Gatherer/releases/download/x/Gatherer.zip',
		'https://github.com/sirus-addons/Other/releases/download/x/Gatherer.zip',
		'file:///path',
		'https://release-assets.githubusercontent.com:8443/path'
	])('rejects a foreign or insecure destination %s', async (destination) => {
		const send = vi.fn().mockResolvedValue(redirect(destination))
		await expect(
			createSirusDownloader(send, false).download(source, file)
		).rejects.toMatchObject({ code: 'SIRUS_REDIRECT' })
		expect(send).toHaveBeenCalledTimes(1)
	})
	it.each(['ERR_PROXY_CONNECTION_FAILED', 'ERR_CERT_AUTHORITY_INVALID'])(
		'stops on %s instead of routing around the configured proxy',
		async (code) => {
			const send = route().mockRejectedValue(new Error('net::' + code))
			await expect(
				createSirusDownloader(send, true).download(source, file)
			).rejects.toMatchObject({
				message: expect.stringContaining('release-assets.githubusercontent.com')
			})
			expect(send).toHaveBeenCalledTimes(3)
		}
	)
	it('does not retry HTTP permission, rate limit or not found responses', async () => {
		for (const status of [401, 403, 404, 429]) {
			const send = route().mockResolvedValueOnce({ status })
			await expect(createSirusDownloader(send, false).download(source, file)).rejects.toThrow(
				'HTTP ' + status
			)
			expect(send).toHaveBeenCalledTimes(3)
		}
	})
	it('cleans up partial files and rejects non-ZIP content', async () => {
		const broken = Readable.from(
			(async function* () {
				yield zip
				throw reset()
			})()
		)
		const send = route()
			.mockResolvedValueOnce({ status: 200, body: broken })
			.mockResolvedValueOnce({ status: 200, body: Readable.from(['blocked']) })
		await expect(
			createSirusDownloader(send, false).download(source, file)
		).rejects.toMatchObject({ code: 'SIRUS_BAD_ZIP' })
		expect(existsSync(file)).toBe(false)
	})
	it('does not retry a local write error', async () => {
		const send = route().mockResolvedValueOnce(archive())
		await expect(
			createSirusDownloader(send, false).download(source, join(dir, 'missing', 'file.zip'))
		).rejects.toMatchObject({ code: 'DOWNLOAD_WRITE_FAILED' })
		expect(send).toHaveBeenCalledTimes(3)
	})
	it('terminates stalled requests and reports a Sirus timeout without blaming GitHub', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
		const send = vi
			.fn<Parameters<typeof createSirusDownloader>[0]>()
			.mockImplementation(
				async (_url, _method, signal) =>
					new Promise((_, reject) =>
						signal.addEventListener('abort', () => reject(signal.reason))
					)
			)
		const promise = expect(
			createSirusDownloader(send, false).download(source, file)
		).rejects.toMatchObject({ message: expect.stringMatching(/sirus\.su.*Sirus.*вовремя/) })
		await vi.advanceTimersByTimeAsync(61000)
		await promise
		expect(send).toHaveBeenCalledTimes(2)
	})
	it('checks release assets with HEAD without using a fallback that masks a blocked host', async () => {
		const send = vi
			.fn()
			.mockResolvedValueOnce(redirect(asset))
			.mockResolvedValueOnce({ status: 200, contentType: 'application/octet-stream' })
		await createSirusDownloader(send, true).testConnection()
		expect(send.mock.calls.map(([u, method]) => [u.hostname, method])).toEqual([
			['github.com', 'HEAD'],
			['release-assets.githubusercontent.com', 'HEAD']
		])
		send.mockResolvedValueOnce(redirect(asset)).mockRejectedValueOnce(reset())
		await expect(createSirusDownloader(send, true).testConnection()).rejects.toThrow(
			'release-assets.githubusercontent.com'
		)
		expect(send).toHaveBeenCalledTimes(4)
	})
})
