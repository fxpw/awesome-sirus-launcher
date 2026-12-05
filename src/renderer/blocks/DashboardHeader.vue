<script setup lang="ts">
import { computed, ref } from 'vue'
import { Check, ChevronDown, Palette, Plus, Trash2 } from '@lucide/vue'
import type {
	AccountListResult,
	AccountSummary,
	GitHubTokenStatus,
	LauncherSettings
} from '@shared/contracts'
import { localeLabels, type Locale, type MessageKey } from '@renderer/shared/i18n'
import { getActiveClient, getPatchTypeLabel } from '@renderer/shared/clients'
import { isFocusLeaving } from '@renderer/shared/focus'
import { useLocale } from '@renderer/composables/useLocale'
import { type Theme, useTheme } from '@renderer/composables/useTheme'

const props = defineProps<{
	githubTokenStatus: GitHubTokenStatus
	accounts: AccountListResult
	settings: LauncherSettings | null
	clientSwitchDisabled: boolean
	title: string
	eyebrow: string
}>()

const emit = defineEmits<{
	openToken: []
	openAccount: []
	selectAccount: [accountId: string]
	deleteAccount: [account: AccountSummary]
	selectClient: [clientId: string]
	addClient: []
}>()

const { currentLocale, localeOptions, setLocale, t } = useLocale()
const { currentTheme, themeOptions, setTheme } = useTheme()
const themeLabels: Record<Theme, MessageKey> = { akatsuki: 'theme.akatsuki', innk: 'theme.innk' }
const localeMenuOpen = ref(false)
const themeMenuOpen = ref(false)
const accountMenuOpen = ref(false)
const clientMenuOpen = ref(false)

const selectedAccount = computed(
	() =>
		props.accounts.accounts.find(
			(account) => account.id === props.accounts.selectedAccountId
		) ?? null
)
const activeClient = computed(() => getActiveClient(props.settings))

function closeAccountMenu(event: FocusEvent): void {
	if (isFocusLeaving(event)) accountMenuOpen.value = false
}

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

function selectAccount(accountId: string): void {
	emit('selectAccount', accountId)
	accountMenuOpen.value = false
}

function deleteAccount(account: AccountSummary): void {
	emit('deleteAccount', account)
	accountMenuOpen.value = false
}

function openAccountModal(): void {
	emit('openAccount')
	accountMenuOpen.value = false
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
			<div class="account-select" @focusout="closeAccountMenu">
				<button
					class="account-select__button"
					type="button"
					:aria-expanded="accountMenuOpen"
					@click="accountMenuOpen = !accountMenuOpen"
				>
					<span>
						{{ selectedAccount ? selectedAccount.login : t('account.select.empty') }}
					</span>
					<ChevronDown :size="16" />
				</button>
				<div v-if="accountMenuOpen" class="account-select__menu">
					<div
						v-for="account in accounts.accounts"
						:key="account.id"
						class="account-select__row"
					>
						<button
							class="account-select__option"
							:class="{
								'account-select__option--active':
									account.id === accounts.selectedAccountId
							}"
							type="button"
							@click="selectAccount(account.id)"
						>
							<span>{{ account.login }}</span>
							<Check v-if="account.id === accounts.selectedAccountId" :size="16" />
						</button>
						<button
							class="account-select__delete"
							type="button"
							:title="t('account.delete')"
							:aria-label="t('account.deleteLabel', { login: account.login })"
							@click="deleteAccount(account)"
						>
							<Trash2 :size="15" />
						</button>
					</div>
					<button
						class="account-select__option account-select__option--add"
						type="button"
						@click="openAccountModal"
					>
						<span>{{ t('account.add') }}</span>
						<Plus :size="16" />
					</button>
				</div>
			</div>
		</div>
	</header>
</template>
