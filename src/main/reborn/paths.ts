import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { lstat, readdir, realpath } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import type { LauncherSettings } from '@shared/contracts'

export const stagingName = '.awesome-reborn-68'
const legacy = /^(run|wow)\.exe$/i
const marker = /^(?:Reborn\.exe|Wow-64(?:-dev)?\.exe|active\.json|seed\.json|casc_runtime\.dll)$/i

export async function fileInfo(path: string) {
	return lstat(path).catch((error: NodeJS.ErrnoException) => {
		if (error.code === 'ENOENT') return undefined
		throw error
	})
}

function assertPlain(entry: NonNullable<Awaited<ReturnType<typeof fileInfo>>>, path: string) {
	if (entry.isSymbolicLink() || (!entry.isDirectory() && (!entry.isFile() || entry.nlink !== 1)))
		throw new Error('В папке обновления обнаружена ссылка или специальный файл: ' + path)
}

// Проверяем только пути, в которые могут писать установщик и службы Sirus.
// Пользовательские junction в Interface/AddOns не обходим.
export async function safePath(root: string, name: string) {
	let current = root
	for (const part of name.split('/')) {
		if (!part || part === '.' || part === '..' || /[\\:]/.test(part))
			throw new Error('Некорректный путь Reborn')
		current = join(current, part)
		const info = await fileInfo(current)
		if (info) assertPlain(info, current)
	}
	return current
}

export async function checkTree(root: string, signal: AbortSignal, allFiles = false) {
	signal.throwIfAborted()
	const info = await fileInfo(root)
	if (!info) return
	assertPlain(info, root)
	if (!info.isDirectory()) return
	for (const item of await readdir(root, { withFileTypes: true })) {
		signal.throwIfAborted()
		if (item.isSymbolicLink())
			throw new Error('Уберите ссылку из папки игровых данных Reborn: ' + item.name)
		if (allFiles || !item.isFile()) await checkTree(join(root, item.name), signal, allFiles)
	}
}

function inside(base: string, target: string) {
	const path = relative(base, target)
	return !isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep)
}

export async function assertTarget(folder: string, settings: LauncherSettings, selected?: string) {
	if (!isAbsolute(folder) || (process.platform === 'win32' && !/^[a-z]:[\\/]/i.test(folder)))
		throw new Error('Выберите локальную папку Reborn.')
	const canonical = await realpath(folder)
	if (
		dirname(canonical) === canonical ||
		!(await lstat(folder)).isDirectory() ||
		relative(canonical, resolve(folder))
	)
		throw new Error('Укажите отдельную папку Reborn без ссылок.')
	const active = settings.clients.find((c) => c.id === settings.activeClientId)
	if (
		selected !== canonical &&
		!(active?.flavor === 'reborn' && !relative(active.path, canonical))
	)
		throw new Error('Сначала выберите папку Reborn в лаунчере.')
	const roots = settings.clients.map((c) => ({ path: c.path, reborn: c.flavor === 'reborn' }))
	if (settings.addonStorePath) roots.push({ path: settings.addonStorePath, reborn: false })
	for (const entry of roots) {
		const path = await realpath(entry.path).catch(() => resolve(entry.path))
		if (entry.reborn && !relative(path, canonical)) continue
		if (inside(path, canonical) || inside(canonical, path))
			throw new Error(
				'Папка Reborn не должна пересекаться с другим клиентом или хранилищем аддонов.'
			)
	}
	for (let parent = dirname(canonical); dirname(parent) !== parent; parent = dirname(parent)) {
		const names = await readdir(parent)
		if (names.some((n) => legacy.test(n) || /^(Reborn|Wow-64(?:-dev)?)\.exe$/i.test(n)))
			throw new Error('Выберите папку вне другого игрового клиента.')
	}
	const names = await readdir(canonical)
	if (
		names.some((n) => legacy.test(n)) ||
		(names.length && !names.some((n) => marker.test(n)) && !names.includes(stagingName))
	)
		throw new Error(
			'Укажите пустую папку или папку Sirus Reborn. Установка поверх 3.3.5 недоступна.'
		)
	return canonical
}

export async function requireStopped() {
	if (process.platform !== 'win32')
		throw new Error('Установка Reborn поддерживается в Windows x64.')
	const tasklist = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tasklist.exe')
	const { stdout } = await promisify(execFile)(tasklist, ['/FO', 'CSV', '/NH'], {
		windowsHide: true,
		timeout: 10000
	}).catch(() => {
		throw new Error('Не удалось проверить запущенные процессы Reborn.')
	})
	if (!/^"[^"]+","\d+"/m.test(stdout))
		throw new Error('Не удалось проверить запущенные процессы Reborn.')
	if (/^"(?:Reborn|Wow-64(?:-dev)?)\.exe",/im.test(stdout))
		throw new Error('Закройте Reborn перед обновлением клиента.')
	if (/^"(?:Sirus Launcher|torrent_pp)\.exe",/im.test(stdout))
		throw new Error(
			'Дождитесь окончания загрузки в Sirus Launcher и закройте его, в том числе в трее.'
		)
}
