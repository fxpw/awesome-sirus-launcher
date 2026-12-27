import { lstat, mkdir, mkdtemp, readdir, rm, stat, unlink } from 'node:fs/promises'
import type { Stats } from 'node:fs'
import { dirname, join } from 'node:path'
import type {
	ClientCheckResult,
	ClientCheckProgress,
	ClientPatchCheckFile,
	ClientPatchDownloadAllResult,
	ClientPatchDownloadResult,
	ClientPatchFileInput,
	ClientPatchManifestFile,
	ClientPatchManifestResult,
	ClientPatchSourceInput,
	ClientPatchTypesResult,
	LauncherSettings,
	WowClientIdInput
} from '@shared/contracts'
import {
	clientPatchListSourceUrls,
	clientPatchSourceUrls,
	defaultClientPatchListType
} from '@shared/contracts'
import {
	type ClientPatchManifestFile as CoreClientPatchManifestFile,
	type ClientPatchTypeManifest,
	createClientPatchTargetPath,
	detectClientPatchListType,
	fallbackClientPatchListTypes,
	findClientPatchTypeEvidence,
	getClientPatchFileKey,
	isExpectedMd5,
	normalizeClientPatchDeleteList,
	normalizeClientPatchManifest,
	normalizeClientPatchTypes,
	readClientPatchManifestListType,
	selectClientPatchObsoleteCandidates
} from '@core/clientPatches/clientPatches'
import { getActiveWowFlavor, updateWowClient } from '@core/settings/launcherSettings'
import { assertLegacyPatchTarget } from '@core/wow/wowPaths'
import type { DownloadOptions } from '@main/downloads/downloadFile'
import {
	createTransferQueue,
	type ClientTransfer,
	type UpdateProgressHandler
} from './clientTransfer'
import { moveFile } from '@main/files/moveFile'
import type { SettingsStore } from '@main/settings/fileSettingsStore'

export type FetchJson = (url: string, options?: { signal?: AbortSignal }) => Promise<unknown>
export type HashFile = (filePath: string, options?: { signal?: AbortSignal }) => Promise<string>
export type DownloadFile = (
	url: string,
	targetPath: string,
	options?: DownloadOptions
) => Promise<void>
type ClientCheckProgressHandler = (progress: ClientCheckProgress) => void

export interface ClientMd5CacheKey {
	filePath: string
	size: number
	mtimeMs: number
}

export interface ClientMd5Cache {
	get(key: ClientMd5CacheKey): Promise<string | undefined>
	set(key: ClientMd5CacheKey, md5: string): Promise<void>
	clear(): Promise<void>
}

interface ClientPatchManifest {
	sourceUrl: string
	patchListType: string
	patches: CoreClientPatchManifestFile[]
	deletePaths: string[]
}

interface ObsoletePatchFile {
	path: string
	file: ClientPatchCheckFile
}

const emptyClientMd5Cache: ClientMd5Cache = {
	async get() {
		return undefined
	},
	async set() {
		return undefined
	},
	async clear() {
		return undefined
	}
}

export interface ClientPatchService {
	list(input?: ClientPatchSourceInput): Promise<ClientPatchManifestResult>
	check(
		input?: ClientPatchSourceInput,
		onProgress?: ClientCheckProgressHandler
	): Promise<ClientCheckResult>
	cancelCheck(): Promise<void>
	clearCheckCache(): Promise<void>
	cancelUpdate(): Promise<void>
	downloadFile(
		input: ClientPatchFileInput,
		onProgress?: UpdateProgressHandler
	): Promise<ClientPatchDownloadResult>
	downloadMissing(
		input?: ClientPatchSourceInput,
		onProgress?: UpdateProgressHandler
	): Promise<ClientPatchDownloadAllResult>
	listPatchTypes(): Promise<ClientPatchTypesResult>
	detectPatchType(input: WowClientIdInput): Promise<LauncherSettings>
	detectPatchListTypeForPath(wowPath: string): Promise<string>
}

export function createClientPatchService(
	settingsStore: SettingsStore,
	fetchJson: FetchJson,
	hashFile: HashFile,
	downloadFile: DownloadFile,
	getTempRoot: () => string,
	md5Cache: ClientMd5Cache = emptyClientMd5Cache
): ClientPatchService {
	let activeCheckController: AbortController | undefined
	let activeUpdateController: AbortController | undefined

	function createCheckController(): AbortController {
		if (activeCheckController || activeUpdateController) {
			throw new Error('Проверка клиента уже выполняется')
		}

		activeCheckController = new AbortController()
		return activeCheckController
	}

	async function listPatchTypes(signal?: AbortSignal): Promise<ClientPatchTypesResult> {
		const errors: string[] = []

		for (const sourceUrl of clientPatchListSourceUrls) {
			throwIfClientCheckCancelled(signal)
			try {
				const types = normalizeClientPatchTypes(await fetchJson(sourceUrl, { signal }))
				return { loadedAt: new Date().toISOString(), sourceUrl, types }
			} catch (error) {
				throwIfClientCheckCancelled(signal)
				errors.push(getErrorMessage(error))
			}
		}

		console.warn(`[client] список типов клиента недоступен: ${errors.join('; ')}`)
		return {
			loadedAt: new Date().toISOString(),
			types: fallbackClientPatchListTypes.map((type) => ({ ...type }))
		}
	}

	async function detectPatchListType(
		wowPath: string,
		sourceUrl?: string,
		signal?: AbortSignal
	): Promise<string> {
		const clientStat = await stat(wowPath).catch(() => undefined)
		if (!clientStat?.isDirectory()) throw new Error('папка клиента недоступна')

		const { types } = await listPatchTypes(signal)
		const manifests: ClientPatchTypeManifest[] = []
		for (const { type } of types) {
			const manifest = await fetchManifest(fetchJson, type, sourceUrl, signal)
			manifests.push({ type, patches: manifest.patches })
		}

		const localSizes = new Map<string, number>()
		for (const patch of findClientPatchTypeEvidence(manifests)) {
			throwIfClientCheckCancelled(signal)
			const fileStat = await stat(createClientPatchTargetPath(wowPath, patch)).catch(
				() => undefined
			)
			if (fileStat?.isFile()) localSizes.set(getClientPatchFileKey(patch), fileStat.size)
		}

		return detectClientPatchListType(manifests, localSizes)
	}

	async function detectPatchListTypeOrEmpty(
		wowPath: string,
		sourceUrl?: string,
		signal?: AbortSignal
	): Promise<string> {
		try {
			return await detectPatchListType(wowPath, sourceUrl, signal)
		} catch (error) {
			throwIfClientCheckCancelled(signal)
			console.warn(`[client] тип клиента не определён: ${getErrorMessage(error)}`)
			return ''
		}
	}

	async function resolvePatchListType(
		settings: LauncherSettings,
		sourceUrl?: string,
		signal?: AbortSignal
	): Promise<string> {
		const client = settings.clients.find((item) => item.id === settings.activeClientId)
		if (client?.patchListType) return client.patchListType

		const detected = await detectPatchListTypeOrEmpty(settings.wowPath, sourceUrl, signal)
		if (!detected) return defaultClientPatchListType
		if (client) {
			await settingsStore.update((current) =>
				persistDetectedPatchListType(current, client.id, detected)
			)
		}

		return detected
	}

	async function loadManifest(input?: ClientPatchSourceInput, signal?: AbortSignal) {
		const sourceUrl = input?.sourceUrl
		if (sourceUrl && !isKnownManifestSource(sourceUrl)) {
			throw new Error('Неизвестный источник manifest клиента')
		}

		const settings = await getSettingsWithWowPath(settingsStore)
		throwIfClientCheckCancelled(signal)
		const patchListType = await resolvePatchListType(settings, sourceUrl, signal)
		const manifest = await fetchManifest(fetchJson, patchListType, sourceUrl, signal)

		return { settings, manifest }
	}

	async function inspectManifest(
		settings: LauncherSettings,
		manifest: ClientPatchManifest,
		signal: AbortSignal,
		onProgress?: ClientCheckProgressHandler,
		onStartFile?: (patch: CoreClientPatchManifestFile, index: number) => void
	): Promise<ClientCheckResult> {
		const files: ClientCheckResult['files'] = []
		onProgress?.({
			phase: 'checking',
			current: 0,
			total: manifest.patches.length,
			percent: 0,
			sourceUrl: manifest.sourceUrl
		})

		for (const [index, patch] of manifest.patches.entries()) {
			onStartFile?.(patch, index)
			files.push(await checkPatchFile(settings.wowPath, patch, hashFile, md5Cache, signal))
			onProgress?.({
				phase: 'checking',
				current: index + 1,
				total: manifest.patches.length,
				percent: calculateClientCheckPercent(index + 1, manifest.patches.length),
				fileName: patch.fileName,
				relativePath: patch.relativePath,
				sourceUrl: manifest.sourceUrl
			})
		}
		throwIfClientCheckCancelled(signal)
		for (const obsolete of await findObsoletePatchFiles(settings.wowPath, manifest)) {
			files.push(obsolete.file)
		}
		throwIfClientCheckCancelled(signal)

		return {
			checkedAt: new Date().toISOString(),
			sourceUrl: manifest.sourceUrl,
			availableSourceUrls: [...clientPatchSourceUrls],
			patchListType: manifest.patchListType,
			total: files.length,
			...countPatchStatuses(files),
			files
		}
	}

	async function update(
		input: ClientPatchSourceInput | ClientPatchFileInput | undefined,
		emit: UpdateProgressHandler
	): Promise<ClientPatchDownloadAllResult> {
		if (activeCheckController || activeUpdateController)
			throw new Error('Проверка или обновление клиента уже выполняется')
		const controller = new AbortController()
		activeUpdateController = controller
		const { signal } = controller
		try {
			emit({ phase: 'manifest' })
			const { settings, manifest } = await loadManifest(input, signal)
			const deletedFiles: string[] = []
			const patches: CoreClientPatchManifestFile[] = []
			if (input && 'fileName' in input) {
				patches.push(findManifestPatch(manifest.patches, input))
			} else {
				const obsolete = await findObsoletePatchFiles(settings.wowPath, manifest)
				for (const [index, item] of obsolete.entries()) {
					signal.throwIfAborted()
					const { fileName, relativePath, targetPath } = item.file
					emit({
						phase: 'cleaning',
						current: index + 1,
						total: obsolete.length,
						fileName
					})
					try {
						await unlink(targetPath)
					} catch (error) {
						throw new Error(
							`Не удалось удалить лишний файл ${item.path}: ${getErrorMessage(error)}`
						)
					}
					deletedFiles.push(item.path)
					emit({ phase: 'deleted', file: { fileName, relativePath } })
				}
				for (const [index, patch] of manifest.patches.entries()) {
					signal.throwIfAborted()
					emit({
						phase: 'scanning',
						current: index + 1,
						total: manifest.patches.length,
						fileName: patch.fileName
					})
					const checked = await checkPatchFile(
						settings.wowPath,
						patch,
						hashFile,
						md5Cache,
						signal
					)
					if (checked.status !== 'ok') patches.push(patch)
				}
			}
			signal.throwIfAborted()
			const transfer = createTransferQueue(patches, downloadFile, signal, emit)
			const files: ClientPatchCheckFile[] = []
			for (const [index, patch] of patches.entries()) {
				signal.throwIfAborted()
				const file = await downloadAndVerifyPatch(
					settings.wowPath,
					patch,
					transfer(patch, index),
					hashFile,
					getTempRoot,
					md5Cache
				)
				files.push(file)
				emit({ phase: 'installed', file })
			}
			signal.throwIfAborted()
			const check = await inspectManifest(
				settings,
				manifest,
				signal,
				undefined,
				(patch, index) =>
					emit({
						phase: 'finalizing',
						current: index + 1,
						total: manifest.patches.length,
						fileName: patch.fileName
					})
			)
			return {
				downloadedAt: new Date().toISOString(),
				total: files.length,
				files,
				deletedFiles,
				check
			}
		} catch (error) {
			if (signal.aborted) {
				emit({ phase: 'cancelled' })
				throw new Error('Обновление клиента остановлено')
			}
			throw error
		} finally {
			activeUpdateController = undefined
		}
	}

	return {
		async list(input) {
			const { settings, manifest } = await loadManifest(input)
			const files = manifest.patches.map((patch) => toManifestFile(settings.wowPath, patch))

			return {
				loadedAt: new Date().toISOString(),
				sourceUrl: manifest.sourceUrl,
				availableSourceUrls: [...clientPatchSourceUrls],
				patchListType: manifest.patchListType,
				total: files.length,
				files
			}
		},
		async check(input, onProgress) {
			const checkController = createCheckController()
			const { signal } = checkController

			try {
				const { settings, manifest } = await loadManifest(input, signal)
				throwIfClientCheckCancelled(signal)
				const result = await inspectManifest(settings, manifest, signal, onProgress)
				onProgress?.({
					phase: 'completed',
					current: manifest.patches.length,
					total: manifest.patches.length,
					percent: 100,
					sourceUrl: manifest.sourceUrl
				})
				return result
			} finally {
				if (activeCheckController === checkController) activeCheckController = undefined
			}
		},
		async cancelCheck() {
			activeCheckController?.abort()
		},
		async clearCheckCache() {
			await md5Cache.clear()
		},
		async cancelUpdate() {
			activeUpdateController?.abort()
		},
		async downloadFile(input, onProgress = () => {}) {
			const { downloadedAt, files, check } = await update(input, onProgress)
			return { downloadedAt, file: files[0], check }
		},
		downloadMissing(input, onProgress = () => {}) {
			return update(input, onProgress)
		},
		listPatchTypes() {
			return listPatchTypes()
		},
		async detectPatchType(input) {
			const settings = await settingsStore.get()
			const client = settings.clients.find((item) => item.id === input.clientId)
			if (!client) throw new Error('Клиент не найден')
			assertLegacyPatchTarget(client.path, client.flavor)

			let patchListType: string
			try {
				patchListType = await detectPatchListType(client.path)
			} catch (error) {
				throw new Error(`Не удалось определить тип клиента: ${getErrorMessage(error)}`)
			}

			return settingsStore.update((current) =>
				updateWowClient(current, { clientId: client.id, patchListType })
			)
		},
		detectPatchListTypeForPath(wowPath) {
			return detectPatchListTypeOrEmpty(wowPath)
		}
	}
}

async function getSettingsWithWowPath(settingsStore: SettingsStore) {
	const settings = await settingsStore.get()
	if (!settings.wowPath) throw new Error('Сначала выберите папку WoW')
	assertLegacyPatchTarget(settings.wowPath, getActiveWowFlavor(settings))

	return settings
}

function persistDetectedPatchListType(
	settings: LauncherSettings,
	clientId: string,
	patchListType: string
): LauncherSettings {
	const client = settings.clients.find((item) => item.id === clientId)
	if (!client || client.patchListType) return settings

	return updateWowClient(settings, { clientId, patchListType })
}

function toManifestFile(
	wowPath: string,
	patch: CoreClientPatchManifestFile
): ClientPatchManifestFile {
	return {
		fileName: patch.fileName,
		relativePath: patch.relativePath,
		targetPath: createClientPatchTargetPath(wowPath, patch),
		expectedMd5: patch.md5,
		expectedSize: patch.size,
		downloadUrl: patch.downloadUrl,
		updatedAt: patch.updatedAt
	}
}

async function findObsoletePatchFiles(
	wowPath: string,
	manifest: ClientPatchManifest
): Promise<ObsoletePatchFile[]> {
	const obsoleteFiles: ObsoletePatchFile[] = []

	for (const path of selectClientPatchObsoleteCandidates(
		manifest.deletePaths,
		manifest.patches
	)) {
		const separatorIndex = path.lastIndexOf('/')
		const fileName = path.slice(separatorIndex + 1)
		const relativePath = `/${path.slice(0, separatorIndex + 1)}`
		const targetPath = createClientPatchTargetPath(wowPath, { fileName, relativePath })
		const entryNames = await readdir(dirname(targetPath)).catch(() => [] as string[])
		if (!entryNames.includes(fileName)) continue

		const fileStat = await lstat(targetPath).catch(() => undefined)
		if (!fileStat?.isFile()) continue

		obsoleteFiles.push({
			path,
			file: {
				fileName,
				relativePath,
				targetPath,
				expectedMd5: '',
				expectedSize: 0,
				actualSize: fileStat.size,
				downloadUrl: '',
				status: 'obsolete'
			}
		})
	}

	return obsoleteFiles
}

async function checkPatchFile(
	wowPath: string,
	patch: CoreClientPatchManifestFile,
	hashFile: HashFile,
	md5Cache: ClientMd5Cache,
	signal?: AbortSignal
): Promise<ClientCheckResult['files'][number]> {
	throwIfClientCheckCancelled(signal)
	const targetPath = createClientPatchTargetPath(wowPath, patch)

	try {
		const fileStat = await stat(targetPath)
		throwIfClientCheckCancelled(signal)
		const actualSize = fileStat.size
		if (!fileStat.isFile() || actualSize !== patch.size) {
			return {
				fileName: patch.fileName,
				relativePath: patch.relativePath,
				targetPath,
				expectedMd5: patch.md5,
				expectedSize: patch.size,
				actualSize,
				downloadUrl: patch.downloadUrl,
				status: 'outdated'
			}
		}

		const actualMd5 = await getCachedOrCalculateMd5(
			targetPath,
			fileStat,
			hashFile,
			md5Cache,
			signal
		)
		throwIfClientCheckCancelled(signal)

		return {
			fileName: patch.fileName,
			relativePath: patch.relativePath,
			targetPath,
			expectedMd5: patch.md5,
			actualMd5,
			expectedSize: patch.size,
			actualSize,
			downloadUrl: patch.downloadUrl,
			status: isExpectedMd5(actualMd5, patch.md5) ? 'ok' : 'outdated'
		}
	} catch {
		throwIfClientCheckCancelled(signal)
		return {
			fileName: patch.fileName,
			relativePath: patch.relativePath,
			targetPath,
			expectedMd5: patch.md5,
			expectedSize: patch.size,
			downloadUrl: patch.downloadUrl,
			status: 'missing'
		}
	}
}

async function downloadAndVerifyPatch(
	wowPath: string,
	patch: CoreClientPatchManifestFile,
	transfer: ClientTransfer,
	hashFile: HashFile,
	getTempRoot: () => string,
	md5Cache: ClientMd5Cache
): Promise<ClientCheckResult['files'][number]> {
	const targetPath = createClientPatchTargetPath(wowPath, patch)
	const tempDir = await mkdtemp(join(getTempRoot(), 'client-patch-'))
	const tempPath = join(tempDir, 'download.tmp')

	try {
		await mkdir(dirname(targetPath), { recursive: true })
		transfer.signal.throwIfAborted()
		await transfer.download(tempPath)
		transfer.signal.throwIfAborted()

		const fileStat = await stat(tempPath)
		if (!fileStat.isFile() || fileStat.size !== patch.size) {
			throw new Error(`Размер скачанного файла не совпадает: ${patch.fileName}`)
		}

		transfer.verify()
		const actualMd5 = await hashFile(tempPath, { signal: transfer.signal })
		transfer.signal.throwIfAborted()
		if (!isExpectedMd5(actualMd5, patch.md5)) {
			throw new Error(`MD5 скачанного файла не совпадает: ${patch.fileName}`)
		}

		transfer.install()
		await moveFile(tempPath, targetPath)
		const targetStat = await stat(targetPath)
		await md5Cache.set(createMd5CacheKey(targetPath, targetStat), actualMd5)

		return {
			fileName: patch.fileName,
			relativePath: patch.relativePath,
			targetPath,
			expectedMd5: patch.md5,
			actualMd5,
			expectedSize: patch.size,
			actualSize: targetStat.size,
			downloadUrl: patch.downloadUrl,
			status: 'ok'
		}
	} finally {
		await rm(tempDir, { recursive: true, force: true })
	}
}

async function getCachedOrCalculateMd5(
	filePath: string,
	fileStat: Stats,
	hashFile: HashFile,
	md5Cache: ClientMd5Cache,
	signal?: AbortSignal
): Promise<string> {
	throwIfClientCheckCancelled(signal)
	const cacheKey = createMd5CacheKey(filePath, fileStat)
	const cachedMd5 = await md5Cache.get(cacheKey)
	if (cachedMd5) return cachedMd5

	const actualMd5 = await hashFile(filePath, { signal })
	throwIfClientCheckCancelled(signal)
	await md5Cache.set(cacheKey, actualMd5)

	return actualMd5
}

function calculateClientCheckPercent(current: number, total: number): number {
	if (total <= 0) return 100
	return Math.max(0, Math.min(100, Math.round((current / total) * 100)))
}

function createMd5CacheKey(filePath: string, fileStat: Stats): ClientMd5CacheKey {
	return {
		filePath,
		size: fileStat.size,
		mtimeMs: fileStat.mtimeMs
	}
}

function findManifestPatch(
	patches: CoreClientPatchManifestFile[],
	input: ClientPatchFileInput
): CoreClientPatchManifestFile {
	const patch = patches.find(
		(item) => item.fileName === input.fileName && item.relativePath === input.relativePath
	)
	if (!patch) throw new Error('Файл не найден в manifest клиента')

	return patch
}

function countPatchStatuses(files: ClientCheckResult['files']) {
	return {
		ok: files.filter((file) => file.status === 'ok').length,
		missing: files.filter((file) => file.status === 'missing').length,
		outdated: files.filter((file) => file.status === 'outdated').length,
		obsolete: files.filter((file) => file.status === 'obsolete').length
	}
}

async function fetchManifest(
	fetchJson: FetchJson,
	patchListType: string,
	startSourceUrl?: string,
	signal?: AbortSignal
): Promise<ClientPatchManifest> {
	const errors: string[] = []

	for (const sourceUrl of createManifestSourceOrder(startSourceUrl)) {
		throwIfClientCheckCancelled(signal)
		try {
			const raw = await fetchJson(`${sourceUrl}?type=${encodeURIComponent(patchListType)}`, {
				signal
			})
			throwIfClientCheckCancelled(signal)
			const responseListType = readClientPatchManifestListType(raw)
			if (responseListType && responseListType !== patchListType) {
				throw new Error(`источник вернул тип ${responseListType} вместо ${patchListType}`)
			}

			return {
				sourceUrl,
				patchListType,
				patches: normalizeClientPatchManifest(raw),
				deletePaths: normalizeClientPatchDeleteList(raw)
			}
		} catch (error) {
			throwIfClientCheckCancelled(signal)
			errors.push(getErrorMessage(error))
		}
	}

	throw new Error(`Не удалось получить manifest клиента: ${errors.join('; ')}`)
}

function createManifestSourceOrder(startSourceUrl?: string): string[] {
	if (!startSourceUrl) return [...clientPatchSourceUrls]

	const startIndex = clientPatchSourceUrls.indexOf(
		startSourceUrl as (typeof clientPatchSourceUrls)[number]
	)
	if (startIndex === -1) return [...clientPatchSourceUrls]

	return [
		...clientPatchSourceUrls.slice(startIndex),
		...clientPatchSourceUrls.slice(0, startIndex)
	]
}

function isKnownManifestSource(sourceUrl: string): boolean {
	return clientPatchSourceUrls.includes(sourceUrl as (typeof clientPatchSourceUrls)[number])
}

function throwIfClientCheckCancelled(signal?: AbortSignal): void {
	if (signal?.aborted) throw new Error('Проверка клиента остановлена')
}

function getErrorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error)
}
