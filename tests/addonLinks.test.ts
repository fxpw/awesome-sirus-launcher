import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
	aggregateClientLinkState,
	classifyAddonFolder,
	createLocalAddon,
	findImplicitSourceRoot,
	groupLocalAddonDirs,
	isPathInside,
	isSafeAddonFolderName,
	isSamePath,
	normalizeLinkTarget,
	resolveAddonFolderName
} from '../src/core/addons/addonLinks'
import addonCatalog from '../src/shared/addons/addonCatalog.json'
import type { AddonCatalogEntry } from '../src/shared/contracts'

describe('addon link rules', () => {
	it.runIf(process.platform === 'win32')('normalizes junction readlink output', () => {
		const addonsPath = 'C:\\WoW\\Interface\\AddOns'

		expect(normalizeLinkTarget('D:\\Repo\\Addon\\', addonsPath)).toBe('D:\\Repo\\Addon')
		expect(normalizeLinkTarget('\\\\?\\D:\\Repo\\Addon\\', addonsPath)).toBe('D:\\Repo\\Addon')
		expect(normalizeLinkTarget('\\??\\D:\\Repo\\Addon', addonsPath)).toBe('D:\\Repo\\Addon')
		expect(normalizeLinkTarget('\\\\?\\UNC\\server\\share\\Addon', addonsPath)).toBe(
			'\\\\server\\share\\Addon'
		)
		expect(normalizeLinkTarget('..\\Shared\\Addon', addonsPath)).toBe(
			'C:\\WoW\\Interface\\Shared\\Addon'
		)
		expect(isSamePath('d:\\repo\\ADDON\\', 'D:\\Repo\\Addon')).toBe(true)
		expect(isPathInside('d:\\repo\\addon\\sub', 'D:\\Repo\\Addon')).toBe(true)
	})

	it('checks whether a path is inside another one', () => {
		const root = resolve('/games/wow')

		expect(isPathInside(join(root, 'Interface', 'AddOns'), root)).toBe(true)
		expect(isPathInside(root, root)).toBe(true)
		expect(isPathInside(join(root, '..dots'), root)).toBe(true)
		expect(isPathInside(`${root} Test`, root)).toBe(false)
		expect(isPathInside(join(root, '..', 'other'), root)).toBe(false)
		expect(isPathInside(root, '')).toBe(false)
		expect(isPathInside('', root)).toBe(false)
	})

	it('accepts only addon folder names that stay a single safe path segment', () => {
		for (const name of ['ElvUI', 'Questie for Sirus', "DBM-Tol'GarodePrison", '!BugGrabber']) {
			expect(isSafeAddonFolderName(name)).toBe(true)
		}
		for (const name of [
			'',
			'.',
			'..',
			'a/b',
			'a\\b',
			'..\\..\\WTF',
			'C:',
			'CON',
			'nul.txt',
			'Addon.',
			' Addon',
			'Addon ',
			'a*b'
		]) {
			expect(isSafeAddonFolderName(name)).toBe(false)
		}

		const catalog = (addonCatalog as { addons: AddonCatalogEntry[] }).addons
		expect(
			catalog.flatMap((addon) => addon.folders).filter((name) => !isSafeAddonFolderName(name))
		).toEqual([])
	})

	it('classifies client folders and aggregates the client state by priority', () => {
		const target = resolve('/store/ElvUI')
		const other = resolve('/dev/ElvUI')

		expect(classifyAddonFolder(undefined, target)).toBe('missing')
		expect(classifyAddonFolder({ kind: 'directory' }, target)).toBe('copy')
		expect(classifyAddonFolder({ kind: 'link', target, targetExists: false }, target)).toBe(
			'broken'
		)
		expect(classifyAddonFolder({ kind: 'link', target, targetExists: true }, target)).toBe(
			'linked'
		)
		expect(
			classifyAddonFolder({ kind: 'link', target: other, targetExists: true }, target)
		).toBe('external')
		expect(classifyAddonFolder({ kind: 'link', target: '', targetExists: true }, target)).toBe(
			'external'
		)

		expect(aggregateClientLinkState(false, ['linked'])).toBe('unavailable')
		expect(aggregateClientLinkState(true, ['linked', 'external', 'broken', 'copy'])).toBe(
			'copy'
		)
		expect(aggregateClientLinkState(true, ['linked', 'external', 'broken'])).toBe('broken')
		expect(aggregateClientLinkState(true, ['missing', 'external', 'linked'])).toBe('external')
		expect(aggregateClientLinkState(true, ['linked', 'missing'])).toBe('partial')
		expect(aggregateClientLinkState(true, ['linked', 'linked'])).toBe('linked')
		expect(aggregateClientLinkState(true, ['missing'])).toBe('missing')
		expect(aggregateClientLinkState(true, [])).toBe('missing')
	})

	it('finds the implicit source root of a junction target', () => {
		const repo = resolve('/dev/ElvUI v2')
		const hasGit = (dirPath: string) => dirPath === repo

		expect(findImplicitSourceRoot(join(repo, 'ElvUI'), [], hasGit)).toBe(repo)
		expect(findImplicitSourceRoot(repo, [], hasGit)).toBe(repo)
		expect(findImplicitSourceRoot(join(repo, 'a', 'b', 'Addon'), [], hasGit)).toBe(repo)
		expect(findImplicitSourceRoot(join(repo, 'a', 'b', 'c', 'Addon'), [], hasGit)).toBe(
			join(repo, 'a', 'b', 'c', 'Addon')
		)

		const client = resolve('/games/wow')
		const clientAddon = join(client, 'Interface', 'AddOns', 'Auctionator')
		expect(findImplicitSourceRoot(clientAddon, [client], (dirPath) => dirPath === client)).toBe(
			clientAddon
		)
		expect(findImplicitSourceRoot(client, [client], () => true)).toBeUndefined()
		expect(findImplicitSourceRoot(resolve('/games'), [client], () => true)).toBeUndefined()

		const driveRoot = resolve('/')
		expect(findImplicitSourceRoot(driveRoot, [], () => true)).toBeUndefined()
		expect(
			findImplicitSourceRoot(join(driveRoot, 'Addon'), [], (dirPath) => dirPath === driveRoot)
		).toBe(join(driveRoot, 'Addon'))
	})

	it('groups scanned addon dirs of a source root', () => {
		const root = resolve('/dev')
		const dir = (...parts: string[]) => ({ path: join(root, ...parts) })

		expect(groupLocalAddonDirs(root, false, [{ path: root }])).toEqual([
			{ root, dirs: [{ path: root }] }
		])
		expect(groupLocalAddonDirs(root, true, [dir('A'), dir('B', 'C')])).toEqual([
			{ root, dirs: [dir('A'), dir('B', 'C')] }
		])
		expect(
			groupLocalAddonDirs(root, false, [dir('Repo', 'A'), dir('Repo', 'B'), dir('Tool')])
		).toEqual([
			{ root: join(root, 'Repo'), dirs: [dir('Repo', 'A'), dir('Repo', 'B')] },
			{ root: join(root, 'Tool'), dirs: [dir('Tool')] }
		])
		expect(groupLocalAddonDirs(root, false, [])).toEqual([])
	})

	it('builds local addon entries named by toc files', () => {
		expect(
			resolveAddonFolderName(join('dev', 'QuestieSirus'), [
				'init.lua',
				'Questie for Sirus.toc'
			])
		).toBe('Questie for Sirus')
		expect(
			resolveAddonFolderName(join('dev', 'ElvUI'), ['ElvUI_Mainline.toc', 'ElvUI.toc'])
		).toBe('ElvUI')
		expect(resolveAddonFolderName(join('dev', 'Addon'), ['CON.toc'])).toBeUndefined()

		const root = resolve('/dev/DBM_For_Sirus')
		const local = createLocalAddon(root, [
			{ path: join(root, 'DBM-Core'), fileNames: ['DBM-Core.toc'] },
			{ path: join(root, 'DBM-GUI'), fileNames: ['DBM-GUI.toc'] },
			{ path: join(root, 'old', 'DBM-Core'), fileNames: ['dbm-core.toc'] }
		])

		expect(local?.entry).toEqual({
			id: `local:${root.toLowerCase()}`,
			source: 'local',
			name: 'DBM_For_Sirus',
			branch: '',
			folders: ['DBM-Core', 'DBM-GUI'],
			localPath: root
		})
		expect(local?.dirs).toEqual([join(root, 'DBM-Core'), join(root, 'DBM-GUI')])
		expect(
			createLocalAddon(root, [
				{ path: join(root, 'QuestieSirus'), fileNames: ['Questie for Sirus.toc'] }
			])?.entry.name
		).toBe('Questie for Sirus')
		expect(createLocalAddon(root, [])).toBeUndefined()
	})
})
