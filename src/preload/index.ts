import { contextBridge, ipcRenderer } from 'electron'
import type {
	AccountConfigInput,
	AddCustomAddonInput,
	AddAccountInput,
	AddonActionInput,
	AddonInstallInput,
	AddonSetClientsInput,
	AddonSourcePathInput,
	ClientPatchFileInput,
	ClientPatchSourceInput,
	DeleteAccountInput,
	GitHubTokenInput,
	LauncherApi,
	LauncherSettingsPatch,
	LauncherTheme,
	MiningConfigInput,
	SelectAccountInput,
	UpdateWowClientInput,
	WowClientIdInput,
	WtfBackupActionInput
} from '@shared/contracts'
import { ipcChannels } from '@shared/contracts'

const api: LauncherApi = {
	app: {
		getInfo: () => ipcRenderer.invoke(ipcChannels.app.getInfo),
		checkUpdate: () => ipcRenderer.invoke(ipcChannels.app.checkUpdate),
		installUpdate: () => ipcRenderer.invoke(ipcChannels.app.installUpdate),
		setTheme: (theme: LauncherTheme) => ipcRenderer.invoke(ipcChannels.app.setTheme, theme)
	},
	github: {
		getTokenStatus: () => ipcRenderer.invoke(ipcChannels.github.getTokenStatus),
		saveToken: (input: GitHubTokenInput) =>
			ipcRenderer.invoke(ipcChannels.github.saveToken, input),
		clearToken: () => ipcRenderer.invoke(ipcChannels.github.clearToken),
		testConnection: () => ipcRenderer.invoke(ipcChannels.github.testConnection)
	},
	settings: {
		get: () => ipcRenderer.invoke(ipcChannels.settings.get),
		save: (patch: LauncherSettingsPatch) =>
			ipcRenderer.invoke(ipcChannels.settings.save, patch),
		selectWowPath: () => ipcRenderer.invoke(ipcChannels.settings.selectWowPath),
		selectWtfBackupPath: () => ipcRenderer.invoke(ipcChannels.settings.selectWtfBackupPath),
		addClient: (flavor) => ipcRenderer.invoke(ipcChannels.settings.addClient, flavor),
		updateClient: (input: UpdateWowClientInput) =>
			ipcRenderer.invoke(ipcChannels.settings.updateClient, input),
		removeClient: (input: WowClientIdInput) =>
			ipcRenderer.invoke(ipcChannels.settings.removeClient, input),
		selectClient: (input: WowClientIdInput) =>
			ipcRenderer.invoke(ipcChannels.settings.selectClient, input),
		selectAddonStorePath: () => ipcRenderer.invoke(ipcChannels.settings.selectAddonStorePath),
		addAddonSourcePath: () => ipcRenderer.invoke(ipcChannels.settings.addAddonSourcePath),
		removeAddonSourcePath: (input: AddonSourcePathInput) =>
			ipcRenderer.invoke(ipcChannels.settings.removeAddonSourcePath, input)
	},
	backup: {
		listWtf: () => ipcRenderer.invoke(ipcChannels.backup.listWtf),
		createWtf: () => ipcRenderer.invoke(ipcChannels.backup.createWtf),
		restoreWtf: (input: WtfBackupActionInput) =>
			ipcRenderer.invoke(ipcChannels.backup.restoreWtf, input),
		deleteWtf: (input: WtfBackupActionInput) =>
			ipcRenderer.invoke(ipcChannels.backup.deleteWtf, input),
		openWtfFolder: () => ipcRenderer.invoke(ipcChannels.backup.openWtfFolder)
	},
	accounts: {
		list: () => ipcRenderer.invoke(ipcChannels.accounts.list),
		signIn: (input) => ipcRenderer.invoke(ipcChannels.accounts.signIn, input),
		refresh: (input) => ipcRenderer.invoke(ipcChannels.accounts.refresh, input),
		favorite: (input) => ipcRenderer.invoke(ipcChannels.accounts.favorite, input),
		plan: (input) => ipcRenderer.invoke(ipcChannels.accounts.plan, input),
		add: (input: AddAccountInput) => ipcRenderer.invoke(ipcChannels.accounts.add, input),
		select: (input: SelectAccountInput) =>
			ipcRenderer.invoke(ipcChannels.accounts.select, input),
		delete: (input: DeleteAccountInput) =>
			ipcRenderer.invoke(ipcChannels.accounts.delete, input)
	},
	fpsPatch: {
		getStatus: () => ipcRenderer.invoke(ipcChannels.fpsPatch.getStatus),
		install: () => ipcRenderer.invoke(ipcChannels.fpsPatch.install),
		delete: () => ipcRenderer.invoke(ipcChannels.fpsPatch.delete)
	},
	reborn: {
		chooseFolder: () => ipcRenderer.invoke(ipcChannels.reborn.chooseFolder),
		chooseTools: () => ipcRenderer.invoke(ipcChannels.reborn.chooseTools),
		run: (input) => ipcRenderer.invoke(ipcChannels.reborn.run, input),
		cancel: () => ipcRenderer.invoke(ipcChannels.reborn.cancel),
		onProgress(listener) {
			const wrapped = (_event: unknown, progress: Parameters<typeof listener>[0]) =>
				listener(progress)
			ipcRenderer.on(ipcChannels.progress.reborn, wrapped)
			return () => ipcRenderer.removeListener(ipcChannels.progress.reborn, wrapped)
		}
	},
	client: {
		list: (input?: ClientPatchSourceInput) =>
			ipcRenderer.invoke(ipcChannels.client.list, input),
		check: (input?: ClientPatchSourceInput) =>
			ipcRenderer.invoke(ipcChannels.client.check, input),
		onCheckProgress: (listener) => {
			const wrapped = (_event: unknown, progress: unknown) => {
				listener(progress as Parameters<typeof listener>[0])
			}
			ipcRenderer.on(ipcChannels.progress.clientCheck, wrapped)
			return () => ipcRenderer.removeListener(ipcChannels.progress.clientCheck, wrapped)
		},
		cancelCheck: () => ipcRenderer.invoke(ipcChannels.client.cancelCheck),
		cancelUpdate: () => ipcRenderer.invoke(ipcChannels.client.cancelUpdate),
		onUpdateProgress: (listener) => {
			const wrapped = (_event: unknown, progress: Parameters<typeof listener>[0]) =>
				listener(progress)
			ipcRenderer.on(ipcChannels.progress.clientUpdate, wrapped)
			return () => ipcRenderer.removeListener(ipcChannels.progress.clientUpdate, wrapped)
		},
		clearCheckCache: () => ipcRenderer.invoke(ipcChannels.client.clearCheckCache),
		downloadFile: (input: ClientPatchFileInput) =>
			ipcRenderer.invoke(ipcChannels.client.downloadFile, input),
		downloadMissing: (input?: ClientPatchSourceInput) =>
			ipcRenderer.invoke(ipcChannels.client.downloadMissing, input),
		listPatchTypes: () => ipcRenderer.invoke(ipcChannels.client.listPatchTypes),
		detectPatchType: (input: WowClientIdInput) =>
			ipcRenderer.invoke(ipcChannels.client.detectPatchType, input)
	},
	addons: {
		list: () => ipcRenderer.invoke(ipcChannels.addons.list),
		info: (input: AddonActionInput) => ipcRenderer.invoke(ipcChannels.addons.info, input),
		compatibility: () => ipcRenderer.invoke(ipcChannels.addons.compatibility),
		check: () => ipcRenderer.invoke(ipcChannels.addons.check),
		onProgress: (listener) => {
			const wrapped = (_event: unknown, progress: unknown) => {
				listener(progress as Parameters<typeof listener>[0])
			}
			ipcRenderer.on(ipcChannels.progress.addons, wrapped)
			return () => ipcRenderer.removeListener(ipcChannels.progress.addons, wrapped)
		},
		install: (input: AddonInstallInput) =>
			ipcRenderer.invoke(ipcChannels.addons.install, input),
		delete: (input: AddonActionInput) => ipcRenderer.invoke(ipcChannels.addons.delete, input),
		updateAll: () => ipcRenderer.invoke(ipcChannels.addons.updateAll),
		addCustom: (input: AddCustomAddonInput) =>
			ipcRenderer.invoke(ipcChannels.addons.addCustom, input),
		exportCustom: () => ipcRenderer.invoke(ipcChannels.addons.exportCustom),
		importCustom: () => ipcRenderer.invoke(ipcChannels.addons.importCustom),
		setClients: (input: AddonSetClientsInput) =>
			ipcRenderer.invoke(ipcChannels.addons.setClients, input)
	},
	mining: {
		getState: () => ipcRenderer.invoke(ipcChannels.mining.getState),
		saveConfig: (input: MiningConfigInput) =>
			ipcRenderer.invoke(ipcChannels.mining.saveConfig, input),
		selectMinerPath: () => ipcRenderer.invoke(ipcChannels.mining.selectMinerPath),
		start: () => ipcRenderer.invoke(ipcChannels.mining.start),
		stop: () => ipcRenderer.invoke(ipcChannels.mining.stop),
		resetStats: () => ipcRenderer.invoke(ipcChannels.mining.resetStats)
	},
	wow: {
		validatePath: (wowPath: string) =>
			ipcRenderer.invoke(ipcChannels.wow.validatePath, wowPath),
		previewAccountConfig: (input: AccountConfigInput) =>
			ipcRenderer.invoke(ipcChannels.wow.previewAccountConfig, input),
		launchGame: (input) => ipcRenderer.invoke(ipcChannels.wow.launchGame, input)
	}
}

contextBridge.exposeInMainWorld('launcher', api)
