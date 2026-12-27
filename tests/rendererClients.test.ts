import { describe, expect, it } from 'vitest'
import type {
	ClientCheckResult,
	ClientPatchCheckFile,
	ClientPatchManifestResult,
	LauncherSettings,
	WowClient
} from '../src/shared/contracts'
import {
	countCheckedManifestFiles,
	countClientProblems,
	createClientFileKey,
	createClientFileRows
} from '../src/renderer/shared/clientPatchFiles'
import {
	getActiveClient,
	getClientLabel,
	getCompatibleClients,
	getClientStateKey,
	getPatchTypeLabel,
	getPatchTypeOptions,
	resolveWtfBackupDisplayPath
} from '../src/renderer/shared/clients'
import { translate } from '../src/renderer/shared/i18n'
import { createAddonListKey } from '../src/renderer/shared/addonClientLinks'

const mainClient: WowClient = {
	id: 'main',
	name: 'Sirus',
	path: 'D:\\Games\\Sirus',
	patchListType: 'PTR'
}
const testClient: WowClient = {
	id: 'sirus-test-a1b2c3',
	name: 'Sirus Test',
	path: 'D:\\Games\\Sirus Test\\',
	patchListType: ''
}

function createSettings(patch: Partial<LauncherSettings> = {}): LauncherSettings {
	return {
		wowPath: mainClient.path,
		clients: [mainClient, testClient],
		activeClientId: mainClient.id,
		wtfBackupPath: '',
		closeOnLaunch: false,
		checkClientBeforeLaunch: false,
		autoUpdateAddons: false,
		allowPrereleaseUpdates: false,
		githubProxyEnabled: false,
		githubProxyUrl: '',
		addonLinksEnabled: false,
		addonStorePath: '',
		addonSourcePaths: [],
		...patch
	}
}

function createCheckFile(patch: Partial<ClientPatchCheckFile>): ClientPatchCheckFile {
	return {
		fileName: 'patch-a.mpq',
		relativePath: 'Data/patch-a.mpq',
		targetPath: 'D:\\Games\\Sirus\\Data\\patch-a.mpq',
		expectedMd5: 'abc',
		expectedSize: 100,
		downloadUrl: 'https://example.test/patch-a.mpq',
		status: 'ok',
		...patch
	}
}

function createCheckResult(files: ClientPatchCheckFile[]): ClientCheckResult {
	return {
		checkedAt: '2026-12-01T00:00:00.000Z',
		sourceUrl: 'https://s-patches.pro/api/client/patches',
		availableSourceUrls: [],
		patchListType: 'PTR',
		total: files.length,
		ok: files.filter((file) => file.status === 'ok').length,
		missing: files.filter((file) => file.status === 'missing').length,
		outdated: files.filter((file) => file.status === 'outdated').length,
		obsolete: files.filter((file) => file.status === 'obsolete').length,
		files
	}
}

describe('renderer clients helpers', () => {
	it('keeps old and explicit 3.3.5 installations together when switching to Reborn and back', () => {
		const classic = { ...mainClient, flavor: '335' as const }
		const reborn = { ...testClient, id: 'reborn', path: 'D:/Reborn', flavor: 'reborn' as const }
		const clients = [testClient, classic, reborn]
		const old = createSettings({ clients, activeClientId: testClient.id })
		const next = { ...old, activeClientId: reborn.id }
		const back = { ...next, activeClientId: testClient.id }
		expect(getCompatibleClients(old)).toEqual([testClient, classic])
		expect(getCompatibleClients(next)).toEqual([reborn])
		expect(getCompatibleClients(back)).toEqual([testClient, classic])
		expect(createAddonListKey(back)).toBe(createAddonListKey(old))
		expect(createAddonListKey(next)).not.toBe(createAddonListKey(old))
		expect(createAddonListKey({ ...next, allowPrereleaseUpdates: true })).toBe(
			createAddonListKey(next)
		)
		for (const locale of ['ru', 'en'] as const) {
			const t = (key: Parameters<typeof translate>[1]) => translate(locale, key)
			expect(getClientLabel(testClient, t)).toBe('3.3.5')
			expect(t('addons.description')).toContain('3.3.5')
			expect(t('addons.reborn')).toContain('Reborn')
			expect(t('addons.reborn')).toContain(
				locale === 'ru' ? 'предварительные версии' : 'pre-releases'
			)
		}
	})

	it('shows matching install targets and resets addon and patch state when editions change', () => {
		const reborn = { ...mainClient, flavor: 'reborn' as const }
		const current = createSettings({ clients: [reborn, testClient] })
		const legacy = createSettings({
			clients: [reborn, testClient],
			activeClientId: testClient.id
		})
		expect(getCompatibleClients(current)).toEqual([reborn])
		expect(getCompatibleClients(legacy)).toEqual([testClient])
		expect(getCompatibleClients(null)).toEqual([])
		expect(getClientStateKey(current)).not.toBe(getClientStateKey(createSettings()))
		expect(createAddonListKey(current)).not.toBe(createAddonListKey(createSettings()))
		expect(createAddonListKey(legacy)).not.toBe(createAddonListKey(current))
		const t = (key: Parameters<typeof translate>[1]) => translate('ru', key)
		expect(getClientLabel(reborn, t)).toBe('Reborn')
		expect(getClientLabel(mainClient, t)).toBe('3.3.5 · Dragonflight UI')
	})

	it('finds the active client', () => {
		expect(getActiveClient(createSettings())).toEqual(mainClient)
		expect(getActiveClient(createSettings({ activeClientId: testClient.id }))).toEqual(
			testClient
		)
		expect(getActiveClient(createSettings({ activeClientId: 'unknown' }))).toBeNull()
		expect(getActiveClient(null)).toBeNull()
	})

	it('changes the client state key when the active client, its path or patch type changes', () => {
		const key = getClientStateKey(createSettings())
		expect(key).not.toBe('')
		expect(getClientStateKey(createSettings({ wtfBackupPath: 'D:\\Backups' }))).toBe(key)
		expect(getClientStateKey(createSettings({ activeClientId: testClient.id }))).not.toBe(key)
		expect(
			getClientStateKey(
				createSettings({ clients: [{ ...mainClient, path: 'E:\\Sirus' }, testClient] })
			)
		).not.toBe(key)
		expect(
			getClientStateKey(
				createSettings({ clients: [{ ...mainClient, patchListType: 'LIVE' }, testClient] })
			)
		).not.toBe(key)
		expect(getClientStateKey(createSettings({ clients: [], activeClientId: '' }))).toBe('')
		expect(getClientStateKey(null)).toBe('')
	})

	it('labels patch types', () => {
		const ru = (key: Parameters<typeof translate>[1]) => translate('ru', key)
		const en = (key: Parameters<typeof translate>[1]) => translate('en', key)
		expect(getPatchTypeLabel('LIVE', ru)).toBe('Стандартный интерфейс')
		expect(getPatchTypeLabel('PTR', ru)).toBe('Dragonflight UI')
		expect(getPatchTypeLabel('', ru)).toBe('Не определён')
		expect(getPatchTypeLabel('BETA_2', ru)).toBe('BETA_2')
		expect(getPatchTypeLabel('LIVE', en)).toBe('Standard interface')
	})

	it('keeps the current patch type selectable', () => {
		const types = [
			{ type: 'LIVE', name: '1172' },
			{ type: 'PTR', name: 'OBT Dragonflight UI12' }
		]
		expect(getPatchTypeOptions(types, 'PTR')).toBe(types)
		expect(getPatchTypeOptions(types, '')).toEqual([{ type: '', name: '' }, ...types])
		expect(getPatchTypeOptions(types, 'OLD')).toEqual([{ type: 'OLD', name: '' }, ...types])
		expect(getPatchTypeOptions([], 'LIVE')).toEqual([{ type: 'LIVE', name: '' }])
	})

	it('resolves the WTF backup folder of the active client', () => {
		expect(resolveWtfBackupDisplayPath(createSettings())).toBe('D:\\Games\\Sirus\\wtf_backup')
		expect(resolveWtfBackupDisplayPath(createSettings({ wowPath: 'D:\\Games\\Sirus\\' }))).toBe(
			'D:\\Games\\Sirus\\wtf_backup'
		)
		expect(resolveWtfBackupDisplayPath(createSettings({ wtfBackupPath: 'E:\\Backups' }))).toBe(
			'E:\\Backups'
		)
		expect(
			resolveWtfBackupDisplayPath(
				createSettings({
					wowPath: testClient.path,
					activeClientId: testClient.id,
					wtfBackupPath: 'E:\\Backups\\'
				})
			)
		).toBe('E:\\Backups\\sirus-test-a1b2c3')
		expect(
			resolveWtfBackupDisplayPath(
				createSettings({ activeClientId: testClient.id, wtfBackupPath: 'E:\\' })
			)
		).toBe('E:\\sirus-test-a1b2c3')
		expect(
			resolveWtfBackupDisplayPath(
				createSettings({ wowPath: '', clients: [], activeClientId: '' })
			)
		).toBe('')
		expect(resolveWtfBackupDisplayPath(null)).toBe('')
	})
})

describe('renderer client check rows', () => {
	const okFile = createCheckFile({})
	const missingFile = createCheckFile({
		fileName: 'patch-b.mpq',
		relativePath: 'Data/patch-b.mpq',
		status: 'missing'
	})
	const obsoleteFile = createCheckFile({
		fileName: 'patch-0.mpq',
		relativePath: 'Data/patch-0.mpq',
		expectedMd5: '',
		expectedSize: 0,
		actualSize: 2048,
		downloadUrl: '',
		status: 'obsolete'
	})
	const manifest: ClientPatchManifestResult = {
		loadedAt: '2026-12-01T00:00:00.000Z',
		sourceUrl: 'https://s-patches.pro/api/client/patches',
		availableSourceUrls: [],
		patchListType: 'PTR',
		total: 2,
		files: [okFile, missingFile].map(({ fileName, relativePath, targetPath, expectedMd5 }) => ({
			fileName,
			relativePath,
			targetPath,
			expectedMd5,
			expectedSize: 100,
			downloadUrl: 'https://example.test/file.mpq'
		}))
	}

	it('counts obsolete files as problems', () => {
		expect(countClientProblems(createCheckResult([okFile, missingFile, obsoleteFile]))).toBe(2)
		expect(countClientProblems(createCheckResult([okFile]))).toBe(0)
		expect(countClientProblems(null)).toBe(0)
	})

	it('does not count obsolete files as checked manifest files', () => {
		expect(
			countCheckedManifestFiles(createCheckResult([okFile, missingFile, obsoleteFile]))
		).toBe(2)
		expect(countCheckedManifestFiles(createCheckResult([okFile]))).toBe(1)
		expect(countCheckedManifestFiles(null)).toBe(0)
	})

	it('shows manifest files as pending until checked', () => {
		expect(createClientFileRows(manifest, null).map((row) => row.status)).toEqual([
			'pending',
			'pending'
		])
	})

	it('appends obsolete files from the check result to the manifest rows', () => {
		const rows = createClientFileRows(
			manifest,
			createCheckResult([okFile, missingFile, obsoleteFile])
		)
		expect(rows.map((row) => [row.file.relativePath, row.status, row.size])).toEqual([
			['Data/patch-a.mpq', 'ok', 100],
			['Data/patch-b.mpq', 'missing', 100],
			['Data/patch-0.mpq', 'obsolete', 2048]
		])
		expect(rows[2].key).toBe(createClientFileKey(obsoleteFile))
	})

	it('does not duplicate obsolete files without a manifest', () => {
		const rows = createClientFileRows(null, createCheckResult([okFile, obsoleteFile]))
		expect(rows.map((row) => row.status)).toEqual(['ok', 'obsolete'])
	})
})
