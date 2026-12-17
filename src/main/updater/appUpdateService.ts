import {
	checkForAppUpdate,
	mapGitHubRelease,
	type GitHubReleaseResponse
} from '@core/updater/appUpdate'
import { getPortableUpdateDownloadPath, sanitizeFileName } from '@core/updater/updatePaths'
import { isRecord } from '@core/isRecord'
import { mkdir, open, rm, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { AppUpdateCheck, AppUpdateInstallResult, ReleaseAsset } from '@shared/contracts'
import { LauncherError } from '@shared/errors'
import type { SettingsStore } from '@main/settings/fileSettingsStore'
import type { SecretStore } from '@main/secrets/memorySecretStore'

export const appReleasesUrl =
	'https://api.github.com/repos/fxpw/awesome-sirus-launcher/releases?per_page=20'

export interface PortableUpdateInput {
	downloadedPath: string
	executablePath: string
}

interface AppUpdateRuntime {
	isPortableLaunch?: () => boolean
	getExecutablePath?: () => string
	runPortableUpdate?: (input: PortableUpdateInput) => Promise<void>
}

export function createAppUpdateService(
	currentVersion: string,
	settingsStore: SettingsStore,
	secretStore: SecretStore,
	fetchJson: (url: string) => Promise<unknown>,
	fetchJsonWithToken: (url: string, token?: string) => Promise<unknown>,
	downloadFile: (url: string, targetPath: string, options?: { token?: string }) => Promise<void>,
	runInstaller: (installerPath: string) => Promise<void>,
	getUserDataPath: () => string,
	runtime: AppUpdateRuntime = {}
): { check(): Promise<AppUpdateCheck>; install(): Promise<AppUpdateInstallResult> } {
	async function check(): Promise<AppUpdateCheck> {
		const settings = await settingsStore.get()
		const token = await secretStore.get('github-token')
		let payload: unknown

		try {
			payload = await fetchJson(appReleasesUrl)
		} catch (err) {
			if (!token || !shouldRetryGitHubRequestWithToken(err)) throw err
			payload = await fetchJsonWithToken(appReleasesUrl, token)
		}

		if (!Array.isArray(payload))
			throw new Error('GitHub Releases response должен быть массивом')

		const releases = payload.map(toGitHubReleaseResponse).map(mapGitHubRelease)
		return checkForAppUpdate(currentVersion, releases, settings.allowPrereleaseUpdates)
	}

	return {
		check,
		async install() {
			const update = await check()
			if (!update.updateAvailable || !update.latest) {
				throw new Error('Обновление лаунчера не найдено')
			}

			const isPortableLaunch = runtime.isPortableLaunch?.() ?? false
			const asset = selectInstallAsset(update.latest.assets, isPortableLaunch)
			if (!asset && isPortableLaunch)
				throw new Error('В релизе нет portable-версии лаунчера для Windows')
			if (!asset) throw new Error('В релизе нет Windows .exe установщика')

			const executablePath = isPortableLaunch ? getPortableExecutablePath(runtime) : undefined
			const targetPath = executablePath
				? getPortableUpdateDownloadPath(asset.name, executablePath)
				: join(getUserDataPath(), 'updates', sanitizeFileName(asset.name))
			await mkdir(dirname(targetPath), { recursive: true })

			if (executablePath) {
				if (!runtime.runPortableUpdate) {
					throw new Error('Portable updater не настроен')
				}
				try {
					await downloadUpdateAsset(asset, targetPath)
					await runtime.runPortableUpdate({ downloadedPath: targetPath, executablePath })
				} catch (error) {
					await rm(targetPath, { force: true }).catch(() => undefined)
					throw error
				}
			} else {
				await downloadUpdateAsset(asset, targetPath)
				await runInstaller(targetPath)
			}

			return {
				installedAt: new Date().toISOString(),
				version: update.latest.version,
				asset,
				downloadedPath: targetPath
			}
		}
	}

	async function downloadUpdateAsset(asset: ReleaseAsset, targetPath: string): Promise<void> {
		const token = await secretStore.get('github-token')
		try {
			await downloadFile(asset.downloadUrl, targetPath)
		} catch (err) {
			if (!token || !isGitHubAssetUnavailable(err)) throw err
			await downloadFile(asset.downloadUrl, targetPath, { token })
		}
		await validateDownloadedExecutable(asset, targetPath)
	}
}

async function validateDownloadedExecutable(
	asset: ReleaseAsset,
	targetPath: string
): Promise<void> {
	try {
		const fileInfo = await stat(targetPath)
		if (!fileInfo.isFile() || fileInfo.size < 2) {
			throw new LauncherError(
				'GitHub вернул пустой или повреждённый установщик. Повтори попытку позже',
				'UPDATE_ASSET_INVALID'
			)
		}
		if (asset.size !== undefined && asset.size !== fileInfo.size) {
			throw new LauncherError(
				`Размер скачанного обновления не совпал с данными GitHub: ожидалось ${asset.size}, получено ${fileInfo.size} байт`,
				'UPDATE_ASSET_SIZE_MISMATCH'
			)
		}

		const handle = await open(targetPath, 'r')
		try {
			const signature = Buffer.alloc(2)
			const { bytesRead } = await handle.read(signature, 0, signature.length, 0)
			if (bytesRead !== 2 || signature[0] !== 0x4d || signature[1] !== 0x5a) {
				throw new LauncherError(
					'GitHub вернул страницу блокировки или повреждённый файл вместо Windows-установщика. Попробуй VPN/прокси',
					'UPDATE_ASSET_INVALID'
				)
			}
		} finally {
			await handle.close()
		}
	} catch (error) {
		await rm(targetPath, { force: true }).catch(() => undefined)
		if (error instanceof LauncherError) throw error
		throw new LauncherError(
			'Не удалось проверить скачанное обновление. Повтори попытку позже',
			'UPDATE_ASSET_VALIDATION_FAILED',
			error
		)
	}
}

export function selectInstallAsset(
	assets: ReleaseAsset[],
	preferPortable = false
): ReleaseAsset | undefined {
	const candidates = assets.filter((asset) => {
		const name = asset.name.toLowerCase()
		return name.endsWith('.exe') && !name.endsWith('.exe.blockmap')
	})

	if (preferPortable) {
		return candidates.find((asset) => /portable/i.test(asset.name))
	}

	return (
		candidates.find((asset) => /setup/i.test(asset.name)) ??
		candidates.find((asset) => /portable/i.test(asset.name)) ??
		candidates[0]
	)
}

function getPortableExecutablePath(runtime: AppUpdateRuntime): string {
	const executablePath = runtime.getExecutablePath?.()
	if (!executablePath) throw new Error('Путь к portable лаунчеру не найден')
	return executablePath
}

function shouldRetryGitHubRequestWithToken(err: unknown): boolean {
	if (err instanceof LauncherError) {
		return [
			'GITHUB_AUTH_INVALID',
			'GITHUB_FORBIDDEN',
			'GITHUB_NOT_FOUND',
			'GITHUB_RATE_LIMITED'
		].includes(err.code)
	}
	if (!(err instanceof Error)) return false
	return /Request failed (?:401|403|404|429)\b/.test(err.message)
}

function isGitHubAssetUnavailable(err: unknown): boolean {
	if (err instanceof LauncherError) {
		return ['GITHUB_FORBIDDEN', 'GITHUB_NOT_FOUND', 'GITHUB_RATE_LIMITED'].includes(err.code)
	}
	if (!(err instanceof Error)) return false
	return /Download failed (?:403|404)\b/.test(err.message)
}

function toGitHubReleaseResponse(value: unknown): GitHubReleaseResponse {
	if (!isRecord(value)) throw new Error('GitHub release должен быть объектом')
	const assets = Array.isArray(value.assets) ? value.assets.map(toGitHubReleaseAsset) : []

	return {
		tag_name: readString(value, 'tag_name'),
		html_url: readString(value, 'html_url'),
		body: typeof value.body === 'string' ? value.body : null,
		prerelease: value.prerelease === true,
		assets
	}
}

function toGitHubReleaseAsset(value: unknown): GitHubReleaseResponse['assets'][number] {
	if (!isRecord(value)) throw new Error('GitHub release asset должен быть объектом')

	const size = typeof value.size === 'number' ? value.size : undefined
	return {
		name: readString(value, 'name'),
		browser_download_url: readString(value, 'browser_download_url'),
		size
	}
}

function readString(record: Record<string, unknown>, key: string): string {
	const value = record[key]
	if (typeof value !== 'string')
		throw new Error(`GitHub release field ${key} должен быть строкой`)
	return value
}
