<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, onUnmounted, ref, watch } from 'vue'
import {
	ArrowDown,
	ArrowUp,
	ArrowUpDown,
	Check,
	ChevronDown,
	Download,
	ExternalLink,
	EyeOff,
	FileDown,
	FileUp,
	Plus,
	RefreshCw,
	Search,
	SearchCheck,
	Trash2
} from '@lucide/vue'
import type {
	AddonCatalogSource,
	AddonClientLinkSkip,
	AddonProgress,
	AddonsListResult,
	AddonSummary,
	LauncherSettings
} from '@shared/contracts'
import { launcherApi } from '@renderer/api/launcherApi'
import AddonRowProgress from '@renderer/components/AddonRowProgress.vue'
import BaseButton from '@renderer/components/BaseButton.vue'
import BasePanel from '@renderer/components/BasePanel.vue'
import StatusBadge from '@renderer/components/StatusBadge.vue'
import TextField from '@renderer/components/TextField.vue'
import { useAddonProgress } from '@renderer/composables/useAddonProgress'
import { useLocale } from '@renderer/composables/useLocale'
import AddonClientsModal from '@renderer/elements/AddonClientsModal.vue'
import {
	createAddonListKey,
	getClientLinkState,
	getClientLinkStateLabelKey,
	getClientsDialogMode,
	getConnectedClientIds,
	summarizeClientLinks,
	type AddonClientsDialogMode
} from '@renderer/shared/addonClientLinks'
import { filterAddons, sortAddons } from '@renderer/shared/addonSort'
import { getActiveClient, getCompatibleClients } from '@renderer/shared/clients'
import { readLocalStorageValue, writeLocalStorageValue } from '@renderer/shared/storage'
import { cleanIpcErrorMessage, getUserErrorMessage } from '@renderer/shared/errors'

const props = defineProps<{
	addonResult?: AddonsListResult | null
	checkingExternal?: boolean
	settings: LauncherSettings | null
}>()
const emit = defineEmits<{
	checked: [result: AddonsListResult]
	busy: [value: boolean]
	'open-settings': []
}>()

const { t } = useLocale()

const catalogAddons = ref<AddonSummary[]>([])
const checkedAddons = ref<AddonSummary[]>([])
const running = ref(false)
const loading = ref(false)
const sirusFallback = ref(false)
let refreshSequence = 0
let infoTimer: number | undefined
const checking = ref(false)
const deletingAddonId = ref('')
const addonPendingDelete = ref<AddonSummary | null>(null)
const customName = ref('')
const customUrl = ref('')
const notice = ref('')
const error = ref('')
const feedback = ref<HTMLElement | null>(null)
const feedbackMinHeight = ref<string>()
const updateFailures = ref<AddonSummary[]>([])
const lastUpdateCount = ref<number | undefined>()
const sortKey = ref<'name' | 'status'>('status')
const sortDirection = ref<'asc' | 'desc'>('asc')
const activeTooltip = ref<{
	addonId: string
	name: string
	description: string
	left: number
	top: number
	maxWidth: number
} | null>(null)
const tooltipElement = ref<HTMLElement | null>(null)
const tableSearch = ref<Record<AddonCatalogSource, string>>({
	sirus: '',
	community: '',
	custom: '',
	local: ''
})
const reborn = computed(() => getActiveClient(props.settings)?.flavor === 'reborn')
const installedOnlyKey = (key: AddonCatalogSource) =>
	'launcher.addons.installedOnly.' + (reborn.value ? 'reborn.' : '') + key
const installedOnly = ref(
	new Set<AddonCatalogSource>(
		(['sirus', 'community', 'custom'] as const).filter(
			(key) => readLocalStorageValue(installedOnlyKey(key), ['on', 'off'], 'off') === 'on'
		)
	)
)
const collapsedTables = ref(new Set<AddonCatalogSource>())
const clientsDialog = ref<{ addonId: string; mode: AddonClientsDialogMode } | null>(null)
const linkSkips = ref<AddonClientLinkSkip[]>([])
let removeAddonProgressListener: (() => void) | undefined
let failedAction: (() => Promise<void>) | undefined
let tooltipAnchorX = 0
let tooltipAnchorY = 0
let tooltipFrame = 0
let loadedListKey = createAddonListKey(props.settings)
let staleAddonResult: AddonsListResult | null | undefined

const linksEnabled = computed(() => props.settings?.addonLinksEnabled === true)
const clients = computed(() => getCompatibleClients(props.settings))
const addonListKey = computed(() => createAddonListKey(props.settings))
const addons = computed(() => mergeAddonLists(catalogAddons.value, checkedAddons.value))
const { addonProgress, rows, installingId, beginInstall, finishOperation } =
	useAddonProgress(addons)
const incompatibility = computed(
	() => addons.value.find((item) => item.compatibility)?.compatibility
)
const officialAlternative = computed(() =>
	addons.value.find(
		(item) =>
			item.id === 'sirus:auctionator' && item.switchSource && item.status === 'not-installed'
	)
)
function unsupported(addon: AddonSummary) {
	const active = clients.value.find((x) => x.id === props.settings?.activeClientId)
	return (
		!linksEnabled.value &&
		!!addon.patchListType &&
		!!active?.patchListType &&
		active.patchListType !== addon.patchListType
	)
}
const dialogAddon = computed(() =>
	addons.value.find((addon) => addon.id === clientsDialog.value?.addonId)
)
const addonsBySource = computed(() => {
	const groups: Record<AddonCatalogSource, AddonSummary[]> = {
		sirus: [],
		community: [],
		custom: [],
		local: []
	}
	for (const addon of rows.value) groups[addon.source].push(addon)
	return groups
})
const problemCount = computed(
	() => addons.value.filter((addon) => addon.status === 'outdated').length
)
const remoteCheckFailures = computed(() =>
	checkedAddons.value.filter((addon) => Boolean(addon.error))
)
const remoteWarningAddons = computed(() => {
	const failures = new Map<string, AddonSummary>()
	for (const addon of [...remoteCheckFailures.value, ...updateFailures.value]) {
		if (addon.error) failures.set(addon.id, addon)
	}
	return [...failures.values()]
})
const hasRemoteWarning = computed(() => remoteWarningAddons.value.length > 0)
const hasRemoteOperationError = computed(() => isRemoteConnectionMessage(error.value))
const showRemoteWarning = computed(() => hasRemoteWarning.value || hasRemoteOperationError.value)
const remoteWarningDescription = computed(() => {
	if (hasRemoteOperationError.value) return error.value
	if (updateFailures.value.length > 0) {
		return t('addons.updatePartialWarning', {
			updated: lastUpdateCount.value ?? 0,
			failed: updateFailures.value.length
		})
	}

	return t('addons.remotePartialWarning', { count: remoteWarningAddons.value.length })
})
const remoteWarningDetails = computed(() =>
	remoteWarningAddons.value.map((addon) => ({
		id: addon.id,
		message: `${addon.name}: ${cleanIpcErrorMessage(addon.error ?? t('addons.error'))}`
	}))
)
const addonTables = computed(() =>
	[
		createAddonTable('sirus', t('addons.table.sirus')),
		createAddonTable('community', t('addons.table.community')),
		createAddonTable('custom', t('addons.table.custom')),
		createAddonTable('local', t('addons.table.local'))
	].filter((table) =>
		reborn.value ? table.key === 'community' : table.key !== 'local' || table.total > 0
	)
)
const isChecking = computed(() => checking.value || props.checkingExternal === true)
const isBusy = computed(() => running.value || props.checkingExternal === true)
const compactProgress = computed(
	() =>
		addonProgress.value?.operation === 'install' ||
		(!isBusy.value && addonProgress.value?.phase === 'completed')
)

watch(
	() => props.addonResult,
	async (result) => {
		if (!result || result === staleAddonResult) return
		checkedAddons.value = result.addons
		const seq = ++refreshSequence
		const key = addonListKey.value
		try {
			const catalog = await launcherApi.addons.list()
			if (seq !== refreshSequence || key !== addonListKey.value) return
			catalogAddons.value = catalog.addons
			sirusFallback.value = Boolean(catalog.sirusFallback)
		} catch (err) {
			error.value = getUserErrorMessage(err, t('addons.error'))
		}
	}
)

watch([addonListKey, running], ([key, busy]) => {
	if (busy || key === loadedListKey) return
	loadedListKey = key
	staleAddonResult = props.addonResult
	checkedAddons.value = []
	void loadAddons()
})

watch(running, (busy) => emit('busy', busy))

watch(installingId, (id) => {
	feedbackMinHeight.value =
		id && feedback.value ? `${feedback.value.getBoundingClientRect().height}px` : undefined
})

onBeforeUnmount(() => emit('busy', false))

onMounted(() => {
	removeAddonProgressListener = launcherApi.addons.onProgress((progress: AddonProgress) => {
		addonProgress.value = progress
	})
	window.addEventListener('resize', handleViewportChange)
	document.addEventListener('scroll', handleViewportChange, true)
	void loadAddons()
})

onUnmounted(() => {
	++refreshSequence
	window.clearTimeout(infoTimer)
	removeAddonProgressListener?.()
	window.removeEventListener('resize', handleViewportChange)
	document.removeEventListener('scroll', handleViewportChange, true)
	cancelAnimationFrame(tooltipFrame)
})

async function loadAddons(): Promise<void> {
	await run(async () => {
		loading.value = true
		const result = await launcherApi.addons.list()
		sirusFallback.value = Boolean(result.sirusFallback)
		catalogAddons.value = result.addons
		if (props.addonResult && props.addonResult !== staleAddonResult) {
			mergeCheckedAddons(props.addonResult.addons)
		}
		notice.value = t('addons.loaded')
	})
}

async function checkAddons(): Promise<void> {
	await run(async () => {
		checking.value = true
		await ensureCatalogLoaded()
		const result = await launcherApi.addons.check()
		checkedAddons.value = result.addons
		emit('checked', result)
		notice.value = result.addons.some((addon) => Boolean(addon.error))
			? ''
			: t('addons.checked')
	})
}

function confirmSource(addon: AddonSummary): boolean {
	return (
		!addon.switchSource ||
		confirm(
			t('addons.switchConfirm', {
				name: addon.name,
				source: addon.source === 'sirus' ? 'Sirus' : 'InnK'
			})
		)
	)
}

async function installAddon(addon: AddonSummary): Promise<void> {
	hideTooltip()
	if (linksEnabled.value && getClientsDialogMode(addon) === 'install') {
		openClientsDialog(addon)
		return
	}

	if (!confirmSource(addon)) return
	await run(async () => {
		beginInstall(addon)
		const result = await launcherApi.addons.install({
			addonId: addon.id,
			replaceSource: addon.switchSource,
			clientIds: linksEnabled.value
				? getConnectedClientIds(addon.clientLinks, clients.value)
				: undefined
		})
		upsertCheckedAddon(result.addon)
		const checked = await launcherApi.addons.check()
		checkedAddons.value = checked.addons
		emit('checked', checked)
		notice.value = t('addons.installed')
	})
}

function openClientsDialog(addon: AddonSummary): void {
	hideTooltip()
	error.value = ''
	linkSkips.value = []
	clientsDialog.value = { addonId: addon.id, mode: getClientsDialogMode(addon) }
}

function closeClientsDialog(): void {
	clientsDialog.value = null
	linkSkips.value = []
}

async function applyAddonClients(clientIds: string[], replace: boolean): Promise<void> {
	const dialog = clientsDialog.value
	if (!dialog || !dialogAddon.value) return
	const target = dialogAddon.value
	if (dialog.mode === 'install' && !confirmSource(target)) return

	await run(async () => {
		const addonId = dialog.addonId
		linkSkips.value = []
		if (dialog.mode === 'install') {
			beginInstall(target)
			const installed = await launcherApi.addons.install({
				addonId,
				clientIds,
				replaceSource: target.switchSource
			})
			upsertCheckedAddon(installed.addon)
			clientsDialog.value = { addonId, mode: 'manage' }
			if (clientIds.some((clientId) => !installed.linkedClientIds.includes(clientId))) {
				const linked = await launcherApi.addons.setClients({ addonId, clientIds, replace })
				linkSkips.value = linked.skipped
			}
			const checked = await launcherApi.addons.check()
			checkedAddons.value = checked.addons
			emit('checked', checked)
			notice.value = t('addons.installed')
		} else {
			const result = await launcherApi.addons.setClients({ addonId, clientIds, replace })
			applyClientLinks(result.addon)
			linkSkips.value = result.skipped
			notice.value = t('addonLinks.applied')
		}
		if (linkSkips.value.length === 0) clientsDialog.value = null
	})
}

function applyClientLinks(addon: AddonSummary): void {
	const withLinks = (item: AddonSummary): AddonSummary =>
		item.id === addon.id ? { ...item, clientLinks: addon.clientLinks } : item
	catalogAddons.value = catalogAddons.value.map(withLinks)
	upsertCheckedAddon(withLinks(addons.value.find((item) => item.id === addon.id) ?? addon))
	if (props.addonResult) {
		emit('checked', { ...props.addonResult, addons: props.addonResult.addons.map(withLinks) })
	}
}

function requestDeleteAddon(addon: AddonSummary): void {
	addonPendingDelete.value = addon
}

function cancelDeleteAddon(): void {
	addonPendingDelete.value = null
}

async function confirmDeleteAddon(): Promise<void> {
	const addon = addonPendingDelete.value
	if (!addon) return

	await run(async () => {
		deletingAddonId.value = addon.id
		const result = await launcherApi.addons.delete({ addonId: addon.id })
		const checked = await launcherApi.addons.check()
		checkedAddons.value = [...checked.addons, result.addon]
		emit('checked', checked)
		notice.value = t('addons.deleted')
		addonPendingDelete.value = null
	})
}

async function updateAll(): Promise<void> {
	await run(async () => {
		checking.value = true
		await ensureCatalogLoaded()
		const result = await launcherApi.addons.updateAll()
		updateFailures.value = result.skipped.filter((addon) => Boolean(addon.error))
		lastUpdateCount.value = result.total
		for (const installed of result.installed) {
			upsertCheckedAddon(installed.addon)
		}
		mergeCheckedAddons(result.skipped)
		const checked = await launcherApi.addons.check()
		checkedAddons.value = checked.addons
		emit('checked', checked)
		notice.value =
			updateFailures.value.length > 0 ? '' : t('addons.updatedAll', { total: result.total })
	})
}

async function addCustomAddon(): Promise<void> {
	await run(async () => {
		const result = await launcherApi.addons.addCustom({
			name: customName.value,
			githubUrl: customUrl.value
		})
		catalogAddons.value = result.addons
		customName.value = ''
		customUrl.value = ''
		notice.value = t('addons.customAdded')
	})
}

async function exportCustomAddons(): Promise<void> {
	await run(async () => {
		const result = await launcherApi.addons.exportCustom()
		if (!result) return
		notice.value = t('addons.exported', { total: result.total })
	})
}

async function importCustomAddons(): Promise<void> {
	await run(async () => {
		const result = await launcherApi.addons.importCustom()
		if (!result) return
		const listResult = await launcherApi.addons.list()
		catalogAddons.value = listResult.addons
		notice.value = t('addons.imported', { total: result.total })
	})
}

async function run(action: () => Promise<void>): Promise<void> {
	if (running.value) return
	running.value = true
	error.value = ''
	notice.value = ''
	updateFailures.value = []
	lastUpdateCount.value = undefined
	addonProgress.value = null
	try {
		await action()
		failedAction = undefined
	} catch (err) {
		failedAction = action
		addonProgress.value = null
		error.value = getUserErrorMessage(err, t('addons.error'))
	} finally {
		running.value = false
		loading.value = false
		checking.value = false
		finishOperation()
		deletingAddonId.value = ''
	}
}

async function retryRemoteOperation(): Promise<void> {
	if (failedAction) {
		await run(failedAction)
		return
	}
	if (updateFailures.value.length > 0) {
		await updateAll()
		return
	}
	await checkAddons()
}

function isRemoteConnectionMessage(message: string): boolean {
	const normalized = message.toLocaleLowerCase()
	return [
		'github',
		'sirus.su',
		'прокси',
		'proxy',
		'vpn',
		'dns',
		'интернет',
		'internet',
		'сеть',
		'network',
		'регион',
		'region',
		'сертифик',
		'certificate'
	].some((token) => normalized.includes(token))
}

const addonProgressLabel = computed(() => {
	const progress = addonProgress.value
	if (!progress) return ''
	if (progress.operation === 'update-all' && compactProgress.value && notice.value)
		return notice.value
	const total = Math.max(progress.total, 1)
	return t(`addons.progress.${progress.phase}`, {
		name: progress.addonName ?? t('addons.progress.unknown'),
		current:
			progress.phase === 'completed'
				? progress.completed
				: Math.min(progress.completed + 1, total),
		total
	})
})

function upsertCheckedAddon(addon: AddonSummary): void {
	const index = checkedAddons.value.findIndex((item) => item.id === addon.id)
	if (index >= 0) checkedAddons.value[index] = addon
	else checkedAddons.value.push(addon)
}

function mergeCheckedAddons(nextAddons: AddonSummary[]): void {
	for (const addon of nextAddons) {
		upsertCheckedAddon(addon)
	}
}

function mergeAddonLists(
	baseAddons: AddonSummary[],
	overrideAddons: AddonSummary[]
): AddonSummary[] {
	const merged = new Map(baseAddons.map((addon) => [addon.id, addon]))
	for (const addon of overrideAddons) {
		const current = merged.get(addon.id)
		if (!current || current.switchSource || current.installedVersion !== addon.installedVersion)
			continue
		if (current.sirus) continue
		merged.set(addon.id, {
			...addon,
			installedSirusRevision: current.installedSirusRevision,
			compatibility: current.compatibility
		})
	}

	return [...merged.values()]
}

function createAddonTable(key: AddonCatalogSource, title: string) {
	const sourceAddons = addonsBySource.value[key]
	const activeClientId = linksEnabled.value ? props.settings?.activeClientId : undefined
	const filtered = installedOnly.value.has(key)
	const matches = filterAddons(sourceAddons, tableSearch.value[key], filtered, activeClientId)
	return {
		key,
		title,
		total: sourceAddons.length,
		filtered,
		addons: sortAddons(matches, sortKey.value, sortDirection.value, activeClientId)
	}
}

function toggleInstalledOnly(key: AddonCatalogSource): void {
	const filters = installedOnly.value
	if (!filters.delete(key)) filters.add(key)
	writeLocalStorageValue(installedOnlyKey(key), filters.has(key) ? 'on' : 'off')
}

function toggleTable(key: AddonCatalogSource): void {
	if (!collapsedTables.value.delete(key)) collapsedTables.value.add(key)
}

async function ensureCatalogLoaded(): Promise<void> {
	if (catalogAddons.value.length > 0) return

	const result = await launcherApi.addons.list()
	catalogAddons.value = result.addons
}

function getStatusLabel(addon: AddonSummary): string {
	if (unsupported(addon)) return t('addons.dfOnly')
	if (addon.switchSource && addon.status === 'not-installed') return t('addons.otherSource')
	if (addon.error) return t('addons.status.checkFailed')
	if (addon.source === 'local') return t('addons.status.local')
	if (addon.status === 'installed') return t('addons.status.installed')
	if (addon.status === 'outdated') return t('addons.status.outdated')
	if (addon.status === 'not-installed') return t('addons.status.notInstalled')
	if (addon.status === 'manual-git') return t('addons.status.manualGit')
	if (addon.status === 'linked') return t('addons.status.linked')
	return t('addons.status.unknown')
}

function getStatusReason(addon: AddonSummary): string {
	if (unsupported(addon)) return t('addons.dfOnly')
	if (addon.switchSource && addon.status === 'not-installed')
		return t('addons.switchConfirm', {
			name: addon.name,
			source: addon.source === 'sirus' ? 'Sirus' : 'InnK'
		})
	if (addon.error) return cleanIpcErrorMessage(addon.error)
	if (addon.source === 'local') return t('addons.reason.local', { path: addon.localPath ?? '' })
	if (addon.status === 'linked') return t('addons.reason.linked')
	if (addon.status === 'manual-git') return t('addons.reason.manualGit')
	if (addon.status === 'not-installed') {
		return t(linksEnabled.value ? 'addons.reason.notInStore' : 'addons.reason.notInstalled')
	}
	if (addon.missingFolders.length > 0) {
		return t('addons.reason.missingFolders', { folders: addon.missingFolders.join(', ') })
	}
	if (addon.status === 'outdated' && addon.installedVersion && addon.remoteVersion) {
		return t('addons.reason.versionMismatch', {
			installed: addon.installedVersion,
			remote: addon.remoteVersion
		})
	}
	if (addon.status === 'installed') return t('addons.reason.installed')
	return t('addons.reason.unknown')
}

function getStatusTone(addon: AddonSummary): 'neutral' | 'ok' | 'warning' {
	if (addon.error) return 'warning'
	if (addon.status === 'installed' || addon.status === 'linked') return 'ok'
	if (addon.status === 'manual-git' || addon.status === 'outdated') return 'warning'
	return 'neutral'
}

function canDeleteAddon(addon: AddonSummary): boolean {
	return (
		addon.source !== 'local' &&
		(addon.status === 'installed' || addon.status === 'outdated') &&
		deletingAddonId.value !== addon.id
	)
}

function getClientsSummary(addon: AddonSummary) {
	return summarizeClientLinks(addon.clientLinks, clients.value)
}

function getClientsTitle(addon: AddonSummary): string {
	const summary = getClientsSummary(addon)
	return [
		t('addons.clientsSummary', { connected: summary.connected, total: summary.total }),
		...clients.value.map(
			(client) =>
				`${client.name}: ${t(getClientLinkStateLabelKey(getClientLinkState(addon.clientLinks, client.id)))}`
		)
	].join('\n')
}

function getAddonGithubUrl(addon: AddonSummary): string | undefined {
	if (addon.githubUrl?.trim()) return addon.githubUrl.trim()
	if (addon.repo?.trim()) return `https://github.com/${addon.repo.trim()}`
	return undefined
}

function hasAddonGithubUrl(addon: AddonSummary): boolean {
	return Boolean(getAddonGithubUrl(addon))
}

function getRequiredNames(addon: AddonSummary): string {
	return (addon.requires ?? [])
		.map((id) => addons.value.find((item) => item.id === id)?.name ?? id)
		.join(', ')
}

function getInstallActionLabel(addon: AddonSummary): string {
	if (installingId.value === addon.id)
		return t(
			addonProgress.value?.phase === 'completed' ? 'addons.checking' : 'addons.installing'
		)
	if (addon.switchSource) return t('addons.switch')
	if (addon.status === 'installed') return t('addons.reinstall')
	return t('addons.install')
}

function toggleSort(nextKey: 'name' | 'status'): void {
	if (sortKey.value === nextKey) {
		sortDirection.value = sortDirection.value === 'asc' ? 'desc' : 'asc'
		return
	}

	sortKey.value = nextKey
	sortDirection.value = 'asc'
}

function getSortButtonTitle(key: 'name' | 'status'): string {
	if (key === 'name') {
		return sortKey.value === key && sortDirection.value === 'desc'
			? t('addons.sort.nameDesc')
			: t('addons.sort.nameAsc')
	}

	return sortKey.value === key && sortDirection.value === 'desc'
		? t('addons.sort.statusDesc')
		: t('addons.sort.statusAsc')
}

function getSortAria(key: 'name' | 'status'): 'ascending' | 'descending' | 'none' {
	if (sortKey.value !== key) return 'none'
	return sortDirection.value === 'asc' ? 'ascending' : 'descending'
}

async function showTooltip(addon: AddonSummary, event: MouseEvent): Promise<void> {
	if (installingId.value === addon.id) return
	tooltipAnchorX = event.clientX
	tooltipAnchorY = event.clientY
	activeTooltip.value = {
		addonId: addon.id,
		name: addon.name,
		description: addon.description ?? '',
		left: 0,
		top: 0,
		maxWidth: Math.max(280, window.innerWidth - 32)
	}
	window.clearTimeout(infoTimer)
	if (addon.sirus) {
		const stats =
			addon.sirus.downloads != null
				? t('addons.downloads', { count: addon.sirus.downloads })
				: ''
		activeTooltip.value.description = stats
		infoTimer = window.setTimeout(async () => {
			const text = await launcherApi.addons.info({ addonId: addon.id }).catch(() => '')
			if (activeTooltip.value?.addonId !== addon.id) return
			activeTooltip.value.description = [text, stats].filter(Boolean).join(' · ')
			await positionTooltip()
		}, 250)
	}
	await positionTooltip()
}

async function positionTooltip(): Promise<void> {
	await nextTick()

	const tooltip = activeTooltip.value
	const tooltipNode = tooltipElement.value
	if (!tooltip || !tooltipNode) return

	const tooltipRect = tooltipNode.getBoundingClientRect()
	const gap = 10
	const viewportPadding = 12
	const anchorX = tooltipAnchorX
	const anchorY = tooltipAnchorY
	const spaceBelow = window.innerHeight - anchorY - viewportPadding
	const spaceAbove = anchorY - viewportPadding
	const placeAbove = spaceBelow < tooltipRect.height + gap && spaceAbove > spaceBelow
	const maxWidth = Math.min(520, Math.max(280, window.innerWidth - viewportPadding * 2))
	const unclampedLeft = anchorX + 14
	const left = Math.min(
		Math.max(viewportPadding, unclampedLeft),
		window.innerWidth - tooltipRect.width - viewportPadding
	)
	const top = placeAbove
		? Math.max(viewportPadding, anchorY - tooltipRect.height - gap)
		: Math.min(window.innerHeight - tooltipRect.height - viewportPadding, anchorY + gap)

	activeTooltip.value = { ...tooltip, left, top, maxWidth }
}

function handleTooltipMouseMove(addon: AddonSummary, event: MouseEvent): void {
	if (activeTooltip.value?.addonId !== addon.id) {
		void showTooltip(addon, event)
		return
	}

	tooltipAnchorX = event.clientX
	tooltipAnchorY = event.clientY
	if (tooltipFrame) return
	tooltipFrame = requestAnimationFrame(() => {
		tooltipFrame = 0
		void positionTooltip()
	})
}

function hideTooltip(addonId?: string): void {
	if (addonId && activeTooltip.value?.addonId !== addonId) return
	cancelAnimationFrame(tooltipFrame)
	tooltipFrame = 0
	window.clearTimeout(infoTimer)
	activeTooltip.value = null
}

function handleViewportChange(): void {
	hideTooltip()
}

function handleRowContextMenu(addonId: string, event: MouseEvent): void {
	hideTooltip(addonId)
	const target = event.currentTarget instanceof HTMLElement ? event.currentTarget : null
	target?.blur()
}
</script>

<template>
	<BasePanel class="addons-panel">
		<div class="panel-heading">
			<div>
				<h3>{{ t('addons.title') }}</h3>
				<p>{{ t(reborn ? 'addons.reborn' : 'addons.description') }}</p>
			</div>
			<div class="panel-heading__actions">
				<BaseButton variant="ghost" :disabled="isBusy" @click="loadAddons">
					<Download :size="15" />
					{{ loading ? t('addons.loading') : t('addons.load') }}
				</BaseButton>
				<BaseButton variant="secondary" :disabled="isBusy" @click="updateAll">
					<RefreshCw :size="15" />
					{{ t('addons.updateAll') }}
				</BaseButton>
				<BaseButton :disabled="isBusy" @click="checkAddons">
					<SearchCheck :size="15" />
					{{ isChecking ? t('addons.checking') : t('addons.check') }}
				</BaseButton>
			</div>
		</div>

		<div class="addon-summary">
			<StatusBadge tone="neutral">{{
				t('addons.sourceCommunity', { total: addonsBySource.community.length })
			}}</StatusBadge>
			<StatusBadge v-if="!reborn" tone="neutral">{{
				t('addons.sourceSirus', { total: addonsBySource.sirus.length })
			}}</StatusBadge>
			<StatusBadge v-if="!reborn" tone="neutral">{{
				t('addons.sourceCustom', { total: addonsBySource.custom.length })
			}}</StatusBadge>
			<StatusBadge v-if="addonsBySource.local.length > 0" tone="neutral">{{
				t('addons.sourceLocal', { total: addonsBySource.local.length })
			}}</StatusBadge>
			<StatusBadge :tone="problemCount > 0 ? 'warning' : 'ok'">
				{{ t('addons.problemCount', { total: problemCount }) }}
			</StatusBadge>
			<StatusBadge v-if="hasRemoteWarning" tone="warning">
				{{ t('addons.remoteProblemCount', { total: remoteWarningAddons.length }) }}
			</StatusBadge>
		</div>

		<p v-if="sirusFallback" class="notice" role="status">{{ t('addons.cached') }}</p>
		<section v-if="incompatibility" class="addon-remote-warning" role="status">
			<div class="addon-remote-warning__content">
				<strong>{{ t('addons.compatTitle', { name: incompatibility.name }) }}</strong>
				<p>
					{{
						t('addons.compatMessage', {
							version: incompatibility.version ?? '—',
							revision: incompatibility.revision ?? t('addons.compatMissing'),
							latest: incompatibility.latestRevision
						})
					}}
				</p>
			</div>
			<BaseButton
				v-if="officialAlternative"
				:disabled="isBusy"
				@click="installAddon(officialAlternative)"
				>{{ t('addons.chooseSirus') }}</BaseButton
			>
		</section>
		<div ref="feedback" class="addon-feedback" :style="{ minHeight: feedbackMinHeight }">
			<div
				v-if="addonProgress"
				class="operation-progress"
				:class="{ 'addon-progress--compact': compactProgress }"
			>
				<div class="operation-progress__meta">
					<strong>{{ t('addons.progress.title') }}</strong>
					<span :title="addonProgressLabel">{{ addonProgressLabel }}</span>
				</div>
				<div class="operation-progress__bar" aria-hidden="true">
					<span :style="{ width: `${addonProgress.percent}%` }" />
				</div>
				<div class="operation-progress__stats">
					<span>{{ addonProgress.percent }}%</span>
					<span v-if="!compactProgress">
						{{ Math.min(addonProgress.completed, Math.max(addonProgress.total, 1)) }} /
						{{ Math.max(addonProgress.total, 1) }}
					</span>
				</div>
			</div>

			<section
				v-if="showRemoteWarning"
				class="addon-remote-warning"
				:role="hasRemoteOperationError ? 'alert' : 'status'"
			>
				<div class="addon-remote-warning__content">
					<strong>{{ t('addons.remoteWarningTitle') }}</strong>
					<p>{{ remoteWarningDescription }}</p>
					<details v-if="remoteWarningDetails.length > 0">
						<summary>{{ t('addons.remoteWarningDetails') }}</summary>
						<ul>
							<li v-for="detail in remoteWarningDetails" :key="detail.id">
								{{ detail.message }}
							</li>
						</ul>
					</details>
				</div>
				<div class="addon-remote-warning__actions">
					<BaseButton variant="ghost" :disabled="isBusy" @click="retryRemoteOperation">
						{{ isChecking ? t('addons.checking') : t('addons.retry') }}
					</BaseButton>
					<BaseButton variant="ghost" @click="emit('open-settings')">
						{{ t('addons.openConnectionSettings') }}
					</BaseButton>
				</div>
			</section>

			<p v-if="notice && !compactProgress" class="notice">{{ notice }}</p>
			<p v-if="error && !hasRemoteOperationError" class="error" role="alert">{{ error }}</p>
		</div>

		<div v-if="!reborn" class="addon-custom-form">
			<TextField v-model="customName" :placeholder="t('addons.customName')" />
			<TextField v-model="customUrl" :placeholder="t('addons.customUrl')" />
			<BaseButton
				variant="secondary"
				:disabled="isBusy || !customName || !customUrl"
				@click="addCustomAddon"
			>
				<Plus :size="15" />
				{{ t('addons.customAdd') }}
			</BaseButton>
			<BaseButton variant="ghost" :disabled="isBusy" @click="exportCustomAddons">
				<FileDown :size="15" />
				{{ t('addons.customExport') }}
			</BaseButton>
			<BaseButton variant="ghost" :disabled="isBusy" @click="importCustomAddons">
				<FileUp :size="15" />
				{{ t('addons.customImport') }}
			</BaseButton>
		</div>

		<section v-for="table in addonTables" :key="table.key" class="addon-table-section">
			<div class="addon-table-section__heading">
				<button
					type="button"
					class="addon-table-section__toggle"
					:title="t('addons.table.toggle')"
					:aria-expanded="!collapsedTables.has(table.key)"
					@click="toggleTable(table.key)"
				>
					<ChevronDown :size="16" class="addon-table-section__chevron" />
					<h4 class="addon-table-section__title">{{ table.title }}</h4>
					<StatusBadge tone="neutral">{{
						table.addons.length === table.total
							? table.total
							: table.addons.length + ' / ' + table.total
					}}</StatusBadge>
				</button>
				<div class="addon-table-section__filters">
					<BaseButton
						v-if="table.key !== 'local'"
						class="addon-table-section__installed"
						:variant="table.filtered ? 'primary' : 'secondary'"
						:aria-pressed="table.filtered"
						:aria-label="table.title + ': ' + t('addons.hideUninstalled')"
						@click="toggleInstalledOnly(table.key)"
					>
						<Check v-if="table.filtered" :size="15" aria-hidden="true" />
						<EyeOff v-else :size="15" aria-hidden="true" />
						{{ t('addons.hideUninstalled') }}
					</BaseButton>
					<label class="addon-table-section__search">
						<Search :size="15" aria-hidden="true" />
						<TextField
							v-model="tableSearch[table.key]"
							:placeholder="t('addons.search.placeholder')"
							:aria-label="`${table.title}: ${t('addons.search.placeholder')}`"
						/>
					</label>
				</div>
			</div>
			<div
				v-if="!collapsedTables.has(table.key)"
				class="addons-table"
				:class="{ 'addons-table--links': linksEnabled }"
			>
				<div class="addons-table__head">
					<div
						class="addons-table__head-cell addons-table__head-cell--sortable addons-table__cell--name"
					>
						<span>{{ t('addons.table.name') }}</span>
						<button
							type="button"
							class="addons-table__sort-button"
							:title="getSortButtonTitle('name')"
							:aria-label="getSortButtonTitle('name')"
							:aria-sort="getSortAria('name')"
							@click="toggleSort('name')"
						>
							<ArrowUp
								v-if="sortKey === 'name' && sortDirection === 'asc'"
								:size="14"
							/>
							<ArrowDown
								v-else-if="sortKey === 'name' && sortDirection === 'desc'"
								:size="14"
							/>
							<ArrowUpDown v-else :size="14" />
						</button>
					</div>
					<span class="addons-table__head-cell">{{ t('addons.table.version') }}</span>
					<div class="addons-table__head-cell addons-table__head-cell--sortable">
						<span>{{ t('addons.table.status') }}</span>
						<button
							type="button"
							class="addons-table__sort-button"
							:title="getSortButtonTitle('status')"
							:aria-label="getSortButtonTitle('status')"
							:aria-sort="getSortAria('status')"
							@click="toggleSort('status')"
						>
							<ArrowUpDown v-if="sortKey !== 'status'" :size="14" />
							<ArrowDown v-else-if="sortDirection === 'asc'" :size="14" />
							<ArrowUp v-else :size="14" />
						</button>
					</div>
					<span v-if="linksEnabled" class="addons-table__head-cell">
						{{ t('addons.table.clients') }}
					</span>
					<span class="addons-table__head-cell">{{ t('addons.table.action') }}</span>
				</div>
				<div v-if="table.addons.length === 0" class="addons-table__empty">
					{{ t(table.total ? 'addons.table.noMatches' : 'addons.table.empty') }}
				</div>
				<div
					v-for="addon in table.addons"
					:key="addon.id"
					class="addons-table__row"
					@mouseenter="showTooltip(addon, $event)"
					@mousemove="handleTooltipMouseMove(addon, $event)"
					@mouseleave="hideTooltip(addon.id)"
					@contextmenu="handleRowContextMenu(addon.id, $event)"
				>
					<div class="path-text addons-table__cell--name">
						<div class="addon-name-line">
							<strong>{{ addon.name }}</strong>
							<StatusBadge
								v-if="addon.requires?.length"
								class="addon-requires"
								tone="neutral"
							>
								{{ t('addons.requires', { names: getRequiredNames(addon) }) }}
							</StatusBadge>
						</div>
						<AddonRowProgress
							v-if="installingId === addon.id && addonProgress"
							:phase="addonProgress.phase"
							:percent="addonProgress.percent"
							:label="addonProgressLabel"
						/>
						<span class="addon-category">{{
							addon.source === 'local'
								? addon.localPath
								: addon.category || addon.author || addon.description
						}}</span>
					</div>
					<span
						class="addons-table__version"
						:title="addon.sirus ? t('addons.revision') : undefined"
					>
						{{ addon.installedVersion || '-' }} / {{ addon.remoteVersion || '-' }}
						<template v-if="addon.installedSirusRevision">
							<br />
							<small
								>{{ t('addons.revision') }}
								{{ addon.installedSirusRevision }}</small
							>
						</template>
					</span>
					<StatusBadge
						v-if="installingId === addon.id && addonProgress?.phase === 'completed'"
						tone="ok"
					>
						{{ t('addons.status.installed') }}
					</StatusBadge>
					<StatusBadge
						v-else
						:tone="getStatusTone(addon)"
						:title="getStatusReason(addon)"
					>
						{{ getStatusLabel(addon) }}
					</StatusBadge>
					<button
						v-if="linksEnabled"
						type="button"
						class="addon-clients-button"
						:class="`addon-clients-button--${getClientsSummary(addon).tone}`"
						:title="getClientsTitle(addon)"
						:aria-label="getClientsTitle(addon)"
						:disabled="
							isBusy ||
							clients.length === 0 ||
							(addon.switchSource && addon.status !== 'not-installed')
						"
						@click="openClientsDialog(addon)"
					>
						<span
							>{{ getClientsSummary(addon).connected }}/{{
								getClientsSummary(addon).total
							}}</span
						>
					</button>
					<div
						class="addon-actions"
						:class="{
							'addon-actions--with-github': hasAddonGithubUrl(addon),
							'addon-actions--with-delete': canDeleteAddon(addon)
						}"
					>
						<a
							v-if="hasAddonGithubUrl(addon)"
							class="addon-github-button"
							:href="getAddonGithubUrl(addon)"
							target="_blank"
							rel="noreferrer"
							:title="t('addons.openGithub')"
							:aria-label="t('addons.openGithub')"
						>
							<ExternalLink :size="15" />
						</a>
						<BaseButton
							v-if="addon.source !== 'local'"
							:disabled="
								addon.status === 'manual-git' ||
								addon.status === 'linked' ||
								unsupported(addon) ||
								isBusy
							"
							@click="installAddon(addon)"
						>
							{{ getInstallActionLabel(addon) }}
						</BaseButton>
						<BaseButton
							v-if="canDeleteAddon(addon)"
							class="addon-delete-button"
							variant="danger"
							:title="t('addons.delete')"
							:aria-label="t('addons.delete')"
							:disabled="isBusy"
							@click="requestDeleteAddon(addon)"
						>
							<Trash2 :size="15" />
						</BaseButton>
					</div>
				</div>
			</div>
		</section>
	</BasePanel>

	<Teleport to="body">
		<div
			v-if="activeTooltip"
			ref="tooltipElement"
			class="addon-tooltip"
			:style="{
				left: `${activeTooltip.left}px`,
				top: `${activeTooltip.top}px`,
				maxWidth: `${activeTooltip.maxWidth}px`
			}"
			role="tooltip"
		>
			<strong>{{ activeTooltip.name }}</strong>
			<p v-if="activeTooltip.description">{{ activeTooltip.description }}</p>
		</div>

		<div v-if="addonPendingDelete" class="modal-overlay">
			<section class="modal-shell" role="dialog" aria-modal="true">
				<div class="modal-heading">
					<div>
						<p class="eyebrow">{{ t('addons.delete') }}</p>
						<h3>{{ t('addons.deleteTitle') }}</h3>
						<p>
							{{
								t(
									linksEnabled
										? 'addons.deleteDescriptionLinks'
										: 'addons.deleteDescription',
									{ name: addonPendingDelete.name }
								)
							}}
						</p>
					</div>
				</div>
				<p v-if="error" class="error">{{ error }}</p>
				<div class="modal-actions">
					<BaseButton variant="secondary" @click="cancelDeleteAddon">
						{{ t('addons.deleteCancel') }}
					</BaseButton>
					<BaseButton variant="danger" :disabled="isBusy" @click="confirmDeleteAddon">
						{{
							deletingAddonId === addonPendingDelete.id
								? t('addons.deleting')
								: t('addons.deleteConfirm')
						}}
					</BaseButton>
				</div>
			</section>
		</div>

		<AddonClientsModal
			v-if="clientsDialog && dialogAddon"
			:addon="dialogAddon"
			:clients="clients"
			:active-client-id="settings?.activeClientId ?? ''"
			:mode="clientsDialog.mode"
			:busy="running"
			:progress="addonProgressLabel"
			:error="error"
			:skipped="linkSkips"
			@close="closeClientsDialog"
			@apply="applyAddonClients"
		/>
	</Teleport>
</template>
