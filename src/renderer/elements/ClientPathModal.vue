<script setup lang="ts">
import { FolderOpen } from '@lucide/vue'
import BaseButton from '@renderer/components/BaseButton.vue'
import { useLocale } from '@renderer/composables/useLocale'

defineProps<{
	error: string
}>()

defineEmits<{
	add: []
}>()

const { t } = useLocale()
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
				<p class="eyebrow">{{ t('clientPathModal.eyebrow') }}</p>
				<h3>{{ t('clientPathModal.title') }}</h3>
				<p>{{ t('clientPathModal.description') }}</p>
			</div>

			<div class="modal-actions">
				<BaseButton @click="$emit('add')">
					<FolderOpen :size="16" />
					{{ t('clientPathModal.add') }}
				</BaseButton>
			</div>

			<p v-if="error" class="error">{{ error }}</p>
		</section>
	</div>
</template>
