import type { Dirent } from 'node:fs'
import { lstat, readdir, readlink, stat, symlink, unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
	isSafeAddonFolderName,
	isTocFileName,
	normalizeLinkTarget,
	type AddonFolderEntry,
	type ScannedAddonDir
} from '@core/addons/addonLinks'

const maxScanDepth = 4

export async function readAddonFolders(addonsPath: string): Promise<Map<string, AddonFolderEntry>> {
	const entries = await readDirEntries(addonsPath)
	return new Map(
		await Promise.all(
			entries.map(async (entry): Promise<[string, AddonFolderEntry]> => [
				entry.name.toLowerCase(),
				entry.isSymbolicLink()
					? await readFolderLink(join(addonsPath, entry.name))
					: { kind: 'directory' }
			])
		)
	)
}

export async function scanAddonDirs(rootPath: string): Promise<ScannedAddonDir[]> {
	const found: ScannedAddonDir[] = []
	const visit = async (dirPath: string, depth: number): Promise<void> => {
		const entries = await readDirEntries(dirPath)
		const fileNames = entries.filter((entry) => entry.isFile()).map((entry) => entry.name)
		if (fileNames.some(isTocFileName)) {
			found.push({ path: dirPath, fileNames })
			return
		}
		if (depth >= maxScanDepth) return

		await Promise.all(
			entries
				.filter(
					(entry) =>
						entry.isDirectory() &&
						!entry.name.startsWith('.') &&
						entry.name !== 'node_modules'
				)
				.map((entry) => visit(join(dirPath, entry.name), depth + 1))
		)
	}

	await visit(rootPath, 0)
	return found.sort((left, right) => left.path.localeCompare(right.path))
}

export async function isFolderLink(path: string): Promise<boolean> {
	return lstat(path).then(
		(stats) => stats.isSymbolicLink(),
		() => false
	)
}

export async function createAddonLink(
	addonsPath: string,
	folder: string,
	targetPath: string
): Promise<void> {
	await symlink(targetPath, resolveAddonLinkPath(addonsPath, folder), 'junction')
}

export async function removeAddonLink(addonsPath: string, folder: string): Promise<void> {
	const linkPath = resolveAddonLinkPath(addonsPath, folder)
	if (!(await isFolderLink(linkPath))) throw new Error(`Папка ${folder} не является ссылкой`)
	await unlink(linkPath)
}

function resolveAddonLinkPath(addonsPath: string, folder: string): string {
	if (!isSafeAddonFolderName(folder)) throw new Error(`Некорректное имя папки аддона: ${folder}`)
	return join(addonsPath, folder)
}

async function readFolderLink(linkPath: string): Promise<AddonFolderEntry> {
	const target = await readlink(linkPath).then(
		(value) => normalizeLinkTarget(value, dirname(linkPath)),
		() => ''
	)
	const targetExists = target
		? await stat(target).then(
				() => true,
				() => false
			)
		: true
	return { kind: 'link', target, targetExists }
}

function readDirEntries(dirPath: string): Promise<Dirent[]> {
	return readdir(dirPath, { withFileTypes: true }).catch((): Dirent[] => [])
}
