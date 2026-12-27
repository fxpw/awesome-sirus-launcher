import { describe, expect, it } from 'vitest'
import { ZodError } from 'zod'
import {
	accountListResultSchema,
	addAccountInputSchema,
	addCustomAddonInputSchema,
	addonCatalogEntrySchema,
	addonInstallInputSchema,
	addonInstallResultSchema,
	addonSetClientsInputSchema,
	addonSetClientsResultSchema,
	addonSourcePathInputSchema,
	addonsListResultSchema,
	clientCheckResultSchema,
	clientPatchDownloadAllResultSchema,
	clientPatchTypesResultSchema,
	createWtfBackupResultSchema,
	deleteAccountInputSchema,
	deleteWtfBackupResultSchema,
	fpsPatchDeleteResultSchema,
	fpsPatchInstallResultSchema,
	fpsPatchStatusSchema,
	gameLaunchResultSchema,
	githubTokenInputSchema,
	launcherSettingsPatchSchema,
	launcherSettingsSchema,
	miningConfigInputSchema,
	miningStateSchema,
	restoreWtfBackupResultSchema,
	selectAccountInputSchema,
	updateWowClientInputSchema,
	wowClientIdInputSchema,
	wtfBackupActionInputSchema,
	wtfBackupListSchema,
	wowPathValidationSchema
} from '../src/main/ipc/schemas'
import { clientPatchSourceUrls } from '../src/shared/contracts'

describe('ipc schemas', () => {
	it('normalizes GitHub token input', () => {
		expect(githubTokenInputSchema.parse({ token: '  token  ' })).toEqual({ token: 'token' })
	})

	it('rejects unknown settings keys', () => {
		expect(() => launcherSettingsPatchSchema.parse({ unknown: true })).toThrow(ZodError)
	})

	it('validates manual GitHub proxy settings', () => {
		expect(
			launcherSettingsPatchSchema.parse({
				githubProxyEnabled: true,
				githubProxyUrl: 'http://127.0.0.1:7890'
			})
		).toEqual({
			githubProxyEnabled: true,
			githubProxyUrl: 'http://127.0.0.1:7890'
		})
		expect(() =>
			launcherSettingsPatchSchema.parse({ githubProxyEnabled: true, githubProxyUrl: '' })
		).toThrow('Укажи адрес прокси')
		expect(() =>
			launcherSettingsPatchSchema.parse({
				githubProxyEnabled: true,
				githubProxyUrl: 'http://user:password@localhost:8080'
			})
		).toThrow('логином и паролем')
		expect(
			launcherSettingsPatchSchema.parse({
				githubProxyEnabled: false,
				githubProxyUrl: 'not-a-proxy'
			})
		).toEqual({ githubProxyEnabled: false, githubProxyUrl: 'not-a-proxy' })
	})

	it('validates account input and output shapes', () => {
		const account = { id: 'account-1', login: 'fxpw' }

		expect(addAccountInputSchema.parse({ login: ' fxpw ', password: 'secret' })).toEqual({
			login: 'fxpw',
			password: 'secret'
		})
		expect(selectAccountInputSchema.parse({ accountId: account.id })).toEqual({
			accountId: account.id
		})
		expect(deleteAccountInputSchema.parse({ accountId: account.id })).toEqual({
			accountId: account.id
		})
		expect(() => deleteAccountInputSchema.parse({ accountId: '' })).toThrow(ZodError)
		expect(
			accountListResultSchema.parse({
				accounts: [account],
				selectedAccountId: account.id
			})
		).toEqual({
			accounts: [account],
			selectedAccountId: account.id
		})
	})

	it('validates wow path output shape', () => {
		expect(
			wowPathValidationSchema.parse({
				wowPath: 'F:/wow',
				valid: false,
				executablePath: 'F:/wow/run.exe',
				dataPath: 'F:/wow/Data',
				localeDataPath: 'F:/wow/Data/ruRU',
				interfacePath: 'F:/wow/Interface',
				addonsPath: 'F:/wow/Interface/AddOns',
				wtfPath: 'F:/wow/WTF',
				configWtfPath: 'F:/wow/WTF/Config.wtf',
				missing: ['run.exe']
			})
		).toMatchObject({
			valid: false,
			missing: ['run.exe']
		})
	})

	it('validates backup output shapes', () => {
		const backup = {
			id: 'wtf-backup-2026-06-14-10-20-30.zip',
			fileName: 'wtf-backup-2026-06-14-10-20-30.zip',
			archivePath: 'C:/launcher/backups/wtf-backup-2026-06-14-10-20-30.zip',
			size: 1024,
			createdAt: '2026-06-14T10:20:30.000Z'
		}

		expect(wtfBackupListSchema.parse([backup])).toEqual([backup])
		expect(createWtfBackupResultSchema.parse({ backup })).toEqual({ backup })
		expect(wtfBackupActionInputSchema.parse({ id: backup.id })).toEqual({ id: backup.id })
		expect(
			restoreWtfBackupResultSchema.parse({ restored: backup, safetyBackup: backup })
		).toEqual({
			restored: backup,
			safetyBackup: backup
		})
		expect(deleteWtfBackupResultSchema.parse({ deletedId: backup.id })).toEqual({
			deletedId: backup.id
		})
	})

	it('validates fps patch output shapes', () => {
		const status = {
			installed: true,
			patchPath: 'F:/wow/Data/ruRU/patch-ruRU-[.mpq',
			size: 2048,
			updatedAt: '2026-06-14T10:20:30.000Z',
			freshness: 'latest',
			remoteSize: 2048,
			remoteUpdatedAt: '2026-06-14T10:20:30.000Z',
			remoteSourceUrl: 'https://example.test/patch.mpq',
			sourceUrls: ['https://example.test/patch.mpq']
		}

		expect(fpsPatchStatusSchema.parse(status)).toEqual(status)
		expect(
			fpsPatchInstallResultSchema.parse({ status, sourceUrl: status.sourceUrls[0] })
		).toEqual({
			status,
			sourceUrl: status.sourceUrls[0]
		})
		expect(fpsPatchDeleteResultSchema.parse({ status, deleted: true })).toEqual({
			status,
			deleted: true
		})
	})

	it('validates game launch output shape', () => {
		const result = {
			launchedAt: '2026-06-14T10:20:30.000Z',
			executablePath: 'F:/wow/run.exe'
		}

		expect(gameLaunchResultSchema.parse(result)).toEqual(result)
	})

	it('validates mining input and output shapes', () => {
		const config = {
			consentAccepted: true,
			minerPath: 'C:/miners/miner.exe',
			arguments: '--server pool.example:3333 --user wallet.worker',
			poolUrl: 'pool.example:3333',
			walletAddress: 'wallet',
			workerName: 'worker',
			coinSymbol: 'COIN'
		}

		expect(miningConfigInputSchema.parse({ consentAccepted: true })).toEqual({
			consentAccepted: true
		})
		expect(() =>
			miningConfigInputSchema.parse({ consentAccepted: true, minerPath: 'C:/evil.exe' })
		).toThrow()
		expect(
			miningStateSchema.parse({
				status: 'running',
				config,
				commandPreview: 'miner.exe --server pool.example:3333 --user wallet.worker',
				startedAt: '2026-06-14T10:20:30.000Z',
				hashrate: '42 MH/s',
				acceptedSharesTotal: 2,
				acceptedSharesSession: 1,
				lastOutput: 'accepted'
			})
		).toMatchObject({ status: 'running', config })
	})

	it('validates client check output shape', () => {
		const file = {
			fileName: 'patch.mpq',
			relativePath: '/Data/',
			targetPath: 'F:/wow/Data/patch.mpq',
			expectedMd5: '6149eaf8791547a8f87454d687a46b29',
			actualMd5: '6149eaf8791547a8f87454d687a46b29',
			expectedSize: 10,
			actualSize: 10,
			downloadUrl: 'https://example.test/patch.mpq',
			status: 'ok'
		}

		const obsoleteFile = {
			fileName: 'patch-0.mpq',
			relativePath: '/Data/',
			targetPath: 'F:/wow/Data/patch-0.mpq',
			expectedMd5: '',
			expectedSize: 0,
			actualSize: 4,
			downloadUrl: '',
			status: 'obsolete'
		}

		const check = clientCheckResultSchema.parse({
			checkedAt: '2026-06-14T10:20:30.000Z',
			sourceUrl: 'https://s-patches.pro/api/client/patches',
			availableSourceUrls: [...clientPatchSourceUrls],
			patchListType: 'PTR',
			total: 2,
			ok: 1,
			missing: 0,
			outdated: 0,
			obsolete: 1,
			files: [file, obsoleteFile]
		})
		expect(check).toMatchObject({ total: 2, patchListType: 'PTR', files: [file, obsoleteFile] })
		expect(
			clientPatchDownloadAllResultSchema.parse({
				check,
				downloadedAt: '2026-06-14T10:20:30.000Z',
				total: 1,
				files: [file],
				deletedFiles: ['Data/patch-0.mpq']
			})
		).toMatchObject({ deletedFiles: ['Data/patch-0.mpq'] })
		expect(() =>
			clientPatchDownloadAllResultSchema.parse({
				check,
				downloadedAt: '2026-06-14T10:20:30.000Z',
				total: 0,
				files: []
			})
		).toThrow(ZodError)
	})

	it('validates client settings input and output shapes', () => {
		const client = {
			id: 'main',
			name: 'World of Warcraft Sirus',
			path: 'F:/wow',
			patchListType: 'PTR'
		}
		const settings = {
			wowPath: 'F:/wow',
			clients: [client],
			activeClientId: 'main',
			wtfBackupPath: '',
			closeOnLaunch: false,
			checkClientBeforeLaunch: false,
			autoUpdateAddons: false,
			allowPrereleaseUpdates: false,
			githubProxyEnabled: false,
			githubProxyUrl: '',
			addonLinksEnabled: true,
			addonStorePath: 'D:/addons',
			addonSourcePaths: ['D:/dev']
		}

		expect(launcherSettingsSchema.parse(settings)).toEqual(settings)
		const reborn = {
			...settings,
			clients: [{ ...client, flavor: 'reborn', patchListType: '' }]
		}
		expect(launcherSettingsSchema.parse(reborn)).toEqual(reborn)
		expect(updateWowClientInputSchema.parse({ clientId: 'main', flavor: 'reborn' })).toEqual({
			clientId: 'main',
			flavor: 'reborn'
		})
		expect(() =>
			updateWowClientInputSchema.parse({ clientId: 'main', flavor: 'other' })
		).toThrow(ZodError)
		expect(() => launcherSettingsSchema.parse({ ...settings, clients: undefined })).toThrow(
			ZodError
		)
		expect(
			launcherSettingsPatchSchema.parse({ addonLinksEnabled: true, addonStorePath: 'D:/a' })
		).toEqual({ addonLinksEnabled: true, addonStorePath: 'D:/a' })
		for (const key of ['clients', 'activeClientId', 'addonSourcePaths']) {
			expect(() => launcherSettingsPatchSchema.parse({ [key]: [] })).toThrow(ZodError)
		}
		expect(wowClientIdInputSchema.parse({ clientId: ' main ' })).toEqual({ clientId: 'main' })
		expect(() => wowClientIdInputSchema.parse({ clientId: ' ' })).toThrow('Не выбран клиент')
		expect(() => wowClientIdInputSchema.parse({ clientId: 'main', extra: 1 })).toThrow(ZodError)
		expect(
			updateWowClientInputSchema.parse({
				clientId: 'main',
				name: '  Основной  ',
				patchListType: ' ptr '
			})
		).toEqual({ clientId: 'main', name: 'Основной', patchListType: 'PTR' })
		expect(updateWowClientInputSchema.parse({ clientId: 'main', patchListType: '' })).toEqual({
			clientId: 'main',
			patchListType: ''
		})
		expect(() =>
			updateWowClientInputSchema.parse({ clientId: 'main', patchListType: 'P T R' })
		).toThrow('Некорректный тип клиента')
		expect(() =>
			updateWowClientInputSchema.parse({ clientId: 'main', name: 'x'.repeat(65) })
		).toThrow('Название клиента длиннее 64 символов')
		expect(addonSourcePathInputSchema.parse({ path: ' D:/dev ' })).toEqual({ path: 'D:/dev' })
		expect(() => addonSourcePathInputSchema.parse({ path: '' })).toThrow(ZodError)
	})

	it('validates client patch types output shape', () => {
		const result = {
			loadedAt: '2026-11-30T09:31:59.714Z',
			sourceUrl: 'https://s-patches.pro/api/client/list',
			types: [
				{ type: 'LIVE', name: '1172', releaseAt: '2026-11-30T09:31:59.714730' },
				{ type: 'PTR', name: 'OBT Dragonflight UI12' }
			]
		}

		expect(clientPatchTypesResultSchema.parse(result)).toEqual(result)
		expect(
			clientPatchTypesResultSchema.parse({ loadedAt: result.loadedAt, types: [] })
		).toEqual({ loadedAt: result.loadedAt, types: [] })
	})
})

describe('addon ipc schemas', () => {
	const summary = {
		id: 'local:d:/dev/elvui v2',
		source: 'local',
		name: 'ElvUI v2',
		branch: '',
		folders: ['ElvUI'],
		localPath: 'D:/dev/ElvUI v2',
		status: 'linked',
		installedFolders: ['ElvUI'],
		missingFolders: [],
		gitFolders: [],
		linkedFolders: ['ElvUI'],
		clientLinks: [
			{ clientId: 'main', state: 'linked' },
			{ clientId: 'test', state: 'unavailable' }
		]
	}
	const list = {
		loadedAt: '2026-12-01T10:00:00.000Z',
		total: 1,
		community: 0,
		sirus: 0,
		custom: 0,
		local: 1,
		addons: [summary]
	}

	it('parses persisted custom addons and local addon summaries', () => {
		const custom = {
			id: 'custom:my-addon:1',
			source: 'custom',
			name: 'My Addon',
			branch: 'main',
			folders: [],
			githubUrl: 'https://github.com/example/my-addon',
			repo: 'example/my-addon'
		}

		expect(addonCatalogEntrySchema.parse(custom)).toEqual(custom)
		expect(addonsListResultSchema.parse(list)).toEqual(list)
		expect(() =>
			addonsListResultSchema.parse({
				...list,
				addons: [{ ...summary, clientLinks: [{ clientId: 'main', state: 'gone' }] }]
			})
		).toThrow(ZodError)
		expect(() => addonsListResultSchema.parse({ ...list, local: undefined })).toThrow(ZodError)
	})

	it('validates addon install and set-clients shapes', () => {
		expect(addonInstallInputSchema.parse({ addonId: 'community:elvui' })).toEqual({
			addonId: 'community:elvui'
		})
		expect(
			addonInstallInputSchema.parse({ addonId: 'community:elvui', clientIds: ['main'] })
		).toEqual({ addonId: 'community:elvui', clientIds: ['main'] })
		expect(() =>
			addonInstallInputSchema.parse({ addonId: 'community:elvui', replace: true })
		).toThrow(ZodError)
		expect(
			addonInstallResultSchema.parse({
				installedAt: list.loadedAt,
				addon: summary,
				installedFolders: ['ElvUI'],
				skippedGitFolders: [],
				linkedClientIds: ['main']
			})
		).toMatchObject({ linkedClientIds: ['main'] })
		expect(
			addonSetClientsInputSchema.parse({ addonId: summary.id, clientIds: [], replace: true })
		).toEqual({ addonId: summary.id, clientIds: [], replace: true })
		expect(() => addonSetClientsInputSchema.parse({ addonId: summary.id })).toThrow(ZodError)
		expect(() =>
			addonSetClientsInputSchema.parse({ addonId: summary.id, clientIds: [''] })
		).toThrow(ZodError)
		expect(
			addonSetClientsResultSchema.parse({
				updatedAt: list.loadedAt,
				addon: summary,
				linkedClientIds: ['main'],
				unlinkedClientIds: [],
				skipped: [{ clientId: 'test', reason: 'Папка клиента недоступна' }]
			})
		).toMatchObject({ skipped: [{ clientId: 'test' }] })
	})

	it('rejects custom addon folders that are not a single folder name', () => {
		const input = { name: 'My Addon', githubUrl: 'https://github.com/example/my-addon' }

		const parsed = addCustomAddonInputSchema.parse({ ...input, folders: [' MyAddon '] })

		expect(parsed.folders).toEqual(['MyAddon'])
		expect(() => addCustomAddonInputSchema.parse({ ...input, folders: ['..'] })).toThrow(
			'Некорректное имя папки аддона'
		)
		expect(() =>
			addCustomAddonInputSchema.parse({ ...input, folders: ['..\\..\\WTF'] })
		).toThrow('Некорректное имя папки аддона')
	})
})
