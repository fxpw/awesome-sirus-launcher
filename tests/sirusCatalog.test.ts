import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { describe, it, expect, vi } from 'vitest'
import {
	parseSirusRevision,
	parseSirusCatalog,
	sirusCatalogUrl,
	auctionatorWarning,
	mergeCatalog,
	sirusSlug
} from '../src/core/addons/sirusCatalog'
import { createSirusCatalogService } from '../src/main/addons/sirusCatalogService'
import { replacePackage, validateSirusPackage } from '../src/main/addons/sirusPackages'
import bundled from '../src/shared/addons/sirusCatalog.json'
import { isSafeAddonFolderName } from '../src/core/addons/addonLinks'

const official = {
	name: 'Auctionator',
	repository: 'sirus-addons/Auctionator',
	version: '12',
	category: 2
}
const fresh = { name: 'NewAddon', slug: 'NewAddon-Sirus', version: 5 }
const toc = '## Version: 9.1.5\n## Author: Accidev\n## Notes: |@Version: 5@|My fork'

describe('official addon catalog', () => {
	it('keeps new API entries, accepts slug, uses actual module lists and preserves the Auctionator exception', () => {
		const parsed = parseSirusCatalog([official, fresh])
		expect(parsed[1]).toMatchObject({
			name: 'NewAddon',
			repo: 'sirus-addons/NewAddon-Sirus',
			sirus: { version: '5' }
		})
		expect(
			mergeCatalog(
				[
					{ ...parsed[1], id: 'community:newaddon', source: 'community' },
					{ ...parsed[0], source: 'community', id: 'community:auctionator' }
				],
				parsed
			).map((x) => x.id)
		).toEqual(['community:auctionator', 'sirus:auctionator', 'sirus:newaddon'])
		const seed = parseSirusCatalog(bundled)
		expect(seed.length).toBe(43)
		expect(seed.flatMap((e) => e.folders).every(isSafeAddonFolderName)).toBe(true)
		expect(seed.find((x) => x.name === 'Altoholic')?.folders).toHaveLength(18)
		expect(seed.find((x) => x.name === 'BadBoy_CCleaner')?.requires).toEqual(['sirus:badboy'])
		expect(seed.find((x) => x.name === 'RecountGuessedAbsorbs')?.requires).toEqual([
			'sirus:recount'
		])
	})
	it('rejects invalid names, paths, duplicate names and empty responses', () => {
		for (const value of [
			[],
			[fresh, fresh],
			[{ ...fresh, name: '../WTF' }],
			[{ ...official, repository: 'company/../x' }],
			[{ ...fresh, version: 'no' }]
		])
			expect(() => parseSirusCatalog(value)).toThrow()
		expect(() => sirusSlug('https://host/file')).toThrow()
	})
	it('separates the TOC version and Sirus revision and only warns the community build', () => {
		expect(parseSirusRevision(toc)).toBe('5')
		expect(auctionatorWarning(toc, '6')).toEqual({
			name: 'Auctionator',
			version: '9.1.5',
			revision: '5',
			latestRevision: '6'
		})
		expect(auctionatorWarning(toc, '5')).toBeUndefined()
		expect(auctionatorWarning(toc, '4')).toBeUndefined()
		expect(auctionatorWarning(toc.replace('Accidev', 'Borjamacare'), '6')).toBeUndefined()
		expect(auctionatorWarning(toc.replace('|@Version: 5@|', ''), '6')?.version).toBe('9.1.5')
	})
	it('merges concurrent requests, reads details lazily as plain text, accepts a newer manifest, and falls back on malformed responses', async () => {
		const root = await mkdtemp(join(tmpdir(), 'asl-api-'))
		const get = vi.fn(async (url: string): Promise<unknown> =>
			url === sirusCatalogUrl
				? [official, fresh]
				: { description: '<p>Text</p><script>hidden</script><img src=x>' }
		)
		const catalog = createSirusCatalogService(
			() => root,
			get,
			vi.fn(),
			async () => 'version: 13\n'
		)
		const [first] = await Promise.all([catalog.get(), catalog.get(true)])
		expect(get).toHaveBeenCalledTimes(1)
		expect(first.entries[0].sirus?.version).toBe('13')
		expect(await catalog.get('launch')).toBe(first)
		expect(get).toHaveBeenCalledTimes(1)
		expect(await catalog.info('sirus:newaddon')).toBe('Text')
		expect(await catalog.info('sirus:newaddon')).toBe('Text')
		expect(get).toHaveBeenLastCalledWith(sirusCatalogUrl + '/NewAddon-Sirus')
		expect(get).toHaveBeenCalledTimes(2)
		get.mockResolvedValue([])
		expect((await catalog.get(true)).entries).toHaveLength(2)
		const second = createSirusCatalogService(() => root, get, vi.fn())
		expect(await second.get()).toMatchObject({
			fallback: true,
			entries: [{ name: 'Auctionator', sirus: { version: '13' } }, { name: 'NewAddon' }]
		})
		const third = createSirusCatalogService(() => join(root, 'new'), get, vi.fn())
		expect((await third.get()).entries).toHaveLength(bundled.length)
		get.mockResolvedValue([fresh])
		expect((await third.get(true)).entries.map((x) => x.name)).toEqual(['NewAddon'])
	})
	it('checks the official Auctionator manifest even when the API is offline and retains the revision if GitHub goes offline next', async () => {
		const root = await mkdtemp(join(tmpdir(), 'asl-fallback-'))
		const offline = vi.fn().mockRejectedValue(new Error('offline'))
		const cached = createSirusCatalogService(
			() => root,
			offline,
			vi.fn(),
			async () => 'version: 14'
		)
		const first = await cached.get()
		expect(first.fallback).toBe(true)
		expect(first.entries.find((x) => x.name === 'Auctionator')?.sirus?.version).toBe('14')
		const restarted = createSirusCatalogService(
			() => root,
			async () => [official],
			vi.fn(),
			offline
		)
		expect(await restarted.get()).toMatchObject({
			fallback: false,
			entries: [{ name: 'Auctionator', sirus: { version: '14' } }]
		})
	})
	it('rejects a truncated multi-folder archive before replacing installed modules', async () => {
		const entry = parseSirusCatalog(bundled).find((x) => x.name === 'Altoholic')!
		const root = await mkdtemp(join(tmpdir(), 'asl-incomplete-'))
		await expect(
			validateSirusPackage(entry, [join(root, 'Altoholic')], root, [entry])
		).rejects.toThrow('отсутствуют модули')
	})
	it('rolls back a partially replaced multi-folder package if saving its folder list fails', async () => {
		const root = await mkdtemp(join(tmpdir(), 'asl-rollback-'))
		const folders = ['A', 'B']
		for (const dir of folders) {
			await mkdir(join(root, dir))
			await mkdir(join(root, 'new', dir), { recursive: true })
			await writeFile(join(root, dir, 'data'), 'old')
			await writeFile(join(root, 'new', dir, 'data'), 'new')
		}
		await expect(
			replacePackage(
				root,
				folders.map((x) => join(root, 'new', x)),
				folders,
				async () => {
					throw new Error('test')
				}
			)
		).rejects.toThrow('test')
		for (const name of folders)
			expect(await readFile(join(root, name, 'data'), 'utf8')).toBe('old')
	})
})
