<script setup lang="ts">
import type { LauncherSettings } from '@shared/contracts'
import BasePanel from '@renderer/components/BasePanel.vue'
import ToggleField from '@renderer/components/ToggleField.vue'
import { useLocale } from '@renderer/composables/useLocale'
import { getActiveClient } from '@renderer/shared/clients'

defineProps<{
	settings: LauncherSettings
}>()

defineEmits<{
	toggle: [key: 'closeOnLaunch' | 'checkClientBeforeLaunch' | 'autoUpdateAddons']
}>()

const { t } = useLocale()
</script>

<template>
	<BasePanel>
		<div>
			<h3>{{ t('launch.title') }}</h3>
			<p>{{ t('launch.description') }}</p>
		</div>

		<ToggleField
			v-if="getActiveClient(settings)?.flavor !== 'reborn'"
			:checked="settings.checkClientBeforeLaunch"
			:label="t('launch.checkClient')"
			@toggle="$emit('toggle', 'checkClientBeforeLaunch')"
		/>
		<ToggleField
			:checked="settings.autoUpdateAddons"
			:label="t('launch.autoUpdateAddons')"
			@toggle="$emit('toggle', 'autoUpdateAddons')"
		/>
		<ToggleField
			:checked="settings.closeOnLaunch"
			:label="t('launch.closeOnLaunch')"
			@toggle="$emit('toggle', 'closeOnLaunch')"
		/>
	</BasePanel>
</template>
