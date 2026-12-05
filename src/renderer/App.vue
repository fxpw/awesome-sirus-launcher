<script setup lang="ts">
import DashboardPage from '@renderer/pages/DashboardPage.vue'
import { useLocale } from '@renderer/composables/useLocale'
import { useTheme } from '@renderer/composables/useTheme'

const { t } = useLocale()
const { currentTheme } = useTheme()
const icons = {
	akatsuki: new URL('../../build/icon-256.png', import.meta.url).href,
	innk: new URL('../../build/innk-icon.png', import.meta.url).href
}
</script>

<template>
	<div class="titlebar">
		<img class="titlebar__icon" :src="icons[currentTheme]" alt="" />
		{{ t('app.windowTitle') }}
	</div>
	<DashboardPage />
</template>
