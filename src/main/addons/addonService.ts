import { existsSync } from 'node:fs'
import { cp, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import addonCatalog from '@shared/addons/addonCatalog.json'
import rebornCatalog from '@shared/addons/rebornCatalog.json'
import { resolveAddonStorePath } from '@shared/addons/storePath'
import bundled from '@shared/addons/sirusCatalog.json'
import { getActiveWowFlavor } from '@core/settings/launcherSettings'
import {
	checkAddonStore,
	getStorePath,
	matchesActiveClient,
	validateStoreClients
} from './addonStore'
import {
	auctionatorWarning,
	innkAuctionatorId,
	officialAuctionatorId,
	isInnKAuctionator,
	mergeCatalog,
	parseSirusCatalog,
	parseSirusRevision
} from '@core/addons/sirusCatalog'
import type { SirusCatalogService } from './sirusCatalogService'
import {
	getSirusPackages,
	readPrimaryToc,
	replacePackage,
	validateSirusPackage
} from './sirusPackages'
import type {
	AddCustomAddonInput,
	AddonActionInput,
	AddonCatalogEntry,
	AddonClientLinkSkip,
	AddonDeleteResult,
	AddonInstallInput,
	AddonInstallResult,
	AddonsListResult,
	AddonProgress,
	AddonSetClientsInput,
	AddonSetClientsResult,
	AddonSummary,
	AddonsUpdateAllResult,
	AddonStatus,
	CustomAddonsTransferResult,
	LauncherSettings,
	WowClient
} from '@shared/contracts'
import { buildGitHubSourceZipUrl } from '@core/github/sourceZip'
import { getWowPaths, validateWowPath } from '@core/wow/wowPaths'
import {
	compareAddonVersions,
	createCustomAddonEntry,
	hasGitFolder,
	parseTocVersion,
	readInstalledAddonVersion,
	slugify
} from '@core/addons/addons'
import {
	aggregateClientLinkState,
	classifyAddonFolder,
	createLocalAddon,
	findImplicitSourceRoot,
	groupLocalAddonDirs,
	isPathInside,
	isSafeAddonFolderName,
	isSamePath,
	toComparablePath,
	type AddonFolderEntry,
	type LocalAddon
} from '@core/addons/addonLinks'
import { createGitHubAuthHeaders, isTrustedGitHubUrl } from '@core/github/githubAuth'
import { createGitHubHttpError, createGitHubNetworkError } from '@core/github/githubErrors'
import {
	createAddonLink,
	isFolderLink,
	readAddonFolders,
	removeAddonLink,
	scanAddonDirs
} from '@main/addons/addonLinks'
import { readJsonFile, writeJsonFile } from '@main/files/jsonFile'
import { addonCatalogEntrySchema } from '@main/ipc/schemas'
import type { SettingsStore } from '@main/settings/fileSettingsStore'
import type { SecretStore } from '@main/secrets/memorySecretStore'

type DownloadFile = (url: string, targetPath: string, options?: { token?: string }) => Promise<void>
type FetchText = (url: string, options?: { token?: string; timeoutMs?: number }) => Promise<string>
type UnzipToDirectory = (archivePath: string, targetDir: string) => Promise<void>
type TrashItem = (path: string) => Promise<void>

interface AddonCatalogFile {
	addons: AddonCatalogEntry[]
}

type AddonProgressHandler = (progress: AddonProgress) => void

interface AddonOperation {
	sirusFallback: boolean
	saveFolders?: Awaited<ReturnType<typeof getSirusPackages>>
	settings: LauncherSettings
	entries: AddonCatalogEntry[]
	ready: Set<string>
	getToken(): Promise<string | undefined>
	getToc(url: string): Promise<string>
}

interface ClientAddons {
	client: WowClient
	addonsPath?: string
	folders: Map<string, AddonFolderEntry>
}

interface AddonView {
	storePath: string
	activeFolders: Map<string, AddonFolderEntry>
	clients: ClientAddons[]
}

interface AddonLinkTarget {
	folder: string
	target: string
}

export function createAddonService(
	getUserDataPath: () => string,
	settingsStore: SettingsStore,
	secretStore: SecretStore,
	downloadFile: DownloadFile,
	unzipToDirectory: UnzipToDirectory,
	fetchText: FetchText = defaultFetchText,
	trashItem: TrashItem = rejectTrashItem,
	sirus?: SirusCatalogService
) {
	const getCustomAddonsPath = () => join(getUserDataPath(), 'custom-addons.json')

	let innkPreview: { until: number; version: Promise<string | undefined> } | undefined

	function previewInnKVersion(url: string) {
		if (!innkPreview || innkPreview.until <= Date.now()) {
			innkPreview = {
				until: Date.now() + 60000,
				version: fetchText(url, { timeoutMs: 2500 })
					.then(parseTocVersion)
					.catch(() => undefined)
			}
		}
		return innkPreview.version
	}

	async function startOperation(refresh = false): Promise<AddonOperation> {
		const settings = structuredClone(await settingsStore.get())
		await checkAddonStore(settings)
		let token: Promise<string | undefined> | undefined
		const getToken = () => (token ??= secretStore.get('github-token'))
		// Check, download and verify the same release even if the branch changes mid-update.
		const tocs = new Map<string, Promise<string>>()
		const operation = {
			settings,
			ready: new Set<string>(),
			getToken,
			getToc(url: string) {
				let request = tocs.get(url)
				if (!request) {
					request = getToken()
						.then((token) => fetchText(url, { token }))
						.then(normalizeToc)
					tocs.set(url, request)
				}
				return request
			}
		}
		if (getActiveWowFlavor(settings) === 'reborn') {
			return {
				...operation,
				entries: (rebornCatalog as AddonCatalogFile).addons,
				sirusFallback: false
			}
		}
		const catalog = (await sirus?.get(refresh)) ?? {
			entries: parseSirusCatalog(bundled),
			fallback: true
		}
		const official = catalog.entries.map((x) => ({ ...x }))
		const root = getStorePath(settings) || getWowPaths(settings.wowPath).addonsPath
		const saveFolders = await getSirusPackages(getUserDataPath(), root, official)
		const entries = [
			...mergeCatalog((addonCatalog as AddonCatalogFile).addons, official),
			...(await readCustomAddons())
		]
		return {
			...operation,
			entries,
			sirusFallback: catalog.fallback,
			saveFolders
		}
	}

	async function list(
		checkRemote = false,
		installedOnly = false,
		operation?: AddonOperation
	): Promise<AddonsListResult> {
		const current = operation ?? (await startOperation(checkRemote))
		const view = await readAddonView(current.settings)
		const entries = installedOnly
			? await filterInstalledCatalogEntries(
					current.entries,
					getInstalledRoot(current.settings, view)
				)
			: current.entries
		const local =
			view.storePath && !installedOnly ? await loadLocalAddons(current.settings, view) : []
		const summaries = await Promise.all([
			...entries.map((entry) => summarizeAddon(entry, current, view, checkRemote)),
			...local.map((addon) => summarizeLocalAddon(addon, view))
		])
		const addons = installedOnly ? summaries.filter((x) => !x.switchSource) : summaries
		const counts = countSources(addons)
		if (sirus && !installedOnly) {
			const innk = addons.find((x) => x.id === innkAuctionatorId)
			if (innk?.versionUrl && innk.switchSource)
				innk.remoteVersion = await previewInnKVersion(innk.versionUrl)
		}

		return {
			loadedAt: new Date().toISOString(),
			sirusFallback: current.sirusFallback,
			total: addons.length,
			...counts,
			addons
		}
	}

	async function resolveInstallArchive(
		entry: AddonCatalogEntry,
		repo: string,
		operation: AddonOperation
	): Promise<{ url: string; toc?: string }> {
		let archiveUrl = entry.archiveUrl
		if (!archiveUrl) return { url: buildGitHubSourceZipUrl({ repo, ref: entry.branch }) }

		let toc: string | undefined
		if (archiveUrl.includes('{version}')) {
			if (!entry.versionUrl)
				throw new Error('У аддона нет источника версии для загрузки релиза')
			toc = await operation.getToc(entry.versionUrl)
			const version = parseTocVersion(toc)
			if (!version) throw new Error('Не удалось определить версию аддона для загрузки релиза')
			archiveUrl = archiveUrl.replaceAll('{version}', encodeURIComponent(version))
		}

		const url = URL.parse(archiveUrl)
		const releasePath = `/${repo.toLowerCase()}/releases/download/`
		if (
			url?.origin !== 'https://github.com' ||
			url.username ||
			url.password ||
			!url.pathname.toLowerCase().startsWith(releasePath) ||
			!url.pathname.toLowerCase().endsWith('.zip')
		) {
			throw new Error(
				'Архив аддона должен быть ZIP-файлом из GitHub Releases его репозитория'
			)
		}

		return { url: url.href, toc }
	}

	async function install(
		input: AddonInstallInput,
		onProgress?: AddonProgressHandler,
		operation?: AddonOperation,
		chain: string[] = []
	): Promise<AddonInstallResult> {
		if (isLocalAddonId(input.addonId)) {
			throw new Error('Локальный аддон не устанавливается из каталога')
		}
		const current = operation ?? (await startOperation())
		const entry = current.entries.find((addon) => addon.id === input.addonId)
		if (!entry) throw new Error('Аддон не найден в каталоге')
		if (!entry.repo) throw new Error('У аддона нет GitHub репозитория')

		const view = await readAddonView(current.settings)
		const targetRoot = view.storePath || requireWowAddonsPath(current.settings)
		const selectedClients = selectInstallClients(current.settings, input.clientIds)
		const linkClients = view.storePath ? selectedClients : []
		if (view.storePath) validateStoreClients(current.settings, linkClients)

		ensureSupportedClients(
			entry,
			view.storePath
				? linkClients
				: current.settings.clients.filter((x) => x.id === current.settings.activeClientId)
		)
		const existing = await summarizeAddon(entry, current, view, false)
		if (existing.error) throw new Error(existing.error)
		if (existing.switchSource && !input.replaceSource)
			throw new Error('Подтвердите смену источника аддона')
		if (existing.status === 'manual-git') {
			throw new Error('Аддон установлен из git и пропущен автообновлением')
		}
		if (existing.status === 'linked') {
			throw new Error('Аддон подключён через junction и пропущен автообновлением')
		}

		const connectedClients = current.settings.clients.filter(
			(client) =>
				linkClients.includes(client) ||
				existing.clientLinks.some(
					({ clientId, state }) =>
						clientId === client.id && (state === 'linked' || state === 'partial')
				)
		)
		const progressState = createAddonProgressState('install', 1, 0)
		await ensureRequirements(
			entry,
			current,
			connectedClients,
			[...chain, entry.id],
			onProgress,
			progressState
		)

		const tempRoot = await mkdtemp(join(tmpdir(), 'sirus-addon-'))
		const archivePath = join(
			tempRoot,
			isSafeAddonFolderName(entry.name) ? `${entry.name}.zip` : 'addon.zip'
		)
		const unpackPath = join(tempRoot, 'unpacked')

		try {
			reportAddonProgress(onProgress, progressState, entry, 'preparing')
			let releaseToc: string | undefined
			if (entry.sirus) {
				if (!sirus) throw new Error('Загрузка Sirus недоступна')
				reportAddonProgress(onProgress, progressState, entry, 'downloading')
				await sirus.download(entry.repo, archivePath)
			} else {
				const token = await current.getToken()
				const archive = await resolveInstallArchive(entry, entry.repo, current)
				releaseToc = archive.toc
				reportAddonProgress(onProgress, progressState, entry, 'downloading')
				await downloadFile(archive.url, archivePath, { token })
			}
			reportAddonProgress(onProgress, progressState, entry, 'extracting')
			await unzipToDirectory(archivePath, unpackPath)

			const addonDirs = await findAddonDirs(unpackPath)
			const installedFolders: string[] = []
			const skippedGitFolders: string[] = []
			reportAddonProgress(onProgress, progressState, entry, 'installing')
			if (view.storePath) validateStoreClients(current.settings, connectedClients)

			if (getActiveWowFlavor(current.settings) === 'reborn') {
				const folders = addonDirs.map((dir) => basename(dir))
				const versionFolder = entry.versionFolder ?? entry.folders[0]
				const dir = addonDirs[folders.indexOf(versionFolder)]
				const toc = dir && join(dir, entry.versionFile ?? `${versionFolder}.toc`)
				if (
					!toc ||
					!existsSync(toc) ||
					!releaseToc ||
					folders.length !== entry.folders.length ||
					!entry.folders.every((folder) => folders.includes(folder)) ||
					normalizeToc(await readFile(toc, 'utf8')) !== releaseToc
				) {
					throw new Error('Состав или версия архива Reborn не соответствует релизу')
				}
				await checkAddonStore(current.settings, true)
				await replacePackage(targetRoot, addonDirs, folders, async () => {})
				installedFolders.push(...folders)
			} else if (entry.sirus || entry.id === innkAuctionatorId) {
				const folders = entry.sirus
					? await validateSirusPackage(entry, addonDirs, targetRoot, current.entries)
					: ['Auctionator']
				if (
					entry.id === innkAuctionatorId &&
					(addonDirs.length !== 1 ||
						!isInnKAuctionator(
							await readFile(join(addonDirs[0], 'Auctionator.toc'), 'utf8')
						))
				)
					throw new Error('Не удалось подтвердить сборку Auctionator от InnK')
				await replacePackage(targetRoot, addonDirs, folders, async () => {
					if (entry.sirus) await current.saveFolders?.(entry, folders)
				})
				installedFolders.push(...folders)
			} else {
				for (const addonDir of addonDirs) {
					const folderName = await resolveInstallFolderName(addonDir, entry)
					if (!folderName || !isSafeAddonFolderName(folderName)) continue

					const targetPath = join(targetRoot, folderName)
					if ((await isFolderLink(targetPath)) || hasGitFolder(targetPath)) {
						skippedGitFolders.push(folderName)
						continue
					}

					await rm(targetPath, { recursive: true, force: true })
					await mkdir(targetRoot, { recursive: true })
					await cp(addonDir, targetPath, { recursive: true })
					installedFolders.push(folderName)
				}
			}

			if (installedFolders.length === 0 && skippedGitFolders.length === 0) {
				throw new Error('В архиве не найдены папки аддона из каталога')
			}

			const links = getStoreLinkTargets(entry, view.storePath).filter(({ target }) =>
				existsSync(target)
			)
			const newLinks = links.filter(({ folder }) => existing.missingFolders.includes(folder))
			const linkedClientIds: string[] = []
			for (const client of connectedClients) {
				const targets = linkClients.includes(client) ? links : newLinks
				if (!targets.length) continue
				const problems = await linkClient(await readClientAddons(client), targets, false)
				if (problems.length === 0) linkedClientIds.push(client.id)
			}

			const addon = await summarizeAddon(
				entry,
				current,
				await readAddonView(current.settings),
				true
			)
			current.ready.add(entry.id)
			reportAddonProgress(onProgress, progressState, entry, 'completed', 1)
			return {
				installedAt: new Date().toISOString(),
				addon,
				installedFolders,
				skippedGitFolders,
				linkedClientIds
			}
		} finally {
			await rm(tempRoot, { recursive: true, force: true })
		}
	}

	async function ensureRequirements(
		entry: AddonCatalogEntry,
		operation: AddonOperation,
		clients: WowClient[],
		chain: string[],
		onProgress: AddonProgressHandler | undefined,
		progressState: ReturnType<typeof createAddonProgressState>
	): Promise<void> {
		for (const requiredId of entry.requires ?? []) {
			const required = operation.entries.find((addon) => addon.id === requiredId)
			if (!required) throw new Error(`Для этого клиента недоступна зависимость ${requiredId}`)
			if (chain.includes(required.id)) continue
			ensureSupportedClients(required, clients)

			if (!operation.ready.has(required.id)) {
				const { status } = await summarizeAddon(
					required,
					operation,
					await readAddonView(operation.settings),
					true
				)
				if (status === 'not-installed' || status === 'outdated') {
					reportAddonProgress(onProgress, progressState, required, 'preparing')
					try {
						await install(
							{ addonId: required.id, clientIds: [] },
							undefined,
							operation,
							chain
						)
					} catch (error) {
						throw new Error(
							`Не удалось установить ${required.name}, нужный для ${entry.name}: ${
								error instanceof Error ? error.message : String(error)
							}`,
							{ cause: error }
						)
					}
				}
				operation.ready.add(required.id)
			}

			const links = getStoreLinkTargets(required, getStorePath(operation.settings)).filter(
				({ target }) => existsSync(target)
			)
			for (const client of clients) {
				await linkClient(await readClientAddons(client), links, false)
			}
		}
	}

	async function deleteAddon(input: AddonActionInput): Promise<AddonDeleteResult> {
		if (isLocalAddonId(input.addonId)) {
			throw new Error('Локальный аддон нельзя удалить из лаунчера')
		}
		const operation = await startOperation()
		const entry = operation.entries.find((addon) => addon.id === input.addonId)
		if (!entry) throw new Error('Аддон не найден в каталоге')

		const view = await readAddonView(operation.settings)
		const addonsRoot = view.storePath || requireWowAddonsPath(operation.settings)
		if (view.storePath) validateStoreClients(operation.settings, [])
		const summary = await summarizeAddon(entry, operation, view, false)
		if (summary.switchSource) throw new Error('Выберите установленную сборку аддона')
		const folders = getAddonFolderNames(entry)
		const linkedFolders = await Promise.all(
			folders.map((folder) => isFolderLink(join(addonsRoot, folder)))
		)
		const gitFolder = folders.find(
			(folder, index) => !linkedFolders[index] && hasGitFolder(join(addonsRoot, folder))
		)
		if (gitFolder) throw new Error(`Папка ${gitFolder} содержит .git — удалите её вручную`)

		for (const clientAddons of view.clients) {
			await unlinkClient(clientAddons, getStoreLinkTargets(entry, view.storePath))
		}

		const deletedFolders: string[] = []
		for (const [index, folder] of folders.entries()) {
			const targetPath = join(addonsRoot, folder)
			if (linkedFolders[index]) await removeAddonLink(addonsRoot, folder)
			else if (existsSync(targetPath)) await rm(targetPath, { recursive: true, force: true })
			else continue
			deletedFolders.push(folder)
		}

		return {
			deletedAt: new Date().toISOString(),
			addon: await summarizeAddon(
				entry,
				operation,
				await readAddonView(operation.settings),
				false
			),
			deletedFolders
		}
	}

	async function setClients(input: AddonSetClientsInput): Promise<AddonSetClientsResult> {
		const operation = await startOperation()
		const { settings } = operation
		if (!getStorePath(settings)) {
			throw new Error('Включите установку аддонов через junction в настройках')
		}
		const desired = resolveClients(settings, input.clientIds)
		validateStoreClients(settings, desired)
		const desiredIds = new Set(desired.map(({ id }) => id))

		const view = await readAddonView(settings)
		const local = isLocalAddonId(input.addonId)
			? (await loadLocalAddons(settings, view)).find(
					({ entry }) => entry.id === input.addonId
				)
			: undefined
		const entry = local?.entry ?? operation.entries.find((addon) => addon.id === input.addonId)
		if (!entry) throw new Error('Аддон не найден в каталоге')

		ensureSupportedClients(entry, desired)
		if (!local && (await summarizeAddon(entry, operation, view, false)).switchSource)
			throw new Error('Выберите установленную сборку аддона')
		const targets = local
			? local.entry.folders.map((folder, index) => ({ folder, target: local.dirs[index] }))
			: getStoreLinkTargets(entry, view.storePath)
		const links = targets.filter(({ target }) => existsSync(target))
		if (links.length === 0) throw new Error('Сначала установите аддон')
		const requiredLinks = operation.entries
			.filter((addon) => entry.requires?.includes(addon.id))
			.flatMap((addon) => getStoreLinkTargets(addon, view.storePath))
			.filter(({ target }) => existsSync(target))

		const linkedClientIds: string[] = []
		const unlinkedClientIds: string[] = []
		const skipped: AddonClientLinkSkip[] = []

		for (const clientAddons of view.clients) {
			const clientId = clientAddons.client.id
			if (desiredIds.has(clientId)) {
				const problems = await linkClient(clientAddons, links, input.replace === true)
				if (problems.length === 0) {
					linkedClientIds.push(clientId)
					await linkClient(clientAddons, requiredLinks, false)
				} else skipped.push({ clientId, reason: problems.join('; ') })
				continue
			}

			try {
				if (await unlinkClient(clientAddons, targets)) unlinkedClientIds.push(clientId)
			} catch (error) {
				console.warn(
					`[addons] не удалось убрать ссылки ${entry.name} из клиента ${clientId}:`,
					error instanceof Error ? error.message : String(error)
				)
				skipped.push({ clientId, reason: 'Не удалось убрать ссылку на аддон' })
			}
		}

		const refreshed = await readAddonView(settings)
		return {
			updatedAt: new Date().toISOString(),
			addon: local
				? await summarizeLocalAddon(local, refreshed)
				: await summarizeAddon(entry, operation, refreshed, false),
			linkedClientIds,
			unlinkedClientIds,
			skipped
		}
	}

	async function linkClient(
		{ addonsPath, folders }: ClientAddons,
		links: AddonLinkTarget[],
		replace: boolean
	): Promise<string[]> {
		if (!addonsPath) return ['Папка клиента недоступна']
		const problems: string[] = []

		for (const { folder, target } of links) {
			const linkPath = join(addonsPath, folder)
			const state = classifyAddonFolder(folders.get(folder.toLowerCase()), target)
			if (state === 'linked') continue
			if (isPathInside(linkPath, target) || isPathInside(target, linkPath)) {
				problems.push(`${folder}: это исходная папка аддона`)
				continue
			}
			if (!replace && state === 'copy') {
				problems.push(`${folder}: в клиенте уже есть копия аддона`)
				continue
			}
			if (!replace && state === 'external') {
				problems.push(`${folder}: папка уже ссылается на другой источник`)
				continue
			}
			if (state === 'copy' && hasGitFolder(linkPath)) {
				problems.push(`${folder}: в папке есть .git — уберите её вручную`)
				continue
			}

			try {
				if (state === 'copy') await trashItem(linkPath)
				else if (state !== 'missing') await removeAddonLink(addonsPath, folder)
				await mkdir(addonsPath, { recursive: true })
				await createAddonLink(addonsPath, folder, target)
			} catch (error) {
				console.warn(
					`[addons] не удалось подключить ${linkPath}:`,
					error instanceof Error ? error.message : String(error)
				)
				problems.push(`${folder}: не удалось подключить папку`)
			}
		}

		return problems
	}

	async function updateAll(onProgress?: AddonProgressHandler): Promise<AddonsUpdateAllResult> {
		const operation = await startOperation(true)
		const checked = await list(true, true, operation)
		const requiredIds = new Set(checked.addons.flatMap((addon) => addon.requires ?? []))
		const candidates = checked.addons
			.filter(
				(addon) =>
					!addon.error &&
					(addon.status === 'outdated' || addon.status === 'not-installed')
			)
			.sort(
				(left, right) =>
					Number(requiredIds.has(right.id)) - Number(requiredIds.has(left.id))
			)
		const installed: AddonInstallResult[] = []
		const skipped = checked.addons.filter(
			(addon) =>
				addon.status === 'manual-git' || addon.status === 'linked' || Boolean(addon.error)
		)
		const total = candidates.length

		if (total === 0) {
			onProgress?.({
				operation: 'update-all',
				phase: 'completed',
				completed: 0,
				total: 0,
				step: addonInstallSteps,
				steps: addonInstallSteps,
				percent: 100
			})
		}

		for (const [index, addon] of candidates.entries()) {
			const progressState = createAddonProgressState('update-all', total, index)
			try {
				installed.push(
					await install(
						{ addonId: addon.id, clientIds: [] },
						(progress) => {
							const completed =
								progress.phase === 'completed'
									? progressState.completed + 1
									: progressState.completed
							onProgress?.({
								...progress,
								operation: 'update-all',
								completed,
								total: progressState.total,
								percent: calculateAddonPercent(
									progressState.total,
									progressState.completed,
									progress.step
								)
							})
						},
						operation
					)
				)
			} catch (error) {
				skipped.push({
					...addon,
					error: error instanceof Error ? error.message : 'Не удалось обновить аддон'
				})
				reportAddonProgress(onProgress, progressState, addon, 'completed', 1)
			}
		}

		return {
			updatedAt: new Date().toISOString(),
			total: installed.length,
			installed,
			skipped
		}
	}

	async function requireCustomCatalog() {
		if (getActiveWowFlavor(await settingsStore.get()) === 'reborn') {
			throw new Error('Для Reborn доступны только аддоны из каталога Reborn')
		}
	}

	async function addCustom(input: AddCustomAddonInput): Promise<AddonsListResult> {
		await requireCustomCatalog()
		const custom = await readCustomAddons()
		custom.push(createCustomAddonEntry(input, custom.length + 1))
		await writeCustomAddons(custom)
		return list(false)
	}

	async function exportCustom(filePath: string): Promise<CustomAddonsTransferResult> {
		await requireCustomCatalog()
		const custom = await readCustomAddons()
		const payload = {
			version: 1,
			exportedAt: new Date().toISOString(),
			addons: custom
		}

		await writeFile(filePath, JSON.stringify(payload, null, 2), 'utf8')

		return {
			filePath,
			total: custom.length,
			addons: custom
		}
	}

	async function importCustom(filePath: string): Promise<CustomAddonsTransferResult> {
		await requireCustomCatalog()
		const imported = normalizeImportedCustomAddons(JSON.parse(await readFile(filePath, 'utf8')))
		const current = await readCustomAddons()
		const next = renumberCustomAddons(mergeCustomAddons(current, imported))
		await writeCustomAddons(next)

		return {
			filePath,
			total: next.length,
			addons: next
		}
	}

	async function summarizeAddon(
		entry: AddonCatalogEntry,
		operation: AddonOperation,
		view: AddonView,
		checkRemote: boolean
	): Promise<AddonSummary> {
		const { wowPath } = operation.settings
		const addonsRoot = view.storePath || (wowPath ? getWowPaths(wowPath).addonsPath : '')
		const folders = getAddonFolderNames(entry)
		const installedFolders: string[] = []
		const missingFolders: string[] = []
		const gitFolders: string[] = []

		for (const folder of folders) {
			const targetPath = addonsRoot ? join(addonsRoot, folder) : ''
			if (!targetPath || !existsSync(targetPath)) {
				missingFolders.push(folder)
				continue
			}

			installedFolders.push(folder)
			if (hasGitFolder(targetPath)) gitFolders.push(folder)
		}

		const links = summarizeLinks(
			getStoreLinkTargets(entry, view.storePath).map(({ target }) => target),
			folders,
			view
		)
		let installedVersion: string | undefined
		let remoteVersion = entry.sirus?.version
		let error: string | undefined
		let switchSource = false
		let installedSirusRevision: string | undefined
		let compatibility: AddonSummary['compatibility']
		try {
			if (addonsRoot && installedFolders.length) {
				if (entry.sirus || entry.id === innkAuctionatorId) {
					const toc = await readPrimaryToc(addonsRoot, entry.name)
					const revision = parseSirusRevision(toc)
					const innk = entry.id === innkAuctionatorId
					const auction = innk || entry.id === officialAuctionatorId
					if (auction) {
						const fromInnK = isInnKAuctionator(toc)
						switchSource = fromInnK !== innk || (!fromInnK && !revision)
						if (innk && !switchSource) {
							installedSirusRevision = revision
							compatibility = auctionatorWarning(
								toc,
								operation.entries.find((x) => x.id === officialAuctionatorId)?.sirus
									?.version
							)
						}
					} else if (!revision) switchSource = true
					if (!switchSource) installedVersion = innk ? parseTocVersion(toc) : revision
				} else {
					installedVersion = await readConfiguredInstalledAddonVersion(
						addonsRoot,
						entry,
						installedFolders
					)
				}
			}
			if (entry.patchListType) {
				const type = entry.patchListType
				for (const link of links.clientLinks) {
					const client = operation.settings.clients.find((x) => x.id === link.clientId)
					if (client?.patchListType && client.patchListType !== type)
						link.state = 'unavailable'
				}
			}
			if (checkRemote && !switchSource && entry.versionUrl) {
				remoteVersion = parseTocVersion(await operation.getToc(entry.versionUrl))
			}
		} catch (err) {
			error = err instanceof Error ? err.message : 'Не удалось проверить аддон'
		}

		return {
			...entry,
			switchSource,
			installedSirusRevision,
			compatibility,
			status:
				switchSource &&
				!gitFolders.length &&
				(view.storePath || !links.linkedFolders.length)
					? 'not-installed'
					: getStatus({
							installedFolders,
							missingFolders,
							gitFolders,
							linked: !view.storePath && links.linkedFolders.length > 0,
							installedVersion,
							remoteVersion
						}),
			installedVersion,
			remoteVersion,
			installedFolders,
			missingFolders,
			gitFolders,
			...links,
			error
		}
	}

	async function readCustomAddons(): Promise<AddonCatalogEntry[]> {
		const data = await readJsonFile(getCustomAddonsPath())
		if (!Array.isArray(data)) return []

		return data.flatMap((entry) => {
			const parsed = addonCatalogEntrySchema.safeParse(entry)
			return parsed.success && parsed.data.source === 'custom'
				? [{ ...parsed.data, sirus: undefined }]
				: []
		})
	}

	async function writeCustomAddons(addons: AddonCatalogEntry[]): Promise<void> {
		await writeJsonFile(getCustomAddonsPath(), addons)
	}

	return {
		info: async (input: AddonActionInput) => {
			if (getActiveWowFlavor(await settingsStore.get()) === 'reborn') return ''
			return sirus?.info(input.addonId) ?? ''
		},
		compatibility: async () => {
			const settings = await settingsStore.get()
			if (!settings.wowPath || getActiveWowFlavor(settings) === 'reborn') return []
			const toc = await readPrimaryToc(
				getWowPaths(settings.wowPath).addonsPath,
				'Auctionator'
			)
			if (!isInnKAuctionator(toc)) return []
			const catalog = await sirus?.get('launch')
			const official = (catalog?.entries ?? parseSirusCatalog(bundled)).find(
				(x) => x.id === officialAuctionatorId
			)
			const warning = auctionatorWarning(toc, official?.sirus?.version)
			return warning ? [warning] : []
		},
		list: () => list(false),
		check: () => list(true, true),
		install,
		delete: deleteAddon,
		updateAll,
		addCustom,
		exportCustom,
		importCustom,
		setClients
	}
}

function normalizeToc(text: string): string {
	return text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
}

function getStatus(input: {
	installedFolders: string[]
	missingFolders: string[]
	gitFolders: string[]
	linked: boolean
	installedVersion?: string
	remoteVersion?: string
}): AddonStatus {
	if (input.linked) return 'linked'
	if (input.gitFolders.length > 0) return 'manual-git'
	if (input.installedFolders.length === 0) return 'not-installed'
	if (input.missingFolders.length > 0) return 'outdated'
	if (
		input.installedVersion &&
		input.remoteVersion &&
		compareAddonVersions(input.installedVersion, input.remoteVersion) < 0
	) {
		return 'outdated'
	}
	if (!input.installedVersion || !input.remoteVersion) return 'unknown'

	return 'installed'
}

async function defaultFetchText(url: string, options: { token?: string } = {}): Promise<string> {
	try {
		const response = await fetch(url, {
			headers:
				options.token && isTrustedGitHubUrl(url)
					? createGitHubAuthHeaders(options.token)
					: undefined
		})
		if (!response.ok) throw createGitHubHttpError(response)
		return response.text()
	} catch (error) {
		throw createGitHubNetworkError(error, { usingProxy: false })
	}
}

async function rejectTrashItem(): Promise<void> {
	throw new Error('Корзина недоступна')
}

function ensureSupportedClients(entry: AddonCatalogEntry, clients: WowClient[]) {
	if (
		entry.patchListType &&
		clients.some(
			(client) => client.patchListType && client.patchListType !== entry.patchListType
		)
	)
		throw new Error(entry.name + ' поддерживает только Dragonflight UI')
}

function isLocalAddonId(addonId: string): boolean {
	return addonId.startsWith('local:')
}

function requireWowAddonsPath(settings: LauncherSettings): string {
	const validation = validateWowPath(settings.wowPath, getActiveWowFlavor(settings))
	if (!validation.valid) throw new Error('Сначала укажи корректную папку WoW')
	return validation.addonsPath
}

function getInstalledRoot(settings: LauncherSettings, view: AddonView): string {
	if (view.storePath) return view.storePath
	const validation = validateWowPath(settings.wowPath, getActiveWowFlavor(settings))
	return validation.valid ? validation.addonsPath : ''
}

function resolveClients(settings: LauncherSettings, clientIds: string[]): WowClient[] {
	return clientIds.map((clientId) => {
		const client = settings.clients.find((item) => item.id === clientId)
		if (!client) throw new Error('Клиент не найден')
		if (!matchesActiveClient(settings, client)) {
			throw new Error('Нельзя подключать одну сборку аддона к разным версиям игры')
		}
		return client
	})
}

function selectInstallClients(settings: LauncherSettings, clientIds?: string[]): WowClient[] {
	if (clientIds) return resolveClients(settings, clientIds)
	return settings.clients.filter((client) => client.id === settings.activeClientId)
}

async function readAddonView(settings: LauncherSettings): Promise<AddonView> {
	const storePath = getStorePath(settings)
	if (!storePath) {
		return {
			storePath,
			clients: [],
			activeFolders: settings.wowPath
				? await readAddonFolders(getWowPaths(settings.wowPath).addonsPath)
				: new Map()
		}
	}

	const clients = await Promise.all(
		settings.clients
			.filter((client) => matchesActiveClient(settings, client))
			.map(readClientAddons)
	)
	return {
		storePath,
		clients,
		activeFolders:
			clients.find(({ client }) => client.id === settings.activeClientId)?.folders ??
			new Map()
	}
}

async function readClientAddons(client: WowClient): Promise<ClientAddons> {
	const validation = validateWowPath(client.path, client.flavor)
	if (!validation.valid) return { client, folders: new Map() }

	return {
		client,
		addonsPath: validation.addonsPath,
		folders: await readAddonFolders(validation.addonsPath)
	}
}

function getStoreLinkTargets(entry: AddonCatalogEntry, storePath: string): AddonLinkTarget[] {
	return getAddonFolderNames(entry).map((folder) => ({
		folder,
		target: storePath ? join(storePath, folder) : ''
	}))
}

function summarizeLinks(
	targets: string[],
	folders: string[],
	view: AddonView
): Pick<AddonSummary, 'linkedFolders' | 'clientLinks'> {
	return {
		linkedFolders: folders.filter(
			(folder) => view.activeFolders.get(folder.toLowerCase())?.kind === 'link'
		),
		clientLinks: view.clients.map(({ client, addonsPath, folders: clientFolders }) => ({
			clientId: client.id,
			state: aggregateClientLinkState(
				Boolean(addonsPath),
				folders.map((folder, index) =>
					classifyAddonFolder(clientFolders.get(folder.toLowerCase()), targets[index])
				)
			)
		}))
	}
}

async function summarizeLocalAddon(
	{ entry, dirs }: LocalAddon,
	view: AddonView
): Promise<AddonSummary> {
	return {
		...entry,
		status: 'installed',
		installedVersion: await readInstalledAddonVersion(dirs[0]).catch(() => undefined),
		installedFolders: entry.folders,
		missingFolders: [],
		gitFolders: [],
		...summarizeLinks(dirs, entry.folders, view)
	}
}

async function unlinkClient(
	{ addonsPath, folders }: ClientAddons,
	targets: AddonLinkTarget[]
): Promise<boolean> {
	if (!addonsPath) return false
	let removed = false

	for (const { folder, target } of targets) {
		const current = folders.get(folder.toLowerCase())
		if (current?.kind !== 'link' || !current.target || !isSamePath(current.target, target)) {
			continue
		}
		await removeAddonLink(addonsPath, folder)
		removed = true
	}

	return removed
}

async function loadLocalAddons(settings: LauncherSettings, view: AddonView): Promise<LocalAddon[]> {
	if (getActiveWowFlavor(settings) === 'reborn') return []
	const roots = collectLocalSourceRoots(settings, view)
	const rebornStore = resolveAddonStorePath(settings.addonStorePath, 'reborn')
	// realpath expands short Windows names and junctions. Compare both sides in the same form.
	const canonicalStores = await Promise.all(
		[view.storePath, rebornStore]
			.filter(Boolean)
			.map((path) => realpath(path).catch(() => path))
	)
	const scans = await Promise.all(
		roots.map(async (root) => {
			// A user-selected junction can point into a store even when its own name is unrelated.
			const target = await realpath(root).catch(() => '')
			if (!target || canonicalStores.some((store) => isPathInside(target, store))) return []
			return scanAddonDirs(root)
		})
	)
	const claimed = new Set<string>()
	const local: LocalAddon[] = []

	roots.forEach((root, index) => {
		const dirs = scans[index].filter(
			(dir) =>
				!claimed.has(toComparablePath(dir.path)) &&
				!isPathInside(dir.path, view.storePath) &&
				!isPathInside(dir.path, rebornStore)
		)
		for (const group of groupLocalAddonDirs(root, hasGitFolder(root), dirs)) {
			const addon = createLocalAddon(group.root, group.dirs)
			if (!addon || local.some(({ entry }) => entry.id === addon.entry.id)) continue
			addon.dirs.forEach((dir) => claimed.add(toComparablePath(dir)))
			local.push(addon)
		}
	})

	return local
}

function collectLocalSourceRoots(settings: LauncherSettings, view: AddonView): string[] {
	const explicitRoots = settings.addonSourcePaths
	const blockedPaths = [
		view.storePath,
		resolveAddonStorePath(settings.addonStorePath, 'reborn'),
		...settings.clients.map((client) => client.path)
	]
	const knownGitDirs = new Map<string, boolean>()
	const hasGit = (dirPath: string) => {
		const key = toComparablePath(dirPath)
		if (!knownGitDirs.has(key)) knownGitDirs.set(key, hasGitFolder(dirPath))
		return knownGitDirs.get(key) === true
	}
	const implicitRoots = new Map<string, string>()

	for (const { folders } of view.clients) {
		for (const folder of folders.values()) {
			if (folder.kind !== 'link' || !folder.target || !folder.targetExists) continue
			if (
				[...blockedPaths, ...explicitRoots].some((root) =>
					isPathInside(folder.target, root)
				)
			) {
				continue
			}
			const root = findImplicitSourceRoot(folder.target, blockedPaths, hasGit)
			if (root) implicitRoots.set(toComparablePath(root), root)
		}
	}

	return [
		...explicitRoots,
		...[...implicitRoots.values()].sort((left, right) => right.length - left.length)
	]
}

async function filterInstalledCatalogEntries(
	entries: AddonCatalogEntry[],
	addonsRoot: string
): Promise<AddonCatalogEntry[]> {
	const installedFolderNames = await readInstalledAddonFolderNames(addonsRoot)
	if (installedFolderNames.size === 0) return []

	return entries.filter((entry) =>
		getAddonFolderNames(entry).some((folder) =>
			installedFolderNames.has(normalizeAddonName(folder))
		)
	)
}

async function readInstalledAddonFolderNames(addonsRoot: string): Promise<Set<string>> {
	if (!addonsRoot || !existsSync(addonsRoot)) return new Set()

	const folders = await readdir(addonsRoot, { withFileTypes: true })
	return new Set(
		folders
			.filter((folder) => folder.isDirectory())
			.map((folder) => normalizeAddonName(folder.name))
	)
}

async function findAddonDirs(rootPath: string): Promise<string[]> {
	const found: string[] = []
	await walk(rootPath, found)
	return found
}

async function walk(dirPath: string, found: string[]): Promise<void> {
	const entries = await readdir(dirPath, { withFileTypes: true })
	if (entries.some((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.toc'))) {
		found.push(resolve(dirPath))
		return
	}

	for (const entry of entries) {
		if (entry.isDirectory()) await walk(join(dirPath, entry.name), found)
	}
}

async function resolveInstallFolderName(
	addonDir: string,
	entry: AddonCatalogEntry
): Promise<string | undefined> {
	const folderName = addonDir.split(/[\\/]/).pop()
	if (!folderName) return undefined
	if (entry.folders.length === 0 || entry.folders.includes(folderName)) return folderName

	const tocFolderName = await readAddonFolderNameFromToc(addonDir)
	if (tocFolderName && entry.folders.includes(tocFolderName)) return tocFolderName
	if (entry.folders.length === 1) return entry.folders[0]

	return undefined
}

async function readAddonFolderNameFromToc(addonDir: string): Promise<string | undefined> {
	const files = await readdir(addonDir)
	const tocFile = files.find((file) => file.toLowerCase().endsWith('.toc'))
	if (!tocFile) return undefined

	return tocFile.replace(/\.toc$/i, '')
}

function countSources(
	addons: AddonSummary[]
): Pick<AddonsListResult, 'community' | 'sirus' | 'custom' | 'local'> {
	return {
		community: addons.filter((addon) => addon.source === 'community').length,
		sirus: addons.filter((addon) => addon.source === 'sirus').length,
		custom: addons.filter((addon) => addon.source === 'custom').length,
		local: addons.filter((addon) => addon.source === 'local').length
	}
}

const addonInstallSteps = 4

function createAddonProgressState(
	operation: AddonProgress['operation'],
	total: number,
	completed: number
) {
	return { operation, total, completed }
}

function reportAddonProgress(
	onProgress: AddonProgressHandler | undefined,
	state: ReturnType<typeof createAddonProgressState>,
	addon: Pick<AddonCatalogEntry, 'id' | 'name'>,
	phase: AddonProgress['phase'],
	completedOffset = 0
): void {
	if (!onProgress) return

	const step =
		phase === 'preparing'
			? 0
			: phase === 'downloading'
				? 1
				: phase === 'extracting'
					? 2
					: phase === 'installing'
						? 3
						: addonInstallSteps

	onProgress({
		operation: state.operation,
		phase,
		addonId: addon.id,
		addonName: addon.name,
		completed: state.completed + completedOffset,
		total: state.total,
		step,
		steps: addonInstallSteps,
		percent: calculateAddonPercent(state.total, state.completed, step)
	})
}

function calculateAddonPercent(total: number, completed: number, step: number): number {
	if (total <= 0) return 100
	const value = ((completed * addonInstallSteps + step) / (total * addonInstallSteps)) * 100
	return Math.max(0, Math.min(100, Math.round(value)))
}

function getAddonFolderNames(entry: AddonCatalogEntry): string[] {
	return (entry.folders.length > 0 ? entry.folders : [entry.name]).filter(isSafeAddonFolderName)
}

function selectInstalledVersionFolder(
	entry: AddonCatalogEntry,
	installedFolders: string[]
): string | undefined {
	const normalizedName = normalizeAddonName(entry.name)
	return (
		installedFolders.find(
			(folder) => normalizeAddonName(folder) === `${normalizedName}-core`
		) ??
		installedFolders.find(
			(folder) => normalizeAddonName(folder) === `${normalizedName}_core`
		) ??
		installedFolders.find((folder) => normalizeAddonName(folder) === normalizedName) ??
		installedFolders[0]
	)
}

async function readConfiguredInstalledAddonVersion(
	addonsPath: string,
	entry: AddonCatalogEntry,
	installedFolders: string[]
): Promise<string | undefined> {
	const versionFolder =
		entry.versionFolder ?? selectInstalledVersionFolder(entry, installedFolders)
	if (!versionFolder) return undefined

	const versionFolderPath = join(addonsPath, versionFolder)
	if (!existsSync(versionFolderPath)) return undefined

	if (entry.versionFile) {
		const versionFilePath = join(versionFolderPath, entry.versionFile)
		if (existsSync(versionFilePath)) {
			return parseTocVersion(await readFile(versionFilePath, 'utf8'))
		}
	}

	return readInstalledAddonVersion(versionFolderPath)
}

function normalizeAddonName(value: string): string {
	return value.trim().toLowerCase()
}

function normalizeImportedCustomAddons(input: unknown): AddonCatalogEntry[] {
	const rawAddons = Array.isArray(input)
		? input
		: typeof input === 'object' &&
			  input !== null &&
			  Array.isArray((input as { addons?: unknown }).addons)
			? (input as { addons: unknown[] }).addons
			: []

	return rawAddons
		.map((addon, index) => normalizeImportedCustomAddon(addon, index + 1))
		.filter((addon): addon is AddonCatalogEntry => addon !== undefined)
}

function normalizeImportedCustomAddon(
	input: unknown,
	index: number
): AddonCatalogEntry | undefined {
	if (typeof input !== 'object' || input === null) return undefined
	const addon = input as Partial<AddonCatalogEntry>
	if (!addon.name || !addon.githubUrl || !addon.repo) return undefined

	return {
		id: `custom:${slugify(addon.name)}:${index}`,
		source: 'custom',
		name: addon.name,
		versionUrl: addon.versionUrl,
		archiveUrl: addon.archiveUrl,
		versionFolder: addon.versionFolder,
		versionFile: addon.versionFile,
		branch: addon.branch || 'main',
		folders: addon.folders ?? [],
		description: addon.description,
		githubUrl: addon.githubUrl,
		repo: addon.repo,
		forumUrl: addon.forumUrl,
		bugReportUrl: addon.bugReportUrl,
		author: addon.author,
		category: addon.category
	}
}

function mergeCustomAddons(
	current: AddonCatalogEntry[],
	imported: AddonCatalogEntry[]
): AddonCatalogEntry[] {
	const merged = [...current]
	const keys = new Set(current.map(createCustomAddonKey))

	for (const addon of imported) {
		const key = createCustomAddonKey(addon)
		if (keys.has(key)) continue
		keys.add(key)
		merged.push(addon)
	}

	return merged
}

function renumberCustomAddons(addons: AddonCatalogEntry[]): AddonCatalogEntry[] {
	return addons.map((addon, index) => ({
		...addon,
		id: `custom:${slugify(addon.name)}:${index + 1}`,
		source: 'custom'
	}))
}

function createCustomAddonKey(addon: AddonCatalogEntry): string {
	return `${addon.name.toLowerCase()}|${addon.githubUrl?.toLowerCase() ?? addon.repo?.toLowerCase()}`
}
