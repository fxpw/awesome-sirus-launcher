import { randomUUID } from 'node:crypto'
import type {
	AccountSummary,
	LaunchTarget,
	SirusSignIn,
	AccountListResult
} from '@shared/contracts'
import type { SecretStore } from '@main/secrets/memorySecretStore'
import { sessionSchema, SessionExpired, type SirusSession, type SirusApi } from './sirusApi'

export function findAccount(data: AccountListResult, id: string) {
	const item = data.accounts.find((account) => account.id === id)
	if (!item) throw new Error('Аккаунт не найден')
	return item
}

export function validateTargets(data: AccountListResult, targets: LaunchTarget[]) {
	const names = new Set<string>()
	if (targets.length > 2) throw new Error('Можно выбрать не более двух окон')
	for (const target of targets) {
		const account = findAccount(data, target.accountId)
		const login = account.login.toLowerCase()
		if (names.has(login)) throw new Error('Выберите персонажей разных аккаунтов')
		names.add(login)
		if (targets.length === 2 && !target.characterId)
			throw new Error('Для двух окон выберите двух персонажей')
		if (
			target.characterId &&
			!account.sirus?.characters.some((c) => c.id === target.characterId)
		)
			throw new Error('Персонаж не найден. Обновите список.')
	}
}

export const sessionKey = (id: string) => 'sirus-session:' + id
function applyRoster(
	account: AccountSummary,
	characters: NonNullable<AccountSummary['sirus']>['characters']
) {
	const valid = new Set(characters.map((c) => c.id))
	const favorites = account.sirus?.favorites.filter((id) => valid.has(id)) ?? []
	account.sirus = { characters, favorites, expired: false }
}

export function createSirusProfiles(api: SirusApi, store: SecretStore) {
	async function save(id: string, session: SirusSession) {
		await store.set(sessionKey(id), JSON.stringify(session))
	}

	async function useSession<T>(
		account: AccountSummary,
		fn: (session: SirusSession) => Promise<T>
	) {
		if (!account.sirus || account.sirus.expired) throw new SessionExpired()
		const raw = await store.get(sessionKey(account.id))
		let parsed: unknown
		try {
			parsed = JSON.parse(raw ?? 'null')
		} catch {
			parsed = null
		}
		const stored = sessionSchema.safeParse(parsed)
		if (!stored.success) throw new SessionExpired()
		const original = stored.data
		async function renew() {
			const renewed = await api.refresh(original)
			await save(account.id, renewed)
			return renewed
		}
		if (original.expiresAt <= Date.now() + 60000) return fn(await renew())
		try {
			return await fn(original)
		} catch (e) {
			if (!(e instanceof SessionExpired)) throw e
			return fn(await renew())
		}
	}

	return {
		async signIn(data: AccountListResult, input: SirusSignIn) {
			const session = await api.signIn(input)
			if (typeof session === 'string') return session
			const profile = await api.profile(session)
			const match = data.accounts.find(
				(a) => a.sirus && a.login.toLowerCase() === profile.login.toLowerCase()
			)
			if (input.accountId && input.accountId !== match?.id)
				throw new Error('Войдите именно в выбранный аккаунт Sirus.')
			const account = match ?? { id: randomUUID(), login: profile.login }
			await save(account.id, session)
			applyRoster(account, profile.characters)
			if (!match) data.accounts.push(account)
			return 'signedIn' as const
		},
		async refresh(account: AccountSummary, launch = false, characterId?: string) {
			return useSession(account, async (session) => {
				const profile = await api.profile(session)
				if (profile.login.toLowerCase() !== account.login.toLowerCase())
					throw new SessionExpired()
				applyRoster(account, profile.characters)
				const character = profile.characters.find((c) => c.id === characterId)
				if (characterId && !character)
					throw new Error('Персонаж недоступен. Выберите другого персонажа.')
				return launch
					? { account: profile.login, character, key: await api.ticket(session) }
					: undefined
			})
		}
	}
}
