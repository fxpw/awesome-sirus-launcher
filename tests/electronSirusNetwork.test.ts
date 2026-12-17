import { EventEmitter } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import type { ClientRequestConstructorOptions, Session } from 'electron'
import { describe, it, expect, vi } from 'vitest'
import { createSirusNetwork } from '../src/main/addons/electronSirusNetwork'
import { createGitHubNetworkService } from '../src/main/github/githubNetworkService'
import { defaultLauncherSettings } from '../src/core/settings/launcherSettings'
import { sirusCatalogUrl } from '../src/core/addons/sirusCatalog'

const { request, sirus } = vi.hoisted(() => ({ request: vi.fn(), sirus: { fetch: vi.fn() } }))
vi.mock('electron', () => ({ net: { request }, session: { fromPartition: () => sirus } }))

describe('Sirus networking in Electron', () => {
	it('switches sessions on redirects, keeps the configured proxy on fallback and releases the session on failure', async () => {
		const dir = await mkdtemp(join(tmpdir(), 'asl-electron-network-'))
		const target = join(dir, 'Gatherer.zip')
		const settings = {
			...defaultLauncherSettings,
			githubProxyEnabled: true,
			githubProxyUrl: 'socks5://127.0.0.1:1080'
		}
		const github = {
			setProxy: vi.fn(),
			closeAllConnections: vi.fn(),
			fetch: vi.fn()
		} as unknown as Session
		const network = createGitHubNetworkService(
			{ get: async () => settings, save: vi.fn(), update: vi.fn() },
			() => github
		)
		const service = createSirusNetwork(network)
		const bytes = Buffer.from('PK\u0003\u0004data')
		const steps: ClientRequestConstructorOptions[] = []
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
		try {
			sirus.fetch.mockResolvedValueOnce(Response.json([{ name: 'Gatherer' }]))
			expect(await service.getJson(sirusCatalogUrl)).toEqual([{ name: 'Gatherer' }])
			expect(sirus.fetch).toHaveBeenCalledWith(
				sirusCatalogUrl,
				expect.objectContaining({ credentials: 'omit', redirect: 'error' })
			)
			request.mockImplementation((options: ClientRequestConstructorOptions) => {
				const req = new EventEmitter()
				steps.push(options)
				return Object.assign(req, {
					abort: vi.fn(),
					end: () => {
						const host = new URL(options.url!).hostname
						if (host === 'sirus.su' || host === 'github.com') {
							const to =
								host === 'sirus.su'
									? 'https://github.com/sirus-addons/Gatherer/releases/download/tag/Gatherer.zip'
									: 'https://release-assets.githubusercontent.com/download?sig=private'
							req.emit('redirect', 302, 'GET', to)
							req.emit('error', new Error('Redirect was cancelled'))
						} else if (host === 'release-assets.githubusercontent.com') {
							req.emit('error', new Error('net::ERR_CONNECTION_RESET'))
						} else {
							req.emit(
								'response',
								Object.assign(Readable.from([bytes]), {
									statusCode: 200,
									headers: {}
								})
							)
						}
						req.emit('close')
					}
				})
			})
			await service.download(sirusCatalogUrl + '/download/Gatherer', target)
			expect(await readFile(target)).toEqual(bytes)
			expect(steps.map((o) => o.session)).toEqual([sirus, github, github, github])
			for (const step of steps) {
				expect(step).toMatchObject({
					credentials: 'omit',
					redirect: 'manual',
					method: 'GET'
				})
				expect(step).not.toHaveProperty('headers')
			}
			expect(github.setProxy).toHaveBeenCalledExactlyOnceWith({
				mode: 'fixed_servers',
				proxyRules: settings.githubProxyUrl
			})
			vi.mocked(github.fetch).mockResolvedValueOnce(
				new Response(null, { headers: { 'content-type': 'application/zip' } })
			)
			await expect(service.testConnection()).rejects.toThrow(
				'release-assets.githubusercontent.com'
			)
			expect(steps.slice(4).map((o) => o.method)).toEqual(['HEAD', 'HEAD'])
			await expect(
				service.download('https://example.test/other', target)
			).rejects.toMatchObject({ code: 'SIRUS_REDIRECT' })
			settings.githubProxyEnabled = false
			await network.withSession(async (session, proxy) => {
				expect(session).toBe(github)
				expect(proxy).toBe(false)
			})
			expect(github.setProxy).toHaveBeenLastCalledWith({ mode: 'system' })
		} finally {
			warn.mockRestore()
			await rm(dir, { recursive: true, force: true })
		}
	})
})
