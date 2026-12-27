import { createHash } from 'node:crypto'
import {
	link,
	mkdir,
	mkdtemp,
	readFile,
	readdir,
	realpath,
	rm,
	symlink,
	writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readRebornBinaries } from '../src/core/reborn/binaries'
import { syncRebornBinaries } from '../src/main/reborn/binaries'
import { clientPatchSourceUrls } from '../src/shared/contracts'

const names = ['Client.dll', 'casc_runtime.dll', 'Reborn.exe']
const legacy = 'Wow-64-dev.exe'
const content = (name: string) => `new-${name}`
const checksum = (data: string) => createHash('md5').update(data).digest('hex')

function manifest(origin = 'https://update.scourge.tech') {
	return {
		patch_list_type: 'TEST',
		delete: [{ path: legacy }],
		patches: [...names].reverse().map((name) => ({
			filename: name === 'Reborn.exe' ? legacy : name,
			path: '/',
			size: content(name).length,
			md5: checksum(content(name)).toUpperCase(),
			host: new URL(name, origin).href
		}))
	}
}

describe('Reborn TEST manifest', () => {
	it('maps only the three root binaries and prefers the new executable name', () => {
		const raw = manifest()
		const exe = raw.patches[0]
		raw.patches.push({ ...exe, filename: 'REBORN.exe', path: './', md5: 'a'.repeat(32) })
		raw.patches.push({ ...exe, filename: '../other.dll', path: 'Data/' })
		raw.patches[1].path = ''
		const files = readRebornBinaries(raw)
		expect(files.map((file) => file.fileName)).toEqual(names)
		expect(files[2].md5).toBe('a'.repeat(32))
	})

	it('rejects a wrong channel, missing and duplicate entries', () => {
		const raw = manifest()
		expect(() => readRebornBinaries({ ...raw, patch_list_type: 'LIVE' })).toThrow()
		expect(() => readRebornBinaries({ ...raw, patches: raw.patches.slice(1) })).toThrow()
		raw.patches.push({ ...raw.patches[2], filename: 'CLIENT.DLL' })
		expect(() => readRebornBinaries(raw)).toThrow()
	})

	it.each([
		{ path: '../' },
		{ path: '/Data' },
		{ path: 'D:/' },
		{ filename: '../Reborn.exe' },
		{ size: 0 },
		{ size: 1.5 },
		{ md5: 'bad' },
		{ host: 'file:///Client.dll' },
		{ host: 'http://update.scourge.tech/file' },
		{ host: 'https://update.scourge.tech.example.org/file' },
		{ host: 'https://user@update.scourge.tech/file' }
	])('rejects unsafe metadata %o', (fields) => {
		const raw = manifest()
		Object.assign(raw.patches[0], fields)
		expect(() => readRebornBinaries(raw)).toThrow()
	})
})

describe('syncRebornBinaries', () => {
	let root: string
	let folder: string
	let controller: AbortController
	const onProgress = vi.fn<(file: string, done: number, total: number) => void>()
	const beforeReplace = vi.fn<() => Promise<void>>()
	const requests: string[] = []
	const sync = (update = true) =>
		syncRebornBinaries(folder, {
			update,
			signal: controller.signal,
			onProgress,
			beforeReplace
		})
	const stubNetwork = (
		body = (name: string, _origin: string) => content(name),
		makeManifest = (_source: string) => manifest()
	) => {
		vi.stubGlobal('fetch', async (url: string) => {
			requests.push(url)
			const parsed = new URL(url)
			if (parsed.pathname === '/api/client/patches') return Response.json(makeManifest(url))
			return new Response(body(parsed.pathname.slice(1), parsed.origin))
		})
	}

	beforeEach(async () => {
		root = await realpath(await mkdtemp(join(tmpdir(), 'reborn-binaries-')))
		folder = join(root, 'Reborn')
		await mkdir(folder)
		controller = new AbortController()
		onProgress.mockReset()
		beforeReplace.mockReset().mockResolvedValue(undefined)
		requests.length = 0
		stubNetwork()
	})

	afterEach(async () => {
		vi.unstubAllGlobals()
		await rm(root, { recursive: true, force: true, maxRetries: 3 })
	})

	it('checks size and MD5 without writing or consulting the replacement guard', async () => {
		await writeFile(join(folder, names[0]), content(names[0]))
		await writeFile(join(folder, names[1]), 'x'.repeat(content(names[1]).length))
		await writeFile(join(folder, legacy), content(names[2]))
		const originalFiles = await readdir(folder)
		expect(await sync(false)).toEqual({ needed: names.slice(1), updated: [] })
		expect(requests).toEqual([`${clientPatchSourceUrls[0]}?type=TEST`])
		expect(await readdir(folder)).toEqual(originalFiles)
		expect(beforeReplace).not.toHaveBeenCalled()
	})

	it('stages the whole update before installing, skips matches and leaves the legacy executable intact', async () => {
		await writeFile(join(folder, legacy), 'legacy')
		await writeFile(join(folder, names[0]), 'old')
		await writeFile(join(folder, names[1]), content(names[1]))
		beforeReplace.mockImplementationOnce(async () => {
			expect(requests).toHaveLength(3)
			expect(await readFile(join(folder, names[0]), 'utf8')).toBe('old')
		})
		const changed = [names[0], names[2]]
		expect(await sync()).toEqual({ needed: changed, updated: changed })
		expect(beforeReplace).toHaveBeenCalledTimes(2)
		const total = changed.reduce((n, name) => n + content(name).length, 0)
		expect(onProgress).toHaveBeenLastCalledWith(names[2], total, total)
		for (const name of names)
			expect(await readFile(join(folder, name), 'utf8')).toBe(content(name))
		expect(await readFile(join(folder, legacy), 'utf8')).toBe('legacy')
		expect((await readdir(folder)).sort()).toEqual([...names, legacy].sort())
		expect(await sync()).toEqual({ needed: [], updated: [] })
		expect(requests).toHaveLength(4)
		expect(beforeReplace).toHaveBeenCalledTimes(2)
	})

	it('switches mirrors for invalid manifests and damaged files without mixing builds', async () => {
		stubNetwork(
			(name, origin) => (origin === 'https://s-patches.ru' ? 'bad' : content(name)),
			(url) => {
				const raw = manifest(new URL(url).origin)
				if (url.startsWith(clientPatchSourceUrls[0])) raw.patch_list_type = 'LIVE'
				return raw
			}
		)
		expect(await sync()).toEqual({ needed: names, updated: names })
		expect(requests.filter((url) => url.endsWith('?type=TEST'))).toEqual(
			clientPatchSourceUrls.map((url) => `${url}?type=TEST`)
		)
		const bytes = onProgress.mock.calls.map(([, done]) => done)
		expect(bytes).toEqual([...bytes].sort((a, b) => a - b))
	})

	it.each(['short', 'long', 'md5'])(
		'does not install even the first file if the last one is invalid (%s)',
		async (mode) => {
			await writeFile(join(folder, names[0]), 'original')
			stubNetwork(
				(name) => {
					if (name !== names[2]) return content(name)
					return 'x'.repeat(
						content(name).length + (mode === 'short' ? -1 : mode === 'long' ? 1 : 0)
					)
				},
				(url) => {
					const raw = manifest(new URL(url).origin)
					if (!url.startsWith(clientPatchSourceUrls[0]))
						raw.patches[1].md5 = 'b'.repeat(32)
					return raw
				}
			)
			await expect(sync()).rejects.toThrow(mode === 'md5' ? /MD5/ : /Размер/)
			expect(requests.filter((url) => url.endsWith(names[2]))).toHaveLength(1)
			expect(await readdir(folder)).toEqual([names[0]])
			expect(await readFile(join(folder, names[0]), 'utf8')).toBe('original')
			expect(beforeReplace).not.toHaveBeenCalled()
		}
	)

	it('does not replace files through a linked folder or a hard link', async () => {
		const original = folder
		folder = join(root, 'linked')
		await symlink(original, folder, 'junction')
		await expect(sync()).rejects.toThrow(/ссылк/)
		folder = original
		const external = join(root, 'file')
		await writeFile(external, 'original')
		await link(external, join(folder, names[1]))
		await expect(sync()).rejects.toThrow(/ссылк/)
		expect(await readFile(external, 'utf8')).toBe('original')
	})

	it('checks the destination again after the guard', async () => {
		const external = join(root, 'external')
		await mkdir(external)
		beforeReplace.mockImplementationOnce(() =>
			symlink(external, join(folder, names[0]), 'junction')
		)
		await expect(sync()).rejects.toThrow(/ссылк/)
		expect(await readdir(external)).toEqual([])
	})

	it('rejects a staged file changed after MD5 verification', async () => {
		beforeReplace.mockImplementationOnce(async () => {
			const [temp] = await readdir(folder)
			const [part] = (await readdir(join(folder, temp))).sort()
			await writeFile(join(folder, temp, part), 'changed')
		})
		await expect(sync()).rejects.toThrow(/изменился/)
		expect(await readdir(folder)).toEqual([])
	})

	it('cancels at the replacement guard and rolls back an earlier install', async () => {
		await writeFile(join(folder, names[0]), 'previous')
		beforeReplace
			.mockResolvedValueOnce(undefined)
			.mockImplementationOnce(async () => controller.abort())
		await expect(sync()).rejects.toMatchObject({ name: 'AbortError' })
		expect(await readdir(folder)).toEqual([names[0]])
		expect(await readFile(join(folder, names[0]), 'utf8')).toBe('previous')
	})

	it('rolls back both replaced and newly created files if the game starts mid-update', async () => {
		await writeFile(join(folder, names[0]), 'original')
		beforeReplace
			.mockResolvedValueOnce(undefined)
			.mockResolvedValueOnce(undefined)
			.mockRejectedValueOnce(new Error('Игра запущена'))
		await expect(sync()).rejects.toThrow('Игра запущена')
		expect(await readdir(folder)).toEqual([names[0]])
		expect(await readFile(join(folder, names[0]), 'utf8')).toBe('original')
	})

	it('cancels without trying fallback mirrors or leaving a temporary directory', async () => {
		onProgress.mockImplementation((_, bytes) => {
			if (bytes) controller.abort()
		})
		await expect(sync()).rejects.toMatchObject({ name: 'AbortError' })
		expect(requests).toHaveLength(2)
		expect(await readdir(folder)).toEqual([])
		expect(beforeReplace).not.toHaveBeenCalled()
	})
})
