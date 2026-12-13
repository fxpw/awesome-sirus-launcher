import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { describe, it, expect, vi } from 'vitest'
import { createAccountService } from '../src/main/accounts/accountService'
import { createSirusApi, SessionExpired, type SirusApi } from '../src/main/accounts/sirusApi'
import { createSecretStore } from '../src/main/secrets/memorySecretStore'
import { launchPlanSchema } from '../src/main/accounts/accountModel'
import { accountListResultSchema, signInInputSchema } from '../src/main/ipc/schemas'
import { targetsForClient } from '../src/shared/launchPlan'

const credentials = { login: 'Test', password: 'only-in-test' }
const hero = { name: 'Метель', id: '9:52', realm: 'Algalon', level: 80, realmId: 9, classId: 8 }
const session = { access: 'test-access', refresh: 'test-refresh', expiresAt: Date.now() + 3600_000 }
function fakeApi(): SirusApi {
	return {
		signIn: async ({ login }) => ({ ...session, access: login }),
		refresh: async (current) => current,
		profile: async (current) => ({ login: current.access, characters: [hero] }),
		ticket: async () => 'TESTONLYTESTONLY'
	}
}

async function setup(api: SirusApi = fakeApi()) {
	const root = await mkdtemp(join(tmpdir(), 'asl-accounts-'))
	const store = createSecretStore()
	const service = createAccountService(() => root, store, api)
	const wow = join(root, 'client')
	for (const folder of ['WTF', 'Data', 'Interface'])
		await mkdir(join(wow, folder), { recursive: true })
	await writeFile(join(wow, 'run.exe'), '')
	const config = join(wow, 'WTF', 'Config.wtf')
	const account = async (login: string) => {
		await service.signIn({ ...credentials, login })
		const found = (await service.list()).accounts.find((a) => a.login === login)
		if (!found) throw new Error('test profile not found')
		return found.id
	}
	return { root, store, service, wow, config, account }
}

describe('Sirus sign-in', () => {
	it('handles a second factor, filters the public result and keeps equal GUIDs on separate realms', async () => {
		const responses = [
			Response.json({ error: 'invalid_tfa_token' }, { status: 400 }),
			Response.json({ error: 'invalid_tfa_token' }, { status: 400 }),
			Response.json({
				access_token: session.access,
				refresh_token: session.refresh,
				expires_in: 3600
			}),
			Response.json({ username: 'Test', unused: 'private-field' }),
			Response.json({
				characters: [9, 10].map((realm_id) => ({
					guid: 52,
					name: 'Метель',
					realm_id,
					level: 80,
					class: 8,
					realm_short: 'Algalon'
				}))
			})
		]
		const request = vi.fn<typeof fetch>(async (url, init) => {
			expect(new URL(String(url)).origin).toBe('https://api.sirus.su')
			expect(init?.redirect).toBe('error')
			return responses.shift()!
		})
		const { service, root, store } = await setup(createSirusApi({ id: 'test' }, request))
		expect(await service.signIn(credentials)).toEqual({ kind: 'code' })
		expect(await service.signIn({ ...credentials, code: '000000' })).toEqual({
			kind: 'invalidCode'
		})
		expect((await service.list()).accounts).toEqual([])
		const result = await service.signIn({ ...credentials, code: '123456' })
		expect(result.kind).toBe('signedIn')
		const account = accountListResultSchema.parse(await service.list()).accounts[0]
		expect(account.sirus?.characters.map((c) => c.id)).toEqual(['9:52', '10:52'])
		expect(await store.has('sirus-session:' + account.id)).toBe(true)
		const persisted = await readFile(join(root, 'accounts.json'), 'utf8')
		for (const value of [
			credentials.password,
			'123456',
			session.access,
			session.refresh,
			'private-field'
		]) {
			expect(persisted + JSON.stringify(result)).not.toContain(value)
		}
	})
	it('does not echo the response body or retry invalid credentials', async () => {
		const request = vi.fn(async () =>
			Response.json({ error: 'invalid_grant', description: 'private-field' }, { status: 400 })
		)
		const api = createSirusApi({ id: 'test' }, request)
		await expect(api.signIn(credentials)).rejects.toThrow(/^Проверьте логин и пароль Sirus\.$/)
		expect(request).toHaveBeenCalledTimes(1)
	})
	it('rotates an expired session once and remembers favorites after sign-in', async () => {
		const api = fakeApi()
		const renew = vi.fn(api.refresh)
		api.refresh = renew
		const original = api.profile
		const { account, service } = await setup(api)
		const id = await account('Main')
		await service.favorite({ accountId: id, characterId: hero.id })
		api.profile = vi.fn(original).mockRejectedValueOnce(new SessionExpired())
		await service.refresh({ accountId: id })
		expect(renew).toHaveBeenCalledTimes(1)
		expect(await account('Main')).toBe(id)
		expect((await service.list()).accounts[0].sirus?.favorites).toEqual([hero.id])
	})
	it('requires reauthentication when renewal fails and refuses a different identity', async () => {
		const api = fakeApi()
		const { account, service, store } = await setup(api)
		const id = await account('Main')
		const profile = api.profile
		api.profile = async () => {
			throw new SessionExpired()
		}
		api.refresh = async () => {
			throw new SessionExpired()
		}
		await expect(service.refresh({ accountId: id })).rejects.toThrow(/истекла/)
		expect((await service.list()).accounts[0].sirus?.expired).toBe(true)
		expect(await store.has('sirus-session:' + id)).toBe(false)
		api.profile = profile
		await expect(service.signIn({ ...credentials, accountId: id })).rejects.toThrow(/выбранный/)
		expect(await account('Main')).toBe(id)
		expect((await service.list()).accounts[0].sirus?.expired).toBe(false)
	})
	it('rejects malformed launch tickets and gets a fresh ticket for each launch', async () => {
		const responses = ['invalid', 'AAAABBBBCCCCDDDD', 'AAAAEEEEFFFFGGGG']
		const request = vi.fn<typeof fetch>(async () => Response.json({ token: responses.shift() }))
		const api = createSirusApi({ id: 'test' }, request)
		await expect(api.ticket(session)).rejects.toThrow(/ключ запуска/)
		expect(await api.ticket(session)).toEqual('AAAABBBBCCCCDDDD')
		expect(await api.ticket(session)).toEqual('AAAAEEEEFFFFGGGG')
		expect(request.mock.calls[0][0]).toBe('https://api.sirus.su/api/launcher/login')
		expect(request.mock.calls[0][1]?.method).toBe('POST')
	})
	it('keeps local accounts available without an OAuth registration', async () => {
		const { root, store } = await setup()
		const local = createAccountService(() => root, store)
		await local.add(credentials)
		await expect(local.signIn(credentials)).rejects.toThrow(/не настроен/)
		expect((await local.list()).accounts).toHaveLength(1)
	})
})

describe('Sirus launcher plans', () => {
	it('retains the legacy selection when another client adds a local profile or launches manually', async () => {
		const { root, store, wow, config } = await setup()
		const local = createAccountService(() => root, store)
		const old = await local.add(credentials)
		const next = await local.add({ ...credentials, login: 'Second', clientId: 'ptr' })
		expect(targetsForClient(next, 'main')).toEqual([{ accountId: old.selectedAccountId }])
		expect(targetsForClient(next, 'ptr')).toEqual([{ accountId: next.accounts[1].id }])
		await local.prepare(wow, 'ptr', false)
		expect(await readFile(config, 'utf8')).toContain('SET accountName "Second"')
		await local.prepare(wow, 'ptr', true)
		expect(await readFile(config, 'utf8')).not.toContain(credentials.password)
		expect(await local.list()).toEqual(next)
		await local.prepare(wow, 'main', false)
		expect(await readFile(config, 'utf8')).toContain('SET accountName "Test"')
	})
	it('allows a manual launch if profile data is damaged and preserves other config entries', async () => {
		const { root, service, config, wow } = await setup()
		await writeFile(join(root, 'accounts.json'), JSON.stringify({ accounts: [null] }))
		const other = 'SET accountAutoLogin "0"\r\nSET gxWindow "1"\r\n'
		await writeFile(config, '\uFEFFSET accountName "old"\r\n' + other)
		await expect(service.prepare(wow, 'main', false)).rejects.toThrow(/Повреждены/)
		expect(await service.prepare(wow, 'main', true)).toEqual([[]])
		expect(await readFile(config, 'utf8')).toBe('\uFEFF' + other)
	})
	it('selects two distinct accounts and preserves a separate choice for each client', async () => {
		const { account, service, root, store, wow, config } = await setup()
		const main = await account('Main')
		const alt = await account('Alt')
		const targets = [main, alt].map((accountId) => ({ accountId, characterId: hero.id }))
		await service.plan({ clientId: 'main', targets })
		await service.plan({ clientId: 'ptr', targets: [{ accountId: alt }] })
		const text =
			'SET realmName "ProxyEU Algalon"\r\nSET accountName "old"\r\nSET readTerminationWithoutNotice "old"\r\nSET gxWindow "1"\r\n'
		await writeFile(config, text)
		const restarted = createAccountService(() => root, store, fakeApi())
		const launches = await restarted.prepare(wow, 'main', false)
		expect(launches).toHaveLength(2)
		expect(launches.map((args) => args[1])).toEqual(['Main', 'Alt'])
		expect(launches[0]).toContain('139')
		expect(launches[0]).toContain('Метель')
		expect((await restarted.prepare(wow, 'ptr', false))[0]).not.toContain('-char')
		expect(await readFile(config, 'utf8')).toBe(
			'SET realmName "ProxyEU Algalon"\r\nSET gxWindow "1"\r\n'
		)
		expect(
			(await readdir(join(wow, 'WTF'))).filter((name) => name.endsWith('.bak'))
		).toHaveLength(1)
		expect(await restarted.prepare(wow, 'main', true)).toEqual([[]])
		const after = await restarted.delete({ accountId: alt })
		expect(targetsForClient(after, 'main')).toEqual([targets[0]])
		expect(targetsForClient(after, 'ptr')).toEqual([])
		expect(await store.has('sirus-session:' + alt)).toBe(false)
	})
	it('rejects invalid plans, unsupported IPC fields and missing characters before launch', async () => {
		const api = fakeApi(),
			{ service, account, wow } = await setup(api)
		const id = await account('Test')
		const target = { accountId: id, characterId: hero.id }
		expect(
			launchPlanSchema.safeParse({ clientId: 'main', targets: [target, target, target] })
				.success
		).toBe(false)
		expect(
			launchPlanSchema.safeParse({ clientId: 'main', targets: [{ ...target, args: [] }] })
				.success
		).toBe(false)
		expect(signInInputSchema.safeParse({ ...credentials, code: 'xx' }).success).toBe(false)
		await expect(service.plan({ clientId: 'main', targets: [target, target] })).rejects.toThrow(
			/разных/
		)
		await service.plan({ clientId: 'main', targets: [target] })
		api.profile = async () => ({ login: 'Test', characters: [] })
		await expect(service.prepare(wow, 'main', false)).rejects.toThrow(/недоступен/)
	})
})
