import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { cp, mkdir, mkdtemp, readFile, readdir, rename, rm } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { z } from 'zod'
import type { AddonCatalogEntry } from '@shared/contracts'
import { isSafeAddonFolderName, toComparablePath } from '@core/addons/addonLinks'
import { compareAddonVersions, hasGitFolder } from '@core/addons/addons'
import {
	isInnKAuctionator,
	officialAuctionatorId,
	parseSirusRevision
} from '@core/addons/sirusCatalog'
import { readJsonFile, writeJsonFile } from '@main/files/jsonFile'
import { isFolderLink } from './addonLinks'

const safeFolder = (name: string) => isSafeAddonFolderName(name) && !name.startsWith('.')
const folderMap = z.record(z.string(), z.array(z.string().refine(safeFolder)).min(1))

export async function getSirusPackages(
	userData: string,
	root: string,
	entries: AddonCatalogEntry[]
) {
	const key = createHash('sha256').update(toComparablePath(root)).digest('hex')
	const file = join(userData, 'sirus-packages', key + '.json')
	const result = folderMap.safeParse(await readJsonFile(file))
	const packages = result.success ? result.data : {}
	for (const item of entries) {
		const folders = packages[item.repo!]
		if (folders?.includes(item.name)) item.folders = folders
	}
	return async (entry: AddonCatalogEntry, folders: string[]) => {
		if (
			entry.folders.length === folders.length &&
			entry.folders.every((x) => folders.includes(x))
		)
			return
		packages[entry.repo!] = folders
		await writeJsonFile(file, packages)
		entry.folders = folders
	}
}

export async function readPrimaryToc(root: string, name: string) {
	const file = join(root, name, name + '.toc')
	return existsSync(file) ? readFile(file, 'utf8') : ''
}

export async function validateSirusPackage(
	entry: AddonCatalogEntry,
	dirs: string[],
	root: string,
	entries: AddonCatalogEntry[]
) {
	const folders = dirs.map((dir) => basename(dir))
	if (
		!folders.includes(entry.name) ||
		new Set(folders.map((f) => f.toLowerCase())).size !== folders.length
	)
		throw new Error('В архиве Sirus нет основной папки или повторяются имена модулей')
	const missing = entry.folders.filter((folder) => !folders.includes(folder))
	if (missing.length) throw new Error('В архиве Sirus отсутствуют модули: ' + missing.join(', '))
	for (const [index, dir] of dirs.entries()) {
		const folder = folders[index]
		if (!safeFolder(folder)) throw new Error('Недопустимая папка в архиве Sirus')
		const toc = (await readdir(dir)).find(
			(file) => file.toLowerCase() === folder.toLowerCase() + '.toc'
		)
		if (!toc) throw new Error('В архиве нет TOC для ' + folder)
		if (folder === entry.name) {
			const content = await readFile(join(dir, toc), 'utf8')
			const version = parseSirusRevision(content)
			if (!version || (entry.id === officialAuctionatorId && isInnKAuctionator(content)))
				throw new Error('Не удалось подтвердить сборку Sirus')
			const previous = await readPrimaryToc(root, folder)
			const installed = parseSirusRevision(previous)
			const switching = entry.id === officialAuctionatorId && isInnKAuctionator(previous)
			if (
				(entry.sirus && compareAddonVersions(version, entry.sirus.version) < 0) ||
				(installed && compareAddonVersions(version, installed) < 0 && !switching)
			)
				throw new Error('Архив Sirus содержит устаревшую ревизию')
		}
		if (
			!entry.folders.includes(folder) &&
			(existsSync(join(root, folder)) ||
				entries.some(
					(x) =>
						x !== entry &&
						x.folders.some((f) => f.toLowerCase() === folder.toLowerCase())
				))
		)
			throw new Error('Папка дополнительного модуля уже занята: ' + folder)
	}
	return folders
}

export async function replacePackage(
	root: string,
	dirs: string[],
	folders: string[],
	save: () => Promise<void>
) {
	await mkdir(root, { recursive: true })
	const temp = await mkdtemp(join(root, '.asl-stage-'))
	const changed: string[] = []
	const backedUp: string[] = []
	let preserve = false
	try {
		for (const [index, folder] of folders.entries()) {
			await cp(dirs[index], join(temp, 'new', folder), { recursive: true })
		}
		await mkdir(join(temp, 'old'))
		for (const folder of folders) {
			const path = join(root, folder)
			if ((await isFolderLink(path)) || hasGitFolder(path))
				throw new Error('Папка управляется вручную: ' + folder)
			if (existsSync(path)) {
				await rename(path, join(temp, 'old', folder))
				backedUp.push(folder)
			}
			await rename(join(temp, 'new', folder), path)
			changed.push(folder)
		}
		await save()
	} catch (error) {
		preserve = true
		for (const folder of changed.reverse())
			await rename(join(root, folder), join(temp, 'new', folder))
		for (const folder of backedUp.reverse())
			await rename(join(temp, 'old', folder), join(root, folder))
		preserve = false
		throw error
	} finally {
		if (!preserve) await rm(temp, { recursive: true, force: true })
		else console.warn('[addons] Незавершённое восстановление пакета, копия сохранена', temp)
	}
}
