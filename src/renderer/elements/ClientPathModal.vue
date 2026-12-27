<script setup lang="ts">
import { Download, FolderOpen } from '@lucide/vue'
import { ref } from 'vue'
import type { WowFlavor } from '@shared/contracts'
import BaseButton from '@renderer/components/BaseButton.vue'
import { useLocale } from '@renderer/composables/useLocale'

defineProps<{
	error: string
	busy: boolean
	first: boolean
}>()

defineEmits<{
	add: [flavor: WowFlavor]
	downloadReborn: []
	cancel: []
}>()

const { t } = useLocale()
const flavor = ref<WowFlavor>('335')
</script>

<template>
	<div class="modal-overlay">
		<section
			class="modal-shell"
			role="dialog"
			aria-modal="true"
			:aria-label="t('clientPathModal.title')"
		>
			<div>
				<p class="eyebrow">{{ t(first ? 'clientPathModal.eyebrow' : 'clients.add') }}</p>
				<h3>{{ t('clientPathModal.title') }}</h3>
				<p>
					{{
						t(
							flavor === 'reborn'
								? 'clientPathModal.reborn'
								: 'clientPathModal.description'
						)
					}}
				</p>
			</div>

			<label class="field-label">
				<span>{{ t('clients.flavor') }}</span>
				<select v-model="flavor" class="field" :disabled="busy">
					<option value="335">3.3.5</option>
					<option value="reborn">Reborn</option>
				</select>
			</label>

			<div class="modal-actions client-path-actions">
				<BaseButton
					v-if="!first"
					variant="secondary"
					:disabled="busy"
					@click="$emit('cancel')"
				>
					{{ t('clientPathModal.cancel') }}
				</BaseButton>
				<BaseButton variant="secondary" :disabled="busy" @click="$emit('downloadReborn')">
					<Download :size="16" />
					{{ t('reborn.download') }}
				</BaseButton>
				<BaseButton :disabled="busy" @click="$emit('add', flavor)">
					<FolderOpen :size="16" />
					{{ t('clientPathModal.add') }}
				</BaseButton>
			</div>

			<p v-if="error" class="error">{{ error }}</p>
		</section>
	</div>
</template>

<style scoped>
.client-path-actions {
	flex-wrap: wrap;
}
</style>
