import type { ClientPatchListType, LauncherSettings, WowClient } from '@shared/contracts'
import type { MessageKey } from './i18n'

export function getActiveClient(settings: LauncherSettings | null): WowClient | null {
	return settings?.clients.find((client) => client.id === settings.activeClientId) ?? null
}

export function getClientStateKey(settings: LauncherSettings | null): string {
	const client = getActiveClient(settings)
	return client
		? [client.id, client.path, client.flavor ?? '335', client.patchListType].join('\u0000')
		: ''
}

export function getClientLabel(client: WowClient, t: (key: MessageKey) => string): string {
	if (client.flavor === 'reborn') return 'Reborn'
	if (!client.patchListType) return '3.3.5'
	return `3.3.5 · ${getPatchTypeLabel(client.patchListType, t)}`
}

export function getCompatibleClients(settings: LauncherSettings | null): WowClient[] {
	const active = getActiveClient(settings)
	if (!active || !settings) return []
	return settings.clients.filter(
		(client) => (client.flavor ?? '335') === (active.flavor ?? '335')
	)
}

export function getPatchTypeLabel(type: string, t: (key: MessageKey) => string): string {
	if (!type) return t('clients.patchType.unknown')
	if (type === 'LIVE') return t('clients.patchType.live')
	if (type === 'PTR') return t('clients.patchType.ptr')
	return type
}

export function getPatchTypeOptions(
	types: ClientPatchListType[],
	current: string
): ClientPatchListType[] {
	return types.some((item) => item.type === current)
		? types
		: [{ type: current, name: '' }, ...types]
}

export function resolveWtfBackupDisplayPath(settings: LauncherSettings | null): string {
	if (!settings) return ''
	const customPath = settings.wtfBackupPath.trim()
	if (customPath) {
		const clientId = settings.activeClientId
		return clientId && clientId !== 'main' ? joinWindowsPath(customPath, clientId) : customPath
	}
	const wowPath = settings.wowPath.trim()
	return wowPath ? joinWindowsPath(wowPath, 'wtf_backup') : ''
}

function joinWindowsPath(base: string, name: string): string {
	return `${base.replace(/[/\\]+$/, '')}\\${name}`
}
