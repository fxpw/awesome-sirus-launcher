import { z } from 'zod'
import type { SirusCharacter, SirusSignIn } from '@shared/contracts'
import { gameAccountSchema, nameSchema } from './accountModel'

export const sessionSchema = z.object({
	access: z.string().min(1),
	refresh: z.string().min(1),
	expiresAt: z.number()
})
export type SirusSession = z.infer<typeof sessionSchema>
export class SessionExpired extends Error {
	constructor() {
		super('Сессия Sirus истекла. Войдите снова.')
	}
}
export interface SirusApi {
	signIn(input: SirusSignIn): Promise<SirusSession | 'code' | 'invalidCode'>
	refresh(session: SirusSession): Promise<SirusSession>
	profile(session: SirusSession): Promise<{ login: string; characters: SirusCharacter[] }>
	ticket(session: SirusSession): Promise<string>
}

const positive = z.coerce.number().int().positive()
const characterSchema = z.object({
	guid: positive,
	realm_id: positive.max(255),
	name: nameSchema,
	realm: z.string().trim().optional(),
	realm_short: z.string().trim().optional(),
	level: z.coerce.number().int().nonnegative().catch(0),
	class: z.coerce.number().int().catch(0)
})

function parseCharacters(data: unknown) {
	const list = z.object({ characters: z.array(z.unknown()) }).safeParse(data)
	if (!list.success) throw new Error('Sirus не вернул список персонажей')
	const roster = new Map<string, SirusCharacter>()
	for (const raw of list.data.characters) {
		const item = characterSchema.safeParse(raw)
		if (!item.success) continue
		const c = item.data
		const id = c.realm_id + ':' + c.guid
		roster.set(id, {
			id,
			name: c.name,
			realmId: c.realm_id,
			realm: c.realm_short || c.realm || String(c.realm_id),
			level: c.level,
			classId: c.class
		})
	}
	if (list.data.characters.length && !roster.size)
		throw new Error('Не удалось прочитать список персонажей Sirus')
	return [...roster.values()]
}

export function createSirusApi(
	client: { id: string; secret?: string },
	request: typeof fetch = fetch
): SirusApi {
	async function call(path: string, session?: SirusSession, body?: Record<string, string>) {
		const headers: Record<string, string> = {
			Accept: 'application/json',
			'Content-Type': 'application/json'
		}
		if (session) headers.Authorization = 'Bearer ' + session.access
		try {
			const response = await request('https://api.sirus.su' + path, {
				method: body ? 'POST' : 'GET',
				headers,
				body: body ? JSON.stringify(body) : undefined,
				redirect: 'error',
				signal: AbortSignal.timeout(15000)
			})
			const json: unknown = await response.json().catch(() => null)
			return { status: response.status, ok: response.ok, json }
		} catch {
			throw new Error('Нет соединения с Sirus. Проверьте сеть и повторите попытку.')
		}
	}
	async function authorize(fields: Record<string, string>, previous?: SirusSession) {
		const response = await call('/oauth/token', undefined, {
			client_id: client.id,
			...(client.secret ? { client_secret: client.secret } : {}),
			...fields
		})
		if (response.status === 429) throw new Error('Слишком много попыток. Попробуйте позже.')
		if (!response.ok) {
			const reason = z.object({ error: z.string() }).safeParse(response.json).data?.error
			if (reason === 'invalid_client')
				throw new Error('Sirus отклонил регистрацию приложения.')
			if (previous && (response.status === 401 || reason === 'invalid_grant'))
				throw new SessionExpired()
			if (!previous && reason === 'invalid_tfa_token')
				return fields.token ? ('invalidCode' as const) : ('code' as const)
			if (!previous && reason === 'invalid_grant')
				throw new Error('Проверьте логин и пароль Sirus.')
			throw new Error('Не удалось авторизоваться в Sirus. Повторите попытку позже.')
		}
		const parsed = z
			.object({
				access_token: z.string().min(1),
				refresh_token: z.string().min(1).optional(),
				expires_in: positive
			})
			.safeParse(response.json)
		if (!parsed.success) throw new Error('Некорректный ответ авторизации Sirus')
		const refresh = parsed.data.refresh_token ?? previous?.refresh
		if (!refresh) throw new Error('Sirus не подтвердил продление сессии.')
		return {
			access: parsed.data.access_token,
			refresh,
			expiresAt: Date.now() + parsed.data.expires_in * 1000
		}
	}

	async function read(path: string, session: SirusSession, post = false) {
		const response = await call(path, session, post ? {} : undefined)
		if (response.status === 401 || response.status === 403) throw new SessionExpired()
		if (response.status === 429)
			throw new Error('Слишком много запросов к Sirus. Попробуйте позже.')
		if (!response.ok) throw new Error('Sirus временно недоступен. Повторите попытку позже.')
		return response.json
	}
	return {
		signIn: ({ login, password, code }) =>
			authorize({
				grant_type: 'password',
				username: login,
				password,
				scope: '*',
				...(code ? { token: code } : {})
			}),
		async refresh(session) {
			const next = await authorize(
				{ grant_type: 'refresh_token', refresh_token: session.refresh, scope: '*' },
				session
			)
			if (typeof next === 'string') throw new SessionExpired()
			return next
		},
		async profile(session) {
			const user = z
				.object({ username: gameAccountSchema })
				.safeParse(await read('/api/user', session))
			if (!user.success) throw new Error('Sirus не вернул имя игрового аккаунта.')
			const characters = parseCharacters(await read('/api/launcher/characters', session))
			return { login: user.data.username, characters }
		},
		async ticket(session) {
			const result = z
				.object({ token: z.string().regex(/^[A-Z2-7]{16}$/) })
				.safeParse(await read('/api/launcher/login', session, true))
			if (!result.success) throw new Error('Sirus не выдал одноразовый ключ запуска.')
			return result.data.token
		}
	}
}
