import { basename, isAbsolute, normalize, relative, resolve, sep } from 'node:path'
import type {
	LauncherSettings,
	LauncherSettingsPatch,
	UpdateWowClientInput,
	WowClient,
	WowFlavor
} from '@shared/contracts'
import { normalizeClientPatchListType } from '@core/clientPatches/clientPatches'
import { normalizeGitHubProxyUrl, validateGitHubProxySettings } from '@core/github/githubProxy'
import { isRecord } from '@core/isRecord'
import { resolveAddonStorePath } from '@shared/addons/storePath'

export const legacyWowClientId = 'main'

export function getActiveWowFlavor(settings: LauncherSettings): WowFlavor {
	return settings.clients.find((client) => client.id === settings.activeClientId)?.flavor ?? '335'
}

const wowClientIdPattern = /^[A-Za-z0-9_-]{1,64}$/
const wowClientNameMaxLength = 64

export const defaultLauncherSettings: LauncherSettings = {
	wowPath: '',
	clients: [],
	activeClientId: '',
	wtfBackupPath: '',
	closeOnLaunch: false,
	checkClientBeforeLaunch: false,
	autoUpdateAddons: false,
	allowPrereleaseUpdates: false,
	githubProxyEnabled: false,
	githubProxyUrl: '',
	addonLinksEnabled: false,
	addonStorePath: '',
	addonSourcePaths: []
}

export function normalizeLauncherSettings(value: unknown): LauncherSettings {
	const record = isRecord(value) ? value : {}
	const githubProxyUrl = normalizeGitHubProxyUrl(record.githubProxyUrl)
	const addonStorePath = normalizeOptionalPath(record.addonStorePath)
	const clients = normalizeWowClients(record.clients, normalizeOptionalPath(record.wowPath))
	const activeClient = clients.find((client) => client.id === record.activeClientId) ?? clients[0]

	return {
		wowPath: activeClient?.path ?? '',
		clients,
		activeClientId: activeClient?.id ?? '',
		wtfBackupPath: normalizeOptionalPath(record.wtfBackupPath),
		closeOnLaunch: record.closeOnLaunch === true,
		checkClientBeforeLaunch: record.checkClientBeforeLaunch === true,
		autoUpdateAddons: record.autoUpdateAddons === true,
		allowPrereleaseUpdates: record.allowPrereleaseUpdates === true,
		githubProxyEnabled: record.githubProxyEnabled === true && Boolean(githubProxyUrl),
		githubProxyUrl,
		addonLinksEnabled: record.addonLinksEnabled === true && Boolean(addonStorePath),
		addonStorePath,
		addonSourcePaths: normalizePathList(record.addonSourcePaths)
	}
}

export function applyLauncherSettingsPatch(
	current: LauncherSettings,
	patch: LauncherSettingsPatch
): LauncherSettings {
	const proxySettings = validateGitHubProxySettings({
		enabled: patch.githubProxyEnabled ?? current.githubProxyEnabled,
		url: patch.githubProxyUrl ?? current.githubProxyUrl
	})
	const { wowPath, ...settingsPatch } = patch
	const clientPath = normalizeOptionalPath(wowPath)
	const patched = normalizeLauncherSettings({
		...current,
		...settingsPatch,
		clients: current.clients,
		activeClientId: current.activeClientId,
		addonSourcePaths: current.addonSourcePaths,
		githubProxyEnabled: proxySettings.enabled,
		githubProxyUrl: proxySettings.url
	})
	const next = clientPath ? setActiveWowClientPath(patched, clientPath) : patched
	if (next.addonStorePath !== current.addonStorePath || next.wowPath !== current.wowPath)
		assertAddonStorePath(next)

	return next
}

export function normalizeOptionalPath(value: unknown): string {
	if (typeof value !== 'string') return ''
	const trimmed = value.trim()
	return trimmed ? normalize(resolve(trimmed)) : ''
}

export function createWowClientId(clientPath: string, randomSuffix: string): string {
	const slug = basename(normalizeOptionalPath(clientPath))
		.normalize('NFKD')
		.replace(/\p{M}/gu, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.slice(0, 32)
		.replace(/^-+|-+$/g, '')

	return `${slug || 'client'}-${randomSuffix}`
}

export function findWowClientByPath(
	settings: LauncherSettings,
	clientPath: string
): WowClient | undefined {
	const path = normalizeOptionalPath(clientPath)
	return settings.clients.find((client) => isSamePath(client.path, path))
}

export function addWowClient(
	settings: LauncherSettings,
	client: Pick<WowClient, 'id' | 'path' | 'patchListType' | 'flavor'>
): LauncherSettings {
	const registered = findWowClientByPath(settings, client.path)
	if (registered) return selectWowClient(settings, registered.id)
	if (settings.clients.some((item) => item.id.toLowerCase() === client.id.toLowerCase())) {
		throw new Error('Клиент с таким идентификатором уже добавлен')
	}

	const next = normalizeLauncherSettings({
		...settings,
		clients: [...settings.clients, { ...client, name: '' }],
		activeClientId: client.id
	})
	assertAddonStorePath(next)
	return next
}

export function updateWowClient(
	settings: LauncherSettings,
	input: UpdateWowClientInput
): LauncherSettings {
	const client = getWowClient(settings, input.clientId)
	return replaceWowClient(settings, {
		...client,
		name: input.name ?? client.name,
		flavor: input.flavor ?? client.flavor,
		patchListType: input.patchListType ?? client.patchListType
	})
}

export function removeWowClient(settings: LauncherSettings, clientId: string): LauncherSettings {
	getWowClient(settings, clientId)
	return normalizeLauncherSettings({
		...settings,
		wowPath: '',
		clients: settings.clients.filter((client) => client.id !== clientId)
	})
}

export function selectWowClient(settings: LauncherSettings, clientId: string): LauncherSettings {
	return normalizeLauncherSettings({
		...settings,
		activeClientId: getWowClient(settings, clientId).id
	})
}

export function addAddonSourcePath(
	settings: LauncherSettings,
	sourcePath: string
): LauncherSettings {
	const path = normalizeOptionalPath(sourcePath)
	if (!path) throw new Error('Не выбрана папка с аддонами')
	if (settings.clients.some((client) => pathsOverlap(client.path, path))) {
		throw new Error(
			'Папка с аддонами не может находиться внутри папки клиента или содержать её'
		)
	}
	if (addonStorePaths(settings).some((storePath) => isSameOrInsidePath(storePath, path))) {
		throw new Error('Эта папка уже выбрана как папка хранения аддонов или находится внутри неё')
	}

	return normalizeLauncherSettings({
		...settings,
		addonSourcePaths: [...settings.addonSourcePaths, path]
	})
}

export function removeAddonSourcePath(
	settings: LauncherSettings,
	sourcePath: string
): LauncherSettings {
	const path = normalizeOptionalPath(sourcePath)
	return normalizeLauncherSettings({
		...settings,
		addonSourcePaths: settings.addonSourcePaths.filter((item) => !isSamePath(item, path))
	})
}

function setActiveWowClientPath(settings: LauncherSettings, clientPath: string): LauncherSettings {
	const active = settings.clients.find((client) => client.id === settings.activeClientId)
	if (!active || findWowClientByPath(settings, clientPath)) {
		return addWowClient(settings, {
			id: legacyWowClientId,
			path: clientPath,
			patchListType: ''
		})
	}

	return replaceWowClient(settings, {
		...active,
		name: active.name === basename(active.path) ? '' : active.name,
		path: clientPath,
		patchListType: ''
	})
}

function addonStorePaths(settings: LauncherSettings): string[] {
	const base = settings.addonStorePath
	return base ? [base, resolveAddonStorePath(base, 'reborn')] : []
}

function assertAddonStorePath(settings: LauncherSettings): void {
	const stores = addonStorePaths(settings)
	if (
		settings.clients.some((client) => stores.some((store) => pathsOverlap(client.path, store)))
	) {
		throw new Error(
			'Папка хранения аддонов не может совпадать с папкой клиента, находиться внутри неё или содержать её'
		)
	}
	if (
		settings.addonSourcePaths.some((path) =>
			stores.some((store) => isSameOrInsidePath(store, path))
		)
	) {
		throw new Error(
			'Папка хранения аддонов не может совпадать с папкой локальных аддонов или содержать её'
		)
	}
}

function getWowClient(settings: LauncherSettings, clientId: string): WowClient {
	const client = settings.clients.find((item) => item.id === clientId)
	if (!client) throw new Error('Клиент не найден')

	return client
}

function replaceWowClient(settings: LauncherSettings, next: WowClient): LauncherSettings {
	return normalizeLauncherSettings({
		...settings,
		clients: settings.clients.map((client) => (client.id === next.id ? next : client))
	})
}

function normalizeWowClients(value: unknown, legacyWowPath: string): WowClient[] {
	const clients = (Array.isArray(value) ? value : []).flatMap(
		(item) => normalizeWowClient(item) ?? []
	)
	const legacyClient = normalizeWowClient({ id: legacyWowClientId, path: legacyWowPath })
	const candidates = clients.length > 0 || !legacyClient ? clients : [legacyClient]
	const unique: WowClient[] = []
	for (const client of candidates) {
		if (!unique.some((kept) => isSameWowClient(kept, client))) unique.push(client)
	}

	return unique
}

function normalizeWowClient(value: unknown): WowClient | undefined {
	if (!isRecord(value) || typeof value.id !== 'string') return undefined
	const id = value.id.trim()
	const path = normalizeOptionalPath(value.path)
	if (!wowClientIdPattern.test(id) || !path) return undefined

	return {
		id,
		name: normalizeWowClientName(value.name, path),
		path,
		...(value.flavor === 'reborn' || value.flavor === '335' ? { flavor: value.flavor } : {}),
		patchListType:
			value.flavor === 'reborn' ? '' : normalizeClientPatchListType(value.patchListType)
	}
}

function normalizeWowClientName(value: unknown, clientPath: string): string {
	const name =
		typeof value === 'string' ? value.trim().slice(0, wowClientNameMaxLength).trim() : ''
	return name || (basename(clientPath) || clientPath).slice(0, wowClientNameMaxLength)
}

function isSameWowClient(left: WowClient, right: WowClient): boolean {
	return left.id.toLowerCase() === right.id.toLowerCase() || isSamePath(left.path, right.path)
}

function normalizePathList(value: unknown): string[] {
	const paths: string[] = []
	for (const item of Array.isArray(value) ? value : []) {
		const path = normalizeOptionalPath(item)
		if (path && !paths.some((kept) => isSamePath(kept, path))) paths.push(path)
	}

	return paths
}

function isSamePath(left: string, right: string): boolean {
	return left.toLowerCase() === right.toLowerCase()
}

function pathsOverlap(left: string, right: string): boolean {
	return isSameOrInsidePath(left, right) || isSameOrInsidePath(right, left)
}

function isSameOrInsidePath(parentPath: string, childPath: string): boolean {
	const relativePath = relative(parentPath.toLowerCase(), childPath.toLowerCase())
	return (
		!relativePath ||
		(relativePath !== '..' && !relativePath.startsWith(`..${sep}`) && !isAbsolute(relativePath))
	)
}
