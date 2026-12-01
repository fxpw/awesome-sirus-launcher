<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { X } from '@lucide/vue'
import type { AddonClientLinkSkip, AddonSummary, WowClient } from '@shared/contracts'
import BaseButton from '@renderer/components/BaseButton.vue'
import StatusBadge from '@renderer/components/StatusBadge.vue'
import { useLocale } from '@renderer/composables/useLocale'
import {
	getClientLinkState,
	getClientLinkStateLabelKey,
	getClientLinkStateTone,
	getInitialClientSelection,
	getReplaceClientIds,
	type AddonClientsDialogMode
} from '@renderer/shared/addonClientLinks'
import { getPatchTypeLabel } from '@renderer/shared/clients'

const props = defineProps<{
	addon: AddonSummary
	clients: WowClient[]
	activeClientId: string
	mode: AddonClientsDialogMode
	busy: boolean
	progress: string
	error: string
	skipped: AddonClientLinkSkip[]
}>()

const emit = defineEmits<{
	close: []
	apply: [clientIds: string[], replace: boolean]
}>()

const { t } = useLocale()
const selected = ref<string[]>([])
const confirmingReplace = ref(false)

watch(
	[() => props.mode, () => JSON.stringify(props.addon.clientLinks)],
	() => {
		selected.value = getInitialClientSelection(
			props.addon.clientLinks,
			props.clients,
			props.mode,
			props.activeClientId
		)
		confirmingReplace.value = false
	},
	{ immediate: true }
)

const rows = computed(() =>
	props.clients.map((client) => {
		const state = getClientLinkState(props.addon.clientLinks, client.id)
		return {
			client,
			state,
			label: t(getClientLinkStateLabelKey(state)),
			tone: getClientLinkStateTone(state),
			patchType: getPatchTypeLabel(client.patchListType, t),
			checked: selected.value.includes(client.id),
			disabled: state === 'unavailable'
		}
	})
)
const replaceClientIds = computed(() =>
	getReplaceClientIds(props.addon.clientLinks, selected.value)
)
const replaceMessages = computed(() =>
	rows.value
		.filter((row) => replaceClientIds.value.includes(row.client.id))
		.map((row) =>
			t(
				row.state === 'copy'
					? 'addonLinks.dialog.replaceCopy'
					: 'addonLinks.dialog.replaceExternal',
				{ client: row.client.name }
			)
		)
)
const skippedMessages = computed(() =>
	props.skipped.map((skip) => {
		const client = props.clients.find((item) => item.id === skip.clientId)
		return `${client?.name ?? skip.clientId}: ${skip.reason}`
	})
)
const applyLabel = computed(() => {
	if (confirmingReplace.value) return t('addonLinks.dialog.replaceConfirm')
	if (props.mode === 'install') return props.busy ? t('addons.installing') : t('addons.install')
	return props.busy ? t('addonLinks.dialog.applying') : t('addonLinks.dialog.apply')
})

function toggleClient(clientId: string): void {
	selected.value = selected.value.includes(clientId)
		? selected.value.filter((id) => id !== clientId)
		: [...selected.value, clientId]
}

function apply(): void {
	const replace = replaceClientIds.value.length > 0
	if (replace && !confirmingReplace.value) {
		confirmingReplace.value = true
		return
	}
	confirmingReplace.value = false
	emit('apply', [...selected.value], replace)
}
</script>

<template>
	<div class="modal-overlay">
		<section
			class="modal-shell token-modal"
			role="dialog"
			aria-modal="true"
			aria-labelledby="addon-clients-title"
		>
			<div class="modal-heading">
				<div>
					<p class="eyebrow">
						{{
							mode === 'install'
								? t('addonLinks.dialog.eyebrowInstall')
								: t('addonLinks.dialog.eyebrowManage')
						}}
					</p>
					<h3 id="addon-clients-title">{{ addon.name }}</h3>
					<p>
						{{
							mode === 'install'
								? t('addonLinks.dialog.descriptionInstall')
								: t('addonLinks.dialog.descriptionManage')
						}}
					</p>
				</div>
				<button
					class="icon-button"
					type="button"
					:aria-label="t('addonLinks.dialog.close')"
					:disabled="busy"
					@click="emit('close')"
				>
					<X :size="24" />
				</button>
			</div>

			<section v-if="confirmingReplace" class="addon-links-warning" role="alert">
				<strong>{{ t('addonLinks.dialog.replaceTitle') }}</strong>
				<ul>
					<li v-for="message in replaceMessages" :key="message">{{ message }}</li>
				</ul>
			</section>
			<p v-else-if="rows.length === 0">{{ t('addonLinks.dialog.empty') }}</p>
			<ul v-else class="addon-client-list">
				<li v-for="row in rows" :key="row.client.id">
					<label
						class="addon-client-row"
						:class="{ 'addon-client-row--disabled': row.disabled }"
					>
						<input
							type="checkbox"
							:checked="row.checked"
							:disabled="row.disabled || busy"
							@change="toggleClient(row.client.id)"
						/>
						<span class="path-text">
							<strong>{{ row.client.name }}</strong>
							<span>{{ row.patchType }}</span>
						</span>
						<StatusBadge :tone="row.tone">{{ row.label }}</StatusBadge>
					</label>
				</li>
			</ul>

			<section v-if="skippedMessages.length > 0" class="addon-links-warning">
				<strong>{{ t('addonLinks.dialog.skippedTitle') }}</strong>
				<ul>
					<li v-for="message in skippedMessages" :key="message">{{ message }}</li>
				</ul>
			</section>
			<p v-if="busy && progress" class="notice">{{ progress }}</p>
			<p v-if="error" class="error" role="alert">{{ error }}</p>

			<div class="modal-actions">
				<BaseButton
					v-if="confirmingReplace"
					variant="secondary"
					:disabled="busy"
					@click="confirmingReplace = false"
				>
					{{ t('addonLinks.dialog.back') }}
				</BaseButton>
				<BaseButton v-else variant="secondary" :disabled="busy" @click="emit('close')">
					{{ t('addonLinks.dialog.cancel') }}
				</BaseButton>
				<BaseButton
					:variant="confirmingReplace ? 'danger' : 'primary'"
					:disabled="busy"
					@click="apply"
				>
					{{ applyLabel }}
				</BaseButton>
			</div>
		</section>
	</div>
</template>
