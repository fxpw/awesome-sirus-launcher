<script setup lang="ts">
import { ref } from 'vue'
import { Download, FolderOpen, Plus, Trash2 } from '@lucide/vue'
import type {
	ClientPatchListType,
	LauncherSettings,
	UpdateWowClientInput,
	WowClient,
	WowPathValidation
} from '@shared/contracts'
import BaseButton from '@renderer/components/BaseButton.vue'
import BasePanel from '@renderer/components/BasePanel.vue'
import StatusBadge from '@renderer/components/StatusBadge.vue'
import TextField from '@renderer/components/TextField.vue'
import { useLocale } from '@renderer/composables/useLocale'
import { getPatchTypeLabel, getPatchTypeOptions } from '@renderer/shared/clients'

const props = defineProps<{
	settings: LauncherSettings
	patchTypes: ClientPatchListType[]
	validation: WowPathValidation | null
	busy: boolean
	error: string
	notice: string
}>()

const emit = defineEmits<{
	add: []
	downloadReborn: []
	select: [clientId: string]
	update: [input: UpdateWowClientInput]
	detect: [clientId: string]
	remove: [client: WowClient]
	selectFolder: []
}>()

const { t } = useLocale()
const nameDrafts = ref<Record<string, string>>({})

function commitName(client: WowClient): void {
	const name = (nameDrafts.value[client.id] ?? client.name).trim()
	delete nameDrafts.value[client.id]
	if (name && name !== client.name) emit('update', { clientId: client.id, name })
}

function selectPatchType(client: WowClient, event: Event): void {
	const patchListType = (event.target as HTMLSelectElement).value
	if (patchListType !== client.patchListType) {
		emit('update', { clientId: client.id, patchListType })
	}
}

function selectFlavor(client: WowClient, event: Event): void {
	const select = event.target as HTMLSelectElement
	const flavor = select.value === 'reborn' ? 'reborn' : '335'
	select.value = client.flavor ?? '335'
	if (flavor === select.value || !confirm(t('clients.changeFlavor', { name: client.name })))
		return
	emit('update', { clientId: client.id, flavor })
}

function patchTypeName(type: string): string {
	return props.patchTypes.find((item) => item.type === type)?.name ?? ''
}
</script>

<template>
	<BasePanel>
		<div class="panel-heading">
			<div>
				<h3>{{ t('clients.title') }}</h3>
				<p>{{ t('clients.description') }}</p>
			</div>
			<div class="panel-heading__actions">
				<BaseButton variant="secondary" :disabled="busy" @click="emit('downloadReborn')">
					<Download :size="16" />
					{{ t('reborn.download') }}
				</BaseButton>
				<BaseButton :disabled="busy" @click="emit('add')">
					<Plus :size="16" />
					{{ t('clients.add') }}
				</BaseButton>
			</div>
		</div>

		<ul class="client-list">
			<li
				v-for="client in settings.clients"
				:key="client.id"
				class="client-row"
				:class="{ 'client-row--active': client.id === settings.activeClientId }"
			>
				<StatusBadge
					v-if="client.id === settings.activeClientId"
					class="client-row__state"
					tone="ok"
				>
					{{ t('clients.active') }}
				</StatusBadge>
				<BaseButton
					v-else
					class="client-row__state"
					variant="secondary"
					:disabled="busy"
					@click="emit('select', client.id)"
				>
					{{ t('clients.activate') }}
				</BaseButton>
				<div class="client-row__main">
					<TextField
						:model-value="nameDrafts[client.id] ?? client.name"
						:disabled="busy"
						:aria-label="t('clients.name')"
						maxlength="64"
						@update:model-value="nameDrafts[client.id] = $event"
						@keydown.enter="($event.target as HTMLInputElement).blur()"
						@blur="commitName(client)"
					/>
					<span class="client-row__hint" :title="client.path">{{ client.path }}</span>
				</div>
				<div class="client-row__flavor">
					<select
						class="field"
						:value="client.flavor ?? '335'"
						:disabled="busy"
						:aria-label="t('clients.flavor')"
						@change="selectFlavor(client, $event)"
					>
						<option value="335">3.3.5</option>
						<option value="reborn">Reborn</option>
					</select>
					<span class="client-row__hint">{{ t('clients.flavor') }}</span>
				</div>
				<div v-if="client.flavor !== 'reborn'" class="client-row__type">
					<select
						class="field"
						:value="client.patchListType"
						:disabled="busy"
						:aria-label="t('clients.patchType')"
						@change="selectPatchType(client, $event)"
					>
						<option
							v-for="option in getPatchTypeOptions(patchTypes, client.patchListType)"
							:key="option.type"
							:value="option.type"
							:disabled="!option.type"
						>
							{{ getPatchTypeLabel(option.type, t) }}
						</option>
					</select>
					<span class="client-row__hint">{{ patchTypeName(client.patchListType) }}</span>
				</div>
				<div class="client-row__actions">
					<BaseButton
						v-if="client.flavor !== 'reborn'"
						variant="ghost"
						:disabled="busy"
						@click="emit('detect', client.id)"
					>
						{{ t('clients.detect') }}
					</BaseButton>
					<BaseButton
						v-if="client.id === settings.activeClientId"
						variant="icon"
						:disabled="busy"
						:title="t('clients.selectFolder')"
						:aria-label="t('clients.selectFolder')"
						@click="emit('selectFolder')"
					>
						<FolderOpen :size="16" />
					</BaseButton>
					<span v-else class="client-row__spacer" />
					<BaseButton
						class="client-row__remove"
						variant="danger"
						:disabled="busy"
						:title="t('clients.remove', { name: client.name })"
						:aria-label="t('clients.remove', { name: client.name })"
						@click="emit('remove', client)"
					>
						<Trash2 :size="16" />
					</BaseButton>
				</div>
			</li>
		</ul>

		<div v-if="validation && !validation.valid" class="result">
			<strong>{{ t('wow.invalid') }}</strong>
			<ul>
				<li v-for="item in validation.missing" :key="item">{{ item }}</li>
			</ul>
		</div>

		<p v-if="error" class="error">{{ error }}</p>
		<p v-if="notice" class="notice">{{ notice }}</p>
	</BasePanel>
</template>
