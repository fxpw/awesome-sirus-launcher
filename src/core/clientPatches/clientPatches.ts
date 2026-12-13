import { join, normalize, posix, resolve, isAbsolute, relative } from 'node:path'
import type { ClientPatchListType } from '@shared/contracts'
import { defaultClientPatchListType } from '@shared/contracts'
import { fpsPatchFileName } from '@core/fpsPatch/fpsPatch'
import { isRecord } from '@core/isRecord'

export interface ClientPatchManifestFile {
	fileName: string
	relativePath: string
	size: number
	md5: string
	downloadUrl: string
	updatedAt?: string
}

export interface ClientPatchTypeManifest {
	type: string
	patches: ClientPatchManifestFile[]
}

type ClientPatchFileLocation = Pick<ClientPatchManifestFile, 'fileName' | 'relativePath'>

const clientPatchListTypePattern = /^[A-Z0-9_-]{1,32}$/
const hiddenClientPatchListType = 'TEST'
const fpsPatchRelativePath = `Data/ruRU/${fpsPatchFileName}`

export const fallbackClientPatchListTypes: ClientPatchListType[] = [
	{ type: 'LIVE', name: '' },
	{ type: 'PTR', name: '' }
]

export function normalizeClientPatchManifest(raw: unknown): ClientPatchManifestFile[] {
	const items = Array.isArray(raw) ? raw : getRecordArray(raw, 'patches')

	return items.map(normalizeClientPatchFile)
}

export function normalizeClientPatchListType(value: unknown): string {
	if (typeof value !== 'string') return ''
	const type = value.trim().toUpperCase()
	return clientPatchListTypePattern.test(type) ? type : ''
}

export function readClientPatchManifestListType(raw: unknown): string {
	return isRecord(raw) ? normalizeClientPatchListType(raw.patch_list_type) : ''
}

export function normalizeClientPatchTypes(raw: unknown): ClientPatchListType[] {
	const items = Array.isArray(raw)
		? raw
		: isRecord(raw) && Array.isArray(raw.patch_lists)
			? raw.patch_lists
			: isRecord(raw) && Array.isArray(raw.data)
				? raw.data
				: undefined
	if (!items) throw new Error('Некорректный список типов клиента')

	const types = new Map<string, ClientPatchListType>()
	for (const item of items) {
		if (!isRecord(item)) continue
		const type = normalizeClientPatchListType(item.type)
		if (!type || type === hiddenClientPatchListType || types.has(type)) continue
		types.set(type, {
			type,
			name: typeof item.name === 'string' ? item.name.trim() : '',
			...(typeof item.release_at === 'string' ? { releaseAt: item.release_at } : {})
		})
	}
	if (types.size === 0) throw new Error('Список типов клиента пуст')

	return [...types.values()]
}

export function getClientPatchFileKey(patch: ClientPatchFileLocation): string {
	return createSafeRelativePatchParts(patch.relativePath, patch.fileName).join('/').toLowerCase()
}

export function findClientPatchTypeEvidence(
	manifests: ClientPatchTypeManifest[]
): ClientPatchManifestFile[] {
	return [...groupClientPatchFiles(manifests).values()]
		.filter(isClientPatchTypeEvidence)
		.flatMap((group) => group.find((patch) => patch !== undefined) ?? [])
}

export function detectClientPatchListType(
	manifests: ClientPatchTypeManifest[],
	localSizes: ReadonlyMap<string, number>
): string {
	const evidence = [...groupClientPatchFiles(manifests)].filter(([, group]) =>
		isClientPatchTypeEvidence(group)
	)
	const scores = manifests.map(
		(_manifest, index) =>
			evidence.filter(
				([key, group]) =>
					group[index] !== undefined && localSizes.get(key) === group[index].size
			).length
	)
	const bestScore = Math.max(0, ...scores)
	const winners = manifests.filter((_manifest, index) => scores[index] === bestScore)
	if (bestScore > 0 && winners.length === 1) return winners[0].type

	return manifests.some((manifest) => manifest.type === defaultClientPatchListType)
		? defaultClientPatchListType
		: (manifests[0]?.type ?? defaultClientPatchListType)
}

export function normalizeClientPatchDeleteList(raw: unknown): string[] {
	if (!isRecord(raw) || !Array.isArray(raw.delete)) return []

	const paths = raw.delete.map((item) =>
		isRecord(item) ? normalizeClientPatchDeletePath(item.path) : ''
	)
	return [...new Set(paths.filter(Boolean))]
}

export function normalizeClientPatchDeletePath(value: unknown): string {
	if (typeof value !== 'string') return ''
	const path = posix.normalize(value.replaceAll('\\', '/')).replace(/^\/+|\/+$/g, '')
	const parts = path.split('/')
	if (parts.some((part) => !part || part === '.' || part === '..' || part.includes(':'))) {
		return ''
	}

	return path
}

export function selectClientPatchObsoleteCandidates(
	deletePaths: string[],
	patches: ClientPatchManifestFile[]
): string[] {
	if (patches.length === 0) return []

	const keptPaths = new Set([
		fpsPatchRelativePath.toLowerCase(),
		...patches.map(getClientPatchFileKey)
	])
	return deletePaths.filter((path) => !keptPaths.has(path.toLowerCase()))
}

export function createClientPatchTargetPath(
	wowPath: string,
	patch: ClientPatchFileLocation
): string {
	const root = normalize(resolve(wowPath))
	const safeRelativePath = join(
		...createSafeRelativePatchParts(patch.relativePath, patch.fileName)
	)
	const targetPath = normalize(resolve(root, safeRelativePath))

	if (isAbsolute(safeRelativePath) || !isPathInside(root, targetPath)) {
		throw new Error('Небезопасный путь файла клиента')
	}

	return targetPath
}

export function isExpectedMd5(actualMd5: string, expectedMd5: string): boolean {
	return actualMd5.toLowerCase() === expectedMd5.toLowerCase()
}

function groupClientPatchFiles(
	manifests: ClientPatchTypeManifest[]
): Map<string, Array<ClientPatchManifestFile | undefined>> {
	const groups = new Map<string, Array<ClientPatchManifestFile | undefined>>()
	manifests.forEach((manifest, index) => {
		for (const patch of manifest.patches) {
			const key = getClientPatchFileKey(patch)
			const group = groups.get(key) ?? manifests.map(() => undefined)
			group[index] = patch
			groups.set(key, group)
		}
	})

	return groups
}

function isClientPatchTypeEvidence(group: Array<ClientPatchManifestFile | undefined>): boolean {
	const [first, ...rest] = group
	return rest.some((patch) => patch?.md5 !== first?.md5 || patch?.size !== first?.size)
}

function normalizeClientPatchFile(raw: unknown): ClientPatchManifestFile {
	if (!raw || typeof raw !== 'object') throw new Error('Некорректный файл manifest клиента')
	const record = raw as Record<string, unknown>
	const fileName = readString(record, 'filename')
	const relativePath = readString(record, 'path')
	const md5 = readString(record, 'md5').toLowerCase()
	const size = readNumber(record, 'size')
	const downloadUrl = readString(record, 'host')
	const updatedAt = typeof record.updated_at === 'string' ? record.updated_at : undefined

	if (!/^[a-f0-9]{32}$/.test(md5)) throw new Error(`Некорректный MD5 для ${fileName}`)

	return {
		fileName,
		relativePath,
		size,
		md5,
		downloadUrl,
		updatedAt
	}
}

function createSafeRelativePatchParts(relativePath: string, fileName: string): string[] {
	const cleanedPath = relativePath.replaceAll('\\', '/').replace(/^\/+/, '')
	const cleanedFileName = fileName.replaceAll('\\', '/')
	const parts = [...cleanedPath.split('/'), ...cleanedFileName.split('/')].filter(Boolean)

	if (parts.length === 0 || parts.some((part) => part === '..' || part.includes(':'))) {
		throw new Error('Небезопасный путь файла клиента')
	}

	return parts
}

function getRecordArray(raw: unknown, key: string): unknown[] {
	if (!raw || typeof raw !== 'object') throw new Error('Некорректный manifest клиента')
	const value = (raw as Record<string, unknown>)[key]
	if (!Array.isArray(value)) throw new Error('Manifest клиента не содержит patches')

	return value
}

function readString(record: Record<string, unknown>, key: string): string {
	const value = record[key]
	if (typeof value !== 'string' || value.length === 0) {
		throw new Error(`Manifest клиента содержит некорректное поле ${key}`)
	}

	return value
}

function readNumber(record: Record<string, unknown>, key: string): number {
	const value = record[key]
	if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
		throw new Error(`Manifest клиента содержит некорректное поле ${key}`)
	}

	return value
}

function isPathInside(parentPath: string, childPath: string): boolean {
	const relativePath = relative(parentPath, childPath)
	return relativePath === '' || (!relativePath.startsWith('..') && !isAbsolute(relativePath))
}
