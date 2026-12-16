import { describe, expect, it } from 'vitest'
import type { AddonClientLink, AddonClientLinkState, LauncherSettings } from '@shared/contracts'
import {
	createAddonListKey,
	getClientLinkState,
	getClientLinkStateLabelKey,
	getClientLinkStateTone,
	getClientsDialogMode,
	getConnectedClientIds,
	getInitialClientSelection,
	getReplaceClientIds,
	summarizeClientLinks
} from '../src/renderer/shared/addonClientLinks'
import { messages } from '../src/renderer/shared/i18n'

const clients = ['main', 'test', 'ptr', 'copy', 'other', 'gone', 'dead'].map((id) => ({
	id,
	name: id,
	path: `D:\\WoW\\${id}`,
	patchListType: 'PTR'
}))

const links: AddonClientLink[] = [
	{ clientId: 'main', state: 'linked' },
	{ clientId: 'test', state: 'partial' },
	{ clientId: 'copy', state: 'copy' },
	{ clientId: 'other', state: 'external' },
	{ clientId: 'gone', state: 'unavailable' },
	{ clientId: 'dead', state: 'broken' }
]

const allStates: AddonClientLinkState[] = [
	'linked',
	'partial',
	'missing',
	'copy',
	'external',
	'broken',
	'unavailable'
]

function createSettings(patch: Partial<LauncherSettings> = {}): LauncherSettings {
	return {
		wowPath: 'D:\\WoW\\main',
		clients: clients.slice(0, 2),
		activeClientId: 'main',
		wtfBackupPath: '',
		closeOnLaunch: false,
		checkClientBeforeLaunch: false,
		autoUpdateAddons: false,
		allowPrereleaseUpdates: false,
		githubProxyEnabled: false,
		githubProxyUrl: '',
		addonLinksEnabled: true,
		addonStorePath: 'D:\\Addons',
		addonSourcePaths: [],
		...patch
	}
}

describe('addon client links', () => {
	it('treats clients without a link entry as missing', () => {
		expect(getClientLinkState(links, 'ptr')).toBe('missing')
		expect(getClientLinkState(links, 'copy')).toBe('copy')
	})

	it('has a translated label and a tone for every state', () => {
		for (const state of allStates) {
			const key = getClientLinkStateLabelKey(state)
			expect(messages.ru[key]).toBeTruthy()
			expect(messages.en[key]).toBeTruthy()
			expect(getClientLinkStateTone(state)).toBeTruthy()
		}
		expect(getClientLinkStateTone('linked')).toBe('ok')
		expect(getClientLinkStateTone('broken')).toBe('error')
	})

	it('preselects linked and partial clients when managing links', () => {
		expect(getConnectedClientIds(links, clients)).toEqual(['main', 'test'])
		expect(getInitialClientSelection(links, clients, 'manage', 'ptr')).toEqual(['main', 'test'])
	})

	it('adds the active client in install mode unless it is unavailable', () => {
		expect(getInitialClientSelection([], clients, 'install', 'ptr')).toEqual(['ptr'])
		expect(getInitialClientSelection(links, clients, 'install', 'main')).toEqual([
			'main',
			'test'
		])
		expect(getInitialClientSelection(links, clients, 'install', 'copy')).toEqual([
			'main',
			'test',
			'copy'
		])
		expect(getInitialClientSelection(links, clients, 'install', 'gone')).toEqual([
			'main',
			'test'
		])
		expect(getInitialClientSelection(links, clients, 'install', 'unknown')).toEqual([
			'main',
			'test'
		])
	})

	it('requires replace only for local copies and foreign links', () => {
		expect(getReplaceClientIds(links, ['main', 'test', 'ptr', 'dead'])).toEqual([])
		expect(getReplaceClientIds(links, ['main', 'copy', 'other'])).toEqual(['copy', 'other'])
	})

	it('summarizes connected clients with a tone', () => {
		expect(summarizeClientLinks(links, clients)).toEqual({
			connected: 2,
			total: 7,
			tone: 'warning'
		})
		expect(summarizeClientLinks([{ clientId: 'main', state: 'linked' }], clients)).toEqual({
			connected: 1,
			total: 7,
			tone: 'ok'
		})
		expect(summarizeClientLinks([{ clientId: 'copy', state: 'copy' }], clients)).toEqual({
			connected: 0,
			total: 7,
			tone: 'neutral'
		})
		expect(summarizeClientLinks([], [])).toEqual({ connected: 0, total: 0, tone: 'neutral' })
	})

	it('opens the install dialog only for catalog addons missing from the store', () => {
		expect(getClientsDialogMode({ source: 'community', status: 'not-installed' })).toBe(
			'install'
		)
		expect(getClientsDialogMode({ source: 'sirus', status: 'outdated' })).toBe('manage')
		expect(getClientsDialogMode({ source: 'local', status: 'not-installed' })).toBe('manage')
	})

	it('changes the addon list key only for settings that affect the list', () => {
		const settings = createSettings()
		const key = createAddonListKey(settings)
		expect(createAddonListKey(null)).toBe('')
		expect(
			createAddonListKey(
				createSettings({
					closeOnLaunch: true,
					clients: settings.clients.map((client) => ({
						...client,
						name: 'renamed'
					}))
				})
			)
		).toBe(key)
		const changed: Partial<LauncherSettings>[] = [
			{ activeClientId: 'test' },
			{ clients: settings.clients.map((client) => ({ ...client, patchListType: 'LIVE' })) },
			{ addonLinksEnabled: false },
			{ addonStorePath: 'E:\\Addons' },
			{ addonSourcePaths: ['D:\\Repos'] },
			{ clients: [{ ...settings.clients[0], path: 'E:\\WoW' }, settings.clients[1]] },
			{ clients: settings.clients.slice(0, 1) }
		]
		for (const patch of changed) {
			expect(createAddonListKey(createSettings(patch))).not.toBe(key)
		}
	})
})
