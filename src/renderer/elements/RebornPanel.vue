<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import {
	CircleAlert,
	CircleCheck,
	Download,
	ExternalLink,
	FolderOpen,
	LoaderCircle,
	SearchCheck,
	Square
} from '@lucide/vue'
import BaseButton from '@renderer/components/BaseButton.vue'
import { useLocale } from '@renderer/composables/useLocale'
import type { useReborn } from '@renderer/composables/useReborn'

const props = defineProps<{ model: ReturnType<typeof useReborn> }>()
const { t } = useLocale()
const panel = ref<HTMLElement | null>(null)
const resume = computed(() => props.model.result?.cancelled && props.model.action === 'update')
const updateLabel = computed(() => {
	if (resume.value) return t('reborn.resume')
	return t(props.model.setup ? 'reborn.install' : 'reborn.update')
})
const warning = computed(() => {
	const result = props.model.result
	return result?.needsTools || result?.cancelled || Boolean(result?.needed.length)
})
const installed = computed(
	() =>
		props.model.setup &&
		props.model.action === 'update' &&
		props.model.result?.settings &&
		!warning.value &&
		!props.model.error
)
onMounted(() => {
	if (props.model.setup) panel.value?.focus()
})
</script>

<template>
	<section
		ref="panel"
		class="reborn-panel"
		:class="model.setup ? 'modal-shell' : 'panel'"
		:role="model.setup ? 'dialog' : undefined"
		:aria-modal="model.setup || undefined"
		:aria-label="t('reborn.title')"
		tabindex="-1"
		@keydown.esc="model.setup && model.setSetup(false)"
	>
		<div>
			<h3>{{ t('reborn.title') }}</h3>
			<p v-if="!installed">{{ t(model.setup ? 'reborn.hint' : 'reborn.checkHint') }}</p>
		</div>
		<div class="reborn-folder">
			<div class="reborn-folder__path">
				<span class="tile-label">{{ t('reborn.folder') }}</span>
				<strong :title="model.folder">{{ model.folder || t('reborn.empty') }}</strong>
			</div>
			<BaseButton
				v-if="model.setup && !installed"
				:variant="model.folder ? 'secondary' : 'primary'"
				:disabled="model.disabled"
				@click="model.chooseFolder"
			>
				<FolderOpen :size="16" />{{ t('reborn.choose') }}
			</BaseButton>
		</div>

		<div v-if="model.running" class="operation-progress client-update">
			<div class="client-update__title" role="status">
				<LoaderCircle class="client-update__spinner" :size="16" />
				<strong>{{ model.status }}</strong>
				<span v-if="model.percent !== null">{{ model.percent }}%</span>
			</div>
			<div class="client-update__filename" :title="model.progress?.file">
				{{ model.progress?.file || ' ' }}
			</div>
			<div
				class="operation-progress__bar"
				role="progressbar"
				:aria-label="model.status"
				:aria-valuenow="model.percent ?? undefined"
			>
				<span v-if="model.percent !== null" :style="{ width: model.percent + '%' }" />
			</div>
		</div>
		<div v-else-if="model.result" class="operation-progress client-update">
			<div class="client-update__title" role="status">
				<CircleAlert v-if="warning" class="reborn-warning" :size="16" />
				<CircleCheck v-else class="client-update__success" :size="16" />
				<strong>{{ model.status }}</strong>
			</div>
			<div v-if="model.result.sequence !== null" class="client-update__summary">
				{{ t('reborn.sequence', { sequence: model.result.sequence }) }}
			</div>
			<p v-if="model.result.partialCheck">{{ t('reborn.partialCheck') }}</p>
			<template v-if="model.result.needsTools">
				<p>{{ t('reborn.toolsHint') }}</p>
				<a
					class="reborn-tools"
					href="https://github.com/sirussu/open-launcher/releases/latest"
					target="_blank"
					rel="noreferrer"
				>
					{{ t('reborn.official') }} <ExternalLink :size="14" aria-hidden="true" />
				</a>
			</template>
			<details v-if="model.result.needed.length" open>
				<summary>{{ t('reborn.problems') }}</summary>
				<ul>
					<li v-for="name in model.result.needed" :key="name">{{ name }}</li>
				</ul>
			</details>
			<details v-if="model.result.updated.length">
				<summary>{{ t('reborn.updated', { count: model.result.updated.length }) }}</summary>
				<ul>
					<li v-for="name in model.result.updated" :key="name">{{ name }}</li>
				</ul>
			</details>
		</div>
		<p v-if="model.error" class="error" role="alert">{{ model.error }}</p>
		<p v-if="!installed && !model.running && !model.result?.needsTools">
			{{ t('reborn.p2p') }}
		</p>
		<div class="modal-actions">
			<BaseButton
				v-if="model.setup"
				:variant="installed ? 'primary' : 'ghost'"
				:disabled="model.busy"
				@click="model.setSetup(false)"
			>
				{{ t('clientUpdate.close') }}
			</BaseButton>
			<BaseButton
				v-if="model.running"
				variant="danger"
				:disabled="model.stopping"
				@click="model.stop"
			>
				<Square :size="15" />{{
					t(model.stopping ? 'clientUpdate.stopping' : 'clientCheck.stop')
				}}
			</BaseButton>
			<BaseButton
				v-else-if="model.result?.needsTools"
				:disabled="model.disabled"
				@click="model.run(model.action, true)"
			>
				<FolderOpen :size="16" />{{ t('reborn.chooseTools') }}
			</BaseButton>
			<template v-else-if="model.folder && !installed">
				<BaseButton
					variant="secondary"
					:disabled="model.disabled"
					@click="model.run('check')"
				>
					<SearchCheck :size="16" />{{ t('clientCheck.check') }}
				</BaseButton>
				<BaseButton :disabled="model.disabled" @click="model.run('update')">
					<Download :size="16" />{{ updateLabel }}
				</BaseButton>
			</template>
		</div>
	</section>
</template>

<style scoped>
.reborn-panel {
	min-width: 0;
	grid-template-columns: minmax(0, 1fr);
	overflow-wrap: anywhere;
}
.modal-shell.reborn-panel {
	max-height: calc(100dvh - 60px);
	overflow-y: auto;
}
.reborn-folder {
	display: flex;
	align-items: center;
	flex-wrap: wrap;
	gap: 12px;
}
.reborn-folder__path {
	display: grid;
	flex: 1 1 220px;
	gap: 4px;
	min-width: 0;
	font-size: 13px;
}
.reborn-warning {
	color: var(--warning);
}
.reborn-tools {
	display: inline-flex;
	align-items: center;
	justify-self: start;
	gap: 6px;
	color: var(--text);
}
.reborn-panel .modal-actions {
	flex-wrap: wrap;
}
.reborn-panel summary {
	cursor: pointer;
}
.reborn-panel ul {
	max-height: 150px;
	overflow: auto;
	padding-left: 20px;
	margin: 6px 0 0;
	color: var(--text-soft);
}
</style>
