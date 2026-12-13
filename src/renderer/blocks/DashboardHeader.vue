<script setup lang="ts">
import { computed, ref } from 'vue'
import { Check, ChevronDown, Palette, Plus, Users } from '@lucide/vue'
import type { GitHubTokenStatus, LauncherSettings } from '@shared/contracts'
import { localeLabels, type Locale, type MessageKey } from '@renderer/shared/i18n'
import { getActiveClient, getPatchTypeLabel } from '@renderer/shared/clients'
import { isFocusLeaving } from '@renderer/shared/focus'
import { useLocale } from '@renderer/composables/useLocale'
import { type Theme, useTheme } from '@renderer/composables/useTheme'

const props = defineProps<{
	githubTokenStatus: GitHubTokenStatus
	accountLabel: string
	accountDisabled: boolean
	settings: LauncherSettings | null
	clientSwitchDisabled: boolean
	title: string
	eyebrow: string
}>()

const emit = defineEmits<{
	openToken: []
	openAccount: []

	selectClient: [clientId: string]
	addClient: []
}>()

const { currentLocale, localeOptions, setLocale, t } = useLocale()
const { currentTheme, themeOptions, setTheme } = useTheme()
const themeLabels: Record<Theme, MessageKey> = { akatsuki: 'theme.akatsuki', innk: 'theme.innk' }
const localeMenuOpen = ref(false)
const themeMenuOpen = ref(false)

const clientMenuOpen = ref(false)

const activeClient = computed(() => getActiveClient(props.settings))

function closeClientMenu(event: FocusEvent): void {
	if (isFocusLeaving(event)) clientMenuOpen.value = false
}

function selectClient(clientId: string): void {
	if (clientId !== props.settings?.activeClientId) emit('selectClient', clientId)
	clientMenuOpen.value = false
}

function addClient(): void {
	emit('addClient')
	clientMenuOpen.value = false
}

function closeLocaleMenu(event: FocusEvent): void {
	if (isFocusLeaving(event)) localeMenuOpen.value = false
}

function selectLocale(locale: Locale): void {
	setLocale(locale)
	localeMenuOpen.value = false
}

function closeThemeMenu(event: FocusEvent): void {
	if (isFocusLeaving(event)) themeMenuOpen.value = false
}

function selectTheme(theme: Theme): void {
	setTheme(theme)
	themeMenuOpen.value = false
}
</script>

<template>
	<header class="topbar">
		<div>
			<p class="eyebrow">{{ eyebrow }}</p>
			<h2>{{ title }}</h2>
		</div>
		<div class="topbar__actions">
			<div class="account-select client-select" @focusout="closeClientMenu">
				<button
					class="account-select__button client-select__button"
					type="button"
					:disabled="clientSwitchDisabled"
					:aria-expanded="clientMenuOpen"
					@click="clientMenuOpen = !clientMenuOpen"
				>
					<span class="client-select__text">
						<span>{{
							activeClient ? activeClient.name : t('clients.select.empty')
						}}</span>
						<small v-if="activeClient">
							{{ getPatchTypeLabel(activeClient.patchListType, t) }}
						</small>
					</span>
					<ChevronDown :size="16" />
				</button>
				<div
					v-if="clientMenuOpen && !clientSwitchDisabled"
					class="account-select__menu client-select__menu"
				>
					<button
						v-for="client in settings?.clients ?? []"
						:key="client.id"
						class="account-select__option"
						:class="{
							'account-select__option--active': client.id === settings?.activeClientId
						}"
						type="button"
						@click="selectClient(client.id)"
					>
						<span class="client-select__text">
							<span>{{ client.name }}</span>
							<small>{{ getPatchTypeLabel(client.patchListType, t) }}</small>
						</span>
						<Check v-if="client.id === settings?.activeClientId" :size="16" />
					</button>
					<button
						class="account-select__option account-select__option--add"
						type="button"
						@click="addClient"
					>
						<span>{{ t('clients.add') }}</span>
						<Plus :size="16" />
					</button>
				</div>
			</div>
			<div class="locale-select" @focusout="closeLocaleMenu">
				<button
					class="locale-select__button"
					type="button"
					:title="t('locale.label')"
					:aria-label="t('locale.label')"
					:aria-expanded="localeMenuOpen"
					@click="localeMenuOpen = !localeMenuOpen"
				>
					<span>{{ localeLabels[currentLocale] }}</span>
					<ChevronDown :size="16" />
				</button>
				<div v-if="localeMenuOpen" class="locale-select__menu">
					<button
						v-for="locale in localeOptions"
						:key="locale"
						class="locale-select__option"
						:class="{ 'locale-select__option--active': locale === currentLocale }"
						type="button"
						@click="selectLocale(locale)"
					>
						<span>{{ localeLabels[locale] }}</span>
						<Check v-if="locale === currentLocale" :size="16" />
					</button>
				</div>
			</div>
			<div class="locale-select" @focusout="closeThemeMenu">
				<button
					class="locale-select__button"
					type="button"
					:title="t('theme.label')"
					:aria-label="t('theme.label')"
					:aria-expanded="themeMenuOpen"
					@click="themeMenuOpen = !themeMenuOpen"
				>
					<Palette :size="16" />
					<span>{{ t(themeLabels[currentTheme]) }}</span>
					<ChevronDown :size="16" />
				</button>
				<div v-if="themeMenuOpen" class="locale-select__menu">
					<button
						v-for="theme in themeOptions"
						:key="theme"
						class="locale-select__option"
						:class="{ 'locale-select__option--active': theme === currentTheme }"
						type="button"
						@click="selectTheme(theme)"
					>
						<span>{{ t(themeLabels[theme]) }}</span>
						<Check v-if="theme === currentTheme" :size="16" />
					</button>
				</div>
			</div>
			<button
				class="token-status-button"
				type="button"
				:class="{ 'token-status-button--ready': githubTokenStatus.configured }"
				@click="$emit('openToken')"
			>
				{{
					t('github.status', {
						status: githubTokenStatus.configured
							? t('github.configured')
							: t('github.missing')
					})
				}}
			</button>
			<button
				class="account-select__button"
				type="button"
				:disabled="accountDisabled"
				:title="accountLabel"
				aria-haspopup="dialog"
				@click="emit('openAccount')"
			>
				<Users :size="15" /><span>{{ accountLabel }}</span>
				<ChevronDown :size="16" />
			</button>
		</div>
	</header>
</template>
