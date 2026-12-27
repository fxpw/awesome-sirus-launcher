import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import {
	mkdir,
	mkdtemp,
	readFile,
	realpath,
	readdir,
	rm,
	symlink,
	writeFile
} from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFileSettingsStore } from '@main/settings/fileSettingsStore'
import { createSettingsService } from '@main/settings/settingsService'
import { createRebornService } from '@main/reborn/rebornService'
import { fileInfo, requireStopped, stagingName } from '@main/reborn/paths'
import { baseBuild, readRelease } from '@main/reborn/verify'
import { downloadPack, findRebornTools, inspectCasc, updateCasc } from '@main/reborn/tools'
import { syncRebornBinaries } from '@main/reborn/binaries'
import { assertLegacyPatchTarget, validateWowPath } from '@core/wow/wowPaths'
import { rebornInputSchema, rebornResultSchema } from '@main/ipc/schemas'

// Маленькая раздача с настоящими хешами позволяет проверить путь от пустой папки
// до установки и восстановления. Внешние процессы и сеть сюда не подключаются.
vi.mock('@core/reborn/base68.json', async () => {
	const { hash } = await import('node:crypto')
	return { default: { 'data.000': [5, hash('sha256', 'valid')] } }
})
vi.mock('@main/reborn/verify', async (importOriginal) => {
	const actual = await importOriginal<typeof import('@main/reborn/verify')>()
	const { hash } = await import('node:crypto')
	const payload = { channel: 'live', sequence: 68, index_sha256: hash('sha256', 'index') }
	return { ...actual, baseGeneration: hash('sha256', JSON.stringify({ payload })) }
})
vi.mock('node:fs/promises', async (importOriginal) => ({
	...(await importOriginal<typeof import('node:fs/promises')>()),
	statfs: vi.fn(async () => ({ bavail: 100_000_000, bsize: 4096 }))
}))
vi.mock('@main/reborn/paths', async (importOriginal) => ({
	...(await importOriginal<typeof import('@main/reborn/paths')>()),
	requireStopped: vi.fn(async () => {})
}))
vi.mock('@main/reborn/tools', () => ({
	findRebornTools: vi.fn(),
	inspectCasc: vi.fn(),
	downloadPack: vi.fn(),
	updateCasc: vi.fn()
}))
vi.mock('@main/reborn/binaries', () => ({ syncRebornBinaries: vi.fn() }))

const digest = (s: string) => createHash('sha256').update(s).digest('hex')
async function put(folder: string, name: string, data: string) {
	const path = join(folder, name)
	await mkdir(dirname(path), { recursive: true })
	await writeFile(path, data)
}
async function release(folder: string, sequence: number) {
	const payload = { channel: 'live', sequence, index_sha256: digest('index') }
	const raw = JSON.stringify({ payload })
	const generation = digest(raw)
	await put(folder, 'generations/' + generation + '/release.json', raw)
	await put(folder, 'generations/' + generation + '/client.cidx', 'index')
	await put(folder, 'active.json', JSON.stringify({ channel: 'live', sequence, generation }))
	return generation
}
async function seed(folder: string, build = baseBuild) {
	await put(folder, 'seed.json', JSON.stringify({ build, complete: true, segments: 1 }))
	await put(folder, 'Data/data/data.000', 'valid')
	await put(folder, 'WTF/Config.wtf', 'from torrent')
	await put(folder, 'MovieProxy.exe', 'movie')
	await put(folder, 'divxdecoder.dll', 'divx')
}

describe('Reborn installer', () => {
	let root: string
	let folder: string
	let service: ReturnType<typeof createRebornService>
	let settings: ReturnType<typeof createFileSettingsStore>
	const emit = vi.fn()
	const run = (action: 'check' | 'update') => service.run({ folder, action }, emit)
	beforeEach(async () => {
		vi.clearAllMocks()
		root = await realpath(await mkdtemp(join(tmpdir(), 'asl-reborn-')))
		folder = join(root, 'new client')
		await mkdir(folder)
		const user = () => join(root, 'settings')
		settings = createFileSettingsStore(user)
		service = createRebornService(
			settings,
			createSettingsService(settings, async () => {
				throw new Error('Unexpected classic API')
			}),
			user
		)
		await service.chooseFolder(folder)
		vi.mocked(findRebornTools).mockResolvedValue({
			torrent: 'torrent',
			casc: 'casc',
			metadata: 'metadata'
		})
		vi.mocked(inspectCasc).mockImplementation(
			async (_tools, dir, signal) => (await readRelease(dir, signal))!.sequence
		)
		vi.mocked(downloadPack).mockImplementation(async (_tools, stage) => {
			const target = join(stage, 'Sirus Reborn')
			await seed(target)
			await release(target, 68)
		})
		vi.mocked(updateCasc).mockImplementation(async (_tools, dir, options) => {
			await options.beforeReplace()
			await release(dir, 72)
			return true
		})
		vi.mocked(syncRebornBinaries).mockImplementation(async (dir, { update }) => {
			const needed = (await fileInfo(join(dir, 'Reborn.exe'))) ? [] : ['Reborn.exe']
			if (update) await put(dir, 'Reborn.exe', 'fixture')
			return { needed, updated: update ? needed : [] }
		})
	})
	afterEach(async () => {
		await rm(root, { recursive: true, force: true })
	})

	it('checks an empty folder without installing, registers a complete install, and rechecks without writes', async () => {
		expect((await run('check')).needed).toContain('Data/data')
		expect(await readdir(folder)).toEqual([])
		expect(downloadPack).not.toHaveBeenCalled()
		const initial = rebornResultSchema.parse(await run('update'))
		expect(initial.settings?.clients).toMatchObject([{ flavor: 'reborn', path: folder }])
		expect(initial.settings?.wowPath).toBe(folder)
		expect(initial.sequence).toBe(72)
		expect(initial.needed).toEqual([])
		expect(validateWowPath(folder, 'reborn').valid).toBe(true)
		expect(() => assertLegacyPatchTarget(folder)).toThrow('3.3.5')
		expect(await fileInfo(join(folder, stagingName))).toBeUndefined()
		expect((await run('check')).needed).toEqual([])
		expect(emit).toHaveBeenCalledWith(expect.objectContaining({ phase: 'verifying', done: 5 }))
		expect(downloadPack).toHaveBeenCalledTimes(1)
		expect(updateCasc).toHaveBeenCalledTimes(1)
	})
	it('repairs corruption without resetting active release or touching custom settings and addons', async () => {
		await seed(folder)
		await release(folder, 72)
		await put(folder, 'Data/data/data.000', 'wrong')
		await put(folder, 'WTF/Config.wtf', 'personal')
		await put(folder, 'Interface/AddOns/Test/Test.toc', 'keep')
		expect((await run('check')).needed).toContain('Data/data/data.000')
		vi.mocked(updateCasc).mockResolvedValueOnce(false)
		expect((await run('update')).sequence).toBe(72)
		expect(await readFile(join(folder, 'WTF/Config.wtf'), 'utf8')).toBe('personal')
		expect(await readFile(join(folder, 'Interface/AddOns/Test/Test.toc'), 'utf8')).toBe('keep')
		expect(await readFile(join(folder, 'Data/data/data.000'), 'utf8')).toBe('valid')
	})
	it('does not apply the 68 torrent over a different seed or silently accept missing segments', async () => {
		await seed(folder, digest('other build'))
		for (let i = 0; i < 16; i++)
			await put(
				folder,
				'Data/data/' + i.toString(16).padStart(2, '0') + '00000001.idx',
				'entry'
			)
		await release(folder, 72)
		await put(folder, 'Data/data/data.000', 'a different segment')
		expect(await run('update')).toMatchObject({ sequence: 72, partialCheck: true })
		await rm(join(folder, 'Data/data/data.000'))
		await expect(run('update')).rejects.toThrow('другая базовая сборка')
		expect(downloadPack).not.toHaveBeenCalled()
	})
	it('keeps partially downloaded files and can resume in the same folder', async () => {
		vi.mocked(downloadPack).mockImplementationOnce(async (_tools, stage, { signal }) => {
			await put(stage, 'Sirus Reborn/Data/data/data.000', 'part')
			await expect(run('check')).rejects.toThrow('Дождитесь')
			await expect(service.withLaunch(async () => true)).rejects.toThrow('запуском')
			service.cancel()
			signal.throwIfAborted()
		})
		expect((await run('update')).cancelled).toBe(true)
		expect(
			await readFile(join(folder, stagingName, 'Sirus Reborn/Data/data/data.000'), 'utf8')
		).toBe('part')
		expect((await settings.get()).clients).toHaveLength(0)
		expect((await run('update')).settings?.clients).toHaveLength(1)
	})
	it('rejects bad downloaded data before changing a client', async () => {
		vi.mocked(downloadPack).mockImplementationOnce(async (_tools, stage) => {
			const target = join(stage, 'Sirus Reborn')
			await seed(target)
			await release(target, 68)
			await put(target, 'Data/data/data.000', 'wrong')
		})
		await expect(run('update')).rejects.toThrow('проверку')
		expect(await fileInfo(join(folder, 'active.json'))).toBeUndefined()
		expect(syncRebornBinaries).not.toHaveBeenCalled()
	})
	it('reports a damaged index and rejects invalid pointers', async () => {
		await seed(folder)
		const generation = await release(folder, 72)
		await put(folder, 'generations/' + generation + '/client.cidx', 'bad')
		expect((await run('check')).needed).toContain('active.json / CASC')
		await expect(run('update')).rejects.toThrow('нового выпуска')
		expect(downloadPack).not.toHaveBeenCalled()
		await put(
			folder,
			'active.json',
			JSON.stringify({ generation: '../outside', channel: 'live', sequence: 72 })
		)
		expect((await run('check')).needed).toContain('active.json / CASC')
		expect(inspectCasc).not.toHaveBeenCalled()
	})
	it('detects an external installation finishing during a download', async () => {
		vi.mocked(downloadPack).mockImplementationOnce(async (_tools, stage) => {
			const target = join(stage, 'Sirus Reborn')
			await seed(target)
			await release(target, 68)
			await seed(folder)
			await release(folder, 72)
		})
		await expect(run('update')).rejects.toThrow('изменились')
		expect((await readRelease(folder, new AbortController().signal))?.sequence).toBe(72)
		expect(syncRebornBinaries).not.toHaveBeenCalled()
	})
	it('keeps unsupported clients safe when a stale stage or a release older than 68 is present', async () => {
		await seed(folder)
		await release(folder, 67)
		await expect(run('update')).rejects.toThrow('отдельную пустую папку')
		await rm(join(folder, 'seed.json'))
		await rm(join(folder, 'active.json'))
		await seed(join(folder, stagingName, 'Sirus Reborn'))
		await put(folder, 'Reborn.exe', 'fixture')
		await expect(run('update')).rejects.toThrow('другая базовая сборка')
		expect(downloadPack).not.toHaveBeenCalled()
		expect(syncRebornBinaries).not.toHaveBeenCalled()
	})
	it('rejects unapproved folders, unrelated files, legacy clients and linked targets', async () => {
		expect(rebornInputSchema.safeParse({ folder, action: 'other' }).success).toBe(false)
		const other = join(root, 'other')
		await mkdir(other)
		await expect(service.run({ folder: other, action: 'update' }, emit)).rejects.toThrow(
			'выберите'
		)
		await put(other, 'notes.txt', 'private')
		await expect(service.chooseFolder(other)).rejects.toThrow('пустую папку')
		await put(other, 'run.exe', 'legacy')
		await expect(service.chooseFolder(other)).rejects.toThrow('3.3.5')
		await put(folder, 'Reborn.exe', 'fixture')
		await symlink(other, join(folder, 'Data'), 'junction')
		await expect(run('update')).rejects.toThrow(/ссылк/)
		expect(downloadPack).not.toHaveBeenCalled()
	})
	it('does not write or register a folder if the other launcher is running or components are unavailable', async () => {
		vi.mocked(requireStopped).mockRejectedValueOnce(new Error('Sirus Launcher'))
		await expect(run('update')).rejects.toThrow('Sirus Launcher')
		vi.mocked(findRebornTools).mockResolvedValueOnce(undefined)
		expect((await run('update')).needsTools).toBe(true)
		expect(await readdir(folder)).toEqual([])
		expect(await service.chooseTools(root)).toBe(root)
		await run('check')
		expect(findRebornTools).toHaveBeenLastCalledWith(root)
	})
})
