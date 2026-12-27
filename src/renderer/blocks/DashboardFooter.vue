<script setup lang="ts">
import BaseButton from '@renderer/components/BaseButton.vue'
import { useLocale } from '@renderer/composables/useLocale'
import { Play, ChevronUp, Puzzle, SearchCheck, X } from '@lucide/vue'

defineProps<{
	playLabel: string
	accountsDisabled: boolean
	checkingClient: boolean
	legacyPatches: boolean
	checkingAddons: boolean
	addonUpdateCount: number
	canLaunchGame: boolean
	launchingGame: boolean
	statusText: string
	statusTone: 'neutral' | 'ok' | 'warning' | 'error'
}>()

defineEmits<{
	openAccount: []
	checkClient: []
	cancelClientCheck: []
	checkAddons: []
	launchGame: []
}>()

const { t } = useLocale()
</script>

<template>
	<footer class="footerbar">
		<div class="footerbar__actions">
			<BaseButton
				v-if="legacyPatches"
				:variant="checkingClient ? 'danger' : 'secondary'"
				@click="checkingClient ? $emit('cancelClientCheck') : $emit('checkClient')"
			>
				<X v-if="checkingClient" :size="15" />
				<SearchCheck v-else :size="15" />
				{{ checkingClient ? t('clientCheck.stop') : t('footer.checkClient') }}
			</BaseButton>
			<BaseButton
				variant="secondary"
				:disabled="checkingAddons"
				@click="$emit('checkAddons')"
			>
				<Puzzle :size="15" />
				{{
					checkingAddons
						? t('footer.checkingAddons')
						: addonUpdateCount > 0
							? t('footer.checkAddonsCount', { count: addonUpdateCount })
							: t('footer.checkAddons')
				}}
			</BaseButton>
		</div>
		<div
			:title="statusText"
			class="footerbar__status"
			:class="`footerbar__status--${statusTone}`"
		>
			{{ statusText }}
		</div>
		<div class="play-buttons">
			<BaseButton
				:title="playLabel"
				variant="accent"
				:disabled="!canLaunchGame || launchingGame"
				@click="$emit('launchGame')"
			>
				<Play :size="16" />
				<span>{{ launchingGame ? t('game.launching') : playLabel }}</span>
			</BaseButton>
			<BaseButton
				variant="accent"
				aria-haspopup="dialog"
				:aria-label="t('roster.title')"
				:disabled="accountsDisabled"
				@click="$emit('openAccount')"
				><ChevronUp :size="16"
			/></BaseButton>
		</div>
	</footer>
</template>
