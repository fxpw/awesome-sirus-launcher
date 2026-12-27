import type {
	AddonClientLink,
	AddonClientLinkState,
	AddonSummary,
	LauncherSettings,
	WowClient
} from '@shared/contracts'
import type { MessageKey } from './i18n'

export type AddonClientsDialogMode = 'install' | 'manage'
export type AddonClientLinkTone = 'neutral' | 'ok' | 'warning' | 'error'

const stateLabelKeys: Record<AddonClientLinkState, MessageKey> = {
	linked: 'addonLinks.state.linked',
	partial: 'addonLinks.state.partial',
	missing: 'addonLinks.state.missing',
	copy: 'addonLinks.state.copy',
	external: 'addonLinks.state.external',
	broken: 'addonLinks.state.broken',
	unavailable: 'addonLinks.state.unavailable'
}

const stateTones: Record<AddonClientLinkState, AddonClientLinkTone> = {
	linked: 'ok',
	partial: 'warning',
	missing: 'neutral',
	copy: 'warning',
	external: 'warning',
	broken: 'error',
	unavailable: 'neutral'
}

const connectedStates: AddonClientLinkState[] = ['linked', 'partial']
const replaceStates: AddonClientLinkState[] = ['copy', 'external']

export function getClientLinkState(
	links: AddonClientLink[],
	clientId: string
): AddonClientLinkState {
	return links.find((link) => link.clientId === clientId)?.state ?? 'missing'
}

export function getClientLinkStateLabelKey(state: AddonClientLinkState): MessageKey {
	return stateLabelKeys[state]
}

export function getClientLinkStateTone(state: AddonClientLinkState): AddonClientLinkTone {
	return stateTones[state]
}

export function getConnectedClientIds(links: AddonClientLink[], clients: WowClient[]): string[] {
	return clients
		.filter((client) => connectedStates.includes(getClientLinkState(links, client.id)))
		.map((client) => client.id)
}

export function getInitialClientSelection(
	links: AddonClientLink[],
	clients: WowClient[],
	mode: AddonClientsDialogMode,
	activeClientId: string
): string[] {
	const selection = getConnectedClientIds(links, clients)
	const active = clients.find((client) => client.id === activeClientId)
	if (
		mode === 'install' &&
		active &&
		!selection.includes(active.id) &&
		getClientLinkState(links, active.id) !== 'unavailable'
	) {
		selection.push(active.id)
	}
	return selection
}

export function getReplaceClientIds(links: AddonClientLink[], clientIds: string[]): string[] {
	return clientIds.filter((clientId) =>
		replaceStates.includes(getClientLinkState(links, clientId))
	)
}

export function summarizeClientLinks(
	links: AddonClientLink[],
	clients: WowClient[]
): { connected: number; total: number; tone: AddonClientLinkTone } {
	const states = clients.map((client) => getClientLinkState(links, client.id))
	const connected = states.filter((state) => connectedStates.includes(state)).length
	const hasProblem = states.some((state) => state === 'partial' || state === 'broken')
	const tone = hasProblem ? 'warning' : connected > 0 ? 'ok' : 'neutral'
	return { connected, total: clients.length, tone }
}

export function getClientsDialogMode(
	addon: Pick<AddonSummary, 'source' | 'status'>
): AddonClientsDialogMode {
	return addon.source !== 'local' && addon.status === 'not-installed' ? 'install' : 'manage'
}

export function createAddonListKey(settings: LauncherSettings | null): string {
	if (!settings) return ''
	return JSON.stringify([
		settings.activeClientId,
		settings.addonLinksEnabled,
		settings.addonStorePath,
		settings.addonSourcePaths,
		settings.clients.map((client) => [
			client.id,
			client.path,
			client.flavor ?? '335',
			client.patchListType
		])
	])
}
