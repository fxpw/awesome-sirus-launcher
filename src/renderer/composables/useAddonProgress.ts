import { computed, shallowRef, type ComputedRef } from 'vue'
import type { AddonProgress, AddonSummary } from '@shared/contracts'

type ProgressView = Pick<
	AddonProgress,
	'operation' | 'phase' | 'addonName' | 'completed' | 'total' | 'percent'
>

export function useAddonProgress(catalog: ComputedRef<AddonSummary[]>) {
	const addonProgress = shallowRef<ProgressView | null>(null)
	const installation = shallowRef<{ id: string; rows: AddonSummary[] } | null>(null)
	const rows = computed(() => installation.value?.rows ?? catalog.value)
	const installingId = computed(() => installation.value?.id)

	function beginInstall(addon: AddonSummary): void {
		installation.value = { id: addon.id, rows: catalog.value }
		addonProgress.value = {
			operation: 'install',
			phase: 'preparing',
			addonName: addon.name,
			completed: 0,
			total: 1,
			percent: 0
		}
	}

	function finishOperation(): void {
		installation.value = null
		if (addonProgress.value?.phase !== 'completed') addonProgress.value = null
	}

	return { addonProgress, rows, installingId, beginInstall, finishOperation }
}
