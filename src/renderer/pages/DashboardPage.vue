<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, type Ref } from 'vue'
import type {
	AccountListResult,
	AddonsListResult,
	AddonCompatibilityWarning,
	AppInfo,
	AppUpdateCheck,
	ClientCheckResult,
	ClientCheckProgress,
	ClientPatchListType,
	ClientPatchManifestResult,
	FpsPatchStatus,
	GitHubTokenStatus,
	LauncherSettings,
	LauncherSettingsPatch,
	MiningConfigInput,
	MiningState,
	UpdateWowClientInput,
	WowClient,
	WowFlavor,
	WowPathValidation,
	WtfBackupSummary
} from '@shared/contracts'
import { targetsForClient, targetLabel } from '@shared/launchPlan'
import { clientPatchSourceUrls } from '@shared/contracts'
import BaseButton from '@renderer/components/BaseButton.vue'
import AccountModal from '@renderer/elements/AccountModal.vue'
import AddonLinksSettingsForm from '@renderer/elements/AddonLinksSettingsForm.vue'
import AddonsPanel from '@renderer/elements/AddonsPanel.vue'
import DashboardFooter from '@renderer/blocks/DashboardFooter.vue'
import AppSidebar from '@renderer/blocks/AppSidebar.vue'
import ClientCheckPanel from '@renderer/elements/ClientCheckPanel.vue'
import ClientPathModal from '@renderer/elements/ClientPathModal.vue'
import RebornPanel from '@renderer/elements/RebornPanel.vue'
import ClientsPanel from '@renderer/elements/ClientsPanel.vue'
import DashboardHeader from '@renderer/blocks/DashboardHeader.vue'
import DashboardOverviewPanel from '@renderer/elements/DashboardOverviewPanel.vue'
import FpsPatchPanel from '@renderer/elements/FpsPatchPanel.vue'
import GitHubConnectionForm from '@renderer/elements/GitHubConnectionForm.vue'
import GitHubTokenForm from '@renderer/elements/GitHubTokenForm.vue'
import GitHubTokenModal from '@renderer/elements/GitHubTokenModal.vue'
import LaunchBehaviorForm from '@renderer/elements/LaunchBehaviorForm.vue'
import MiningPanel from '@renderer/elements/MiningPanel.vue'
import ThanksPanel from '@renderer/elements/ThanksPanel.vue'
import WtfBackupPathForm from '@renderer/elements/WtfBackupPathForm.vue'
import WtfBackupPanel from '@renderer/elements/WtfBackupPanel.vue'
import { launcherApi } from '@renderer/api/launcherApi'
import { useLocale } from '@renderer/composables/useLocale'
import { createAddonListKey } from '@renderer/shared/addonClientLinks'
import { useClientUpdate } from '@renderer/composables/useClientUpdate'
import { useReborn } from '@renderer/composables/useReborn'
import { countClientProblems } from '@renderer/shared/clientPatchFiles'
import {
	getActiveClient,
	getClientStateKey,
	getPatchTypeLabel,
	resolveWtfBackupDisplayPath
} from '@renderer/shared/clients'
import { getUserErrorMessage } from '@renderer/shared/errors'
import type { MessageKey } from '@renderer/shared/i18n'

type LauncherSection =
	'dashboard' | 'addons' | 'client' | 'patch' | 'wtf' | 'mining' | 'settings' | 'thanks'

const sectionTitleKeys: Record<LauncherSection, MessageKey> = {
	dashboard: 'section.dashboard.title',
	addons: 'section.addons.title',
	client: 'section.client.title',
	patch: 'section.patch.title',
	wtf: 'section.wtf.title',
	mining: 'section.mining.title',
	settings: 'section.settings.title',
	thanks: 'section.thanks.title'
}

const sectionEyebrowKeys: Record<LauncherSection, MessageKey> = {
	dashboard: 'section.dashboard.eyebrow',
	addons: 'section.addons.eyebrow',
	client: 'section.client.eyebrow',
	patch: 'section.patch.eyebrow',
	wtf: 'section.wtf.eyebrow',
	mining: 'section.mining.eyebrow',
	settings: 'section.settings.eyebrow',
	thanks: 'section.thanks.eyebrow'
}

const appInfo = ref<AppInfo | null>(null)
const appUpdateCheck = ref<AppUpdateCheck | null>(null)
const appUpdateChecking = ref(false)
const appUpdateInstalling = ref(false)
const githubTokenStatus = ref<GitHubTokenStatus>({ configured: false })
const accounts = ref<AccountListResult>({ accounts: [] })
const settings = ref<LauncherSettings | null>(null)
const wowPath = computed(() => settings.value?.wowPath ?? '')
const patchTypes = ref<ClientPatchListType[]>([])
const detectingClientId = ref('')
const clientSwitching = ref(false)
const wtfBackupPath = ref('')
const wowValidation = ref<WowPathValidation | null>(null)
const backups = ref<WtfBackupSummary[]>([])
const wtfBackupCreating = ref(false)
const fpsPatchStatus = ref<FpsPatchStatus | null>(null)
const fpsPatchInstalling = ref(false)
const gameLaunching = ref(false)
const clientCheckResult = ref<ClientCheckResult | null>(null)
const clientPatchManifest = ref<ClientPatchManifestResult | null>(null)
const selectedClientPatchSourceUrl = ref<string>(clientPatchSourceUrls[0])
const clientChecking = ref(false)
const clientCheckProgress = ref<ClientCheckProgress | null>(null)
const clientManifestLoading = ref(false)
const clientClearingCache = ref(false)
const addonChecking = ref(false)
const launchWarning = ref<{
	item: AddonCompatibilityWarning
	manual: boolean
	clientId: string
} | null>(null)
let addonPollTimer: number | undefined
const addonsBusy = ref(false)
const addonCheckResult = ref<AddonsListResult | null>(null)
const miningState = ref<MiningState | null>(null)
const miningWorking = ref(false)
const githubToken = ref('')
const githubConnectionSaving = ref(false)
const githubConnectionTesting = ref(false)
const githubConnectionError = ref('')
const githubConnectionNotice = ref('')
const githubConnectionLastCheckUsedProxy = ref<boolean | undefined>()
const error = ref('')
const notice = ref('')
const tokenModalError = ref('')
const tokenModalOpen = ref(false)
const accountModalOpen = ref(false)
const activeSection = ref<LauncherSection>('dashboard')
let miningPollTimer: number | undefined
let removeClientCheckProgressListener: (() => void) | undefined

const { t } = useLocale()
const { update, updating, updateLabel, runUpdate, stopUpdate, retryUpdate, dismissUpdate } =
	useClientUpdate(
		clientCheckResult,
		selectedClientPatchSourceUrl,
		clientCheckProgress,
		error,
		notice
	)

const latestBackup = computed(() => backups.value[0] ?? null)
const effectiveWtfBackupPath = computed(() => resolveWtfBackupDisplayPath(settings.value))
const activeTitle = computed(() => t(sectionTitleKeys[activeSection.value]))
const activeEyebrow = computed(() => t(sectionEyebrowKeys[activeSection.value]))
const clientProblemCount = computed(() => countClientProblems(clientCheckResult.value))
const addonUpdateCount = computed(
	() => addonCheckResult.value?.addons.filter((addon) => addon.status === 'outdated').length ?? 0
)
const addonRemoteErrorCount = computed(
	() => addonCheckResult.value?.addons.filter((addon) => Boolean(addon.error)).length ?? 0
)
const footerStatusTone = computed(() => {
	if (reborn.busy) return 'neutral'
	if (error.value || update.value?.status === 'failed') return 'error'
	if (updating.value) return 'neutral'
	if (update.value?.status === 'cancelled') return 'warning'
	if (clientProblemCount.value > 0) return 'warning'
	if (addonRemoteErrorCount.value > 0) return 'warning'
	if (addonUpdateCount.value > 0) return 'warning'
	if (notice.value || clientCheckResult.value) return 'ok'
	return 'neutral'
})
const footerStatusText = computed(() => {
	if (reborn.running) return reborn.status
	if (error.value) return error.value
	if (updating.value) return updateLabel.value
	if (clientChecking.value) return t('footer.status.clientChecking')
	if (clientManifestLoading.value) return t('footer.status.clientManifest')
	if (detectingClientId.value) return t('footer.status.detectingPatchType')
	if (fpsPatchInstalling.value) return t('footer.status.fpsPatch')
	if (appUpdateInstalling.value) return t('footer.status.appUpdateInstalling')
	if (appUpdateChecking.value) return t('footer.status.appUpdateChecking')
	if (addonChecking.value) return t('footer.status.addonsChecking')
	if (gameLaunching.value) return t('footer.status.launchingGame')
	if (wtfBackupCreating.value) return t('footer.status.wtfBackup')
	if (notice.value) return notice.value
	if (update.value) return updateLabel.value
	if (addonCheckResult.value) {
		if (addonRemoteErrorCount.value > 0) {
			return t('footer.status.addonsPartial', {
				count: addonRemoteErrorCount.value,
				total: addonCheckResult.value.total
			})
		}
		return addonUpdateCount.value > 0
			? t('footer.status.addonsOutdated', { count: addonUpdateCount.value })
			: t('footer.status.addonsOk', { total: addonCheckResult.value.total })
	}
	if (clientCheckResult.value) {
		return clientProblemCount.value > 0
			? t('footer.status.clientProblems', {
					count: clientProblemCount.value,
					total: clientCheckResult.value.total
				})
			: t('footer.status.clientOk', { total: clientCheckResult.value.total })
	}

	return t('footer.status.idle')
})
const addingClient = ref(false)
const firstClient = computed(() => settings.value !== null && settings.value.clients.length === 0)
const activeClient = computed(() => getActiveClient(settings.value))
const legacyPatches = computed(
	() => Boolean(activeClient.value) && activeClient.value?.flavor !== 'reborn'
)
const playTargets = computed(() => targetsForClient(accounts.value, activeClient.value?.id ?? ''))
const accountLabel = computed(
	() =>
		playTargets.value.map((target) => targetLabel(accounts.value, target)).join(' + ') ||
		t('roster.title')
)
const playLabel = computed(() =>
	playTargets.value.length > 1
		? t('roster.two')
		: playTargets.value[0]?.characterId
			? t('roster.as', { name: accountLabel.value })
			: t('game.launch')
)
const addonListKey = computed(() => createAddonListKey(settings.value))
const otherClientBusy = computed(
	() =>
		clientChecking.value ||
		clientClearingCache.value ||
		appUpdateInstalling.value ||
		clientManifestLoading.value ||
		updating.value ||
		Boolean(detectingClientId.value) ||
		clientSwitching.value ||
		fpsPatchInstalling.value ||
		wtfBackupCreating.value ||
		addonChecking.value ||
		addonsBusy.value ||
		gameLaunching.value
)

const reborn = useReborn({
	api: () => launcherApi.reborn,
	currentFolder: () => (activeClient.value?.flavor === 'reborn' ? activeClient.value.path : ''),
	blocked: () => otherClientBusy.value,
	apply: async (next) => {
		if (reborn.setup) activeSection.value = 'dashboard'
		if (!(await applySettings(next))) await reloadClientState()
		notice.value = t('reborn.ready')
	},
	confirm: (message) => window.confirm(message),
	t
})
const rebornLocked = computed(() => reborn.setup || reborn.busy)
const clientBusy = computed(() => otherClientBusy.value || rebornLocked.value)

function openReborn() {
	if (clientBusy.value) return
	addingClient.value = false
	error.value = ''
	notice.value = ''
	reborn.setSetup(true)
}

onMounted(async () => {
	removeClientCheckProgressListener = launcherApi.client.onCheckProgress(
		(progress: ClientCheckProgress) => {
			clientCheckProgress.value = progress
		}
	)
	addonPollTimer = window.setInterval(() => {
		if (!clientBusy.value && (wowValidation.value?.valid || activeSection.value === 'addons'))
			void scanAndUpdateAddons()
	}, 3600000)
	miningPollTimer = window.setInterval(() => {
		if (miningState.value?.status === 'running') void refreshMiningState()
	}, 2500)
	void checkAppUpdate()
	try {
		await Promise.all([
			launcherApi.app.getInfo().then((info) => (appInfo.value = info)),
			launcherApi.github
				.getTokenStatus()
				.then((status) => (githubTokenStatus.value = status)),
			launcherApi.accounts.list().then(
				(list) => (accounts.value = list),
				(err: unknown) => {
					error.value = getUserErrorMessage(err, t('app.initError'))
				}
			),
			launcherApi.mining.getState().then((state) => (miningState.value = state)),
			reloadBackups(),
			launcherApi.settings.get().then((value) => {
				settings.value = value
				wtfBackupPath.value = value.wtfBackupPath
			})
		])
		if (wowPath.value) {
			await validateWowPath()
			if (wowValidation.value?.valid) {
				if (legacyPatches.value) {
					void refreshFpsStatus()
					if (settings.value?.checkClientBeforeLaunch) await checkClient()
				}
				await scanAndUpdateAddons()
			}
		}
	} catch (err) {
		error.value = getUserErrorMessage(err, t('app.initError'))
	}
})

onUnmounted(() => {
	removeClientCheckProgressListener?.()
	if (miningPollTimer) window.clearInterval(miningPollTimer)
	if (addonPollTimer) window.clearInterval(addonPollTimer)
})

async function runAction(
	fallbackKey: MessageKey,
	action: () => Promise<void>,
	busy?: Ref<boolean>
): Promise<void> {
	error.value = ''
	notice.value = ''
	if (busy) busy.value = true
	try {
		await action()
	} catch (err) {
		error.value = getUserErrorMessage(err, t(fallbackKey))
	} finally {
		if (busy) busy.value = false
	}
}

async function validateWowPath(): Promise<void> {
	error.value = ''
	wowValidation.value = null
	try {
		wowValidation.value = await launcherApi.wow.validatePath(wowPath.value)
	} catch (err) {
		error.value = getUserErrorMessage(err, t('wow.validateError'))
	}
}

function selectWowPath(): Promise<void> {
	return runAction(
		'wow.selectError',
		async () => {
			await applySettings(await launcherApi.settings.selectWowPath())
		},
		clientSwitching
	)
}

async function applySettings(next: LauncherSettings): Promise<boolean> {
	const clientChanged = getClientStateKey(settings.value) !== getClientStateKey(next)
	if (createAddonListKey(next) !== addonListKey.value) addonCheckResult.value = null
	settings.value = next
	if (!legacyPatches.value && activeSection.value === 'patch') {
		navigate('dashboard')
	}
	if (activeSection.value === 'settings' && patchTypes.value.length === 0) void loadPatchTypes()
	if (!clientChanged) return false
	clientSwitching.value = true
	try {
		await reloadClientState()
	} finally {
		clientSwitching.value = false
	}
	return true
}

async function refreshFpsStatus(): Promise<void> {
	const key = getClientStateKey(settings.value)
	try {
		const status = await launcherApi.fpsPatch.getStatus()
		if (key === getClientStateKey(settings.value)) fpsPatchStatus.value = status
	} catch (err) {
		if (key === getClientStateKey(settings.value))
			error.value = getUserErrorMessage(err, t('app.initError'))
	}
}

async function reloadClientState(): Promise<void> {
	dismissUpdate()
	clientPatchManifest.value = null
	clientCheckResult.value = null
	clientCheckProgress.value = null
	addonCheckResult.value = null
	fpsPatchStatus.value = null
	if (wowPath.value) await validateWowPath()
	else wowValidation.value = null
	await reloadBackups()
	if (legacyPatches.value && wowValidation.value?.valid) await refreshFpsStatus()
	if (activeSection.value === 'client') await loadClientManifest()
}

function openAddClient(): void {
	error.value = ''
	addingClient.value = true
}

function addClient(flavor: WowFlavor): Promise<void> {
	return runAction(
		'clients.addError',
		async () => {
			const next = await launcherApi.settings.addClient(flavor)
			addingClient.value = false
			if (await applySettings(next)) {
				notice.value = t('clients.selected', { name: activeClient.value?.name ?? '' })
			}
		},
		clientSwitching
	)
}

function selectClient(clientId: string): Promise<void> {
	if (rebornLocked.value) return Promise.resolve()
	return runAction(
		'clients.selectError',
		async () => {
			await applySettings(await launcherApi.settings.selectClient({ clientId }))
			notice.value = t('clients.selected', { name: activeClient.value?.name ?? '' })
		},
		clientSwitching
	)
}

function updateClient(input: UpdateWowClientInput): Promise<void> {
	return runAction(
		'clients.saveError',
		async () => {
			await applySettings(await launcherApi.settings.updateClient(input))
			notice.value = t('clients.saved')
		},
		clientSwitching
	)
}

async function detectClientPatchType(clientId: string): Promise<void> {
	detectingClientId.value = clientId
	await runAction('clients.detectError', async () => {
		const next = await launcherApi.client.detectPatchType({ clientId })
		await applySettings(next)
		const type = next.clients.find((client) => client.id === clientId)?.patchListType ?? ''
		notice.value = t('clients.detected', { type: getPatchTypeLabel(type, t) })
	})
	detectingClientId.value = ''
}

async function removeClient(client: WowClient): Promise<void> {
	if (!confirm(t('clients.removeConfirm', { name: client.name }))) return

	await runAction(
		'clients.removeError',
		async () => {
			await applySettings(await launcherApi.settings.removeClient({ clientId: client.id }))
			notice.value = t('clients.removed', { name: client.name })
		},
		clientSwitching
	)
}

async function loadPatchTypes(): Promise<void> {
	if (!settings.value?.clients.some((client) => client.flavor !== 'reborn')) return
	try {
		patchTypes.value = (await launcherApi.client.listPatchTypes()).types
	} catch (err) {
		error.value = getUserErrorMessage(err, t('clients.patchTypesError'))
	}
}

async function syncActivePatchType(patchListType: string): Promise<void> {
	if (activeClient.value?.patchListType === patchListType) return
	settings.value = await launcherApi.settings.get().catch(() => settings.value)
}

function selectWtfBackupPath(): Promise<void> {
	return runAction('backup.path.selectError', async () => {
		settings.value = await launcherApi.settings.selectWtfBackupPath()
		wtfBackupPath.value = settings.value.wtfBackupPath
		await reloadBackups()
		notice.value = t('backup.path.saved')
	})
}

function saveWtfBackupPath(): Promise<void> {
	return runAction('backup.path.saveError', async () => {
		settings.value = await launcherApi.settings.save({ wtfBackupPath: wtfBackupPath.value })
		wtfBackupPath.value = settings.value.wtfBackupPath
		await reloadBackups()
		notice.value = t('backup.path.saved')
	})
}

function resetWtfBackupPath(): Promise<void> {
	return runAction('backup.path.saveError', async () => {
		wtfBackupPath.value = ''
		settings.value = await launcherApi.settings.save({ wtfBackupPath: '' })
		await reloadBackups()
		notice.value = t('backup.path.resetDone')
	})
}

async function reloadBackups(): Promise<void> {
	try {
		backups.value = await launcherApi.backup.listWtf()
	} catch {
		backups.value = []
	}
}

function toggleSetting(
	key: 'closeOnLaunch' | 'checkClientBeforeLaunch' | 'autoUpdateAddons'
): Promise<void> {
	return runAction('launch.saveError', async () => {
		if (!settings.value) return
		settings.value = await launcherApi.settings.save({ [key]: !settings.value[key] })
	})
}

async function checkAppUpdate(): Promise<void> {
	error.value = ''
	appUpdateChecking.value = true
	try {
		appUpdateCheck.value = await launcherApi.app.checkUpdate()
	} catch (err) {
		error.value = getUserErrorMessage(err, t('appUpdate.checkError'))
	} finally {
		appUpdateChecking.value = false
	}
}

async function installAppUpdate(): Promise<void> {
	error.value = ''
	notice.value = ''
	appUpdateInstalling.value = true
	try {
		const result = await launcherApi.app.installUpdate()
		notice.value = t('appUpdate.installStarted', { version: result.version })
	} catch (err) {
		error.value = getUserErrorMessage(err, t('appUpdate.installError'))
		appUpdateInstalling.value = false
	}
}

async function saveGitHubToken(): Promise<void> {
	error.value = ''
	notice.value = ''
	tokenModalError.value = ''
	try {
		githubTokenStatus.value = await launcherApi.github.saveToken({ token: githubToken.value })
		githubToken.value = ''
		tokenModalOpen.value = false
		notice.value = t('token.saved')
	} catch (err) {
		const message = getUserErrorMessage(err, t('token.saveError'))
		if (tokenModalOpen.value) tokenModalError.value = message
		else error.value = message
	}
}

async function clearGitHubToken(): Promise<void> {
	error.value = ''
	notice.value = ''
	tokenModalError.value = ''
	try {
		githubTokenStatus.value = await launcherApi.github.clearToken()
		githubToken.value = ''
		tokenModalOpen.value = false
		notice.value = t('token.cleared')
	} catch (err) {
		const message = getUserErrorMessage(err, t('token.clearError'))
		if (tokenModalOpen.value) tokenModalError.value = message
		else error.value = message
	}
}

async function saveGitHubConnectionSettings(patch: LauncherSettingsPatch): Promise<void> {
	githubConnectionError.value = ''
	githubConnectionNotice.value = ''
	githubConnectionLastCheckUsedProxy.value = undefined
	githubConnectionSaving.value = true
	try {
		settings.value = await launcherApi.settings.save(patch)
		githubConnectionNotice.value = t('githubConnection.saved')
	} catch (err) {
		githubConnectionError.value = getUserErrorMessage(err, t('githubConnection.saveError'))
	} finally {
		githubConnectionSaving.value = false
	}
}

async function testGitHubConnection(patch: LauncherSettingsPatch): Promise<void> {
	githubConnectionError.value = ''
	githubConnectionNotice.value = ''
	githubConnectionLastCheckUsedProxy.value = undefined
	githubConnectionTesting.value = true
	try {
		settings.value = await launcherApi.settings.save(patch)
		const result = await launcherApi.github.testConnection()
		githubConnectionLastCheckUsedProxy.value = result.usingProxy
		githubConnectionNotice.value = t('githubConnection.testSuccess')
	} catch (err) {
		githubConnectionError.value = getUserErrorMessage(err, t('githubConnection.testError'))
	} finally {
		githubConnectionTesting.value = false
	}
}

function createWtfBackup(): Promise<void> {
	return runAction(
		'backup.createError',
		async () => {
			const result = await launcherApi.backup.createWtf()
			backups.value = [
				result.backup,
				...backups.value.filter((backup) => backup.id !== result.backup.id)
			]
			notice.value = t('backup.created')
		},
		wtfBackupCreating
	)
}

async function restoreWtfBackup(backup: WtfBackupSummary): Promise<void> {
	if (!confirm(t('backup.restoreConfirm', { name: backup.fileName }))) return

	await runAction('backup.restoreError', async () => {
		await launcherApi.backup.restoreWtf({ id: backup.id })
		backups.value = await launcherApi.backup.listWtf()
		notice.value = t('backup.restored')
	})
}

async function deleteWtfBackup(backup: WtfBackupSummary): Promise<void> {
	if (!confirm(t('backup.deleteConfirm', { name: backup.fileName }))) return

	await runAction('backup.deleteError', async () => {
		const result = await launcherApi.backup.deleteWtf({ id: backup.id })
		backups.value = backups.value.filter((item) => item.id !== result.deletedId)
		notice.value = t('backup.deleted')
	})
}

async function openWtfBackupFolder(): Promise<void> {
	error.value = ''
	try {
		await launcherApi.backup.openWtfFolder()
	} catch (err) {
		error.value = getUserErrorMessage(err, t('backup.openError'))
	}
}

function installFpsPatch(): Promise<void> {
	return runAction(
		'fpsPatch.installError',
		async () => {
			const result = await launcherApi.fpsPatch.install()
			fpsPatchStatus.value = result.status
			notice.value = t('fpsPatch.installedNotice')
		},
		fpsPatchInstalling
	)
}

async function deleteFpsPatch(): Promise<void> {
	if (!confirm(t('fpsPatch.deleteConfirm'))) return

	await runAction(
		'fpsPatch.deleteError',
		async () => {
			const result = await launcherApi.fpsPatch.delete()
			fpsPatchStatus.value = result.status
			notice.value = t('fpsPatch.deletedNotice')
		},
		fpsPatchInstalling
	)
}

function reviewAddonWarning(): void {
	launchWarning.value = null
	void checkAddons()
}

function continueLaunch(): void {
	const pending = launchWarning.value
	launchWarning.value = null
	if (pending && pending.clientId === activeClient.value?.id)
		void launchGame(pending.manual, true)
}

function launchGame(manual = false, reviewed = false): Promise<void> {
	if (rebornLocked.value || updating.value || gameLaunching.value || !activeClient.value)
		return Promise.resolve()
	const clientId = activeClient.value.id
	accountModalOpen.value = false
	return runAction(
		'game.launchError',
		async () => {
			if (!reviewed) {
				const [item] = await launcherApi.addons.compatibility()
				if (item) {
					launchWarning.value = { item, manual, clientId }
					return
				}
			}
			if (miningState.value?.status === 'running') {
				miningState.value = await launcherApi.mining.stop()
			}
			try {
				await launcherApi.wow.launchGame({ clientId, manual })
			} finally {
				accounts.value = await launcherApi.accounts.list().catch(() => accounts.value)
			}
			notice.value = t('game.launched')
			if (settings.value?.closeOnLaunch) window.close()
		},
		gameLaunching
	)
}

async function checkClient(): Promise<void> {
	if (!legacyPatches.value || updating.value || clientChecking.value) return
	dismissUpdate()
	error.value = ''
	notice.value = ''
	clientChecking.value = true
	clientCheckProgress.value = null
	try {
		if (!clientPatchManifest.value) {
			clientPatchManifest.value = await launcherApi.client.list({
				sourceUrl: selectedClientPatchSourceUrl.value
			})
			selectedClientPatchSourceUrl.value = clientPatchManifest.value.sourceUrl
		}
		clientCheckResult.value = await launcherApi.client.check({
			sourceUrl: selectedClientPatchSourceUrl.value
		})
		selectedClientPatchSourceUrl.value = clientCheckResult.value.sourceUrl
		if (clientPatchManifest.value.sourceUrl !== clientCheckResult.value.sourceUrl) {
			clientPatchManifest.value = await launcherApi.client.list({
				sourceUrl: clientCheckResult.value.sourceUrl
			})
			selectedClientPatchSourceUrl.value = clientPatchManifest.value.sourceUrl
		}
		await syncActivePatchType(clientCheckResult.value.patchListType)
		notice.value = t('clientCheck.checked')
	} catch (err) {
		const message = getUserErrorMessage(err, t('clientCheck.error'))
		if (message === 'Проверка клиента остановлена') notice.value = t('clientCheck.stopped')
		else error.value = message
	} finally {
		clientChecking.value = false
	}
}

function cancelClientCheck(): Promise<void> {
	if (updating.value) return stopUpdate()
	return runAction('clientCheck.stopError', async () => {
		await launcherApi.client.cancelCheck()
		notice.value = t('clientCheck.stopping')
	})
}

function clearClientCheckCache(): Promise<void> {
	return runAction(
		'clientCheck.clearCacheError',
		async () => {
			await launcherApi.client.clearCheckCache()
			notice.value = t('clientCheck.cacheCleared')
		},
		clientClearingCache
	)
}

function loadClientManifest(): Promise<void> {
	if (!legacyPatches.value) return Promise.resolve()
	dismissUpdate()
	return runAction(
		'clientCheck.loadError',
		async () => {
			clientPatchManifest.value = await launcherApi.client.list({
				sourceUrl: selectedClientPatchSourceUrl.value
			})
			selectedClientPatchSourceUrl.value = clientPatchManifest.value.sourceUrl
			await syncActivePatchType(clientPatchManifest.value.patchListType)
			notice.value = t('clientCheck.loaded')
		},
		clientManifestLoading
	)
}

function navigate(section: string): void {
	if (rebornLocked.value) return
	activeSection.value = section as LauncherSection
	error.value = ''
	notice.value = ''
	if (activeSection.value === 'client' && !clientPatchManifest.value) {
		void loadClientManifest()
	}
	if (activeSection.value === 'settings' && patchTypes.value.length === 0) {
		void loadPatchTypes()
	}
}

async function checkAddons(): Promise<void> {
	navigate('addons')
	await runAddonCheck()
}

async function scanAndUpdateAddons(): Promise<void> {
	if (rebornLocked.value) return
	await runAddonCheck()
	if (!settings.value?.autoUpdateAddons || addonUpdateCount.value === 0) return

	const listKey = addonListKey.value
	addonChecking.value = true
	try {
		const result = await launcherApi.addons.updateAll()
		const checked = await launcherApi.addons.check()
		if (listKey !== addonListKey.value) return
		addonCheckResult.value = checked
		const failedUpdates = result.skipped.filter((addon) => Boolean(addon.error)).length
		const failedChecks = checked.addons.filter((addon) => Boolean(addon.error)).length
		if (failedUpdates > 0) {
			error.value = t('addons.updatePartialWarning', {
				updated: result.total,
				failed: failedUpdates
			})
			notice.value = ''
		} else {
			notice.value = failedChecks > 0 ? '' : t('addons.updatedAll', { total: result.total })
		}
	} catch (err) {
		error.value = getUserErrorMessage(err, t('addons.error'))
	} finally {
		addonChecking.value = false
	}
}

async function runAddonCheck(): Promise<void> {
	const listKey = addonListKey.value
	addonChecking.value = true
	try {
		const result = await launcherApi.addons.check()
		if (listKey !== addonListKey.value) return
		addonCheckResult.value = result
		const failed = result.addons.filter((addon) => Boolean(addon.error)).length
		notice.value = failed ? '' : t('footer.status.addonsChecked', { total: result.total })
	} catch (err) {
		error.value = getUserErrorMessage(err, t('addons.error'))
	} finally {
		addonChecking.value = false
	}
}

function selectClientPatchSource(sourceUrl: string): void {
	dismissUpdate()
	selectedClientPatchSourceUrl.value = sourceUrl
	clientPatchManifest.value = null
	clientCheckResult.value = null
	notice.value = ''
	error.value = ''
}

function updateAddonCheckResult(result: AddonsListResult): void {
	addonCheckResult.value = result
	notice.value = ''
}

function applyAddonLinkSettings(next: LauncherSettings): void {
	if (createAddonListKey(next) !== addonListKey.value) addonCheckResult.value = null
	settings.value = next
}

function saveMiningConfig(patch: MiningConfigInput): Promise<void> {
	return runAction(
		'mining.saveError',
		async () => {
			miningState.value = await launcherApi.mining.saveConfig(patch)
			notice.value = t('mining.saved')
		},
		miningWorking
	)
}

function selectMinerPath(): Promise<void> {
	return runAction(
		'mining.selectError',
		async () => {
			miningState.value = await launcherApi.mining.selectMinerPath()
		},
		miningWorking
	)
}

function startMining(): Promise<void> {
	return runAction(
		'mining.startError',
		async () => {
			miningState.value = await launcherApi.mining.start()
			notice.value = t('mining.started')
		},
		miningWorking
	)
}

function stopMining(): Promise<void> {
	return runAction(
		'mining.stopError',
		async () => {
			miningState.value = await launcherApi.mining.stop()
			notice.value = t('mining.stopped')
		},
		miningWorking
	)
}

async function resetMiningStats(): Promise<void> {
	if (!confirm(t('mining.resetConfirm'))) return

	await runAction(
		'mining.resetError',
		async () => {
			miningState.value = await launcherApi.mining.resetStats()
			notice.value = t('mining.statsReset')
		},
		miningWorking
	)
}

async function refreshMiningState(): Promise<void> {
	miningState.value = await launcherApi.mining.getState().catch(() => miningState.value)
}
</script>

<template>
	<main class="shell">
		<DashboardHeader
			:inert="rebornLocked"
			:account-label="accountLabel"
			:account-disabled="!activeClient || gameLaunching || clientSwitching"
			:github-token-status="githubTokenStatus"
			:settings="settings"
			:client-switch-disabled="clientBusy"
			:title="activeTitle"
			:eyebrow="activeEyebrow"
			@open-token="tokenModalOpen = true"
			@open-account="accountModalOpen = true"
			@select-client="selectClient"
			@add-client="openAddClient"
		/>

		<AppSidebar
			:inert="rebornLocked"
			:app-info="appInfo"
			:active-section="activeSection"
			:legacy-patches="legacyPatches"
			@navigate="navigate"
		/>

		<section class="workspace" :inert="reborn.setup">
			<Transition name="section-fade" mode="out-in">
				<div :key="activeSection" class="workspace-section">
					<DashboardOverviewPanel
						:play-label="playLabel"
						v-if="activeSection === 'dashboard'"
						:client="activeClient"
						:wow-validation="wowValidation"
						:fps-patch-status="fpsPatchStatus"
						:client-check-result="clientCheckResult"
						:latest-backup="latestBackup"
						:app-update-check="appUpdateCheck"
						:addon-update-count="addonUpdateCount"
						:addons-checked="Boolean(addonCheckResult)"
						:checking-app-update="appUpdateChecking"
						:installing-app-update="appUpdateInstalling"
						:checking-addons="addonChecking"
						:checking-client="clientChecking"
						:updating-client="updating"
						:update="update"
						@details="navigate('client')"
						@dismiss="dismissUpdate"
						@retry="retryUpdate"
						:installing-fps-patch="fpsPatchInstalling"
						:creating-backup="wtfBackupCreating"
						:launching-game="gameLaunching"
						:client-switch-disabled="clientBusy"
						@select-wow-path="selectWowPath"
						@launch-game="launchGame()"
						@install-fps-patch="installFpsPatch"
						@delete-fps-patch="deleteFpsPatch"
						@check-app-update="checkAppUpdate"
						@install-app-update="installAppUpdate"
						@open-addons="checkAddons"
						@check-client="checkClient"
						@cancel-client-check="cancelClientCheck"
						@update-client="runUpdate()"
						@create-backup="createWtfBackup"
					/>

					<AddonsPanel
						v-else-if="activeSection === 'addons'"
						:key="addonListKey"
						:addon-result="addonCheckResult"
						:checking-external="addonChecking"
						:settings="settings"
						@checked="updateAddonCheckResult"
						@busy="addonsBusy = $event"
						@open-settings="navigate('settings')"
					/>

					<RebornPanel
						v-else-if="activeSection === 'client' && activeClient?.flavor === 'reborn'"
						v-show="!reborn.setup"
						:model="reborn"
					/>

					<ClientCheckPanel
						v-else-if="activeSection === 'client'"
						:client="activeClient"
						:manifest="clientPatchManifest"
						:result="clientCheckResult"
						:source-urls="clientPatchSourceUrls"
						:selected-source-url="selectedClientPatchSourceUrl"
						:checking="clientChecking"
						:loading-manifest="clientManifestLoading"
						:clearing-cache="clientClearingCache"
						:updating="updating"
						:update="update"
						@retry="retryUpdate"
						@dismiss="dismissUpdate"
						@launch-game="launchGame()"
						:can-launch="Boolean(wowValidation?.valid) && !gameLaunching"
						:progress="clientCheckProgress"
						@select-source="selectClientPatchSource"
						@load="loadClientManifest"
						@check="checkClient"
						@cancel-check="cancelClientCheck"
						@clear-cache="clearClientCheckCache"
						@download-file="runUpdate"
						@download-missing="runUpdate()"
					/>

					<FpsPatchPanel
						v-else-if="activeSection === 'patch'"
						:status="fpsPatchStatus"
						:installing="fpsPatchInstalling"
						@install="installFpsPatch"
						@delete="deleteFpsPatch"
					/>

					<WtfBackupPanel
						v-else-if="activeSection === 'wtf'"
						:backups="backups"
						:creating="wtfBackupCreating"
						:backup-path="effectiveWtfBackupPath"
						@create="createWtfBackup"
						@restore="restoreWtfBackup"
						@delete="deleteWtfBackup"
						@open-folder="openWtfBackupFolder"
					/>

					<MiningPanel
						v-else-if="activeSection === 'mining'"
						:state="miningState"
						:working="miningWorking"
						:error="error"
						:notice="notice"
						@save="saveMiningConfig"
						@select-miner="selectMinerPath"
						@start="startMining"
						@stop="stopMining"
						@reset-stats="resetMiningStats"
					/>

					<ThanksPanel v-else-if="activeSection === 'thanks'" />

					<template v-else>
						<ClientsPanel
							v-if="settings"
							:settings="settings"
							:patch-types="patchTypes"
							:validation="wowValidation"
							:busy="clientBusy"
							:error="error"
							:notice="notice"
							@add="openAddClient"
							@download-reborn="openReborn"
							@select="selectClient"
							@update="updateClient"
							@detect="detectClientPatchType"
							@remove="removeClient"
							@select-folder="selectWowPath"
						/>

						<WtfBackupPathForm
							v-model:wtf-backup-path="wtfBackupPath"
							:backup-path="effectiveWtfBackupPath"
							:error="error"
							:notice="notice"
							@select="selectWtfBackupPath"
							@save="saveWtfBackupPath"
							@reset="resetWtfBackupPath"
						/>

						<AddonLinksSettingsForm
							v-if="settings"
							:settings="settings"
							@update="applyAddonLinkSettings"
						/>

						<LaunchBehaviorForm
							v-if="settings"
							:settings="settings"
							@toggle="toggleSetting"
						/>

						<GitHubConnectionForm
							v-if="settings"
							:enabled="settings.githubProxyEnabled"
							:proxy-url="settings.githubProxyUrl"
							:saving="githubConnectionSaving"
							:testing="githubConnectionTesting"
							:error="githubConnectionError"
							:notice="githubConnectionNotice"
							:last-check-used-proxy="githubConnectionLastCheckUsedProxy"
							@save="saveGitHubConnectionSettings"
							@test="testGitHubConnection"
						/>

						<GitHubTokenForm
							v-model:token="githubToken"
							@save="saveGitHubToken"
							@clear="clearGitHubToken"
						/>
					</template>
				</div>
			</Transition>
		</section>

		<DashboardFooter
			:inert="rebornLocked"
			:legacy-patches="legacyPatches"
			:play-label="playLabel"
			:accounts-disabled="!activeClient || gameLaunching || clientSwitching"
			@open-account="accountModalOpen = true"
			:checking-client="clientChecking || updating"
			:checking-addons="addonChecking"
			:addon-update-count="addonUpdateCount"
			:can-launch-game="Boolean(wowValidation?.valid) && !updating && !rebornLocked"
			:launching-game="gameLaunching"
			:status-text="footerStatusText"
			:status-tone="footerStatusTone"
			@check-client="checkClient"
			@cancel-client-check="cancelClientCheck"
			@check-addons="checkAddons"
			@launch-game="launchGame()"
		/>

		<div v-if="launchWarning" class="modal-overlay">
			<section
				class="modal-shell"
				role="alertdialog"
				aria-modal="true"
				aria-labelledby="addon-warning-title"
			>
				<div class="modal-heading">
					<div>
						<h3 id="addon-warning-title">
							{{ t('addons.compatTitle', { name: launchWarning.item.name }) }}
						</h3>
						<p>
							{{
								t('addons.compatMessage', {
									version: launchWarning.item.version ?? '—',
									revision:
										launchWarning.item.revision ?? t('addons.compatMissing'),
									latest: launchWarning.item.latestRevision
								})
							}}
						</p>
					</div>
				</div>
				<div class="modal-actions">
					<BaseButton variant="secondary" @click="continueLaunch">{{
						t('addons.keepLaunch')
					}}</BaseButton>
					<BaseButton @click="reviewAddonWarning">{{ t('addons.review') }}</BaseButton>
				</div>
			</section>
		</div>

		<div v-if="reborn.setup" class="modal-overlay">
			<RebornPanel :model="reborn" />
		</div>

		<ClientPathModal
			v-else-if="firstClient || addingClient"
			:first="firstClient"
			:busy="clientBusy"
			:error="error"
			@add="addClient"
			@download-reborn="openReborn"
			@cancel="addingClient = false"
		/>

		<GitHubTokenModal
			v-if="tokenModalOpen"
			v-model:token="githubToken"
			:error="tokenModalError"
			@save="saveGitHubToken"
			@clear="clearGitHubToken"
			@close="tokenModalOpen = false"
		/>

		<AccountModal
			v-if="accountModalOpen && activeClient"
			:key="activeClient.id"
			v-model="accounts"
			:client="activeClient"
			:can-play="Boolean(wowValidation?.valid) && !updating && !gameLaunching"
			@play="launchGame()"
			@manual="launchGame(true)"
			@close="accountModalOpen = false"
		/>
	</main>
</template>
