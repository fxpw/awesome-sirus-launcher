import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import hashes from '@core/reborn/base68.json'
import { fileInfo, safePath } from './paths'
import type { ToolOptions } from './tools'

export const baseGeneration = '5901ee723cd533db19b592dd1ec702e7e1875a46beeffd304474944a6c0bee9e'
export const baseBuild = '734a64fe07d83c4c0ab57df53d062a10491aeeb2378e2ab353a0668f0a273d49'
const sha = z.string().regex(/^[a-f0-9]{64}$/)
const pointer = z.object({
	generation: sha,
	sequence: z.number().int().positive(),
	channel: z.literal('live')
})
const seed = z.object({
	build: sha,
	complete: z.literal(true),
	segments: z.number().int().min(1).max(1000)
})
const descriptor = z.object({
	payload: z.object({ sequence: z.number().int(), channel: z.literal('live'), index_sha256: sha })
})
export const archives = Object.entries(hashes).map(([name, [size, digest]]) => ({
	name: 'Data/data/' + name,
	size: Number(size),
	digest: String(digest)
}))

async function json<T>(
	root: string,
	name: string,
	schema: z.ZodType<T>,
	limit = 4096
): Promise<T | undefined> {
	const path = await safePath(root, name)
	const entry = await fileInfo(path)
	if (!entry?.isFile() || entry.size > limit) return undefined
	const raw = await readFile(path, 'utf8')
	try {
		return schema.safeParse(JSON.parse(raw)).data
	} catch {
		return undefined
	}
}

export async function checksum(
	path: string,
	signal: AbortSignal,
	progress?: (bytes: number) => void
) {
	const hash = createHash('sha256')
	for await (const chunk of createReadStream(path, { signal, highWaterMark: 1024 * 1024 })) {
		hash.update(chunk)
		progress?.(chunk.length)
	}
	signal.throwIfAborted()
	return hash.digest('hex')
}

export async function activeRelease(root: string) {
	return json(root, 'active.json', pointer)
}

// active.json описывает текущий выпуск CASC, seed.json — исходный набор архивов.
// Номер нового выпуска сам по себе не означает замену базового пакета.
export async function readRelease(root: string, signal: AbortSignal) {
	const active = await activeRelease(root)
	if (!active) return
	const relative = 'generations/' + active.generation + '/'
	const release = await json(root, relative + 'release.json', descriptor, 16 * 1024 * 1024)
	if (!release || release.payload.sequence !== active.sequence) return
	const index = await safePath(root, relative + 'client.cidx')
	if (
		!(await fileInfo(index))?.isFile() ||
		(await checksum(join(root, relative, 'release.json'), signal)) !== active.generation ||
		(await checksum(index, signal)) !== release.payload.index_sha256
	)
		return
	return active
}

export async function verifyArchives(root: string, options: ToolOptions, entries = archives) {
	const total = entries.reduce((sum, item) => sum + item.size, 0)
	const needed: string[] = []
	let done = 0
	for (const { name, size, digest } of entries) {
		options.signal.throwIfAborted()
		const path = await safePath(root, name)
		const info = await fileInfo(path)
		const report = () => options.progress({ phase: 'verifying', file: name, done, total })
		const end = done + size
		if (
			!info?.isFile() ||
			info.size !== size ||
			(await checksum(path, options.signal, (bytes) => {
				done += bytes
				report()
			})) !== digest
		)
			needed.push(name)
		done = end
		report()
	}
	return needed
}

async function dataFiles(root: string) {
	const dir = await safePath(root, 'Data/data')
	return (await fileInfo(dir)) ? (await readdir(dir)).sort() : []
}

// Пока идёт загрузка, другой лаунчер может успеть обновить файлы и закрыться.
export async function packSnapshot(root: string) {
	const names = [
		'active.json',
		'seed.json',
		...(await dataFiles(root)).map((name) => 'Data/data/' + name)
	]
	return JSON.stringify(
		await Promise.all(
			names.map(async (name) => {
				const info = await fileInfo(await safePath(root, name))
				return [name, info?.ino, info?.size, info?.mtimeMs, info?.ctimeMs]
			})
		)
	)
}

export async function scanPack(root: string, options: ToolOptions) {
	const origin = await json(root, 'seed.json', seed)
	if (!origin) {
		return {
			needed: ['seed.json', 'Data/data'],
			canRepair:
				!(await dataFiles(root)).length && !(await fileInfo(join(root, 'active.json')))
		}
	}
	if (origin.build === baseBuild) {
		const needed = await verifyArchives(root, options)
		if (origin.segments !== archives.filter((a) => a.name.includes('/data.')).length)
			needed.push('seed.json')
		return { needed, canRepair: true }
	}
	// Другая база может содержать больше сегментов. Её контрольные суммы нам неизвестны.
	const names = Array.from(
		{ length: origin.segments },
		(_, i) => 'data.' + String(i).padStart(3, '0')
	)
	const indexes = (await dataFiles(root)).filter((name) => /^[0-9a-f]{10}\.idx$/i.test(name))
	names.push(...indexes)
	const needed: string[] = indexes.length < 16 ? ['Data/data/*.idx'] : []
	for (const name of names) {
		options.signal.throwIfAborted()
		const path = 'Data/data/' + name
		const info = await fileInfo(await safePath(root, path))
		if (!info?.isFile() || !info.size) needed.push(path)
	}
	return { needed, canRepair: false }
}
