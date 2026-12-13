<script setup lang="ts">
import { computed, ref } from 'vue'
import { Check, ChevronDown } from '@lucide/vue'
import type {
	ClientCheckResult,
	ClientCheckProgress,
	ClientPatchFileInput,
	ClientPatchManifestResult,
	WowClient
} from '@shared/contracts'
import ClientUpdatePanel from '@renderer/elements/ClientUpdatePanel.vue'
import {
	type ClientUpdateState,
	updateRows,
	percent,
	formatBytes
} from '@renderer/shared/clientUpdate'
import BaseButton from '@renderer/components/BaseButton.vue'
import BasePanel from '@renderer/components/BasePanel.vue'
import StatusBadge from '@renderer/components/StatusBadge.vue'
import { useLocale } from '@renderer/composables/useLocale'
import {
	countCheckedManifestFiles,
	createClientFileRows,
	type ClientFileRow
} from '@renderer/shared/clientPatchFiles'
import { getPatchTypeLabel } from '@renderer/shared/clients'
import { isFocusLeaving } from '@renderer/shared/focus'
import type { MessageKey } from '@renderer/shared/i18n'

const statusLabelKeys: Record<ClientFileRow['status'], MessageKey> = {
	pending: 'clientCheck.status.pending',
	ok: 'clientCheck.status.ok',
	missing: 'clientCheck.status.missing',
	outdated: 'clientCheck.status.outdated',
	obsolete: 'clientCheck.status.obsolete',
	installed: 'clientUpdate.installed',
	failed: 'clientUpdate.fileError',
	queued: 'clientUpdate.queued',
	downloading: 'clientUpdate.downloading',
	verifying: 'clientUpdate.hash',
	installing: 'clientUpdate.installing'
}

const props = defineProps<{
	client: WowClient | null
	update: ClientUpdateState | null
	manifest: ClientPatchManifestResult | null
	result: ClientCheckResult | null
	sourceUrls: readonly string[]
	selectedSourceUrl: string
	checking: boolean
	loadingManifest: boolean
	clearingCache: boolean
	updating: boolean
	canLaunch: boolean
	progress: ClientCheckProgress | null
}>()

const emit = defineEmits<{
	retry: []
	dismiss: []
	launchGame: []
	selectSource: [sourceUrl: string]
	load: []
	check: []
	cancelCheck: []
	clearCache: []
	downloadFile: [input: ClientPatchFileInput]
	downloadMissing: []
}>()

const { t } = useLocale()
const sourceOpen = ref(false)

const tableRows = computed(() =>
	updateRows(createClientFileRows(props.manifest, props.result), props.update)
)
const targetLabel = computed(() =>
	props.client
		? t('clientCheck.target', {
				name: props.client.name,
				type: getPatchTypeLabel(
					props.result?.patchListType ||
						props.manifest?.patchListType ||
						props.client.patchListType,
					t
				)
			})
		: ''
)

const problemCount = computed(
	() => (props.result?.files ?? []).filter((file) => file.status !== 'ok').length
)
const summaryTone = computed(() =>
	props.result ? (problemCount.value === 0 ? 'ok' : 'warning') : undefined
)
const canDownloadMissing = computed(() => problemCount.value > 0)
const checkedCount = computed(() => countCheckedManifestFiles(props.result))
const totalCount = computed(() => props.manifest?.total ?? checkedCount.value)
const sourceDisabled = computed(
	() => props.loadingManifest || props.checking || props.clearingCache || props.updating
)
const progressLabel = computed(() => {
	if (!props.progress) return ''
	if (props.progress.phase === 'completed') return t('clientCheck.progress.completed')
	if (props.progress.fileName) {
		return t('clientCheck.progress.checkingFile', {
			file: props.progress.fileName,
			current: props.progress.current,
			total: props.progress.total
		})
	}

	return t('clientCheck.progress.checking', {
		current: props.progress.current,
		total: props.progress.total
	})
})

function toggleSourceMenu(): void {
	if (sourceDisabled.value) return
	sourceOpen.value = !sourceOpen.value
}

function selectSource(sourceUrl: string): void {
	sourceOpen.value = false
	emit('selectSource', sourceUrl)
}

function closeSourceMenu(event: FocusEvent): void {
	if (isFocusLeaving(event)) sourceOpen.value = false
}
</script>

<template>
	<BasePanel>
		<div v-if="!updating" class="panel-heading">
			<div>
				<h3>{{ t('clientCheck.title') }}</h3>
				<p>{{ t('clientCheck.description') }}</p>
			</div>
			<div class="panel-heading__actions">
				<div class="source-select" @focusout="closeSourceMenu">
					<span>{{ t('clientCheck.source') }}</span>
					<button
						class="source-select__button"
						type="button"
						:disabled="sourceDisabled"
						:aria-expanded="sourceOpen"
						@click="toggleSourceMenu"
					>
						<span>{{ selectedSourceUrl }}</span>
						<ChevronDown :size="16" />
					</button>
					<div v-if="sourceOpen" class="source-select__menu">
						<button
							v-for="sourceUrl in sourceUrls"
							:key="sourceUrl"
							class="source-select__option"
							:class="{
								'source-select__option--active': sourceUrl === selectedSourceUrl
							}"
							type="button"
							@click="selectSource(sourceUrl)"
						>
							<span>{{ sourceUrl }}</span>
							<Check v-if="sourceUrl === selectedSourceUrl" :size="16" />
						</button>
					</div>
				</div>
				<BaseButton variant="secondary" :disabled="sourceDisabled" @click="$emit('load')">
					{{ loadingManifest ? t('clientCheck.loading') : t('clientCheck.load') }}
				</BaseButton>
				<BaseButton
					:variant="checking ? 'danger' : 'primary'"
					:disabled="!checking && (!manifest || sourceDisabled)"
					@click="checking ? $emit('cancelCheck') : $emit('check')"
				>
					{{ checking ? t('clientCheck.stop') : t('clientCheck.check') }}
				</BaseButton>
				<BaseButton
					variant="secondary"
					:disabled="sourceDisabled"
					@click="$emit('clearCache')"
				>
					{{
						clearingCache ? t('clientCheck.clearingCache') : t('clientCheck.clearCache')
					}}
				</BaseButton>
				<BaseButton
					v-if="canDownloadMissing"
					:disabled="sourceDisabled"
					@click="$emit('downloadMissing')"
				>
					{{ result?.obsolete ? t('clientCheck.fixAll') : t('clientCheck.updateAll') }}
				</BaseButton>
			</div>
		</div>

		<div v-if="!updating" class="client-check-summary">
			<div class="client-check-summary__status">
				<StatusBadge :tone="summaryTone">
					{{
						t('clientCheck.checkedCount', { checked: checkedCount, total: totalCount })
					}}
				</StatusBadge>
				<StatusBadge :tone="summaryTone">
					{{ t('clientCheck.problemCount', { total: problemCount }) }}
				</StatusBadge>
			</div>
			<div class="client-check-summary__meta">
				<strong v-if="targetLabel">{{ targetLabel }}</strong>
				<span>{{ t('clientCheck.manifestLoaded', { total: totalCount }) }}</span>
				<span class="path-text">{{ manifest?.sourceUrl ?? selectedSourceUrl }}</span>
			</div>
		</div>

		<span v-if="updating && targetLabel" class="tile-label">{{ targetLabel }}</span>
		<ClientUpdatePanel
			v-if="update"
			:update="update"
			:can-launch="canLaunch"
			@launch="$emit('launchGame')"
			@retry="$emit('retry')"
			@dismiss="$emit('dismiss')"
			@stop="$emit('cancelCheck')"
		/>
		<div v-else-if="progress" class="operation-progress">
			<div class="operation-progress__meta">
				<strong>{{ t('clientCheck.progress.title') }}</strong>
				<span>{{ progressLabel }}</span>
			</div>
			<div class="operation-progress__bar" aria-hidden="true">
				<span :style="{ width: `${progress.percent}%` }" />
			</div>
			<div class="operation-progress__stats">
				<span>{{ progress.percent }}%</span>
				<span>{{ progress.current }} / {{ progress.total }}</span>
			</div>
		</div>

		<div v-if="tableRows.length > 0" class="client-files-table">
			<div class="client-files-table__head">
				<span>{{ t('clientCheck.table.file') }}</span>
				<span>{{ t('clientCheck.table.size') }}</span>
				<span>{{ t('clientCheck.table.status') }}</span>
				<span>{{ t('clientCheck.table.action') }}</span>
			</div>
			<div v-for="row in tableRows" :key="row.key" class="client-files-table__row">
				<div class="path-text">
					<strong>{{ row.file.fileName }}</strong>
					<span>{{ row.file.relativePath }}</span>
				</div>
				<span>{{ formatBytes(row.size, t) }}</span>
				<StatusBadge
					:tone="
						row.status === 'failed'
							? 'error'
							: row.status === 'ok' || row.status === 'installed'
								? 'ok'
								: row.status === 'pending' || row.status === 'queued'
									? undefined
									: 'warning'
					"
				>
					{{ t(statusLabelKeys[row.status]) }}
					<template
						v-if="row.status === 'downloading' && update?.stage.phase === 'downloading'"
						>{{ percent(update.stage.fileBytes, update.stage.fileSize) }}%</template
					>
				</StatusBadge>
				<BaseButton
					v-if="row.status !== 'obsolete'"
					variant="secondary"
					:disabled="sourceDisabled"
					@click="
						$emit('downloadFile', {
							fileName: row.file.fileName,
							relativePath: row.file.relativePath
						})
					"
				>
					{{ t('clientCheck.downloadFile') }}
				</BaseButton>
			</div>
		</div>
	</BasePanel>
</template>
