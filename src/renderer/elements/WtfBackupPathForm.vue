<script setup lang="ts">
import BaseButton from '@renderer/components/BaseButton.vue'
import BasePanel from '@renderer/components/BasePanel.vue'
import TextField from '@renderer/components/TextField.vue'
import { useLocale } from '@renderer/composables/useLocale'

defineProps<{
	wtfBackupPath: string
	backupPath: string
	error: string
	notice: string
}>()

defineEmits<{
	'update:wtfBackupPath': [value: string]
	select: []
	save: []
	reset: []
}>()

const { t } = useLocale()
</script>

<template>
	<BasePanel>
		<div>
			<h3>{{ t('backup.path.title') }}</h3>
			<p>{{ t('backup.path.description') }}</p>
		</div>

		<div class="path-row backup-path-row">
			<TextField
				:model-value="wtfBackupPath"
				:placeholder="t('backup.path.placeholder')"
				@update:model-value="$emit('update:wtfBackupPath', $event)"
			/>
			<BaseButton variant="secondary" @click="$emit('select')">
				{{ t('backup.path.select') }}
			</BaseButton>
			<BaseButton @click="$emit('save')">{{ t('backup.path.save') }}</BaseButton>
			<BaseButton variant="ghost" :disabled="!wtfBackupPath" @click="$emit('reset')">
				{{ t('backup.path.reset') }}
			</BaseButton>
		</div>

		<p class="path-hint">
			{{
				backupPath
					? t('backup.path.activeHint', { path: backupPath })
					: t('backup.path.defaultMissingWow')
			}}
		</p>

		<p v-if="error" class="error">{{ error }}</p>
		<p v-if="notice" class="notice">{{ notice }}</p>
	</BasePanel>
</template>
