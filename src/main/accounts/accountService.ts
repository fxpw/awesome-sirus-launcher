import { randomUUID } from 'node:crypto'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { existsSync } from 'node:fs'
import type {
	AccountListResult,
	AccountSummary,
	WowFlavor,
	LaunchPlan,
	SignInResult,
	SirusSignIn,
	CharacterFavorite,
	AddAccountInput,
	DeleteAccountInput,
	SelectAccountInput
} from '@shared/contracts'
import { updateAccountConfigText } from '@core/accounts/configWtf'
import { isRecord } from '@core/isRecord'
import { validateWowPath } from '@core/wow/wowPaths'
import { readJsonFile, writeJsonFile } from '@main/files/jsonFile'
import type { SecretStore } from '@main/secrets/memorySecretStore'

import { profileSchema, launchPlanSchema } from './accountModel'
import { createSirusProfiles, findAccount, validateTargets, sessionKey } from './sirusProfiles'
import { SessionExpired, type SirusApi } from './sirusApi'
import { targetsForClient } from '@shared/launchPlan'
import { gameArgs, readLaunchConfig } from './launchConfig'

type AccountFile = AccountListResult

export interface AccountService {
	list(): Promise<AccountListResult>
	signIn(input: SirusSignIn): Promise<SignInResult>
	refresh(input: SelectAccountInput): Promise<AccountListResult>
	favorite(input: CharacterFavorite): Promise<AccountListResult>
	plan(input: LaunchPlan): Promise<AccountListResult>
	prepare(
		wowPath: string,
		clientId: string,
		manual: boolean,
		flavor?: WowFlavor
	): Promise<string[][]>
	add(input: AddAccountInput): Promise<AccountListResult>
	select(input: SelectAccountInput): Promise<AccountListResult>
	delete(input: DeleteAccountInput): Promise<AccountListResult>
	applySelectedToWowConfig(wowPath: string): Promise<void>
}

export function createAccountService(
	getUserDataPath: () => string,
	secretStore: SecretStore,
	api?: SirusApi
): AccountService {
	const getFilePath = () => join(getUserDataPath(), 'accounts.json')

	const profiles = api ? createSirusProfiles(api, secretStore) : undefined
	function online() {
		if (!profiles) throw new Error('Вход Sirus для этой сборки не настроен.')
		return profiles
	}
	function toListResult(data: AccountFile): AccountListResult {
		const selectedAccountId = data.accounts.some((a) => a.id === data.selectedAccountId)
			? data.selectedAccountId
			: undefined
		return { ...data, selectedAccountId, ...(profiles ? { sirusAvailable: true } : {}) }
	}
	function setPlan(data: AccountFile, input: LaunchPlan) {
		data.plans = [...(data.plans ?? []).filter((p) => p.clientId !== input.clientId), input]
	}
	async function persist(data: AccountFile) {
		await writeJsonFile(getFilePath(), data)
		return toListResult(data)
	}
	async function applyLocal(wowPath: string, account: AccountSummary, flavor?: WowFlavor) {
		if (account.sirus) throw new Error('Для профиля Sirus требуется онлайн-вход.')
		const password = await secretStore.get(createAccountPasswordKey(account.id))
		if (!password) throw new Error('Пароль выбранного аккаунта не найден')

		const validation = validateWowPath(wowPath, flavor)
		if (!validation.valid) {
			throw new Error(`Клиент WoW не готов: ${validation.missing.join(', ')}`)
		}

		const configText = existsSync(validation.configWtfPath)
			? await readFile(validation.configWtfPath, 'utf8')
			: ''
		const preview = updateAccountConfigText(configText, {
			login: account.login,
			password
		})
		if (!preview.changed) return

		await mkdir(dirname(validation.configWtfPath), { recursive: true })
		if (existsSync(validation.configWtfPath)) {
			await copyFile(
				validation.configWtfPath,
				`${validation.configWtfPath}.${new Date().toISOString().replaceAll(':', '-')}.bak`
			)
		}
		await writeFile(validation.configWtfPath, preview.text, 'utf8')
	}

	async function refreshProfile(
		data: AccountFile,
		account: AccountSummary,
		launch = false,
		characterId?: string
	) {
		try {
			return await online().refresh(account, launch, characterId)
		} catch (e) {
			if (e instanceof SessionExpired && account.sirus) {
				account.sirus.expired = true
				await secretStore.delete(sessionKey(account.id))
			}
			throw e
		} finally {
			await persist(data)
		}
	}

	return {
		async signIn(input) {
			const data = await readAccounts(getFilePath())
			const kind = await online().signIn(data, input)
			if (kind !== 'signedIn') return { kind }
			return { kind, list: await persist(data) }
		},
		async refresh({ accountId }) {
			const data = await readAccounts(getFilePath())
			await refreshProfile(data, findAccount(data, accountId))
			return toListResult(data)
		},
		async favorite(input) {
			const data = await readAccounts(getFilePath())
			const profile = findAccount(data, input.accountId).sirus
			if (!profile?.characters.some((c) => c.id === input.characterId))
				throw new Error('Персонаж не найден')
			const selected = new Set(profile.favorites)
			if (!selected.delete(input.characterId)) selected.add(input.characterId)
			profile.favorites = [...selected]
			return persist(data)
		},
		async plan(input) {
			const data = await readAccounts(getFilePath())
			validateTargets(data, input.targets)
			setPlan(data, input)
			return persist(data)
		},
		async prepare(wowPath, clientId, manual, flavor) {
			if (manual) {
				const config = await readLaunchConfig(wowPath)
				await config.clearLegacyLogin()
				return [[]]
			}
			const data = await readAccounts(getFilePath())
			const targets = targetsForClient(data, clientId)
			validateTargets(data, targets)
			const first = targets[0] && findAccount(data, targets[0].accountId)
			if (first && !first.sirus) {
				await applyLocal(wowPath, first, flavor)
				return [[]]
			}
			if (!targets.length && !data.plans?.some((p) => p.clientId === clientId)) return [[]]
			const tickets = []
			for (const target of targets) {
				const account = findAccount(data, target.accountId)
				const ticket = await refreshProfile(data, account, true, target.characterId)
				if (!ticket) throw new Error('Не удалось подготовить вход.')
				tickets.push(ticket)
			}
			const config = await readLaunchConfig(wowPath)
			const args = tickets.map((ticket) => gameArgs(ticket, config.offset))
			await config.clearLegacyLogin()
			return args.length ? args : [[]]
		},
		async list() {
			return toListResult(await readAccounts(getFilePath()))
		},
		async add(input) {
			const data = await readAccounts(getFilePath())
			const account: AccountSummary = {
				id: randomUUID(),
				login: input.login.trim()
			}

			if (!account.login) throw new Error('Логин аккаунта пустой')

			data.accounts.push(account)
			if (input.clientId)
				setPlan(data, { clientId: input.clientId, targets: [{ accountId: account.id }] })
			else data.selectedAccountId = account.id
			await secretStore.set(createAccountPasswordKey(account.id), input.password)
			await writeJsonFile(getFilePath(), data)

			return toListResult(data)
		},
		async select(input) {
			const data = await readAccounts(getFilePath())
			if (!data.accounts.some((account) => account.id === input.accountId)) {
				throw new Error('Аккаунт не найден')
			}

			data.selectedAccountId = input.accountId
			await writeJsonFile(getFilePath(), data)

			return toListResult(data)
		},
		async delete(input) {
			const data = await readAccounts(getFilePath())
			const account = data.accounts.find((item) => item.id === input.accountId)
			if (!account) throw new Error('Аккаунт не найден')

			await secretStore.delete(
				account.sirus ? sessionKey(account.id) : createAccountPasswordKey(account.id)
			)
			for (const plan of data.plans ?? [])
				plan.targets = plan.targets.filter((t) => t.accountId !== account.id)
			data.accounts = data.accounts.filter((item) => item.id !== account.id)
			if (data.selectedAccountId === account.id) delete data.selectedAccountId
			await writeJsonFile(getFilePath(), data)

			return toListResult(data)
		},
		async applySelectedToWowConfig(wowPath) {
			const data = await readAccounts(getFilePath())
			if (data.selectedAccountId)
				await applyLocal(wowPath, findAccount(data, data.selectedAccountId))
		}
	}
}

async function readAccounts(filePath: string): Promise<AccountFile> {
	const data = await readJsonFile(filePath)
	if (!isRecord(data)) return { accounts: [] }

	const accounts = profileSchema.array().safeParse(data.accounts ?? [])
	const plans = launchPlanSchema.array().optional().safeParse(data.plans)
	if (!accounts.success || !plans.success)
		throw new Error('Повреждены данные профилей. Для запуска выберите «Без автовхода».')
	return {
		selectedAccountId: accounts.data.find((account) => account.id === data.selectedAccountId)
			?.id,
		accounts: accounts.data,
		plans: plans.data
	}
}

function createAccountPasswordKey(accountId: string): string {
	return `account-password:${accountId}`
}
