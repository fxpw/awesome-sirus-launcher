import { constants, type Stats } from 'node:fs'
import { copyFile, lstat, mkdtemp, realpath, rename, rm, unlink } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { clientPatchSourceUrls } from '@shared/contracts'
import {
	createClientPatchTargetPath,
	isExpectedMd5,
	type ClientPatchManifestFile
} from '@core/clientPatches/clientPatches'
import { readRebornBinaries } from '@core/reborn/binaries'
import { fetchJson } from '@main/downloads/fetchJson'
import { downloadFile } from '@main/downloads/downloadFile'
import { md5File } from '@main/files/md5File'
import { moveFile } from '@main/files/moveFile'

interface SyncOptions {
	update: boolean
	signal: AbortSignal
	onProgress: (file: string, done: number, total: number) => void
	beforeReplace: () => Promise<void>
}

interface Binary {
	patch: ClientPatchManifestFile
	target: string
	original?: Stats
}

interface StagedBinary extends Binary {
	path: string
	verified: Stats
	backup?: { path: string; stats: Stats }
}

async function* mirrors(signal: AbortSignal) {
	let first: ClientPatchManifestFile[] | undefined
	let lastError: unknown
	for (const source of clientPatchSourceUrls) {
		signal.throwIfAborted()
		try {
			const patches = readRebornBinaries(await fetchJson(`${source}?type=TEST`, { signal }))
			signal.throwIfAborted()
			const baseline = (first ??= patches)
			// Если зеркала обновляются в разное время, не смешиваем файлы разных сборок.
			if (patches.every((p, i) => p.size === baseline[i].size && p.md5 === baseline[i].md5)) {
				yield patches
			}
		} catch (error) {
			signal.throwIfAborted()
			lastError = error
		}
	}
	if (!first) throw new Error('Не удалось получить список файлов Reborn', { cause: lastError })
}

async function checkFolder(folder: string, expected?: Stats): Promise<Stats> {
	const stats = await lstat(folder)
	if (
		!stats.isDirectory() ||
		relative(folder, await realpath(folder)) ||
		(expected && (expected.dev !== stats.dev || expected.ino !== stats.ino))
	) {
		throw new Error('Папка Reborn была изменена или содержит ссылку в пути')
	}
	return stats
}

async function regularFile(path: string): Promise<Stats | undefined> {
	const stats = await lstat(path).catch((error: NodeJS.ErrnoException) => {
		if (error.code !== 'ENOENT') throw error
		return undefined
	})
	if (stats && (!stats.isFile() || stats.nlink !== 1)) {
		throw new Error('Файл Reborn не должен быть ссылкой или каталогом')
	}
	return stats
}

async function assertUnchanged(path: string, original?: Stats) {
	const now = await regularFile(path)
	if (
		now?.ino !== original?.ino ||
		now?.dev !== original?.dev ||
		now?.size !== original?.size ||
		now?.mtimeMs !== original?.mtimeMs ||
		now?.ctimeMs !== original?.ctimeMs
	) {
		throw new Error('Файл Reborn изменился во время обновления. Повторите проверку.')
	}
}

async function downloadVerified(
	patch: ClientPatchManifestFile,
	path: string,
	signal: AbortSignal,
	onBytes: (received: number) => void
): Promise<Stats> {
	const limit = new AbortController()
	try {
		await downloadFile(patch.downloadUrl, path, {
			signal: AbortSignal.any([signal, limit.signal]),
			onBytes(received) {
				if (received > patch.size) {
					limit.abort(
						new Error(`Размер скачанного файла не совпадает: ${patch.fileName}`)
					)
					return
				}
				try {
					onBytes(received)
				} catch (error) {
					// Ошибку обработчика нельзя выбросить из Transform потока.
					limit.abort(error)
				}
			}
		})
	} catch (error) {
		signal.throwIfAborted()
		limit.signal.throwIfAborted()
		throw error
	}
	limit.signal.throwIfAborted()
	const stats = await regularFile(path)
	if (stats?.size !== patch.size) {
		throw new Error(`Размер скачанного файла не совпадает: ${patch.fileName}`)
	}
	if (!isExpectedMd5(await md5File(path, { signal }), patch.md5)) {
		throw new Error(`MD5 скачанного файла не совпадает: ${patch.fileName}`)
	}
	return stats
}

export async function syncRebornBinaries(
	folder: string,
	{ update, signal, onProgress, beforeReplace }: SyncOptions
): Promise<{ needed: string[]; updated: string[] }> {
	signal.throwIfAborted()
	const root = resolve(folder)
	if (!isAbsolute(folder) || root === dirname(root))
		throw new Error('Выберите отдельную папку Reborn')
	const rootStats = await checkFolder(root)
	const sources = mirrors(signal)
	let source = await sources.next()
	if (source.done) throw new Error('Список обновлений Reborn пуст')
	const files: Binary[] = []
	for (const patch of source.value) {
		signal.throwIfAborted()
		const target = createClientPatchTargetPath(root, patch)
		const original = await regularFile(target)
		if (
			original?.size === patch.size &&
			isExpectedMd5(await md5File(target, { signal }), patch.md5)
		)
			continue
		files.push({ patch, target, original })
	}
	signal.throwIfAborted()
	const needed = files.map(({ patch }) => patch.fileName)
	if (!update || !files.length) return { needed, updated: [] }

	const total = files.reduce((bytes, file) => bytes + file.patch.size, 0)
	if (!Number.isSafeInteger(total)) throw new Error('Недопустимый размер обновления Reborn')
	await checkFolder(root, rootStats)
	const temp = await mkdtemp(join(root, '.reborn-update-'))
	const tempStats = await checkFolder(temp)
	const checkPaths = async () => {
		await checkFolder(root, rootStats)
		await checkFolder(temp, tempStats)
	}
	const staged: StagedBinary[] = []
	const installed: StagedBinary[] = []
	let keepBackups = false
	try {
		let completed = 0
		let attempt = 0
		for (const file of files) {
			const { fileName, size } = file.patch
			let progress = 0
			onProgress(fileName, completed, total)
			while (!source.done) {
				signal.throwIfAborted()
				await checkPaths()
				const path = join(temp, `${++attempt}.part`)
				if (await regularFile(path)) throw new Error('Временный файл Reborn уже существует')
				const patch = source.value.find((p) => p.fileName === fileName)!
				try {
					const verified = await downloadVerified(patch, path, signal, (bytes) => {
						if (bytes <= progress) return
						progress = bytes
						onProgress(fileName, completed + progress, total)
					})
					staged.push({ ...file, path, verified })
					break
				} catch (error) {
					signal.throwIfAborted()
					source = await sources.next()
					if (source.done) throw error
				}
			}
			completed += size
		}

		// Весь комплект проверен. Копии на том же диске нужны только для отката
		// при отмене или если Windows заблокировала один из следующих файлов.
		for (const file of staged) {
			signal.throwIfAborted()
			await checkPaths()
			await assertUnchanged(file.target, file.original)
			if (file.original) {
				const path = join(temp, `${file.patch.fileName}.old`)
				await copyFile(file.target, path, constants.COPYFILE_EXCL)
				const stats = await regularFile(path)
				if (stats?.size !== file.original.size)
					throw new Error('Не удалось сохранить прежний файл Reborn')
				file.backup = { path, stats }
			}
			signal.throwIfAborted()
			await beforeReplace()
			await checkPaths()
			await assertUnchanged(file.target, file.original)
			await assertUnchanged(file.path, file.verified)
			signal.throwIfAborted()
			await moveFile(file.path, file.target)
			installed.push(file)
		}
		return { needed, updated: installed.map(({ patch }) => patch.fileName) }
	} catch (error) {
		for (const file of installed.reverse()) {
			try {
				await checkPaths()
				const current = await regularFile(file.target)
				if (
					current?.ino !== file.verified.ino ||
					current.dev !== file.verified.dev ||
					current.size !== file.verified.size ||
					current.mtimeMs !== file.verified.mtimeMs
				) {
					throw new Error('Файл Reborn изменился перед откатом')
				}
				if (file.backup) {
					await assertUnchanged(file.backup.path, file.backup.stats)
					await rename(file.backup.path, file.target)
				} else await unlink(file.target)
			} catch (rollbackError) {
				keepBackups = true
				console.error('[reborn] Не удалось вернуть', file.patch.fileName, rollbackError)
			}
		}
		if (keepBackups)
			throw new Error(`Не удалось откатить обновление Reborn. Сохранены файлы: ${temp}`, {
				cause: error
			})
		throw error
	} finally {
		if (!keepBackups) {
			await checkPaths()
			await rm(temp, { recursive: true, force: true, maxRetries: 3 })
		}
	}
}
