import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { AddonCatalogEntry, AddonClientLinkState } from '@shared/contracts'

export type AddonFolderEntry =
	{ kind: 'directory' } | { kind: 'link'; target: string; targetExists: boolean }

export type AddonFolderLinkState = Exclude<AddonClientLinkState, 'partial' | 'unavailable'>

export interface ScannedAddonDir {
	path: string
	fileNames: string[]
}

export interface LocalAddon {
	entry: AddonCatalogEntry
	dirs: string[]
}

const reservedFolderName = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\..*)?$/i
const invalidFolderChar = /[<>:"\/\\|?*\u0000-\u001f]/
const linkTargetPrefix = /^(?:\\\\\?\\|\\\?\?\\)(UNC\\)?/i

export function isSafeAddonFolderName(name: string): boolean {
	return (
		name.length > 0 &&
		name.length <= 255 &&
		name === name.trim() &&
		!name.endsWith('.') &&
		!invalidFolderChar.test(name) &&
		!reservedFolderName.test(name)
	)
}

export function isTocFileName(fileName: string): boolean {
	return /\.toc$/i.test(fileName)
}

export function normalizeLinkTarget(target: string, linkDir: string): string {
	return resolve(
		linkDir,
		target.replace(linkTargetPrefix, (_prefix, unc?: string) => (unc ? '\\\\' : ''))
	)
}

export function toComparablePath(path: string): string {
	const resolved = resolve(path)
	return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

export function isSamePath(left: string, right: string): boolean {
	return toComparablePath(left) === toComparablePath(right)
}

export function isPathInside(path: string, parentPath: string): boolean {
	if (!path || !parentPath) return false
	const rel = relative(toComparablePath(parentPath), toComparablePath(path))
	return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}

export function classifyAddonFolder(
	entry: AddonFolderEntry | undefined,
	expectedTarget: string
): AddonFolderLinkState {
	if (!entry) return 'missing'
	if (entry.kind === 'directory') return 'copy'
	if (!entry.targetExists) return 'broken'
	return entry.target && isSamePath(entry.target, expectedTarget) ? 'linked' : 'external'
}

export function aggregateClientLinkState(
	available: boolean,
	states: AddonFolderLinkState[]
): AddonClientLinkState {
	if (!available) return 'unavailable'
	const blocking = (['copy', 'broken', 'external'] as const).find((state) =>
		states.includes(state)
	)
	if (blocking) return blocking
	if (!states.includes('linked')) return 'missing'
	return states.includes('missing') ? 'partial' : 'linked'
}

export function findImplicitSourceRoot(
	targetPath: string,
	blockedPaths: string[],
	hasGit: (dirPath: string) => boolean
): string | undefined {
	const isBlocked = (dirPath: string) =>
		dirname(dirPath) === dirPath ||
		blockedPaths.some((blockedPath) => isPathInside(blockedPath, dirPath))
	if (isBlocked(targetPath)) return undefined

	let dirPath = targetPath
	for (let level = 0; level <= 3 && !isBlocked(dirPath); level += 1) {
		if (hasGit(dirPath)) return dirPath
		dirPath = dirname(dirPath)
	}
	return targetPath
}

export function groupLocalAddonDirs<T extends { path: string }>(
	rootPath: string,
	rootHasGit: boolean,
	dirs: T[]
): Array<{ root: string; dirs: T[] }> {
	if (dirs.length === 0) return []
	if (rootHasGit || dirs.some((dir) => isSamePath(dir.path, rootPath))) {
		return [{ root: rootPath, dirs }]
	}

	const groups = new Map<string, { root: string; dirs: T[] }>()
	for (const dir of dirs) {
		const root = join(rootPath, relative(rootPath, dir.path).split(sep)[0])
		const key = toComparablePath(root)
		const group = groups.get(key) ?? { root, dirs: [] }
		group.dirs.push(dir)
		groups.set(key, group)
	}
	return [...groups.values()]
}

export function resolveAddonFolderName(dirPath: string, fileNames: string[]): string | undefined {
	const dirName = basename(dirPath)
	const tocNames = fileNames
		.filter(isTocFileName)
		.map((fileName) => fileName.slice(0, -4))
		.sort()
	const folderName =
		tocNames.find((name) => name.toLowerCase() === dirName.toLowerCase()) ??
		tocNames[0] ??
		dirName
	return isSafeAddonFolderName(folderName) ? folderName : undefined
}

export function createLocalAddon(
	rootPath: string,
	dirs: ScannedAddonDir[]
): LocalAddon | undefined {
	const folders: string[] = []
	const paths: string[] = []
	for (const dir of dirs) {
		const folder = resolveAddonFolderName(dir.path, dir.fileNames)
		if (!folder || folders.some((name) => name.toLowerCase() === folder.toLowerCase())) continue
		folders.push(folder)
		paths.push(dir.path)
	}
	if (folders.length === 0) return undefined

	return {
		entry: {
			id: `local:${resolve(rootPath).toLowerCase()}`,
			source: 'local',
			name: folders.length === 1 ? folders[0] : basename(rootPath),
			branch: '',
			folders,
			localPath: rootPath
		},
		dirs: paths
	}
}
