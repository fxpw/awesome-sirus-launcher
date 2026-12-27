export const launcherReleasesUrl = 'https://github.com/fxpw/awesome-sirus-launcher/releases'

export const launcherThemes = ['akatsuki', 'innk'] as const
export type LauncherTheme = (typeof launcherThemes)[number]

export const ipcChannels = {
	app: {
		getInfo: 'app:get-info',
		checkUpdate: 'app:check-update',
		installUpdate: 'app:install-update',
		setTheme: 'app:set-theme'
	},
	github: {
		getTokenStatus: 'github:get-token-status',
		saveToken: 'github:save-token',
		clearToken: 'github:clear-token',
		testConnection: 'github:test-connection'
	},
	settings: {
		get: 'settings:get',
		save: 'settings:save',
		selectWowPath: 'settings:select-wow-path',
		selectWtfBackupPath: 'settings:select-wtf-backup-path',
		addClient: 'settings:add-client',
		updateClient: 'settings:update-client',
		removeClient: 'settings:remove-client',
		selectClient: 'settings:select-client',
		selectAddonStorePath: 'settings:select-addon-store-path',
		addAddonSourcePath: 'settings:add-addon-source-path',
		removeAddonSourcePath: 'settings:remove-addon-source-path'
	},
	backup: {
		listWtf: 'backup:list-wtf',
		createWtf: 'backup:create-wtf',
		restoreWtf: 'backup:restore-wtf',
		deleteWtf: 'backup:delete-wtf',
		openWtfFolder: 'backup:open-wtf-folder'
	},
	accounts: {
		list: 'accounts:list',
		signIn: 'accounts:sign-in',
		refresh: 'accounts:refresh',
		favorite: 'accounts:favorite',
		plan: 'accounts:plan',
		add: 'accounts:add',
		select: 'accounts:select',
		delete: 'accounts:delete'
	},
	fpsPatch: {
		getStatus: 'fps-patch:get-status',
		install: 'fps-patch:install',
		delete: 'fps-patch:delete'
	},
	reborn: {
		chooseFolder: 'reborn:choose-folder',
		chooseTools: 'reborn:choose-tools',
		run: 'reborn:run',
		cancel: 'reborn:cancel'
	},
	client: {
		list: 'client:list',
		check: 'client:check',
		cancelCheck: 'client:cancel-check',
		cancelUpdate: 'client:cancel-update',
		clearCheckCache: 'client:clear-check-cache',
		downloadFile: 'client:download-file',
		downloadMissing: 'client:download-missing',
		listPatchTypes: 'client:list-patch-types',
		detectPatchType: 'client:detect-patch-type'
	},
	addons: {
		list: 'addons:list',
		info: 'addons:info',
		compatibility: 'addons:compatibility',
		check: 'addons:check',
		install: 'addons:install',
		delete: 'addons:delete',
		updateAll: 'addons:update-all',
		addCustom: 'addons:add-custom',
		exportCustom: 'addons:export-custom',
		importCustom: 'addons:import-custom',
		setClients: 'addons:set-clients'
	},
	progress: {
		reborn: 'progress:reborn',
		clientCheck: 'progress:client-check',
		clientUpdate: 'progress:client-update',
		addons: 'progress:addons'
	},
	mining: {
		getState: 'mining:get-state',
		saveConfig: 'mining:save-config',
		selectMinerPath: 'mining:select-miner-path',
		start: 'mining:start',
		stop: 'mining:stop',
		resetStats: 'mining:reset-stats'
	},
	wow: {
		validatePath: 'wow:validate-path',
		previewAccountConfig: 'wow:preview-account-config',
		launchGame: 'wow:launch-game'
	}
} as const

export const clientPatchSourceUrls = [
	'https://s-patches.pro/api/client/patches',
	'https://s-patches.ru/api/client/patches',
	'https://sirus.world/api/client/patches'
] as const

export const clientPatchListSourceUrls = [
	'https://s-patches.pro/api/client/list',
	'https://s-patches.ru/api/client/list',
	'https://sirus.world/api/client/list'
] as const

export const defaultClientPatchListType = 'LIVE'

export interface RebornInput {
	folder: string
	action: 'check' | 'update'
}

export interface RebornProgress {
	phase: 'checking' | 'downloading' | 'verifying' | 'binaries' | 'casc' | 'installing'
	file: string
	done: number
	total: number
}

export interface RebornResult {
	folder: string
	sequence: number | null
	needed: string[]
	updated: string[]
	settings?: LauncherSettings
	cancelled: boolean
	needsTools: boolean
	partialCheck?: boolean
}

export interface AppInfo {
	name: string
	version: string
}

export interface GitHubTokenStatus {
	configured: boolean
}

export interface GitHubRateLimit {
	limit?: number
	remaining?: number
	resetAt?: string
}

export interface GitHubTokenInput {
	token: string
}

export interface GitHubConnectionCheck {
	connected: true
	usingProxy: boolean
	checkedAt: string
}

export type WowFlavor = '335' | 'reborn'

export interface WowClient {
	id: string
	name: string
	path: string
	flavor?: WowFlavor
	patchListType: string
}

export interface LauncherSettings {
	wowPath: string
	clients: WowClient[]
	activeClientId: string
	wtfBackupPath: string
	closeOnLaunch: boolean
	checkClientBeforeLaunch: boolean
	autoUpdateAddons: boolean
	allowPrereleaseUpdates: boolean
	githubProxyEnabled: boolean
	githubProxyUrl: string
	addonLinksEnabled: boolean
	addonStorePath: string
	addonSourcePaths: string[]
}

export type LauncherSettingsPatch = Partial<
	Omit<LauncherSettings, 'clients' | 'activeClientId' | 'addonSourcePaths'>
>

export interface WowClientIdInput {
	clientId: string
}

export interface UpdateWowClientInput {
	clientId: string
	name?: string
	flavor?: WowFlavor
	patchListType?: string
}

export interface AddonSourcePathInput {
	path: string
}

export interface ClientPatchListType {
	type: string
	name: string
	releaseAt?: string
}

export interface ClientPatchTypesResult {
	loadedAt: string
	sourceUrl?: string
	types: ClientPatchListType[]
}

export interface WowPathValidation {
	wowPath: string
	valid: boolean
	executablePath: string
	dataPath: string
	localeDataPath: string
	interfacePath: string
	addonsPath: string
	wtfPath: string
	configWtfPath: string
	missing: string[]
}

export interface AccountConfigInput {
	configText: string
	login: string
	password: string
}

export interface AccountConfigPreview {
	changed: boolean
	text: string
	touchedKeys: string[]
}

export interface SirusCharacter {
	id: string
	name: string
	realmId: number
	realm: string
	level: number
	classId: number
}

export interface LaunchTarget {
	accountId: string
	characterId?: string
}

export interface LaunchPlan {
	clientId: string
	targets: LaunchTarget[]
}

export interface SirusSignIn extends AccountCredentials {
	code?: string
	accountId?: string
}

export interface CharacterFavorite {
	accountId: string
	characterId: string
}

export type SignInResult =
	{ kind: 'code' | 'invalidCode' } | { kind: 'signedIn'; list: AccountListResult }

export interface AccountSummary {
	sirus?: {
		characters: SirusCharacter[]
		favorites: string[]
		expired: boolean
	}
	id: string
	login: string
}

export interface AccountListResult {
	accounts: AccountSummary[]
	selectedAccountId?: string
	plans?: LaunchPlan[]
	sirusAvailable?: boolean
}

export interface AddAccountInput extends AccountCredentials {
	clientId?: string
}

interface AccountCredentials {
	login: string
	password: string
}

export interface SelectAccountInput {
	accountId: string
}

export interface DeleteAccountInput {
	accountId: string
}

export interface ReleaseAsset {
	name: string
	downloadUrl: string
	size?: number
}

export interface AppRelease {
	version: string
	url: string
	notes?: string
	prerelease: boolean
	assets: ReleaseAsset[]
}

export interface AppUpdateCheck {
	currentVersion: string
	latest?: AppRelease
	updateAvailable: boolean
}

export interface AppUpdateInstallResult {
	installedAt: string
	version: string
	asset: ReleaseAsset
	downloadedPath: string
}

export interface WtfBackupSummary {
	id: string
	fileName: string
	archivePath: string
	size: number
	createdAt: string
}

export interface CreateWtfBackupResult {
	backup: WtfBackupSummary
}

export interface WtfBackupActionInput {
	id: string
}

export interface RestoreWtfBackupResult {
	restored: WtfBackupSummary
	safetyBackup: WtfBackupSummary
}

export interface DeleteWtfBackupResult {
	deletedId: string
}

export type FpsPatchFreshness = 'missing' | 'latest' | 'outdated' | 'unknown'

export interface FpsPatchStatus {
	installed: boolean
	patchPath: string
	size?: number
	updatedAt?: string
	freshness: FpsPatchFreshness
	localHash?: string
	remoteBuild?: number
	remoteHash?: string
	remoteSize?: number
	remoteUpdatedAt?: string
	remoteSourceUrl?: string
	checkError?: string
	sourceUrls: string[]
}

export interface FpsPatchInstallResult {
	status: FpsPatchStatus
	sourceUrl: string
}

export interface FpsPatchDeleteResult {
	status: FpsPatchStatus
	deleted: boolean
}

export interface GameLaunchInput {
	manual: boolean
	clientId: string
}
export interface GameLaunchResult {
	launchedAt: string
	executablePath: string
}

export type ClientPatchFileStatus = 'ok' | 'missing' | 'outdated' | 'obsolete'

export interface ClientPatchCheckFile {
	fileName: string
	relativePath: string
	targetPath: string
	expectedMd5: string
	actualMd5?: string
	expectedSize: number
	actualSize?: number
	downloadUrl: string
	status: ClientPatchFileStatus
}

export interface ClientPatchManifestFile {
	fileName: string
	relativePath: string
	targetPath: string
	expectedMd5: string
	expectedSize: number
	downloadUrl: string
	updatedAt?: string
}

export interface ClientPatchManifestResult {
	loadedAt: string
	sourceUrl: string
	availableSourceUrls: string[]
	patchListType: string
	total: number
	files: ClientPatchManifestFile[]
}

export interface ClientCheckResult {
	checkedAt: string
	sourceUrl: string
	availableSourceUrls: string[]
	patchListType: string
	total: number
	ok: number
	missing: number
	outdated: number
	obsolete: number
	files: ClientPatchCheckFile[]
}

export interface ClientPatchFileInput {
	fileName: string
	relativePath: string
	sourceUrl?: string
}

export interface ClientPatchSourceInput {
	sourceUrl?: string
}

export type ClientUpdateProgress =
	| { phase: 'manifest' | 'cancelled' }
	| {
			phase: 'scanning' | 'cleaning' | 'finalizing'
			current: number
			total: number
			fileName: string
	  }
	| { phase: 'queue'; files: ClientPatchFileInput[]; totalBytes: number }
	| {
			phase: 'downloading' | 'verifying' | 'installing'
			file: ClientPatchFileInput
			current: number
			total: number
			fileBytes: number
			fileSize: number
			downloadedBytes: number
			totalBytes: number
			bytesPerSecond: number
	  }
	| { phase: 'installed'; file: ClientPatchCheckFile }
	| { phase: 'deleted'; file: ClientPatchFileInput }

export interface ClientPatchDownloadResult {
	check: ClientCheckResult
	downloadedAt: string
	file: ClientPatchCheckFile
}

export interface ClientPatchDownloadAllResult {
	check: ClientCheckResult
	downloadedAt: string
	total: number
	files: ClientPatchCheckFile[]
	deletedFiles: string[]
}

export type ClientCheckProgressPhase = 'checking' | 'completed'

export interface ClientCheckProgress {
	phase: ClientCheckProgressPhase
	current: number
	total: number
	percent: number
	fileName?: string
	relativePath?: string
	sourceUrl?: string
}

export type AddonCatalogSource = 'community' | 'sirus' | 'custom' | 'local'
export type AddonStatus =
	'not-installed' | 'installed' | 'outdated' | 'manual-git' | 'linked' | 'unknown'

export interface AddonCompatibilityWarning {
	name: string
	version?: string
	revision?: string
	latestRevision: string
}

export interface AddonCatalogEntry {
	sirus?: { version: string; downloads?: number; updatedAt?: string }
	patchListType?: string
	id: string
	source: AddonCatalogSource
	name: string
	versionUrl?: string
	archiveUrl?: string
	versionFolder?: string
	versionFile?: string
	branch: string
	folders: string[]
	description?: string
	githubUrl?: string
	repo?: string
	forumUrl?: string
	bugReportUrl?: string
	author?: string
	category?: string
	localPath?: string
	requires?: string[]
}

export type AddonClientLinkState =
	'linked' | 'partial' | 'missing' | 'copy' | 'external' | 'broken' | 'unavailable'

export interface AddonClientLink {
	clientId: string
	state: AddonClientLinkState
}

export interface AddonSummary extends AddonCatalogEntry {
	switchSource?: boolean
	installedSirusRevision?: string
	compatibility?: AddonCompatibilityWarning
	status: AddonStatus
	installedVersion?: string
	remoteVersion?: string
	installedFolders: string[]
	missingFolders: string[]
	gitFolders: string[]
	linkedFolders: string[]
	clientLinks: AddonClientLink[]
	error?: string
}

export interface AddonsListResult {
	sirusFallback?: boolean
	loadedAt: string
	total: number
	community: number
	sirus: number
	custom: number
	local: number
	addons: AddonSummary[]
}

export interface AddonActionInput {
	addonId: string
}

export interface AddonInstallInput {
	replaceSource?: boolean
	addonId: string
	clientIds?: string[]
}

export interface AddonInstallResult {
	installedAt: string
	addon: AddonSummary
	installedFolders: string[]
	skippedGitFolders: string[]
	linkedClientIds: string[]
}

export interface AddonSetClientsInput {
	addonId: string
	clientIds: string[]
	replace?: boolean
}

export interface AddonClientLinkSkip {
	clientId: string
	reason: string
}

export interface AddonSetClientsResult {
	updatedAt: string
	addon: AddonSummary
	linkedClientIds: string[]
	unlinkedClientIds: string[]
	skipped: AddonClientLinkSkip[]
}

export interface AddonDeleteResult {
	deletedAt: string
	addon: AddonSummary
	deletedFolders: string[]
}

export interface AddonsUpdateAllResult {
	updatedAt: string
	total: number
	installed: AddonInstallResult[]
	skipped: AddonSummary[]
}

export type AddonProgressOperation = 'install' | 'update-all'
export type AddonProgressPhase =
	'preparing' | 'downloading' | 'extracting' | 'installing' | 'completed'

export interface AddonProgress {
	operation: AddonProgressOperation
	phase: AddonProgressPhase
	addonId?: string
	addonName?: string
	completed: number
	total: number
	step: number
	steps: number
	percent: number
}

export interface CustomAddonsTransferResult {
	filePath: string
	total: number
	addons: AddonCatalogEntry[]
}

export type MiningStatus = 'not-configured' | 'stopped' | 'running' | 'failed'

export interface MiningConfig {
	consentAccepted: boolean
	minerPath: string
	arguments: string
	poolUrl: string
	walletAddress: string
	workerName: string
	coinSymbol: string
}

export type MiningConfigInput = Partial<Omit<MiningConfig, 'minerPath'>>

export interface MiningState {
	status: MiningStatus
	config: MiningConfig
	commandPreview: string
	startedAt?: string
	stoppedAt?: string
	hashrate: string
	acceptedSharesTotal: number
	acceptedSharesSession: number
	lastOutput: string
	error?: string
}

export interface AddCustomAddonInput {
	name: string
	githubUrl: string
	branch?: string
	folders?: string[]
	versionUrl?: string
	versionFolder?: string
	versionFile?: string
	description?: string
}

export interface LauncherApi {
	app: {
		getInfo(): Promise<AppInfo>
		checkUpdate(): Promise<AppUpdateCheck>
		installUpdate(): Promise<AppUpdateInstallResult>
		setTheme(theme: LauncherTheme): Promise<void>
	}
	github: {
		getTokenStatus(): Promise<GitHubTokenStatus>
		saveToken(input: GitHubTokenInput): Promise<GitHubTokenStatus>
		clearToken(): Promise<GitHubTokenStatus>
		testConnection(): Promise<GitHubConnectionCheck>
	}
	settings: {
		get(): Promise<LauncherSettings>
		save(patch: LauncherSettingsPatch): Promise<LauncherSettings>
		selectWowPath(): Promise<LauncherSettings>
		selectWtfBackupPath(): Promise<LauncherSettings>
		addClient(flavor?: WowFlavor): Promise<LauncherSettings>
		updateClient(input: UpdateWowClientInput): Promise<LauncherSettings>
		removeClient(input: WowClientIdInput): Promise<LauncherSettings>
		selectClient(input: WowClientIdInput): Promise<LauncherSettings>
		selectAddonStorePath(): Promise<LauncherSettings>
		addAddonSourcePath(): Promise<LauncherSettings>
		removeAddonSourcePath(input: AddonSourcePathInput): Promise<LauncherSettings>
	}
	backup: {
		listWtf(): Promise<WtfBackupSummary[]>
		createWtf(): Promise<CreateWtfBackupResult>
		restoreWtf(input: WtfBackupActionInput): Promise<RestoreWtfBackupResult>
		deleteWtf(input: WtfBackupActionInput): Promise<DeleteWtfBackupResult>
		openWtfFolder(): Promise<void>
	}
	accounts: {
		list(): Promise<AccountListResult>
		signIn(input: SirusSignIn): Promise<SignInResult>
		refresh(input: SelectAccountInput): Promise<AccountListResult>
		favorite(input: CharacterFavorite): Promise<AccountListResult>
		plan(input: LaunchPlan): Promise<AccountListResult>
		add(input: AddAccountInput): Promise<AccountListResult>
		select(input: SelectAccountInput): Promise<AccountListResult>
		delete(input: DeleteAccountInput): Promise<AccountListResult>
	}
	fpsPatch: {
		getStatus(): Promise<FpsPatchStatus>
		install(): Promise<FpsPatchInstallResult>
		delete(): Promise<FpsPatchDeleteResult>
	}
	reborn: {
		chooseFolder(): Promise<string | null>
		chooseTools(): Promise<string | null>
		run(input: RebornInput): Promise<RebornResult>
		cancel(): Promise<void>
		onProgress(listener: (event: RebornProgress) => void): () => void
	}
	client: {
		list(input?: ClientPatchSourceInput): Promise<ClientPatchManifestResult>
		check(input?: ClientPatchSourceInput): Promise<ClientCheckResult>
		onCheckProgress(listener: (progress: ClientCheckProgress) => void): () => void
		cancelCheck(): Promise<void>
		onUpdateProgress(listener: (progress: ClientUpdateProgress) => void): () => void
		cancelUpdate(): Promise<void>
		clearCheckCache(): Promise<void>
		downloadFile(input: ClientPatchFileInput): Promise<ClientPatchDownloadResult>
		downloadMissing(input?: ClientPatchSourceInput): Promise<ClientPatchDownloadAllResult>
		listPatchTypes(): Promise<ClientPatchTypesResult>
		detectPatchType(input: WowClientIdInput): Promise<LauncherSettings>
	}
	addons: {
		list(): Promise<AddonsListResult>
		info(input: AddonActionInput): Promise<string>
		compatibility(): Promise<AddonCompatibilityWarning[]>
		check(): Promise<AddonsListResult>
		onProgress(listener: (progress: AddonProgress) => void): () => void
		install(input: AddonInstallInput): Promise<AddonInstallResult>
		delete(input: AddonActionInput): Promise<AddonDeleteResult>
		updateAll(): Promise<AddonsUpdateAllResult>
		addCustom(input: AddCustomAddonInput): Promise<AddonsListResult>
		exportCustom(): Promise<CustomAddonsTransferResult | undefined>
		importCustom(): Promise<CustomAddonsTransferResult | undefined>
		setClients(input: AddonSetClientsInput): Promise<AddonSetClientsResult>
	}
	mining: {
		getState(): Promise<MiningState>
		saveConfig(input: MiningConfigInput): Promise<MiningState>
		selectMinerPath(): Promise<MiningState>
		start(): Promise<MiningState>
		stop(): Promise<MiningState>
		resetStats(): Promise<MiningState>
	}
	wow: {
		validatePath(wowPath: string): Promise<WowPathValidation>
		previewAccountConfig(input: AccountConfigInput): Promise<AccountConfigPreview>
		launchGame(input?: GameLaunchInput): Promise<GameLaunchResult>
	}
}
