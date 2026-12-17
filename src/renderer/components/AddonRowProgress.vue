<script setup lang="ts">
import type { AddonProgressPhase } from '@shared/contracts'
import { useLocale } from '@renderer/composables/useLocale'

defineProps<{ phase: AddonProgressPhase; percent: number; label: string }>()
const { t } = useLocale()
</script>

<template>
	<div class="addon-row-progress" role="progressbar" :aria-label="label" :aria-valuenow="percent">
		<div class="addon-row-progress__caption">
			<span>{{ t(`addons.stage.${phase}`) }}</span>
			<span>{{ percent }}%</span>
		</div>
		<div class="operation-progress__bar">
			<span :style="{ width: percent + '%' }" />
		</div>
	</div>
</template>
