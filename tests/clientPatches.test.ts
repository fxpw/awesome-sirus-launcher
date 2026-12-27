import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
	type ClientPatchManifestFile,
	createClientPatchTargetPath,
	detectClientPatchListType,
	findClientPatchTypeEvidence,
	getClientPatchFileKey,
	normalizeClientPatchDeleteList,
	normalizeClientPatchListType,
	normalizeClientPatchManifest,
	normalizeClientPatchTypes,
	selectClientPatchObsoleteCandidates
} from '../src/core/clientPatches/clientPatches'
import {
	applyLauncherSettingsPatch,
	normalizeLauncherSettings
} from '../src/core/settings/launcherSettings'
import { clientUpdateProgressSchema } from '../src/main/ipc/schemas'
import {
	clientPatchListSourceUrls,
	type ClientUpdateProgress,
	clientPatchSourceUrls
} from '../src/shared/contracts'
import {
	createClientPatchService,
	type ClientMd5Cache,
	type FetchJson
} from '../src/main/clientPatches/clientPatchService'
import { createFileClientMd5Cache } from '../src/main/clientPatches/clientMd5Cache'
import type { SettingsStore } from '../src/main/settings/fileSettingsStore'

describe('client patches core', () => {
	it('rejects invalid byte counts before starting a transfer', () => {
		const patch = createManifestFile('a.mpq', '/Data/', 'A')
		expect(() => normalizeClientPatchManifest({ patches: [{ ...patch, size: 0.5 }] })).toThrow(
			/size/
		)
	})

	it('normalizes Sirus patch manifest response', () => {
		const manifest = normalizeClientPatchManifest({
			patches: [
				{
					filename: 'realmlist.wtf',
					path: '/Data/ruRU/',
					size: 36,
					md5: '6149eaf8791547a8f87454d687a46b29',
					updated_at: '2021-07-24T05:54:29.820303',
					host: 'http://s-patches.pro/api/client/patches/file/'
				}
			]
		})

		expect(manifest).toEqual([
			{
				fileName: 'realmlist.wtf',
				relativePath: '/Data/ruRU/',
				size: 36,
				md5: '6149eaf8791547a8f87454d687a46b29',
				updatedAt: '2021-07-24T05:54:29.820303',
				downloadUrl: 'http://s-patches.pro/api/client/patches/file/'
			}
		])
	})

	it('rejects unsafe client file paths', () => {
		for (const fileName of ['../evil.mpq', 'C:/evil.mpq', 'patch.mpq:stream']) {
			expect(() =>
				createClientPatchTargetPath('F:/wow', { fileName, relativePath: '/Data/' })
			).toThrow('Небезопасный путь файла клиента')
		}
	})

	it('normalizes patch list types and hides the test client', () => {
		expect(normalizeClientPatchListType(' ptr ')).toBe('PTR')
		expect(normalizeClientPatchListType('P T R')).toBe('')
		expect(normalizeClientPatchListType(42)).toBe('')
		expect(
			normalizeClientPatchTypes({
				patch_lists: [
					{ type: 'LIVE', name: '1172', release_at: '2026-11-30T09:31:59.714730' },
					{ type: 'ptr', name: ' OBT Dragonflight UI12 ' },
					{ type: 'Test', name: 'Sirus Reborn' },
					{ type: 'LIVE', name: 'duplicate' },
					{ type: 'bad type', name: 'invalid' },
					null
				]
			})
		).toEqual([
			{ type: 'LIVE', name: '1172', releaseAt: '2026-11-30T09:31:59.714730' },
			{ type: 'PTR', name: 'OBT Dragonflight UI12' }
		])
		expect(normalizeClientPatchTypes({ data: [{ type: 'LIVE' }] })).toEqual([
			{ type: 'LIVE', name: '' }
		])
		expect(normalizeClientPatchTypes([{ type: 'PTR', name: 'DF' }])).toEqual([
			{ type: 'PTR', name: 'DF' }
		])
		expect(() => normalizeClientPatchTypes({ patches: [] })).toThrow(
			'Некорректный список типов клиента'
		)
		expect(() => normalizeClientPatchTypes({ patch_lists: [{ type: 'TEST' }] })).toThrow(
			'Список типов клиента пуст'
		)
	})

	it('uses only files that differ between patch types as detection evidence', () => {
		const manifests = createTypeManifests()
		const [shared, liveA, liveC] = manifests[0].patches
		const [, ptrA, ptrC] = manifests[1].patches

		expect(findClientPatchTypeEvidence(manifests).map(getClientPatchFileKey)).toEqual([
			'data/ruru/patch-ruru-a.mpq',
			'data/ruru/patch-ruru-c.mpq'
		])
		expect(
			detectClientPatchListType(
				manifests,
				sizes([shared, shared.size], [ptrA, ptrA.size], [ptrC, ptrC.size])
			)
		).toBe('PTR')
		expect(
			detectClientPatchListType(manifests, sizes([liveA, liveA.size], [liveC, liveC.size]))
		).toBe('LIVE')
		expect(
			detectClientPatchListType(manifests, sizes([ptrA, ptrA.size], [liveC, liveC.size]))
		).toBe('LIVE')
		expect(detectClientPatchListType(manifests, sizes([shared, shared.size]))).toBe('LIVE')
		expect(
			detectClientPatchListType(
				[
					{ type: 'PTR', patches: manifests[1].patches },
					{ type: 'OTHER', patches: manifests[1].patches }
				],
				new Map()
			)
		).toBe('PTR')
	})

	it('parses the manifest delete list into safe relative paths', () => {
		expect(
			normalizeClientPatchDeleteList({
				delete: [
					{ path: 'Data/patch-0.mpq' },
					{ path: '\\Data\\ruRU\\patch-ruRU-A.mpq' },
					{ path: '/Data/./patch-1.mpq/' },
					{ path: 'Data/../../evil.mpq' },
					{ path: '../evil.mpq' },
					{ path: 'C:/Windows/evil.dll' },
					{ path: 'Data/evil.mpq:stream' },
					{ path: '' },
					{ path: 42 },
					'Data/plain.mpq',
					{ path: 'Data/patch-0.mpq' }
				]
			})
		).toEqual(['Data/patch-0.mpq', 'Data/ruRU/patch-ruRU-A.mpq', 'Data/patch-1.mpq'])
		expect(normalizeClientPatchDeleteList({ patches: [] })).toEqual([])
		expect(normalizeClientPatchDeleteList(null)).toEqual([])
	})

	it('never selects manifest patches or the FPS patch as obsolete candidates', () => {
		const patches = [
			createCorePatch('patch-a.mpq', '/Data/', 'live'),
			createCorePatch('patch-ruRU-a.mpq', '/Data/ruRU/', 'live')
		]
		const deletePaths = [
			'Data/patch-A.mpq',
			'Data/ruRU/patch-ruRU-A.mpq',
			'Data/ruRU/patch-ruRU-[.mpq',
			'data/RURU/PATCH-RURU-[.MPQ',
			'Data/patch-0.mpq'
		]

		expect(selectClientPatchObsoleteCandidates(deletePaths, patches)).toEqual([
			'Data/patch-0.mpq'
		])
		expect(selectClientPatchObsoleteCandidates(deletePaths, [])).toEqual([])
	})
})

describe('client patch service', () => {
	it('blocks legacy manifests, scans, downloads and detection on Reborn before network access', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-client-reborn-'))
		const fetchCalls: string[] = []
		const service = createClientPatchService(
			createMemoryStore({ clients: [{ id: 'reborn', path: root, flavor: 'reborn' }] }),
			createTypeFetchJson(fetchCalls),
			hashTestFile,
			async () => undefined,
			() => root
		)
		await expect(service.list()).rejects.toThrow('Reborn')
		await expect(service.check()).rejects.toThrow('Reborn')
		await expect(service.downloadMissing()).rejects.toThrow('Reborn')
		await expect(service.detectPatchType({ clientId: 'reborn' })).rejects.toThrow('Reborn')
		expect(fetchCalls).toEqual([])
	})

	it('checks files by size and md5 with manifest fallback', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-client-check-'))
		const wowPath = join(root, 'wow')
		await mkdir(join(wowPath, 'Data'), { recursive: true })
		await mkdir(join(wowPath, 'Data', 'ruRU'), { recursive: true })
		await writeFile(join(wowPath, 'Data', 'ok.mpq'), 'ok')
		await writeFile(join(wowPath, 'Data', 'bad.mpq'), 'bad')

		const fetchCalls: string[] = []
		const fetchJson: FetchJson = async (url) => {
			fetchCalls.push(url)
			if (fetchCalls.length === 1) throw new Error('primary failed')

			return {
				patches: [
					createManifestFile('ok.mpq', '/Data/', 'ok'),
					createManifestFile('bad.mpq', '/Data/', 'expected'),
					createManifestFile('missing.mpq', '/Data/ruRU/', 'missing')
				]
			}
		}

		const service = createClientPatchService(
			createMemorySettingsStore(wowPath),
			fetchJson,
			async (path) => {
				const content = path.endsWith('ok.mpq') ? 'ok' : 'bad'
				return createHash('md5').update(content).digest('hex')
			},
			async () => undefined,
			() => root
		)

		const result = await service.check()

		expect(fetchCalls).toHaveLength(2)
		expect(result.total).toBe(3)
		expect(result.ok).toBe(1)
		expect(result.outdated).toBe(1)
		expect(result.missing).toBe(1)
		expect(result.obsolete).toBe(0)
		expect(result.files.map((file) => file.status)).toEqual(['ok', 'outdated', 'missing'])
	})

	it('reports client check progress while scanning files', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-client-progress-'))
		const wowPath = join(root, 'wow')
		await mkdir(join(wowPath, 'Data'), { recursive: true })
		await writeFile(join(wowPath, 'Data', 'ok.mpq'), 'ok')

		const progress: Array<{ phase: string; current: number; total: number; percent: number }> =
			[]
		const service = createClientPatchService(
			createMemorySettingsStore(wowPath),
			async () => ({
				patches: [
					createManifestFile('ok.mpq', '/Data/', 'ok'),
					createManifestFile('missing.mpq', '/Data/', 'missing')
				]
			}),
			hashTestFile,
			async () => undefined,
			() => root
		)

		await service.check(undefined, (entry) => {
			progress.push({
				phase: entry.phase,
				current: entry.current,
				total: entry.total,
				percent: entry.percent
			})
		})

		expect(progress).toEqual([
			{ phase: 'checking', current: 0, total: 2, percent: 0 },
			{ phase: 'checking', current: 1, total: 2, percent: 50 },
			{ phase: 'checking', current: 2, total: 2, percent: 100 },
			{ phase: 'completed', current: 2, total: 2, percent: 100 }
		])
	})

	it('lists manifest files with target paths and downloads a selected file safely', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-client-download-'))
		const wowPath = join(root, 'wow')
		const tempRoot = join(root, 'temp')
		await mkdir(tempRoot, { recursive: true })

		const fileContent = 'patched'
		const fetchJson: FetchJson = async () => ({
			patches: [createManifestFile('patch.mpq', '/Data/', fileContent)]
		})

		const service = createClientPatchService(
			createMemorySettingsStore(wowPath),
			fetchJson,
			hashTestFile,
			async (_url, targetPath) => {
				await writeFile(targetPath, fileContent)
			},
			() => tempRoot
		)

		const manifest = await service.list()
		expect(manifest.total).toBe(1)
		expect(manifest.patchListType).toBe('LIVE')
		expect(manifest.files[0].targetPath).toBe(join(wowPath, 'Data', 'patch.mpq'))

		const result = await service.downloadFile({
			fileName: 'patch.mpq',
			relativePath: '/Data/'
		})

		expect(result.file.status).toBe('ok')
		expect(await readFile(join(wowPath, 'Data', 'patch.mpq'), 'utf8')).toBe(fileContent)
	})

	it('removes a partial download and keeps the installed file when the source stalls', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-client-stalled-'))
		const wowPath = join(root, 'wow')
		const tempRoot = join(root, 'temp')
		const installedPath = join(wowPath, 'Data', 'patch.mpq')
		await mkdir(tempRoot, { recursive: true })
		await mkdir(join(wowPath, 'Data'), { recursive: true })
		await writeFile(installedPath, 'installed')

		const service = createClientPatchService(
			createMemorySettingsStore(wowPath),
			async () => ({ patches: [createManifestFile('patch.mpq', '/Data/', 'patched')] }),
			hashTestFile,
			async (_url, targetPath) => {
				await writeFile(targetPath, 'pat')
				throw new Error('Источник перестал отдавать данные')
			},
			() => tempRoot
		)

		await expect(
			service.downloadFile({ fileName: 'patch.mpq', relativePath: '/Data/' })
		).rejects.toThrow('Источник перестал отдавать данные')
		await expect(readFile(installedPath, 'utf8')).resolves.toBe('installed')
		await expect(readdir(tempRoot)).resolves.toEqual([])
	})

	it('reports byte totals, verification and installation before checking the same manifest', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-update-'))
		const events: ClientUpdateProgress[] = []
		let manifests = 0
		const service = createClientPatchService(
			createMemorySettingsStore(root),
			async () => {
				manifests++
				return {
					patches: [
						createManifestFile('a.mpq', '/Data/', 'A'),
						createManifestFile('b.mpq', '/Data/', 'BBB')
					]
				}
			},
			hashTestFile,
			async (url, path) => writeFile(path, url.endsWith('a.mpq') ? 'A' : 'BBB'),
			() => root
		)
		const result = await service.downloadMissing(undefined, (e) =>
			events.push(clientUpdateProgressSchema.parse(e))
		)
		expect(manifests).toBe(1)
		expect(events.map((e) => e.phase)).toEqual([
			'manifest',
			'scanning',
			'scanning',
			'queue',
			'downloading',
			'verifying',
			'installing',
			'installed',
			'downloading',
			'verifying',
			'installing',
			'installed',
			'finalizing',
			'finalizing'
		])
		expect(events[8]).toMatchObject({
			current: 2,
			total: 2,
			totalBytes: 4,
			downloadedBytes: 1,
			fileSize: 3,
			fileBytes: 0
		})
		expect(events[9]).toMatchObject({ totalBytes: 4, downloadedBytes: 4, fileBytes: 3 })
		expect(result.check.ok).toBe(2)
	})

	it('cancels the current transfer, keeps installed files and retries only outstanding files', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-stop-'))
		const temp = join(root, 'tmp')
		await mkdir(temp)
		const seen: string[] = []
		const service = createClientPatchService(
			createMemorySettingsStore(root),
			async () => ({
				patches: ['a', 'b', 'c'].map((n) => createManifestFile(n + '.mpq', '/Data/', n))
			}),
			hashTestFile,
			async (url, path, options) => {
				const name = url.split('/').at(-1)!.split('.')[0]
				seen.push(name)
				await writeFile(path, name)
				if (seen.length === 2) {
					await expect(service.check()).rejects.toThrow()
					await expect(service.downloadMissing()).rejects.toThrow()
					await service.cancelUpdate()
					expect(options?.signal?.aborted).toBe(true)
					options?.signal?.throwIfAborted()
				}
			},
			() => temp
		)
		const events: ClientUpdateProgress[] = []
		await expect(service.downloadMissing(undefined, (e) => events.push(e))).rejects.toThrow(
			/остановлено/
		)
		expect(events.at(-1)?.phase).toBe('cancelled')
		expect(await readdir(temp)).toEqual([])
		expect(await readdir(join(root, 'Data'))).toEqual(['a.mpq'])
		expect((await service.downloadMissing()).check.ok).toBe(3)
		expect(seen).toEqual(['a', 'b', 'b', 'c'])
	})

	it('stops during single-file verification without replacing the old client file', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-verify-stop-'))
		await mkdir(join(root, 'Data'))
		const installed = join(root, 'Data', 'a.mpq')
		await writeFile(installed, 'old')
		const service = createClientPatchService(
			createMemorySettingsStore(root),
			async () => ({ patches: [createManifestFile('a.mpq', '/Data/', 'new')] }),
			hashTestFile,
			async (_, path) => writeFile(path, 'new'),
			() => root
		)
		await expect(
			service.downloadFile({ fileName: 'a.mpq', relativePath: '/Data/' }, (e) => {
				if (e.phase === 'verifying') void service.cancelUpdate()
			})
		).rejects.toThrow(/остановлено/)
		expect(await readFile(installed, 'utf8')).toBe('old')
	})

	it('hashes client files one at a time before downloading missing ones', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-client-download-missing-'))
		const wowPath = join(root, 'wow')
		const fileNames = ['a.mpq', 'b.mpq', 'c.mpq']
		await mkdir(join(wowPath, 'Data'), { recursive: true })
		for (const fileName of fileNames) {
			await writeFile(join(wowPath, 'Data', fileName), fileName)
		}
		let activeHashes = 0
		let maxActiveHashes = 0

		const service = createClientPatchService(
			createMemorySettingsStore(wowPath),
			async () => ({
				patches: fileNames.map((fileName) =>
					createManifestFile(fileName, '/Data/', fileName)
				)
			}),
			async (path) => {
				activeHashes += 1
				maxActiveHashes = Math.max(maxActiveHashes, activeHashes)
				await new Promise((resolve) => setTimeout(resolve, 5))
				activeHashes -= 1
				return hashTestFile(path)
			},
			async () => undefined,
			() => root
		)

		const result = await service.downloadMissing()

		expect(result.total).toBe(0)
		expect(result.deletedFiles).toEqual([])
		expect(maxActiveHashes).toBe(1)
	})

	it('uses selected manifest source without fallback', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-client-source-'))
		const wowPath = join(root, 'wow')
		const selectedSourceUrl = clientPatchSourceUrls[1]
		const fetchCalls: string[] = []

		const service = createClientPatchService(
			createMemorySettingsStore(wowPath),
			async (url) => {
				fetchCalls.push(url)
				return {
					patches: [createManifestFile('patch.mpq', '/Data/', 'patched')]
				}
			},
			async () => '6149eaf8791547a8f87454d687a46b29',
			async () => undefined,
			() => root
		)

		const manifest = await service.list({ sourceUrl: selectedSourceUrl })

		expect(fetchCalls).toEqual([`${selectedSourceUrl}?type=LIVE`])
		expect(manifest.sourceUrl).toBe(selectedSourceUrl)
		expect(manifest.availableSourceUrls).toEqual([...clientPatchSourceUrls])
	})

	it('falls back from the selected manifest source to the next source', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-client-selected-fallback-'))
		const wowPath = join(root, 'wow')
		const selectedSourceUrl = clientPatchSourceUrls[1]
		const fallbackSourceUrl = clientPatchSourceUrls[2]
		const fetchCalls: string[] = []

		const service = createClientPatchService(
			createMemorySettingsStore(wowPath),
			async (url) => {
				fetchCalls.push(url)
				if (url.startsWith(selectedSourceUrl)) throw new Error('selected source failed')

				return {
					patches: [createManifestFile('patch.mpq', '/Data/', 'patched')]
				}
			},
			async () => '6149eaf8791547a8f87454d687a46b29',
			async () => undefined,
			() => root
		)

		const result = await service.check({ sourceUrl: selectedSourceUrl })

		expect(fetchCalls).toEqual([
			`${selectedSourceUrl}?type=LIVE`,
			`${fallbackSourceUrl}?type=LIVE`
		])
		expect(result.sourceUrl).toBe(fallbackSourceUrl)
		expect(result.total).toBe(1)
		expect(result.missing).toBe(1)
	})

	it('reuses cached md5 for unchanged files on repeated checks', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-client-md5-cache-'))
		const wowPath = join(root, 'wow')
		await mkdir(join(wowPath, 'Data'), { recursive: true })
		await writeFile(join(wowPath, 'Data', 'ok.mpq'), 'same')
		await writeFile(join(wowPath, 'Data', 'bad.mpq'), 'bad')

		const fetchJson: FetchJson = async () => ({
			patches: [
				createManifestFile('ok.mpq', '/Data/', 'same'),
				createManifestFile('bad.mpq', '/Data/', 'dad')
			]
		})
		const md5Cache = createMemoryMd5Cache()
		let hashCalls = 0

		const service = createClientPatchService(
			createMemorySettingsStore(wowPath),
			fetchJson,
			async (path) => {
				hashCalls += 1
				return hashTestFile(path)
			},
			async () => undefined,
			() => root,
			md5Cache
		)

		const firstResult = await service.check()
		expect(firstResult.files.map((file) => file.status)).toEqual(['ok', 'outdated'])
		expect(hashCalls).toBe(2)

		const secondResult = await service.check()
		expect(secondResult.files.map((file) => file.status)).toEqual(['ok', 'outdated'])
		expect(hashCalls).toBe(2)

		await service.clearCheckCache()

		const thirdResult = await service.check()
		expect(thirdResult.files.map((file) => file.status)).toEqual(['ok', 'outdated'])
		expect(hashCalls).toBe(4)
	})

	it('cancels a running client check', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-client-cancel-'))
		const wowPath = join(root, 'wow')
		await mkdir(join(wowPath, 'Data'), { recursive: true })
		await writeFile(join(wowPath, 'Data', 'large.mpq'), 'same')

		let resolveHashStarted: () => void = () => undefined
		const hashStarted = new Promise<void>((resolve) => {
			resolveHashStarted = resolve
		})

		const service = createClientPatchService(
			createMemorySettingsStore(wowPath),
			async () => ({
				patches: [createManifestFile('large.mpq', '/Data/', 'same')]
			}),
			async (_path, options) => {
				resolveHashStarted()
				return new Promise((resolve, reject) => {
					options?.signal?.addEventListener(
						'abort',
						() => reject(new Error('Проверка клиента остановлена')),
						{ once: true }
					)
					setTimeout(() => resolve(createHash('md5').update('same').digest('hex')), 1000)
				})
			},
			async () => undefined,
			() => root
		)

		const check = service.check()
		await hashStarted
		await service.cancelCheck()

		await expect(check).rejects.toThrow('Проверка клиента остановлена')
	})

	it('persists md5 cache entries and invalidates them by size or mtime', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-client-md5-file-cache-'))
		const cache = createFileClientMd5Cache(() => root)
		const key = {
			filePath: join(root, 'wow', 'Data', 'file.mpq'),
			size: 4,
			mtimeMs: 100
		}

		await cache.set(key, '6149eaf8791547a8f87454d687a46b29')

		expect(await cache.get(key)).toBe('6149eaf8791547a8f87454d687a46b29')
		expect(await cache.get({ ...key, size: 5 })).toBeUndefined()
		expect(await cache.get({ ...key, mtimeMs: 101 })).toBeUndefined()
	})

	it('clears md5 cache entries', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-client-md5-clear-cache-'))
		const cache = createFileClientMd5Cache(() => root)
		const key = {
			filePath: join(root, 'wow', 'Data', 'file.mpq'),
			size: 4,
			mtimeMs: 100
		}

		await cache.set(key, '6149eaf8791547a8f87454d687a46b29')
		await cache.clear()

		expect(await cache.get(key)).toBeUndefined()
	})
})

describe('client patch list types', () => {
	it('requests the manifest of the active client patch type', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-client-type-'))
		const wowPath = join(root, 'wow')
		const fetchCalls: string[] = []
		const service = createClientPatchService(
			createMemorySettingsStore(wowPath, 'PTR'),
			async (url) => {
				fetchCalls.push(url)
				return {
					patch_list_type: 'PTR',
					patches: [createManifestFile('a.mpq', '/Data/', 'a')]
				}
			},
			hashTestFile,
			async () => undefined,
			() => root
		)

		const result = await service.check()

		expect(fetchCalls).toEqual([`${clientPatchSourceUrls[0]}?type=PTR`])
		expect(result.patchListType).toBe('PTR')
	})

	it('skips a manifest source that answers with another patch list type', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-client-type-mismatch-'))
		const service = createClientPatchService(
			createMemorySettingsStore(join(root, 'wow'), 'PTR'),
			async (url) => ({
				patch_list_type: url.startsWith(clientPatchSourceUrls[0]) ? 'OLD' : 'PTR',
				patches: [createManifestFile('a.mpq', '/Data/', 'a')]
			}),
			hashTestFile,
			async () => undefined,
			() => root
		)

		const manifest = await service.list()

		expect(manifest.sourceUrl).toBe(clientPatchSourceUrls[1])
		expect(manifest.patchListType).toBe('PTR')
	})

	it('detects and persists an undetermined patch type before loading the manifest', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-client-type-detect-'))
		const wowPath = join(root, 'wow')
		await mkdir(join(wowPath, 'Data', 'ruRU'), { recursive: true })
		await writeFile(join(wowPath, 'Data', 'ruRU', 'patch-ruRU-a.mpq'), 'dragonflight-a')
		await writeFile(join(wowPath, 'Data', 'ruRU', 'patch-ruRU-c.mpq'), 'dragonflight-c')
		const store = createMemorySettingsStore(wowPath, '')
		const fetchCalls: string[] = []
		const service = createClientPatchService(
			store,
			createTypeFetchJson(fetchCalls),
			hashTestFile,
			async () => undefined,
			() => root
		)

		const result = await service.check()

		expect(result.patchListType).toBe('PTR')
		expect((await store.get()).clients[0].patchListType).toBe('PTR')
		expect(fetchCalls).toEqual([
			clientPatchListSourceUrls[0],
			`${clientPatchSourceUrls[0]}?type=LIVE`,
			`${clientPatchSourceUrls[0]}?type=PTR`,
			`${clientPatchSourceUrls[0]}?type=PTR`
		])
	})

	it('uses LIVE without persisting it when the patch type cannot be detected', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-client-type-detect-fail-'))
		const store = createMemorySettingsStore(join(root, 'wow'), '')
		const service = createClientPatchService(
			store,
			async (url) => {
				if (url.includes('type=PTR') || url.includes('/list')) throw new Error('offline')
				return createTypeManifest('LIVE')
			},
			hashTestFile,
			async () => undefined,
			() => root
		)

		const manifest = await service.list()

		expect(manifest.patchListType).toBe('LIVE')
		expect((await store.get()).clients[0].patchListType).toBe('')
		await expect(service.detectPatchListTypeForPath(join(root, 'wow'))).resolves.toBe('')
	})

	it('keeps the patch type undetermined while the client folder is unavailable', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-client-type-unavailable-'))
		const store = createMemorySettingsStore(join(root, 'unplugged'), '')
		const service = createClientPatchService(
			store,
			createTypeFetchJson([]),
			hashTestFile,
			async () => undefined,
			() => root
		)

		const manifest = await service.list()

		expect(manifest.patchListType).toBe('LIVE')
		expect((await store.get()).clients[0].patchListType).toBe('')
		await expect(service.detectPatchType({ clientId: 'main' })).rejects.toThrow(
			'Не удалось определить тип клиента'
		)
		expect((await store.get()).clients[0].patchListType).toBe('')
	})

	it('lists patch types with host fallback and a static fallback list', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-client-type-list-'))
		const listCalls: string[] = []
		const service = createClientPatchService(
			createMemorySettingsStore(join(root, 'wow')),
			async (url) => {
				listCalls.push(url)
				if (url === clientPatchListSourceUrls[0]) throw new Error('offline')
				return {
					patch_lists: [
						{ type: 'LIVE', name: '1172', release_at: '2026-11-30T09:31:59.714730' },
						{ type: 'TEST', name: 'Sirus Reborn' }
					]
				}
			},
			hashTestFile,
			async () => undefined,
			() => root
		)

		const result = await service.listPatchTypes()
		expect(listCalls).toEqual(clientPatchListSourceUrls.slice(0, 2))
		expect(result.sourceUrl).toBe(clientPatchListSourceUrls[1])
		expect(result.types).toEqual([
			{ type: 'LIVE', name: '1172', releaseAt: '2026-11-30T09:31:59.714730' }
		])

		const offline = createClientPatchService(
			createMemorySettingsStore(join(root, 'wow')),
			async () => {
				throw new Error('offline')
			},
			hashTestFile,
			async () => undefined,
			() => root
		)
		const fallback = await offline.listPatchTypes()
		expect(fallback.sourceUrl).toBeUndefined()
		expect(fallback.types).toEqual([
			{ type: 'LIVE', name: '' },
			{ type: 'PTR', name: '' }
		])
	})

	it('detects the patch type of a selected client and persists it', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-client-type-detect-ipc-'))
		const wowPath = join(root, 'second')
		await mkdir(join(wowPath, 'Data', 'ruRU'), { recursive: true })
		await writeFile(join(wowPath, 'Data', 'ruRU', 'patch-ruRU-a.mpq'), 'dragonflight-a')
		const store = createMemoryStore({
			clients: [
				{ id: 'main', path: join(root, 'main'), patchListType: 'LIVE' },
				{ id: 'second', path: wowPath, patchListType: 'LIVE' }
			]
		})
		const service = createClientPatchService(
			store,
			createTypeFetchJson([]),
			hashTestFile,
			async () => undefined,
			() => root
		)

		const settings = await service.detectPatchType({ clientId: 'second' })

		expect(settings.clients.map((client) => client.patchListType)).toEqual(['LIVE', 'PTR'])
		expect(settings.activeClientId).toBe('main')
		await expect(service.detectPatchType({ clientId: 'missing' })).rejects.toThrow(
			'Клиент не найден'
		)

		const offline = createClientPatchService(
			store,
			async () => {
				throw new Error('offline')
			},
			hashTestFile,
			async () => undefined,
			() => root
		)
		await expect(offline.detectPatchType({ clientId: 'second' })).rejects.toThrow(
			'Не удалось определить тип клиента'
		)
	})
})

describe('client obsolete files', () => {
	it('reports and deletes only exact-case regular files from the manifest delete list', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-client-obsolete-'))
		const wowPath = join(root, 'wow')
		await mkdir(join(wowPath, 'Data', 'ruRU'), { recursive: true })
		await mkdir(join(wowPath, 'Data', 'patch-dir.mpq'), { recursive: true })
		await writeFile(join(wowPath, 'Data', 'ok.mpq'), 'ok')
		await writeFile(join(wowPath, 'Data', 'patch-a.mpq'), 'live patch')
		await writeFile(join(wowPath, 'Data', 'patch-0.mpq'), 'old patch')
		await writeFile(join(wowPath, 'Data', 'ruRU', 'patch-ruRU-[.mpq'), 'fps patch')
		const deletedTargets: string[] = []
		const service = createClientPatchService(
			createMemorySettingsStore(wowPath),
			async () => ({
				patches: [createManifestFile('ok.mpq', '/Data/', 'ok')],
				delete: [
					{ path: 'Data/patch-A.mpq' },
					{ path: 'Data/patch-0.mpq' },
					{ path: 'Data/ruRU/patch-ruRU-[.mpq' },
					{ path: 'Data/patch-dir.mpq' },
					{ path: 'Data/missing.mpq' },
					{ path: '../outside.mpq' }
				]
			}),
			hashTestFile,
			async (_url, targetPath) => {
				deletedTargets.push(targetPath)
			},
			() => root
		)

		const result = await service.check()

		expect(result.total).toBe(2)
		expect(result.ok).toBe(1)
		expect(result.obsolete).toBe(1)
		expect(result.files[1]).toEqual({
			fileName: 'patch-0.mpq',
			relativePath: '/Data/',
			targetPath: join(wowPath, 'Data', 'patch-0.mpq'),
			expectedMd5: '',
			expectedSize: 0,
			actualSize: Buffer.byteLength('old patch'),
			downloadUrl: '',
			status: 'obsolete'
		})

		const download = await service.downloadMissing()

		expect(download.deletedFiles).toEqual(['Data/patch-0.mpq'])
		expect(download.total).toBe(0)
		expect(deletedTargets).toEqual([])
		await expect(stat(join(wowPath, 'Data', 'patch-0.mpq'))).rejects.toThrow()
		await expect(readFile(join(wowPath, 'Data', 'patch-a.mpq'), 'utf8')).resolves.toBe(
			'live patch'
		)
		await expect(
			readFile(join(wowPath, 'Data', 'ruRU', 'patch-ruRU-[.mpq'), 'utf8')
		).resolves.toBe('fps patch')
		expect((await stat(join(wowPath, 'Data', 'patch-dir.mpq'))).isDirectory()).toBe(true)
		expect((await readdir(join(wowPath, 'Data'))).sort()).toEqual(
			['ok.mpq', 'patch-a.mpq', 'patch-dir.mpq', 'ruRU'].sort()
		)
	})

	it('keeps a live patch listed in the delete list with another letter case', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-client-obsolete-live-'))
		const wowPath = join(root, 'wow')
		await mkdir(join(wowPath, 'Data'), { recursive: true })
		await writeFile(join(wowPath, 'Data', 'patch-a.mpq'), 'live patch')
		const service = createClientPatchService(
			createMemorySettingsStore(wowPath),
			async () => ({
				patches: [createManifestFile('patch-a.mpq', '/Data/', 'live patch')],
				delete: [{ path: 'Data/patch-A.mpq' }, { path: 'Data/patch-a.mpq' }]
			}),
			hashTestFile,
			async () => undefined,
			() => root
		)

		const result = await service.check()
		const download = await service.downloadMissing()

		expect(result.obsolete).toBe(0)
		expect(result.files.map((file) => file.status)).toEqual(['ok'])
		expect(download.deletedFiles).toEqual([])
		await expect(readFile(join(wowPath, 'Data', 'patch-a.mpq'), 'utf8')).resolves.toBe(
			'live patch'
		)
	})

	it('ignores the delete list when the manifest has no patches', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-client-obsolete-empty-'))
		const wowPath = join(root, 'wow')
		await mkdir(join(wowPath, 'Data'), { recursive: true })
		await writeFile(join(wowPath, 'Data', 'patch-0.mpq'), 'old patch')
		const service = createClientPatchService(
			createMemorySettingsStore(wowPath),
			async () => ({ patches: [], delete: [{ path: 'Data/patch-0.mpq' }] }),
			hashTestFile,
			async () => undefined,
			() => root
		)

		const result = await service.check()
		const download = await service.downloadMissing()

		expect(result.obsolete).toBe(0)
		expect(download.deletedFiles).toEqual([])
		await expect(readFile(join(wowPath, 'Data', 'patch-0.mpq'), 'utf8')).resolves.toBe(
			'old patch'
		)
	})
})

function createManifestFile(filename: string, path: string, content: string) {
	return {
		filename,
		path,
		size: Buffer.byteLength(content),
		md5: createHash('md5').update(content).digest('hex'),
		host: `https://example.test/${filename}`
	}
}

function createCorePatch(
	fileName: string,
	relativePath: string,
	content: string
): ClientPatchManifestFile {
	return normalizeClientPatchManifest({
		patches: [createManifestFile(fileName, relativePath, content)]
	})[0]
}

function createTypeManifests() {
	return [
		{
			type: 'LIVE',
			patches: [
				createCorePatch('realmlist.wtf', '/Data/ruRU/', 'set realmlist'),
				createCorePatch('patch-ruRU-a.mpq', '/Data/ruRU/', 'standard-a'),
				createCorePatch('patch-ruRU-c.mpq', '/Data/ruRU/', 'standard-c')
			]
		},
		{
			type: 'PTR',
			patches: [
				createCorePatch('realmlist.wtf', '/Data/ruRU/', 'set realmlist'),
				createCorePatch('patch-ruRU-a.mpq', '/Data/ruRU/', 'dragonflight-a'),
				createCorePatch('patch-ruRU-c.mpq', '/Data/ruRU/', 'dragonflight-c')
			]
		}
	]
}

function createTypeManifest(type: string) {
	const contents = type === 'PTR' ? ['dragonflight-a', 'dragonflight-c'] : ['live-a', 'live-c']
	return {
		patch_list_type: type,
		patches: [
			createManifestFile('patch-ruRU-a.mpq', '/Data/ruRU/', contents[0]),
			createManifestFile('patch-ruRU-c.mpq', '/Data/ruRU/', contents[1])
		],
		delete: []
	}
}

function createTypeFetchJson(fetchCalls: string[]): FetchJson {
	return async (url) => {
		fetchCalls.push(url)
		if (url === clientPatchListSourceUrls[0]) {
			return {
				patch_lists: [
					{ type: 'LIVE', name: '1172' },
					{ type: 'PTR', name: 'OBT Dragonflight UI12' },
					{ type: 'TEST', name: 'Sirus Reborn' }
				]
			}
		}

		return createTypeManifest(new URL(url).searchParams.get('type') ?? '')
	}
}

function sizes(...entries: Array<[ClientPatchManifestFile, number]>): Map<string, number> {
	return new Map(entries.map(([patch, size]) => [getClientPatchFileKey(patch), size]))
}

async function hashTestFile(path: string): Promise<string> {
	return createHash('md5')
		.update(await readFile(path))
		.digest('hex')
}

function createMemorySettingsStore(wowPath: string, patchListType = 'LIVE'): SettingsStore {
	return createMemoryStore({ clients: [{ id: 'main', path: wowPath, patchListType }] })
}

function createMemoryStore(value: unknown): SettingsStore {
	let settings = normalizeLauncherSettings(value)

	return {
		async get() {
			return settings
		},
		async save(patch) {
			settings = applyLauncherSettingsPatch(settings, patch)
			return settings
		},
		async update(mutator) {
			settings = normalizeLauncherSettings(mutator(settings))
			return settings
		}
	}
}

function createMemoryMd5Cache(): ClientMd5Cache {
	const entries = new Map<string, string>()

	return {
		async get(key) {
			return entries.get(createMemoryMd5CacheKey(key))
		},
		async set(key, md5) {
			entries.set(createMemoryMd5CacheKey(key), md5)
		},
		async clear() {
			entries.clear()
		}
	}
}

function createMemoryMd5CacheKey(key: { filePath: string; size: number; mtimeMs: number }): string {
	return `${key.filePath}:${key.size}:${key.mtimeMs}`
}
