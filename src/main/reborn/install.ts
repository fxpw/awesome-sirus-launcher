import { constants } from 'node:fs'
import { copyFile, mkdir, rename, statfs, unlink, rmdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { checkTree, fileInfo, safePath, stagingName } from './paths'
import { archives, baseGeneration, readRelease, scanPack } from './verify'
import { downloadPack, inspectCasc, type RebornTools, type ToolOptions } from './tools'

export const packSize = 43_996_946_059
const defaults = ['MovieProxy.exe', 'divxdecoder.dll', 'WTF/Config.wtf']
const releaseFiles = ['release.json', 'client.cidx'].map(
	(name) => 'generations/' + baseGeneration + '/' + name
)

export async function missingDefaults(folder: string) {
	const files = []
	for (const name of defaults) {
		const info = await fileInfo(await safePath(folder, name))
		if (!info?.isFile() || (!info.size && name !== 'WTF/Config.wtf')) files.push(name)
	}
	return files
}

async function prepare(folder: string, stage: string, options: ToolOptions) {
	const target = join(stage, 'Sirus Reborn')
	await checkTree(stage, options.signal, true)
	let pending = packSize
	for (const { name, size } of archives) {
		const local = await fileInfo(await safePath(target, name))
		if (local?.isFile()) pending -= Math.min(local.size, size)
	}
	const disk = await statfs(folder)
	if (disk.bavail * disk.bsize < pending)
		throw new Error(
			'Для загрузки и проверки Reborn не хватает места. Освободите до 41 ГиБ на выбранном диске.'
		)
	await mkdir(join(target, 'Data', 'data'), { recursive: true })
	// Восстанавливаем только в промежуточной папке. Торрент-клиент сам перепроверит
	// куски, включая границы соседних файлов, и докачает недостающие.
	for (const { name, size } of archives) {
		options.signal.throwIfAborted()
		const from = await safePath(folder, name)
		const to = await safePath(target, name)
		const info = await fileInfo(from)
		if (info?.isFile() && info.size === size && !(await fileInfo(to))) {
			options.progress({ phase: 'checking', file: name, done: 0, total: 0 })
			await copyFile(from, to, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE)
		}
	}
	return target
}

async function cleanStage(stage: string) {
	const downloaded = join(stage, 'Sirus Reborn')
	// Удаляем исключительно известные файлы этой раздачи, чужие файлы не трогаем.
	for (const name of [
		...archives.map((a) => a.name),
		'Client.dll',
		'casc_runtime.dll',
		'Reborn.exe',
		'generation.lock',
		'generations/' + baseGeneration + '/session.lock',
		'seed.json',
		'active.json',
		...releaseFiles,
		...defaults
	]) {
		const path = await safePath(downloaded, name)
		if ((await fileInfo(path))?.isFile()) await unlink(path)
	}
	for (const name of ['.resume_file', 'reborn-68.torrent']) {
		const path = await safePath(stage, name)
		if ((await fileInfo(path))?.isFile()) await unlink(path)
	}
	for (const dir of [
		'generations/' + baseGeneration,
		'generations',
		'Data/data',
		'Data',
		'WTF',
		'',
		'..'
	]) {
		const path = dir === '..' ? stage : join(downloaded, dir)
		await rmdir(path).catch((e: NodeJS.ErrnoException) => {
			if (e.code !== 'ENOENT' && e.code !== 'ENOTEMPTY') throw e
		})
	}
}

export async function installPack(
	tools: RebornTools,
	folder: string,
	options: ToolOptions,
	preserveRelease: boolean,
	needed: string[]
) {
	const stage = await safePath(folder, stagingName)
	const downloaded = await prepare(folder, stage, options)
	await options.beforeReplace()
	await checkTree(stage, options.signal, true)
	await downloadPack(tools, stage, options)
	await checkTree(stage, options.signal, true)
	const pointer = await readRelease(downloaded, options.signal)
	if (
		pointer?.generation !== baseGeneration ||
		pointer.sequence !== 68 ||
		(await inspectCasc(tools, downloaded, options.signal)) !== 68
	)
		throw new Error('Не удалось подтвердить выпуск 68 в загруженном пакете Reborn.')
	const pack = await scanPack(downloaded, options)
	if (!pack.canRepair || pack.needed.length || (await missingDefaults(downloaded)).length)
		throw new Error('Файлы Reborn не прошли проверку. Продолжите загрузку для исправления.')
	await options.beforeReplace()
	const paths = archives
		.map((a) => a.name)
		.filter((name) => needed.includes('Data/data') || needed.includes(name))
	if (needed.includes('seed.json')) paths.unshift('seed.json')
	paths.push(...(await missingDefaults(folder)))
	if (!preserveRelease) paths.push(...releaseFiles, 'active.json')
	for (const name of paths) {
		const target = await fileInfo(await safePath(folder, name))
		if (target && !target.isFile())
			throw new Error('Вместо файла Reborn найден каталог: ' + name)
		if (!(await fileInfo(await safePath(downloaded, name)))?.isFile())
			throw new Error('Неполная загрузка Reborn: ' + name)
	}
	await options.beforeReplace()
	// Пока идёт короткий перенос уже проверенных файлов, не прерываем его посередине.
	// Указатель active.json всегда переключается последним. Исполняемые файлы берём
	// отдельно из актуального TEST, настройки и дополнения не заменяем.
	for (const [i, name] of paths.entries()) {
		const from = await safePath(downloaded, name)
		const to = await safePath(folder, name)
		await mkdir(dirname(to), { recursive: true })
		options.progress({ phase: 'installing', file: name, done: i, total: paths.length })
		if (name === 'WTF/Config.wtf' && (await fileInfo(to))) continue
		await rename(from, to)
	}
	await cleanStage(stage)
	options.signal.throwIfAborted()
}
