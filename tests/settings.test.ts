import { mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, normalize, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
	addAddonSourcePath,
	addWowClient,
	applyLauncherSettingsPatch,
	createWowClientId,
	defaultLauncherSettings,
	getActiveWowFlavor,
	normalizeLauncherSettings,
	removeAddonSourcePath,
	removeWowClient,
	selectWowClient,
	updateWowClient
} from '../src/core/settings/launcherSettings'
import { createFileSettingsStore } from '../src/main/settings/fileSettingsStore'
import { addonStoreMarkerName, createSettingsService } from '../src/main/settings/settingsService'
import type { LauncherSettings, LauncherSettingsPatch } from '../src/shared/contracts'

const mainPath = normalize(resolve('F:/games/World of Warcraft Sirus'))
const testPath = normalize(resolve('F:/games/Sirus Test'))

describe('launcher settings', () => {
	it('returns defaults for invalid input', () => {
		expect(normalizeLauncherSettings(null)).toEqual(defaultLauncherSettings)
	})

	it('normalizes known fields and drops unknown data', () => {
		const settings = normalizeLauncherSettings({
			wowPath: '  F:/games/sirus/World of Warcraft Sirus  ',
			closeOnLaunch: true,
			checkClientBeforeLaunch: false,
			autoUpdateAddons: true,
			allowPrereleaseUpdates: true,
			random: 'ignored'
		})

		expect(settings.wowPath).toMatch(/F:[\\/]+games[\\/]+sirus[\\/]+World of Warcraft Sirus$/)
		expect(settings.closeOnLaunch).toBe(true)
		expect(settings.checkClientBeforeLaunch).toBe(false)
		expect(settings.autoUpdateAddons).toBe(true)
		expect(settings.allowPrereleaseUpdates).toBe(true)
		expect(settings.githubProxyEnabled).toBe(false)
		expect(settings.githubProxyUrl).toBe('')
		expect(settings).not.toHaveProperty('random')
	})

	it('applies partial patches without losing existing values', () => {
		const settings = applyLauncherSettingsPatch(
			{ ...defaultLauncherSettings, checkClientBeforeLaunch: true },
			{
				closeOnLaunch: true,
				autoUpdateAddons: true
			}
		)

		expect(settings.closeOnLaunch).toBe(true)
		expect(settings.checkClientBeforeLaunch).toBe(true)
		expect(settings.autoUpdateAddons).toBe(true)
		expect(settings.allowPrereleaseUpdates).toBe(false)
	})

	it('normalizes and enables a manual GitHub proxy', () => {
		const settings = applyLauncherSettingsPatch(defaultLauncherSettings, {
			githubProxyEnabled: true,
			githubProxyUrl: '  socks5://127.0.0.1:1080/  '
		})

		expect(settings.githubProxyEnabled).toBe(true)
		expect(settings.githubProxyUrl).toBe('socks5://127.0.0.1:1080')
	})

	it('rejects an enabled proxy without an address or with embedded credentials', () => {
		expect(() =>
			applyLauncherSettingsPatch(defaultLauncherSettings, { githubProxyEnabled: true })
		).toThrow('Укажи адрес прокси')
		expect(() =>
			applyLauncherSettingsPatch(defaultLauncherSettings, {
				githubProxyEnabled: true,
				githubProxyUrl: 'http://user:password@localhost:8080'
			})
		).toThrow('логином и паролем')
	})

	it('allows disabling a proxy even when the draft address is invalid', () => {
		const settings = applyLauncherSettingsPatch(
			{
				...defaultLauncherSettings,
				githubProxyEnabled: true,
				githubProxyUrl: 'http://127.0.0.1:7890'
			},
			{ githubProxyEnabled: false, githubProxyUrl: 'not-a-proxy' }
		)

		expect(settings.githubProxyEnabled).toBe(false)
		expect(settings.githubProxyUrl).toBe('')
	})
})

describe('launcher settings clients', () => {
	it('migrates a legacy wow path into the main client deterministically', () => {
		const legacy = { wowPath: 'F:/games/World of Warcraft Sirus', closeOnLaunch: true }
		const settings = normalizeLauncherSettings(legacy)

		expect(settings.clients).toEqual([
			{ id: 'main', name: 'World of Warcraft Sirus', path: mainPath, patchListType: '' }
		])
		expect(settings.activeClientId).toBe('main')
		expect(settings.wowPath).toBe(mainPath)
		expect(normalizeLauncherSettings(legacy)).toEqual(settings)
		expect(normalizeLauncherSettings(settings)).toEqual(settings)
	})

	it('drops invalid clients, dedupes them and derives the wow path from the active client', () => {
		const settings = normalizeLauncherSettings({
			wowPath: 'F:/legacy',
			activeClientId: 'test-abc123',
			clients: [
				null,
				{ id: '', path: 'F:/no-id' },
				{ id: 'no-path', path: '  ' },
				{ id: '../evil', path: 'F:/evil' },
				{ id: 'main', name: '  Основной  ', path: 'F:/games/World of Warcraft Sirus' },
				{ id: 'MAIN', path: 'F:/games/other' },
				{ id: 'copy', path: 'f:/GAMES/world of warcraft sirus' },
				{ id: 'test-abc123', name: 'x'.repeat(80), path: testPath, patchListType: 'ptr' },
				{ id: 'bad-type', path: 'F:/games/bad', patchListType: 'P T R' }
			]
		})

		expect(settings.clients).toEqual([
			{ id: 'main', name: 'Основной', path: mainPath, patchListType: '' },
			{ id: 'test-abc123', name: 'x'.repeat(64), path: testPath, patchListType: 'PTR' },
			{
				id: 'bad-type',
				name: 'bad',
				path: normalize(resolve('F:/games/bad')),
				patchListType: ''
			}
		])
		expect(settings.activeClientId).toBe('test-abc123')
		expect(settings.wowPath).toBe(testPath)
	})

	it('falls back to the first client when the active id is unknown', () => {
		const settings = normalizeLauncherSettings({
			activeClientId: 'missing',
			clients: [{ id: 'main', path: mainPath }]
		})

		expect(settings.activeClientId).toBe('main')
		expect(settings.wowPath).toBe(mainPath)
	})

	it('enables addon links only with a store path and normalizes source paths', () => {
		const sourcePath = normalize(resolve('D:/dev/addons'))

		expect(normalizeLauncherSettings({ addonLinksEnabled: true }).addonLinksEnabled).toBe(false)
		const settings = normalizeLauncherSettings({
			addonLinksEnabled: true,
			addonStorePath: ' D:/addon-store ',
			addonSourcePaths: ['D:/dev/addons', ' d:/DEV/addons/ ', '', 42, null]
		})

		expect(settings.addonLinksEnabled).toBe(true)
		expect(settings.addonStorePath).toBe(normalize(resolve('D:/addon-store')))
		expect(settings.addonSourcePaths).toEqual([sourcePath])
	})

	it('changes the active client path through the settings patch', () => {
		const current = normalizeLauncherSettings({
			clients: [
				{ id: 'main', path: mainPath, patchListType: 'PTR' },
				{ id: 'custom-123456', name: 'Мой клиент', path: testPath, patchListType: 'LIVE' }
			]
		})
		const nextPath = normalize(resolve('F:/games/Sirus New'))

		const moved = applyLauncherSettingsPatch(current, { wowPath: 'F:/games/Sirus New' })
		expect(moved.clients[0]).toEqual({
			id: 'main',
			name: 'Sirus New',
			path: nextPath,
			patchListType: ''
		})
		expect(moved.wowPath).toBe(nextPath)

		const renamed = applyLauncherSettingsPatch(selectWowClient(current, 'custom-123456'), {
			wowPath: 'F:/games/Sirus New'
		})
		expect(renamed.clients[1]).toMatchObject({ name: 'Мой клиент', path: nextPath })

		expect(applyLauncherSettingsPatch(current, { wowPath: '' })).toEqual(current)

		const switched = applyLauncherSettingsPatch(current, { wowPath: testPath.toUpperCase() })
		expect(switched.clients).toEqual(current.clients)
		expect(switched.activeClientId).toBe('custom-123456')
	})

	it('creates the main client from the settings patch when there are no clients', () => {
		const settings = applyLauncherSettingsPatch(defaultLauncherSettings, { wowPath: mainPath })

		expect(settings.clients).toEqual([
			{ id: 'main', name: 'World of Warcraft Sirus', path: mainPath, patchListType: '' }
		])
		expect(settings.activeClientId).toBe('main')
	})

	it('ignores clients, active client and source paths in the settings patch', () => {
		const current = normalizeLauncherSettings({ clients: [{ id: 'main', path: mainPath }] })
		const patch = {
			clients: [],
			activeClientId: 'other',
			addonSourcePaths: ['D:/dev'],
			closeOnLaunch: true
		} as unknown as LauncherSettingsPatch

		const settings = applyLauncherSettingsPatch(current, patch)

		expect(settings.clients).toEqual(current.clients)
		expect(settings.activeClientId).toBe('main')
		expect(settings.addonSourcePaths).toEqual([])
		expect(settings.closeOnLaunch).toBe(true)
	})

	it('rejects an addon store path that overlaps a client folder or equals a source folder', () => {
		const current = normalizeLauncherSettings({
			clients: [{ id: 'main', path: mainPath }],
			addonSourcePaths: ['D:/dev/addons']
		})

		for (const addonStorePath of [
			mainPath,
			join(mainPath, 'Interface', 'AddOns'),
			'F:/games',
			'd:/DEV/addons'
		]) {
			expect(() => applyLauncherSettingsPatch(current, { addonStorePath })).toThrow()
		}

		const settings = applyLauncherSettingsPatch(current, {
			addonStorePath: 'D:/addon-store',
			addonLinksEnabled: true
		})
		expect(settings.addonStorePath).toBe(normalize(resolve('D:/addon-store')))
		expect(settings.addonLinksEnabled).toBe(true)
		expect(applyLauncherSettingsPatch(settings, { addonStorePath: '' })).toMatchObject({
			addonStorePath: '',
			addonLinksEnabled: false
		})
	})

	it('creates client ids from an ascii slug of the folder name', () => {
		expect(createWowClientId('F:/games/World of Warcraft Sirus', 'a1b2c3')).toBe(
			'world-of-warcraft-sirus-a1b2c3'
		)
		expect(createWowClientId('F:/games/Варкрафт', 'a1b2c3')).toBe('client-a1b2c3')
		expect(createWowClientId('F:/games/Café  Sirus!', '0f0f0f')).toBe('cafe-sirus-0f0f0f')
		expect(createWowClientId(`F:/games/${'a'.repeat(50)}`, '000000')).toBe(
			`${'a'.repeat(32)}-000000`
		)
	})

	it('adds, updates, selects and removes clients', () => {
		const initial = normalizeLauncherSettings({ clients: [{ id: 'main', path: mainPath }] })

		const added = addWowClient(initial, {
			id: 'sirus-test-abcdef',
			path: testPath,
			patchListType: 'PTR'
		})
		expect(added.clients[1]).toEqual({
			id: 'sirus-test-abcdef',
			name: 'Sirus Test',
			path: testPath,
			patchListType: 'PTR'
		})
		expect(added.activeClientId).toBe('sirus-test-abcdef')
		expect(added.wowPath).toBe(testPath)

		const reselected = addWowClient(selectWowClient(added, 'main'), {
			id: 'another-000000',
			path: testPath.toLowerCase(),
			patchListType: 'LIVE'
		})
		expect(reselected.clients).toEqual(added.clients)
		expect(reselected.activeClientId).toBe('sirus-test-abcdef')
		expect(() =>
			addWowClient(added, { id: 'MAIN', path: 'F:/games/third', patchListType: '' })
		).toThrow('Клиент с таким идентификатором уже добавлен')

		const updated = updateWowClient(added, {
			clientId: 'sirus-test-abcdef',
			name: 'Тест',
			patchListType: 'LIVE'
		})
		expect(updated.clients[1]).toMatchObject({ name: 'Тест', patchListType: 'LIVE' })
		expect(
			updateWowClient(updated, { clientId: 'sirus-test-abcdef', name: '  ' }).clients[1].name
		).toBe('Sirus Test')
		expect(() => updateWowClient(added, { clientId: 'missing', name: 'x' })).toThrow(
			'Клиент не найден'
		)

		const selected = selectWowClient(added, 'main')
		expect(selected.activeClientId).toBe('main')
		expect(selected.wowPath).toBe(mainPath)
		expect(() => selectWowClient(added, 'missing')).toThrow('Клиент не найден')

		const removed = removeWowClient(added, 'sirus-test-abcdef')
		expect(removed.clients.map((client) => client.id)).toEqual(['main'])
		expect(removed.activeClientId).toBe('main')
		expect(removed.wowPath).toBe(mainPath)
		expect(() => removeWowClient(added, 'missing')).toThrow('Клиент не найден')

		const empty = removeWowClient(removed, 'main')
		expect(empty.clients).toEqual([])
		expect(empty.activeClientId).toBe('')
		expect(empty.wowPath).toBe('')
		expect(normalizeLauncherSettings(empty)).toEqual(empty)
	})

	it('adds and removes addon source paths with folder safety rules', () => {
		const current = normalizeLauncherSettings({
			clients: [{ id: 'main', path: mainPath }],
			addonStorePath: 'D:/addon-store'
		})
		const sourcePath = normalize(resolve('D:/dev/addons'))

		expect(() => addAddonSourcePath(current, join(mainPath, 'Interface', 'AddOns'))).toThrow(
			'внутри папки клиента'
		)
		expect(() => addAddonSourcePath(current, 'F:/games')).toThrow('внутри папки клиента')
		expect(() => addAddonSourcePath(current, 'd:/ADDON-STORE')).toThrow(
			'папка хранения аддонов'
		)

		const added = addAddonSourcePath(
			addAddonSourcePath(current, 'D:/dev/addons'),
			'd:/DEV/addons'
		)
		expect(added.addonSourcePaths).toEqual([sourcePath])
		expect(removeAddonSourcePath(added, 'D:/DEV/ADDONS').addonSourcePaths).toEqual([])
		expect(removeAddonSourcePath(added, 'D:/other').addonSourcePaths).toEqual([sourcePath])
	})

	it('never lets the addon store contain a local addon source folder', () => {
		const current = normalizeLauncherSettings({
			clients: [{ id: 'main', path: mainPath }],
			addonStorePath: 'D:/addon-store',
			addonSourcePaths: ['D:/dev/addons']
		})

		expect(() => addAddonSourcePath(current, 'd:/ADDON-STORE/ElvUI')).toThrow(
			'папка хранения аддонов'
		)
		expect(() => applyLauncherSettingsPatch(current, { addonStorePath: 'd:/DEV' })).toThrow(
			'папкой локальных аддонов'
		)
		expect(
			applyLauncherSettingsPatch(current, { addonStorePath: 'D:/dev/addons/store' })
				.addonStorePath
		).toBe(normalize(resolve('D:/dev/addons/store')))
	})

	it('reserves the Reborn store for its edition regardless of setup order', () => {
		const addonStorePath = 'D:/addon-store'
		const current = normalizeLauncherSettings({ addonStorePath })
		for (const path of ['D:/addon-store-reborn', 'd:/ADDON-STORE-REBORN/InnK-Libs']) {
			expect(() => addAddonSourcePath(current, path)).toThrow('папка хранения аддонов')
			const withSource = normalizeLauncherSettings({ addonSourcePaths: [path] })
			expect(() => applyLauncherSettingsPatch(withSource, { addonStorePath })).toThrow(
				'папкой локальных аддонов'
			)
			const withClient = normalizeLauncherSettings({ clients: [{ id: 'existing', path }] })
			expect(() => applyLauncherSettingsPatch(withClient, { addonStorePath })).toThrow(
				'Папка хранения аддонов'
			)
			expect(() => addWowClient(current, { id: 'new', path, patchListType: '' })).toThrow(
				'Папка хранения аддонов'
			)
		}
	})
})

describe('file settings store', () => {
	it('normalizes and persists mutations and serializes concurrent writes', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-settings-store-'))
		await writeFile(join(root, 'settings.json'), JSON.stringify({ wowPath: mainPath }))
		const store = createFileSettingsStore(() => root)

		const [first, second] = await Promise.all([
			store.update((settings) =>
				addWowClient(settings, { id: 'test-abcdef', path: testPath, patchListType: '' })
			),
			store.save({ closeOnLaunch: true })
		])

		expect(first.clients.map((client) => client.id)).toEqual(['main', 'test-abcdef'])
		expect(second.clients.map((client) => client.id)).toEqual(['main', 'test-abcdef'])
		expect(second.closeOnLaunch).toBe(true)
		const persisted = JSON.parse(await readFile(join(root, 'settings.json'), 'utf8'))
		expect(persisted).toMatchObject({
			wowPath: testPath,
			activeClientId: 'test-abcdef',
			closeOnLaunch: true
		})
		await expect(store.get()).resolves.toEqual(second)
	})

	it('keeps the store usable after a failed mutation', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-settings-store-fail-'))
		const store = createFileSettingsStore(() => root)

		await expect(
			store.update((settings) => selectWowClient(settings, 'missing'))
		).rejects.toThrow('Клиент не найден')
		await expect(store.save({ closeOnLaunch: true })).resolves.toMatchObject({
			closeOnLaunch: true
		})
	})
})

describe('settings service', () => {
	it('persists Reborn without looking up 3.3.5 patches and keeps legacy clients separate', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-settings-reborn-'))
		const legacy = await createClientFolder(join(root, 'Legacy'))
		const reborn = await createClientFolder(join(root, 'Reborn'))
		await writeFile(join(reborn, 'Wow-64-dev.exe'), '')
		const store = createFileSettingsStore(() => root)
		const detected: string[] = []
		const service = createSettingsService(store, async (path) => {
			detected.push(path)
			return 'PTR'
		})

		await expect(service.addClient(legacy, 'reborn')).rejects.toThrow('Wow-64.exe')
		await expect(service.addClient(reborn, '335')).rejects.toThrow('Reborn')
		const first = await service.addClient(legacy)
		expect(getActiveWowFlavor(first)).toBe('335')
		const second = await service.addClient(reborn, 'reborn')
		expect(getActiveWowFlavor(second)).toBe('reborn')
		expect(detected).toEqual([legacy])
		const clientId = second.activeClientId
		await service.updateClient({ clientId, name: 'Sirus Reborn', patchListType: 'PTR' })
		await expect(service.updateClient({ clientId, flavor: '335' })).rejects.toThrow('Reborn')
		const saved = await store.get()
		expect(saved.clients[1]).toMatchObject({
			flavor: 'reborn',
			name: 'Sirus Reborn',
			patchListType: ''
		})
		expect(getActiveWowFlavor(selectWowClient(saved, first.activeClientId))).toBe('335')
		expect(getActiveWowFlavor(await service.addClient(reborn))).toBe('reborn')
		expect(detected).toEqual([legacy])
	})

	it('allows correcting the edition of an existing client and discards obsolete patch settings', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-settings-correct-'))
		const path = await createClientFolder(join(root, 'Client'))
		await writeFile(join(path, 'Wow-64.exe'), '')
		const store = createMemorySettingsStore({
			clients: [{ id: 'existing', path, patchListType: 'PTR' }]
		})
		const service = createSettingsService(store, async () => 'LIVE')
		const result = await service.updateClient({ clientId: 'existing', flavor: 'reborn' })
		expect(result.clients).toMatchObject([
			{ id: 'existing', path, flavor: 'reborn', patchListType: '' }
		])
	})

	it('adds a valid client folder with the detected patch type and selects it', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-settings-add-client-'))
		const clientPath = await createClientFolder(join(root, 'World of Warcraft Sirus'))
		const store = createMemorySettingsStore()
		const detected: string[] = []
		const service = createSettingsService(store, async (wowPath) => {
			detected.push(wowPath)
			return 'PTR'
		})

		const settings = await service.addClient(clientPath)

		expect(detected).toEqual([clientPath])
		expect(settings.clients).toHaveLength(1)
		expect(settings.clients[0]).toMatchObject({
			name: 'World of Warcraft Sirus',
			path: clientPath,
			patchListType: 'PTR'
		})
		expect(settings.clients[0].id).toMatch(/^world-of-warcraft-sirus-[0-9a-f]{6}$/)
		expect(settings.activeClientId).toBe(settings.clients[0].id)
		expect(settings.wowPath).toBe(clientPath)
	})

	it('selects an already registered client folder without detecting it again', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-settings-add-existing-'))
		const firstPath = await createClientFolder(join(root, 'First'))
		const secondPath = await createClientFolder(join(root, 'Second'))
		const store = createMemorySettingsStore({
			activeClientId: 'second',
			clients: [
				{ id: 'main', path: firstPath, patchListType: 'LIVE' },
				{ id: 'second', path: secondPath, patchListType: 'PTR' }
			]
		})
		let detections = 0
		const service = createSettingsService(store, async () => {
			detections += 1
			return 'LIVE'
		})

		const settings = await service.addClient(firstPath.toUpperCase())

		expect(detections).toBe(0)
		expect(settings.clients).toHaveLength(2)
		expect(settings.activeClientId).toBe('main')
	})

	it('keeps an undetermined patch type and rejects folders that are not a Sirus client', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-settings-add-invalid-'))
		const clientPath = await createClientFolder(join(root, 'Client'))
		await mkdir(join(root, 'Empty', 'Data'), { recursive: true })
		const service = createSettingsService(createMemorySettingsStore(), async () => '')

		await expect(service.addClient(join(root, 'Empty'))).rejects.toThrow(
			'Папка не похожа на клиент Sirus: нет run.exe, Interface, WTF'
		)
		const settings = await service.addClient(clientPath)
		expect(settings.clients[0].patchListType).toBe('')
	})

	it('creates the addon store folder only when it does not overlap a client', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-settings-store-path-'))
		const clientPath = await createClientFolder(join(root, 'Client'))
		const storePath = join(root, 'Store', 'Addons')
		const store = createMemorySettingsStore({ clients: [{ id: 'main', path: clientPath }] })
		const service = createSettingsService(store, async () => '')

		await expect(
			service.setAddonStorePath(join(clientPath, 'Interface', 'AddOns', 'Store'))
		).rejects.toThrow('Папка хранения аддонов')
		await expect(stat(join(clientPath, 'Interface', 'AddOns', 'Store'))).rejects.toThrow()

		const settings = await service.setAddonStorePath(storePath)
		expect(settings.addonStorePath).toBe(storePath)
		expect((await stat(storePath)).isDirectory()).toBe(true)
	})

	it('accepts only an empty folder or an existing launcher store as the addon store', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-settings-store-empty-'))
		const userFolder = join(root, 'Projects')
		const previousStore = join(root, 'PreviousStore')
		await mkdir(join(userFolder, 'MyAddon'), { recursive: true })
		await writeFile(join(userFolder, 'MyAddon', 'MyAddon.toc'), '## Title: MyAddon\n')
		await mkdir(join(previousStore, 'AdiBags'), { recursive: true })
		await writeFile(join(previousStore, addonStoreMarkerName), '')
		const store = createMemorySettingsStore()
		const service = createSettingsService(store, async () => '')

		await expect(service.setAddonStorePath(userFolder)).rejects.toThrow('пустую папку')
		expect((await store.get()).addonStorePath).toBe('')

		const reused = await service.setAddonStorePath(previousStore)
		expect(reused.addonStorePath).toBe(normalize(resolve(previousStore)))

		const fresh = join(root, 'Fresh')
		const created = await service.setAddonStorePath(fresh)
		expect(created.addonStorePath).toBe(normalize(resolve(fresh)))
		expect((await stat(join(fresh, addonStoreMarkerName))).isFile()).toBe(true)

		await mkdir(join(fresh, 'AdiBags'))
		await expect(service.setAddonStorePath(fresh)).resolves.toMatchObject({
			addonStorePath: normalize(resolve(fresh))
		})
		await expect(service.setAddonStorePath('')).resolves.toMatchObject({
			addonStorePath: '',
			addonLinksEnabled: false
		})
	})
})

async function createClientFolder(clientPath: string): Promise<string> {
	await mkdir(join(clientPath, 'Data'), { recursive: true })
	await mkdir(join(clientPath, 'Interface'), { recursive: true })
	await mkdir(join(clientPath, 'WTF'), { recursive: true })
	await writeFile(join(clientPath, 'run.exe'), 'MZ')
	return normalize(resolve(clientPath))
}

function createMemorySettingsStore(value: unknown = {}) {
	let settings: LauncherSettings = normalizeLauncherSettings(value)

	return {
		async get() {
			return settings
		},
		async save(patch: LauncherSettingsPatch) {
			settings = applyLauncherSettingsPatch(settings, patch)
			return settings
		},
		async update(mutator: (current: LauncherSettings) => LauncherSettings) {
			settings = normalizeLauncherSettings(mutator(settings))
			return settings
		}
	}
}
