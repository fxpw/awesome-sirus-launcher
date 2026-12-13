import { computed, ref, type Ref } from 'vue'
import type {
	AccountListResult,
	AccountSummary,
	LaunchTarget,
	SirusCharacter
} from '@shared/contracts'
import { targetsForClient } from '@shared/launchPlan'
import { launcherApi } from '@renderer/api/launcherApi'
import { getUserErrorMessage } from '@renderer/shared/errors'
import { useLocale } from './useLocale'

export function useRoster(accounts: Ref<AccountListResult>, clientId: string) {
	const { t } = useLocale()
	const api = launcherApi.accounts
	const mode = ref<'roster' | 'local' | 'online'>('roster')
	const login = ref('')
	const password = ref('')
	const code = ref('')
	const needsCode = ref(false)
	const busy = ref(false)
	const error = ref('')
	const reauth = ref<string>()
	const query = ref('')
	const targets = computed(() => targetsForClient(accounts.value, clientId))

	function show(next: typeof mode.value, account?: AccountSummary) {
		if (busy.value) return
		login.value = account?.login ?? ''
		password.value = ''
		code.value = ''
		needsCode.value = false
		reauth.value = account?.id
		error.value = ''
		mode.value = next
	}

	async function perform(action: () => Promise<AccountListResult | undefined>) {
		if (busy.value) return
		busy.value = true
		error.value = ''
		try {
			const list = await action()
			if (list) accounts.value = list
		} catch (e) {
			error.value = getUserErrorMessage(e, t('account.saveError'))
			const latest = await api.list().catch(() => undefined)
			if (latest) accounts.value = latest
		} finally {
			busy.value = false
		}
	}

	async function submit() {
		if (
			!login.value.trim() ||
			!password.value ||
			(needsCode.value && !/^\d{6}$/.test(code.value))
		)
			return
		await perform(async () => {
			const credentials = { login: login.value.trim(), password: password.value }
			if (mode.value === 'local') {
				accounts.value = await api.add({ ...credentials, clientId })
			} else {
				const result = await api.signIn({
					...credentials,
					accountId: reauth.value,
					code: code.value || undefined
				})
				if (result.kind !== 'signedIn') {
					needsCode.value = true
					code.value = ''
					if (result.kind === 'invalidCode') error.value = t('roster.invalidCode')
					return
				}
				accounts.value = result.list
			}
			login.value = ''
			password.value = ''
			code.value = ''
			query.value = ''
			mode.value = 'roster'
		})
	}
	function setPlan(next: LaunchTarget[]) {
		// The previously selected targets may be Vue proxies. Send plain values across IPC.
		const targets = next.map(({ accountId, characterId }) => ({ accountId, characterId }))
		return perform(() => api.plan({ clientId, targets }))
	}
	function selected(accountId: string, characterId?: string) {
		return targets.value.some(
			(target) => target.accountId === accountId && target.characterId === characterId
		)
	}
	function toggle(accountId: string, characterId: string) {
		const others = targets.value.filter(
			(target) => target.accountId !== accountId && target.characterId
		)
		if (selected(accountId, characterId)) return setPlan(others)
		if (others.length >= 2) {
			error.value = t('roster.limit')
			return
		}
		return setPlan([...others, { accountId, characterId }])
	}
	function favorite(accountId: string, characterId: string) {
		return perform(() => api.favorite({ accountId, characterId }))
	}
	function remove(account: AccountSummary) {
		if (
			!confirm(
				t(account.sirus ? 'roster.confirm' : 'account.deleteConfirm', {
					login: account.login
				})
			)
		)
			return
		return perform(() => api.delete({ accountId: account.id }))
	}
	function refresh(accountId: string) {
		return perform(() => api.refresh({ accountId }))
	}
	function characters(profile: NonNullable<AccountSummary['sirus']>) {
		const favorites = new Set(profile.favorites)
		const filter = query.value.toLocaleLowerCase().trim()
		const match = (character: SirusCharacter) =>
			[character.name, character.realm].some((value) =>
				value.toLocaleLowerCase().includes(filter)
			)
		return profile.characters
			.filter(match)
			.sort(
				(a, b) =>
					Number(favorites.has(b.id)) - Number(favorites.has(a.id)) ||
					a.name.localeCompare(b.name, 'ru')
			)
	}
	return {
		mode,
		login,
		password,
		code,
		needsCode,
		busy,
		error,
		query,
		targets,
		show,
		submit,
		setPlan,
		selected,
		toggle,
		favorite,
		remove,
		refresh,
		characters
	}
}
