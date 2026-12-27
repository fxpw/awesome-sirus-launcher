import { dirname, join } from 'node:path'
import { spawn } from 'node:child_process'
import {
	app,
	BrowserWindow,
	dialog,
	session,
	shell,
	type OpenDialogOptions,
	type SaveDialogOptions,
	type WebContents
} from 'electron'
import { ipcChannels, type ClientUpdateProgress } from '@shared/contracts'
import akatsukiIcon from '../../build/icon.ico?asset'
import innkIcon from '../../build/innk-icon.ico?asset'
import { updateAccountConfigText } from '@core/accounts/configWtf'
import { resolveWtfBackupsDir } from '@core/backup/wtfBackup'
import {
	addAddonSourcePath,
	findWowClientByPath,
	getActiveWowFlavor,
	removeAddonSourcePath,
	removeWowClient,
	selectWowClient
} from '@core/settings/launcherSettings'
import { createSirusApi } from '@main/accounts/sirusApi'
import { launchPlanSchema, favoriteSchema } from '@main/accounts/accountModel'
import { createAccountService } from '@main/accounts/accountService'
import { createSirusCatalogService } from '@main/addons/sirusCatalogService'
import { createSirusNetwork } from '@main/addons/electronSirusNetwork'
import { createAddonService } from '@main/addons/addonService'
import { unzipToDirectory } from '@main/archive/unzipToDirectory'
import { createWtfBackupService } from '@main/backup/wtfBackupService'
import { createFileClientMd5Cache } from '@main/clientPatches/clientMd5Cache'
import { createClientPatchService } from '@main/clientPatches/clientPatchService'
import { createRebornService } from '@main/reborn/rebornService'
import { downloadFile } from '@main/downloads/downloadFile'
import { fetchJson } from '@main/downloads/fetchJson'
import { md5File } from '@main/files/md5File'
import { createFpsPatchService } from '@main/fpsPatch/fpsPatchService'
import { createGitHubNetworkService } from '@main/github/githubNetworkService'
import { registerIpcHandler } from '@main/ipc/ipcHandler'
import { createGameLaunchService } from '@main/launcher/gameLaunchService'
import { createClientRegistrationService } from '@main/device/clientRegistrationService'
import { createClientRegistrationStore } from '@main/device/clientRegistrationStore'
import { createSecureConnectionService } from '@main/secureConnection/secureConnectionService'
import { createSirusLauncherVersionService } from '@main/sirus/sirusLauncherVersionService'
import { createChildProcessMiningRunner, createMiningService } from '@main/mining/miningService'
import { createAppUpdateService } from '@main/updater/appUpdateService'
import { runPortableUpdate } from '@main/updater/runPortableUpdate'
import { isAllowedExternalUrl } from '@main/externalUrl'
import { getPreloadPath } from '@main/windowPaths'
import {
	signInInputSchema,
	signInResultSchema,
	gameLaunchInputSchema,
	accountConfigInputSchema,
	accountConfigPreviewSchema,
	accountListResultSchema,
	addAccountInputSchema,
	addCustomAddonInputSchema,
	addonActionInputSchema,
	addonInfoSchema,
	addonCompatibilitySchema,
	addonDeleteResultSchema,
	addonInstallInputSchema,
	addonInstallResultSchema,
	addonSetClientsInputSchema,
	addonSetClientsResultSchema,
	addonsListResultSchema,
	addonsUpdateAllResultSchema,
	appInfoSchema,
	appUpdateCheckSchema,
	appUpdateInstallResultSchema,
	clientPatchDownloadAllResultSchema,
	clientUpdateProgressSchema,
	clientPatchDownloadResultSchema,
	clientPatchFileInputSchema,
	clientPatchManifestResultSchema,
	clientPatchSourceInputSchema,
	clientPatchTypesResultSchema,
	clientCheckResultSchema,
	rebornFolderSchema,
	rebornInputSchema,
	rebornProgressSchema,
	rebornResultSchema,
	createWtfBackupResultSchema,
	customAddonsTransferResultSchema,
	deleteAccountInputSchema,
	deleteWtfBackupResultSchema,
	fpsPatchDeleteResultSchema,
	fpsPatchInstallResultSchema,
	fpsPatchStatusSchema,
	gameLaunchResultSchema,
	githubConnectionCheckSchema,
	githubTokenInputSchema,
	githubTokenStatusSchema,
	launcherSettingsPatchSchema,
	launcherSettingsSchema,
	addonSourcePathInputSchema,
	updateWowClientInputSchema,
	wowClientIdInputSchema,
	wowFlavorSchema,
	minerPathInputSchema,
	miningConfigInputSchema,
	miningStateSchema,
	restoreWtfBackupResultSchema,
	selectAccountInputSchema,
	voidInputSchema,
	voidOutputSchema,
	wtfBackupActionInputSchema,
	wtfBackupListSchema,
	wowPathInputSchema,
	wowPathValidationSchema,
	launcherThemeSchema
} from '@main/ipc/schemas'
import { createElectronSecretStore } from '@main/secrets/electronSecretStore'
import { createFileSettingsStore } from '@main/settings/fileSettingsStore'
import { createSettingsService, requireWowPath } from '@main/settings/settingsService'
import type { SirusOfficialLauncherRelease } from '@core/sirus/sirusLauncherVersion'
import { validateWowPath } from '@core/wow/wowPaths'

const secretStore = createElectronSecretStore(() => app.getPath('userData'))
const settingsStore = createFileSettingsStore(() => app.getPath('userData'))
const githubNetworkService = createGitHubNetworkService(settingsStore, () =>
	session.fromPartition('github-network', { cache: false })
)
const clientId = process.env.ASL_SIRUS_CLIENT_ID?.trim() || process.env.ASL_SIRUS_PUBLIC_CLIENT_ID
const sirusApi = clientId
	? createSirusApi({ id: clientId, secret: process.env.ASL_SIRUS_CLIENT_SECRET })
	: undefined
delete process.env.ASL_SIRUS_CLIENT_SECRET
const accountService = createAccountService(() => app.getPath('userData'), secretStore, sirusApi)
const wtfBackupService = createWtfBackupService(settingsStore)
const fpsPatchService = createFpsPatchService(
	() => app.getPath('userData'),
	settingsStore,
	downloadFile
)
const clientPatchService = createClientPatchService(
	settingsStore,
	fetchJson,
	md5File,
	downloadFile,
	() => app.getPath('temp'),
	createFileClientMd5Cache(() => app.getPath('userData'))
)
const settingsService = createSettingsService(settingsStore, (wowPath) =>
	clientPatchService.detectPatchListTypeForPath(wowPath)
)
const reborn = createRebornService(settingsStore, settingsService, () => app.getPath('userData'))
const sirusNetwork = createSirusNetwork(githubNetworkService)
const sirusAddons = createSirusCatalogService(
	() => app.getPath('userData'),
	sirusNetwork.getJson,
	sirusNetwork.download,
	() =>
		githubNetworkService.fetchText(
			'https://raw.githubusercontent.com/sirus-addons/Auctionator/master/addon-meta.yml',
			{ timeoutMs: 2500 }
		)
)
const addonService = createAddonService(
	() => app.getPath('userData'),
	settingsStore,
	secretStore,
	(url, targetPath, options) => githubNetworkService.downloadFile(url, targetPath, options),
	unzipToDirectory,
	(url, options) => githubNetworkService.fetchText(url, options),
	(path) => shell.trashItem(path),
	sirusAddons
)
const miningService = createMiningService(
	() => app.getPath('userData'),
	createChildProcessMiningRunner((executablePath, args) =>
		spawn(executablePath, args, {
			cwd: dirname(executablePath),
			detached: false,
			stdio: 'pipe',
			windowsHide: false
		})
	)
)
const clientRegistrationStore = createClientRegistrationStore(() => app.getPath('userData'))
const sirusLauncherVersionService = createSirusLauncherVersionService(
	() => app.getPath('userData'),
	app.getVersion(),
	async (url) =>
		(await githubNetworkService.fetchJson(url, {
			headers: { accept: 'application/vnd.github+json' }
		})) as SirusOfficialLauncherRelease
)
const clientRegistrationService = createClientRegistrationService(
	clientRegistrationStore,
	sirusLauncherVersionService
)
const secureConnectionService = createSecureConnectionService(sirusLauncherVersionService)
const gameLaunchService = createGameLaunchService(
	settingsStore,
	async (executablePath, cwd, args) => {
		const child = spawn(executablePath, args, {
			cwd,
			detached: true,
			stdio: 'ignore',
			windowsHide: false
		})
		await new Promise<void>((resolve, reject) => {
			child.once('error', () => reject(new Error('Не удалось запустить игру.')))
			child.once('spawn', () => {
				child.unref()
				resolve()
			})
		})
	},
	async (wowPath, clientId, manual, flavor) => {
		try {
			await clientRegistrationService.ensureRegistered()
		} catch (error) {
			console.warn(
				'[client] регистрация устройства не выполнена:',
				error instanceof Error ? error.message : String(error)
			)
		}

		const secureConnection = await secureConnectionService.verifyClient()
		if (!secureConnection.verified) {
			console.warn(
				`[mcr] запуск без подтверждения IP: ${secureConnection.error ?? 'неизвестная ошибка'}`
			)
		}

		return accountService.prepare(wowPath, clientId, manual, flavor)
	}
)
const appUpdateService = createAppUpdateService(
	app.getVersion(),
	settingsStore,
	secretStore,
	(url) => githubNetworkService.fetchJson(url),
	(url, token) => githubNetworkService.fetchJson(url, { token }),
	(url, targetPath, options) => githubNetworkService.downloadFile(url, targetPath, options),
	async (installerPath) => {
		const child = spawn(installerPath, ['/S'], {
			detached: true,
			stdio: 'ignore',
			windowsHide: true
		})
		child.unref()
	},
	() => app.getPath('userData'),
	{
		isPortableLaunch: () => isPortableLaunch(),
		getExecutablePath: () => process.env.PORTABLE_EXECUTABLE_FILE ?? process.execPath,
		runPortableUpdate: (input) =>
			runPortableUpdate(input, {
				launcherPid: process.pid,
				bundledUpdater: join(__dirname, 'PortableUpdater.exe'),
				updateDirectory: join(app.getPath('userData'), 'updates')
			})
	}
)

function isPortableLaunch(): boolean {
	return (
		Boolean(process.env.PORTABLE_EXECUTABLE_DIR) ||
		Boolean(process.env.PORTABLE_EXECUTABLE_FILE) ||
		/portable/i.test(process.execPath)
	)
}

function sendProgress(channel: string, sender: WebContents, payload: unknown): void {
	if (!sender.isDestroyed()) sender.send(channel, payload)
}

async function withClientProgress<T>(
	sender: WebContents,
	run: (emit: (event: ClientUpdateProgress) => void) => Promise<T>
): Promise<T> {
	const window = BrowserWindow.fromWebContents(sender)
	try {
		return await run((event) => {
			sendProgress(
				ipcChannels.progress.clientUpdate,
				sender,
				clientUpdateProgressSchema.parse(event)
			)
			if (!window || window.isDestroyed()) return
			if ('downloadedBytes' in event && event.totalBytes > 0) {
				window.setProgressBar(Math.min(1, event.downloadedBytes / event.totalBytes))
			} else if (
				event.phase === 'manifest' ||
				(event.phase === 'finalizing' && event.current === 1)
			) {
				window.setProgressBar(2)
			}
		})
	} finally {
		if (window && !window.isDestroyed()) window.setProgressBar(-1)
	}
}

async function pickOpenPath(
	sender: WebContents,
	options: OpenDialogOptions
): Promise<string | undefined> {
	const parentWindow = BrowserWindow.fromWebContents(sender)
	const result = parentWindow
		? await dialog.showOpenDialog(parentWindow, options)
		: await dialog.showOpenDialog(options)
	return result.canceled ? undefined : result.filePaths[0]
}

async function pickSavePath(
	sender: WebContents,
	options: SaveDialogOptions
): Promise<string | undefined> {
	const parentWindow = BrowserWindow.fromWebContents(sender)
	const result = parentWindow
		? await dialog.showSaveDialog(parentWindow, options)
		: await dialog.showSaveDialog(options)
	return result.canceled ? undefined : result.filePath
}

function createWindow(): void {
	const mainWindow = new BrowserWindow({
		width: 1580,
		height: 820,
		minWidth: 980,
		minHeight: 620,
		show: false,
		autoHideMenuBar: true,
		titleBarStyle: 'hidden',
		titleBarOverlay: { color: '#00000000', symbolColor: '#f4f2ee', height: 32 },
		webPreferences: {
			preload: getPreloadPath(app.getAppPath()),
			sandbox: false,
			contextIsolation: true,
			nodeIntegration: false
		}
	})

	mainWindow.removeMenu()
	mainWindow.on('close', (event) => {
		if (!reborn.busy) return
		event.preventDefault()
		if (
			dialog.showMessageBoxSync(mainWindow, {
				type: 'question',
				title: 'Sirus Reborn',
				message:
					'Остановить операцию Reborn и закрыть лаунчер? Загрузку можно продолжить в той же папке.',
				buttons: ['Продолжить работу', 'Остановить и закрыть'],
				cancelId: 0,
				defaultId: 0
			}) === 1
		) {
			reborn.cancel()
			const waiting = setInterval(() => {
				if (reborn.busy && !mainWindow.isDestroyed()) return
				clearInterval(waiting)
				if (!mainWindow.isDestroyed()) mainWindow.close()
			}, 100)
		}
	})

	mainWindow.on('ready-to-show', () => {
		mainWindow.show()
	})

	mainWindow.webContents.setWindowOpenHandler(({ url }) => {
		if (isAllowedExternalUrl(url)) void shell.openExternal(url)
		return { action: 'deny' }
	})

	mainWindow.webContents.on('will-navigate', (event) => {
		if (event.url !== mainWindow.webContents.getURL()) event.preventDefault()
	})

	if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
		void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
	} else {
		void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
	}
}

function registerIpcHandlers(): void {
	registerIpcHandler(ipcChannels.app.getInfo, voidInputSchema, appInfoSchema, () => ({
		name: app.getName(),
		version: app.getVersion()
	}))

	registerIpcHandler(
		ipcChannels.app.setTheme,
		launcherThemeSchema,
		voidOutputSchema,
		(theme, event) => {
			BrowserWindow.fromWebContents(event.sender)?.setIcon(
				theme === 'innk' ? innkIcon : akatsukiIcon
			)
		}
	)

	registerIpcHandler(
		ipcChannels.app.checkUpdate,
		voidInputSchema,
		appUpdateCheckSchema,
		async () => appUpdateService.check()
	)

	registerIpcHandler(
		ipcChannels.app.installUpdate,
		voidInputSchema,
		appUpdateInstallResultSchema,
		async () => {
			const result = await appUpdateService.install()
			setTimeout(() => app.quit(), 250)
			return result
		}
	)

	registerIpcHandler(
		ipcChannels.github.getTokenStatus,
		voidInputSchema,
		githubTokenStatusSchema,
		async () => ({
			configured: await secretStore.has('github-token')
		})
	)

	registerIpcHandler(
		ipcChannels.github.saveToken,
		githubTokenInputSchema,
		githubTokenStatusSchema,
		async (input) => {
			await secretStore.set('github-token', input.token)
			return { configured: true }
		}
	)

	registerIpcHandler(
		ipcChannels.github.clearToken,
		voidInputSchema,
		githubTokenStatusSchema,
		async () => {
			await secretStore.delete('github-token')
			return { configured: false }
		}
	)

	registerIpcHandler(
		ipcChannels.github.testConnection,
		voidInputSchema,
		githubConnectionCheckSchema,
		sirusNetwork.testConnection
	)

	registerIpcHandler(
		ipcChannels.accounts.signIn,
		signInInputSchema,
		signInResultSchema,
		(input) => accountService.signIn(input)
	)
	registerIpcHandler(
		ipcChannels.accounts.favorite,
		favoriteSchema,
		accountListResultSchema,
		(input) => accountService.favorite(input)
	)
	registerIpcHandler(
		ipcChannels.accounts.refresh,
		selectAccountInputSchema,
		accountListResultSchema,
		(input) => accountService.refresh(input)
	)
	registerIpcHandler(
		ipcChannels.accounts.plan,
		launchPlanSchema,
		accountListResultSchema,
		(input) => accountService.plan(input)
	)

	registerIpcHandler(
		ipcChannels.accounts.list,
		voidInputSchema,
		accountListResultSchema,
		async () => accountService.list()
	)

	registerIpcHandler(
		ipcChannels.accounts.add,
		addAccountInputSchema,
		accountListResultSchema,
		async (input) => accountService.add(input)
	)

	registerIpcHandler(
		ipcChannels.accounts.select,
		selectAccountInputSchema,
		accountListResultSchema,
		async (input) => accountService.select(input)
	)

	registerIpcHandler(
		ipcChannels.accounts.delete,
		deleteAccountInputSchema,
		accountListResultSchema,
		async (input) => accountService.delete(input)
	)

	registerIpcHandler(
		ipcChannels.settings.get,
		voidInputSchema,
		launcherSettingsSchema,
		async () => settingsStore.get()
	)

	registerIpcHandler(
		ipcChannels.settings.save,
		launcherSettingsPatchSchema,
		launcherSettingsSchema,
		async ({ addonStorePath, ...patch }) => {
			if (patch.wowPath) {
				const settings = await settingsStore.get()
				const existing = findWowClientByPath(settings, patch.wowPath)
				requireWowPath(
					patch.wowPath,
					existing ? existing.flavor : getActiveWowFlavor(settings)
				)
			}
			if (addonStorePath !== undefined)
				await settingsService.setAddonStorePath(addonStorePath)
			return settingsStore.save(patch)
		}
	)

	registerIpcHandler(
		ipcChannels.settings.selectWowPath,
		voidInputSchema,
		launcherSettingsSchema,
		async (_input, event) => {
			const settings = await settingsStore.get()
			const wowPath = await pickOpenPath(event.sender, {
				title: 'Выбрать папку World of Warcraft Sirus',
				defaultPath: settings.wowPath || undefined,
				properties: ['openDirectory']
			})

			if (!wowPath) return settingsStore.get()
			const existing = findWowClientByPath(settings, wowPath)
			requireWowPath(wowPath, existing ? existing.flavor : getActiveWowFlavor(settings))
			return settingsStore.save({ wowPath })
		}
	)

	registerIpcHandler(
		ipcChannels.settings.selectWtfBackupPath,
		voidInputSchema,
		launcherSettingsSchema,
		async (_input, event) => {
			const settings = await settingsStore.get()
			const wtfBackupPath = await pickOpenPath(event.sender, {
				title: 'Выбрать папку для бекапов WTF',
				defaultPath:
					settings.wtfBackupPath || resolveWtfBackupsDir(settings.wowPath) || undefined,
				properties: ['openDirectory', 'createDirectory']
			})

			if (!wtfBackupPath) return settingsStore.get()
			return settingsStore.save({ wtfBackupPath })
		}
	)

	registerIpcHandler(
		ipcChannels.settings.addClient,
		wowFlavorSchema.optional(),
		launcherSettingsSchema,
		async (flavor, event) => {
			const settings = await settingsStore.get()
			const wowPath = await pickOpenPath(event.sender, {
				title: 'Добавить клиент World of Warcraft Sirus',
				defaultPath: settings.wowPath ? dirname(settings.wowPath) : undefined,
				properties: ['openDirectory']
			})

			if (!wowPath) return settingsStore.get()
			return settingsService.addClient(wowPath, flavor)
		}
	)

	registerIpcHandler(
		ipcChannels.settings.updateClient,
		updateWowClientInputSchema,
		launcherSettingsSchema,
		async (input) => settingsService.updateClient(input)
	)

	registerIpcHandler(
		ipcChannels.settings.removeClient,
		wowClientIdInputSchema,
		launcherSettingsSchema,
		async (input) =>
			settingsStore.update((settings) => removeWowClient(settings, input.clientId))
	)

	registerIpcHandler(
		ipcChannels.settings.selectClient,
		wowClientIdInputSchema,
		launcherSettingsSchema,
		async (input) =>
			settingsStore.update((settings) => selectWowClient(settings, input.clientId))
	)

	registerIpcHandler(
		ipcChannels.settings.selectAddonStorePath,
		voidInputSchema,
		launcherSettingsSchema,
		async (_input, event) => {
			const settings = await settingsStore.get()
			const storePath = await pickOpenPath(event.sender, {
				title: 'Выбрать папку хранения аддонов',
				defaultPath: settings.addonStorePath || undefined,
				properties: ['openDirectory', 'createDirectory']
			})

			if (!storePath) return settingsStore.get()
			return settingsService.setAddonStorePath(storePath)
		}
	)

	registerIpcHandler(
		ipcChannels.settings.addAddonSourcePath,
		voidInputSchema,
		launcherSettingsSchema,
		async (_input, event) => {
			const sourcePath = await pickOpenPath(event.sender, {
				title: 'Добавить папку с локальными аддонами',
				properties: ['openDirectory']
			})

			if (!sourcePath) return settingsStore.get()
			return settingsStore.update((settings) => addAddonSourcePath(settings, sourcePath))
		}
	)

	registerIpcHandler(
		ipcChannels.settings.removeAddonSourcePath,
		addonSourcePathInputSchema,
		launcherSettingsSchema,
		async (input) =>
			settingsStore.update((settings) => removeAddonSourcePath(settings, input.path))
	)

	registerIpcHandler(ipcChannels.backup.listWtf, voidInputSchema, wtfBackupListSchema, async () =>
		wtfBackupService.list()
	)

	registerIpcHandler(
		ipcChannels.backup.createWtf,
		voidInputSchema,
		createWtfBackupResultSchema,
		async () => wtfBackupService.create()
	)

	registerIpcHandler(
		ipcChannels.backup.restoreWtf,
		wtfBackupActionInputSchema,
		restoreWtfBackupResultSchema,
		async (input) => wtfBackupService.restore(input)
	)

	registerIpcHandler(
		ipcChannels.backup.deleteWtf,
		wtfBackupActionInputSchema,
		deleteWtfBackupResultSchema,
		async (input) => wtfBackupService.delete(input)
	)

	registerIpcHandler(
		ipcChannels.backup.openWtfFolder,
		voidInputSchema,
		voidOutputSchema,
		async () => {
			await wtfBackupService.list()
			const openError = await shell.openPath(await wtfBackupService.getBackupsDir())
			if (openError) throw new Error(openError)
			return undefined
		}
	)

	registerIpcHandler(
		ipcChannels.fpsPatch.getStatus,
		voidInputSchema,
		fpsPatchStatusSchema,
		async () => fpsPatchService.getStatus()
	)

	registerIpcHandler(
		ipcChannels.fpsPatch.install,
		voidInputSchema,
		fpsPatchInstallResultSchema,
		async () => fpsPatchService.install()
	)

	registerIpcHandler(
		ipcChannels.fpsPatch.delete,
		voidInputSchema,
		fpsPatchDeleteResultSchema,
		async () => fpsPatchService.delete()
	)

	registerIpcHandler(
		ipcChannels.reborn.chooseFolder,
		voidInputSchema,
		rebornFolderSchema,
		async (_, event) => {
			const path = await pickOpenPath(event.sender, {
				title: 'Папка для установки или проверки Sirus Reborn',
				properties: ['openDirectory', 'createDirectory']
			})
			return path ? reborn.chooseFolder(path) : null
		}
	)
	registerIpcHandler(
		ipcChannels.reborn.chooseTools,
		voidInputSchema,
		rebornFolderSchema,
		async (_, event) => {
			const path = await pickOpenPath(event.sender, {
				title: 'Папка официального Sirus Launcher',
				properties: ['openDirectory']
			})
			return path ? reborn.chooseTools(path) : null
		}
	)
	registerIpcHandler(
		ipcChannels.reborn.run,
		rebornInputSchema,
		rebornResultSchema,
		(input, event) =>
			reborn.run(input, (progress) =>
				sendProgress(
					ipcChannels.progress.reborn,
					event.sender,
					rebornProgressSchema.parse(progress)
				)
			)
	)
	registerIpcHandler(ipcChannels.reborn.cancel, voidInputSchema, voidOutputSchema, async () => {
		reborn.cancel()
		return undefined
	})

	registerIpcHandler(
		ipcChannels.client.list,
		clientPatchSourceInputSchema,
		clientPatchManifestResultSchema,
		async (input) => clientPatchService.list(input)
	)

	registerIpcHandler(
		ipcChannels.client.check,
		clientPatchSourceInputSchema,
		clientCheckResultSchema,
		async (input, event) =>
			clientPatchService.check(input, (progress) =>
				sendProgress(ipcChannels.progress.clientCheck, event.sender, progress)
			)
	)

	registerIpcHandler(
		ipcChannels.client.cancelCheck,
		voidInputSchema,
		voidOutputSchema,
		async () => clientPatchService.cancelCheck()
	)

	registerIpcHandler(
		ipcChannels.client.cancelUpdate,
		voidInputSchema,
		voidOutputSchema,
		async () => clientPatchService.cancelUpdate()
	)

	registerIpcHandler(
		ipcChannels.client.clearCheckCache,
		voidInputSchema,
		voidOutputSchema,
		async () => clientPatchService.clearCheckCache()
	)

	registerIpcHandler(
		ipcChannels.client.downloadFile,
		clientPatchFileInputSchema,
		clientPatchDownloadResultSchema,
		async (input, event) =>
			withClientProgress(event.sender, (emit) => clientPatchService.downloadFile(input, emit))
	)

	registerIpcHandler(
		ipcChannels.client.downloadMissing,
		clientPatchSourceInputSchema,
		clientPatchDownloadAllResultSchema,
		async (input, event) =>
			withClientProgress(event.sender, (emit) =>
				clientPatchService.downloadMissing(input, emit)
			)
	)

	registerIpcHandler(
		ipcChannels.client.listPatchTypes,
		voidInputSchema,
		clientPatchTypesResultSchema,
		async () => clientPatchService.listPatchTypes()
	)

	registerIpcHandler(
		ipcChannels.client.detectPatchType,
		wowClientIdInputSchema,
		launcherSettingsSchema,
		async (input) => clientPatchService.detectPatchType(input)
	)

	registerIpcHandler(ipcChannels.addons.info, addonActionInputSchema, addonInfoSchema, (input) =>
		addonService.info(input)
	)
	registerIpcHandler(
		ipcChannels.addons.compatibility,
		voidInputSchema,
		addonCompatibilitySchema,
		() => addonService.compatibility()
	)
	registerIpcHandler(ipcChannels.addons.list, voidInputSchema, addonsListResultSchema, async () =>
		addonService.list()
	)

	registerIpcHandler(
		ipcChannels.addons.check,
		voidInputSchema,
		addonsListResultSchema,
		async () => addonService.check()
	)

	registerIpcHandler(
		ipcChannels.addons.install,
		addonInstallInputSchema,
		addonInstallResultSchema,
		async (input, event) =>
			addonService.install(input, (progress) =>
				sendProgress(ipcChannels.progress.addons, event.sender, progress)
			)
	)

	registerIpcHandler(
		ipcChannels.addons.delete,
		addonActionInputSchema,
		addonDeleteResultSchema,
		async (input) => addonService.delete(input)
	)

	registerIpcHandler(
		ipcChannels.addons.updateAll,
		voidInputSchema,
		addonsUpdateAllResultSchema,
		async (_input, event) =>
			addonService.updateAll((progress) =>
				sendProgress(ipcChannels.progress.addons, event.sender, progress)
			)
	)

	registerIpcHandler(
		ipcChannels.addons.addCustom,
		addCustomAddonInputSchema,
		addonsListResultSchema,
		async (input) => addonService.addCustom(input)
	)

	registerIpcHandler(
		ipcChannels.addons.exportCustom,
		voidInputSchema,
		customAddonsTransferResultSchema,
		async (_input, event) => {
			const filePath = await pickSavePath(event.sender, {
				title: 'Экспорт пользовательских аддонов',
				defaultPath: 'awesome-sirus-custom-addons.json',
				filters: [{ name: 'JSON', extensions: ['json'] }]
			})
			if (!filePath) return undefined

			return addonService.exportCustom(filePath)
		}
	)

	registerIpcHandler(
		ipcChannels.addons.importCustom,
		voidInputSchema,
		customAddonsTransferResultSchema,
		async (_input, event) => {
			const filePath = await pickOpenPath(event.sender, {
				title: 'Импорт пользовательских аддонов',
				properties: ['openFile'],
				filters: [{ name: 'JSON', extensions: ['json'] }]
			})
			if (!filePath) return undefined

			return addonService.importCustom(filePath)
		}
	)

	registerIpcHandler(
		ipcChannels.addons.setClients,
		addonSetClientsInputSchema,
		addonSetClientsResultSchema,
		async (input) => addonService.setClients(input)
	)

	registerIpcHandler(ipcChannels.mining.getState, voidInputSchema, miningStateSchema, async () =>
		miningService.getState()
	)

	registerIpcHandler(
		ipcChannels.mining.saveConfig,
		miningConfigInputSchema,
		miningStateSchema,
		async (input) => miningService.saveConfig(input)
	)

	registerIpcHandler(
		ipcChannels.mining.selectMinerPath,
		voidInputSchema,
		miningStateSchema,
		async (_input, event) => {
			const { config } = await miningService.getState()
			const minerPath = await pickOpenPath(event.sender, {
				title: 'Выбрать exe-файл майнера',
				defaultPath: config.minerPath || undefined,
				properties: ['openFile'],
				filters: [{ name: 'Executable', extensions: ['exe'] }]
			})

			if (!minerPath) return miningService.getState()
			return miningService.selectMinerPath(minerPathInputSchema.parse(minerPath))
		}
	)

	registerIpcHandler(ipcChannels.mining.start, voidInputSchema, miningStateSchema, async () =>
		miningService.start()
	)

	registerIpcHandler(ipcChannels.mining.stop, voidInputSchema, miningStateSchema, async () =>
		miningService.stop()
	)

	registerIpcHandler(
		ipcChannels.mining.resetStats,
		voidInputSchema,
		miningStateSchema,
		async () => miningService.resetStats()
	)

	registerIpcHandler(
		ipcChannels.wow.validatePath,
		wowPathInputSchema,
		wowPathValidationSchema,
		async (wowPath) => {
			const client = findWowClientByPath(await settingsStore.get(), wowPath)
			return validateWowPath(wowPath, client?.flavor)
		}
	)

	registerIpcHandler(
		ipcChannels.wow.previewAccountConfig,
		accountConfigInputSchema,
		accountConfigPreviewSchema,
		async (input) =>
			updateAccountConfigText(input.configText, {
				login: input.login,
				password: input.password
			})
	)

	registerIpcHandler(
		ipcChannels.wow.launchGame,
		gameLaunchInputSchema,
		gameLaunchResultSchema,
		async (input) => reborn.withLaunch(() => gameLaunchService.launch(input))
	)
}

if (!app.requestSingleInstanceLock()) {
	console.log(
		'[app] лаунчер уже запущен, второй экземпляр закрыт. Для параллельного запуска укажите отдельную папку данных: --user-data-dir=<путь>'
	)
	app.quit()
} else {
	app.on('second-instance', () => {
		const window = BrowserWindow.getAllWindows()[0]
		if (!window) return
		if (window.isMinimized()) window.restore()
		window.focus()
	})

	app.whenReady().then(() => {
		registerIpcHandlers()
		void settingsStore
			.get()
			.then((settings) => {
				if (getActiveWowFlavor(settings) === '335') return sirusAddons.get()
			})
			.catch((error) => console.warn('[addons] не удалось загрузить каталог Sirus', error))
		createWindow()
		void sirusLauncherVersionService.refresh().catch((error) => {
			console.warn(
				'[sirus] не удалось обновить версию лаунчера при старте:',
				error instanceof Error ? error.message : String(error)
			)
		})
		void clientRegistrationService.ensureRegistered().catch((error) => {
			console.warn(
				'[client] регистрация устройства при старте не выполнена:',
				error instanceof Error ? error.message : String(error)
			)
		})

		app.on('activate', () => {
			if (BrowserWindow.getAllWindows().length === 0) createWindow()
		})
	})

	app.on('before-quit', () => {
		clientRegistrationService.stopHandshakePolling()
		void miningService.stop()
	})

	app.on('window-all-closed', () => {
		void miningService.stop()
		if (process.platform !== 'darwin') app.quit()
	})
}
