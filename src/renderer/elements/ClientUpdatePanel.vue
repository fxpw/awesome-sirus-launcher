<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ArrowDownToLine, CircleCheck, CircleAlert, LoaderCircle } from '@lucide/vue'
import BaseButton from '@renderer/components/BaseButton.vue'
import { useLocale } from '@renderer/composables/useLocale'
import { describeUpdate, type ClientUpdateState } from '@renderer/shared/clientUpdate'

const props = defineProps<{ update: ClientUpdateState; compact?: boolean; canLaunch?: boolean }>()
defineEmits<{ launch: []; stop: []; retry: []; details: []; dismiss: [] }>()
const panel = ref<HTMLElement | null>(null)
onMounted(() => {
	if (!props.compact && props.update.status === 'running')
		panel.value?.scrollIntoView({ block: 'nearest' })
})
const { t } = useLocale()
const view = computed(() => describeUpdate(props.update, t))
</script>

<template>
	<div
		ref="panel"
		class="operation-progress client-update"
		:class="{ 'client-update--compact': compact }"
	>
		<div class="client-update__title" role="status">
			<CircleAlert
				v-if="update.status === 'failed'"
				:size="16"
				class="client-update__error"
			/>
			<CircleCheck
				v-else-if="update.status === 'finished' && !update.remaining"
				:size="16"
				class="client-update__success"
			/>
			<ArrowDownToLine
				v-else-if="view.stats && update.stage.phase === 'downloading'"
				:size="16"
			/>
			<LoaderCircle v-else-if="view.running" class="client-update__spinner" :size="16" />
			<strong>{{ view.title }}</strong>
			<span v-if="view.stats">{{ view.stats.percent }}%</span>
			<span v-else-if="view.position">{{ view.position }}</span>
		</div>
		<div
			v-if="view.fileName && (view.running || update.status === 'failed')"
			class="client-update__filename"
			:title="view.fileName"
		>
			{{ view.fileName }}
		</div>
		<template v-if="view.stats">
			<div
				class="operation-progress__bar"
				role="progressbar"
				:aria-label="t('clientUpdate.overall')"
				:aria-valuenow="view.stats.percent"
			>
				<span :style="{ width: view.stats.percent + '%' }" />
			</div>
			<div class="operation-progress__stats">
				<span>{{ view.stats.total }}</span>
				<span>{{ t('clientUpdate.fileCount', { position: view.position }) }}</span>
			</div>
			<template v-if="!compact">
				<div
					class="operation-progress__bar client-update__file"
					role="progressbar"
					:aria-label="t('clientUpdate.file')"
					:aria-valuenow="view.stats.filePercent"
				>
					<span :style="{ width: view.stats.filePercent + '%' }" />
				</div>
				<div class="operation-progress__stats">
					<span>{{ t('clientUpdate.file') }} · {{ view.stats.file }}</span>
					<span>{{ view.stats.filePercent }}%</span>
				</div>
			</template>
			<div v-if="update.stage.phase === 'downloading'" class="operation-progress__stats">
				<span>{{ view.stats.speed || '—' }}</span>
				<span>{{ view.stats.eta }}</span>
			</div>
		</template>
		<template v-if="!view.running">
			<span v-if="update.error" class="client-update__error">{{ update.error }}</span>
			<span class="client-update__summary">{{ view.summary }}</span>
			<span v-if="update.status === 'cancelled' && update.installed.size">{{
				t('clientUpdate.continuing')
			}}</span>
		</template>
		<div class="tile-actions">
			<BaseButton v-if="compact" variant="secondary" @click="$emit('details')">{{
				t('clientUpdate.details')
			}}</BaseButton>
			<BaseButton
				v-if="view.running"
				variant="danger"
				:disabled="update.status === 'stopping'"
				@click="$emit('stop')"
				>{{ t('clientCheck.stop') }}</BaseButton
			>
			<template v-else>
				<BaseButton
					v-if="!compact && update.status === 'finished' && !update.remaining"
					variant="accent"
					:disabled="!canLaunch"
					@click="$emit('launch')"
					>{{ t('game.launch') }}</BaseButton
				>
				<BaseButton v-if="update.status !== 'finished'" @click="$emit('retry')">{{
					t('clientUpdate.retry')
				}}</BaseButton>
				<BaseButton variant="ghost" @click="$emit('dismiss')">{{
					t('clientUpdate.close')
				}}</BaseButton>
			</template>
		</div>
	</div>
</template>
