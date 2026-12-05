import { computed, ref, watchEffect } from 'vue'
import { launcherThemes as themeOptions, type LauncherTheme as Theme } from '@shared/contracts'
import { launcherApi } from '@renderer/api/launcherApi'
import { readLocalStorageValue, writeLocalStorageValue } from '@renderer/shared/storage'

export type { Theme }

const theme = ref<Theme>(readLocalStorageValue('launcher.theme', themeOptions, 'akatsuki'))
watchEffect(() => {
	document.documentElement.dataset.theme = theme.value
	void launcherApi.app.setTheme(theme.value)
})

export function useTheme() {
	function setTheme(next: Theme): void {
		theme.value = next
		writeLocalStorageValue('launcher.theme', next)
	}

	return {
		themeOptions,
		currentTheme: computed(() => theme.value),
		setTheme
	}
}
