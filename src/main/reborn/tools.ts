import { spawn } from 'node:child_process'
import { hash } from 'node:crypto'
import { lstat, readFile, realpath, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { isRecord } from '@core/isRecord'
import type { RebornProgress } from '@shared/contracts'

export interface RebornTools {
	torrent: string
	casc: string
	metadata: string
}

export interface ToolOptions {
	signal: AbortSignal
	progress: (event: RebornProgress) => void
	beforeReplace: () => Promise<void>
}

// Only the reviewed Sirus binaries and the complete, unmodified torrent (including trackers).
const pins = {
	torrent: {
		size: 9048064,
		sha256: 'a6d5e734526ee1d0ea5fee70ec53a2e1f1fd75c55971d2278080c9efdb138f27'
	},
	casc: {
		size: 4429824,
		sha256: 'a8b94661b66ac1d5bfaeb64f40d2111c56c907f263348610b50a8d71d456b2c8'
	},
	metadata: {
		size: 214619,
		sha256: 'b570f9c489e137ebed3fae5d3c026ade4915d13576a93d07cd70ab7cdf6c99a6'
	}
}

function toolsAt(resources: string): RebornTools {
	return {
		torrent: join(resources, 'bin', 'torrent_pp.exe'),
		casc: join(resources, 'bin', 'reborn-casc', 'win', 'reborn-casc-x64.exe'),
		metadata: join(resources, 'assets', 'reborn', 'sirus-reborn-68.torrent')
	}
}

function localPath(path: string): boolean {
	return isAbsolute(path) && (process.platform !== 'win32' || /^[a-z]:[\\/]/i.test(path))
}

async function checkFolder(path: string): Promise<void> {
	if (
		!localPath(path) ||
		path === dirname(path) ||
		!(await lstat(path)).isDirectory() ||
		relative(path, await realpath(path))
	) {
		throw new Error('Для Reborn нужна отдельная локальная папка без ссылок.')
	}
}

async function verifiedFile(
	tools: RebornTools,
	key: keyof RebornTools,
	signal?: AbortSignal
): Promise<Buffer> {
	signal?.throwIfAborted()
	const path = tools[key]
	const pin = pins[key]
	try {
		const expected = toolsAt(dirname(dirname(tools.torrent)))
		if (expected[key] !== path || !localPath(path)) throw new Error('Некорректный путь')
		const stats = await lstat(path)
		if (
			!stats.isFile() ||
			stats.nlink !== 1 ||
			stats.size !== pin.size ||
			relative(path, await realpath(path))
		) {
			throw new Error('Некорректный файл')
		}
		const bytes = await readFile(path, { signal })
		if (hash('sha256', bytes, 'hex') !== pin.sha256) throw new Error('Не совпадает SHA-256')
		const after = await lstat(path)
		if (
			!after.isFile() ||
			after.nlink !== 1 ||
			after.dev !== stats.dev ||
			after.ino !== stats.ino ||
			after.ctimeMs !== stats.ctimeMs ||
			after.mtimeMs !== stats.mtimeMs
		) {
			throw new Error('Файл изменился')
		}
		return bytes
	} catch (cause) {
		signal?.throwIfAborted()
		throw new Error(
			`Не удалось проверить ${basename(path)}. Выберите совместимую установку Sirus Launcher.`,
			{ cause }
		)
	}
}

export async function findRebornTools(selected?: string): Promise<RebornTools | undefined> {
	const roots: string[] = []
	if (selected !== undefined) roots.push(selected)
	else {
		const { LOCALAPPDATA, ProgramFiles } = process.env
		if (LOCALAPPDATA) roots.push(join(LOCALAPPDATA, 'Programs', 'sirus-open-launcher'))
		if (ProgramFiles)
			roots.push(
				join(ProgramFiles, 'sirus-open-launcher'),
				join(ProgramFiles, 'Sirus Launcher')
			)
	}
	for (const root of roots) {
		if (!localPath(root)) continue
		const resources =
			basename(root).toLowerCase() === 'resources'
				? resolve(root)
				: resolve(root, 'resources')
		const tools = toolsAt(resources)
		try {
			for (const key of ['metadata', 'torrent', 'casc'] as const)
				await verifiedFile(tools, key)
			return tools
		} catch {
			// A missing or unfamiliar installation must never become an executable fallback.
			continue
		}
	}
	return undefined
}

function launch(exe: string, args: string[], cwd: string) {
	const { SystemRoot, WINDIR, TEMP, TMP } = process.env
	try {
		return spawn(exe, args, {
			cwd,
			windowsHide: true,
			shell: false,
			env: { SystemRoot, WINDIR, TEMP, TMP },
			stdio: ['pipe', 'pipe', 'ignore']
		})
	} catch (cause) {
		throw new Error(`Не удалось запустить ${basename(exe)}.`, { cause })
	}
}

async function runTool(
	exe: string,
	args: string[],
	cwd: string,
	signal: AbortSignal,
	onMessage: (event: Record<string, unknown>) => void,
	beforeReplace?: () => Promise<void>
): Promise<boolean> {
	signal.throwIfAborted()
	const child = launch(exe, args, cwd)
	const output = createInterface({ input: child.stdout, crlfDelay: Infinity })
	let failure: Error | undefined
	let closed = false
	let pending = false
	let activated = false
	function stop(error: Error) {
		if (closed || failure) return
		failure = error
		if (pending && child.stdin.writable) child.stdin.end('cancel\n')
		child.kill()
	}
	const cancel = () => {
		// Once activation is authorized, let CASC finish switching active.json before cancelling.
		if (!activated) stop(new Error('Операция Reborn остановлена.'))
	}
	const processError = () => stop(new Error(`Ошибка запуска или связи с ${basename(exe)}.`))
	async function allowActivation(check: () => Promise<void>) {
		pending = true
		try {
			await check()
			if (closed || failure || signal.aborted) return
			pending = false
			activated = true
			child.stdin.end('activate\n')
		} catch (cause) {
			stop(
				cause instanceof Error
					? cause
					: new Error('Не удалось разрешить обновление Reborn.')
			)
		}
	}

	const code = await new Promise<number | null>((finish) => {
		child.once('close', (status) => {
			closed = true
			finish(status)
		})
		child.on('error', processError)
		output.on('error', processError)
		child.stdin.on('error', processError)
		output.on('line', (line) => {
			if (failure || closed || !line.trimStart().startsWith('{')) return
			try {
				const event: unknown = JSON.parse(line)
				if (!isRecord(event)) return
				if (beforeReplace && event.phase === 4) {
					if (pending || activated) throw new Error('Повторный запрос активации Reborn.')
					void allowActivation(beforeReplace)
				} else onMessage(event)
			} catch (error) {
				stop(
					error instanceof SyntaxError || !(error instanceof Error)
						? new Error(`Некорректный ответ ${basename(exe)}.`)
						: error
				)
			}
		})
		signal.addEventListener('abort', cancel, { once: true })
		if (signal.aborted) cancel()
	})
	signal.removeEventListener('abort', cancel)
	output.close()
	signal.throwIfAborted()
	if (failure) throw failure
	if (code !== 0 || pending) throw new Error(`${basename(exe)} не завершил операцию Reborn.`)
	return activated
}

async function discardStageFile(path: string): Promise<void> {
	const stats = await lstat(path).catch((error: NodeJS.ErrnoException) => {
		if (error.code !== 'ENOENT') throw error
		return undefined
	})
	if (!stats) return
	if (!stats.isFile() || stats.nlink !== 1)
		throw new Error('Недопустимая ссылка в папке загрузки Reborn.')
	await unlink(path)
}

function count(value: unknown): number {
	return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0
}

export async function downloadPack(
	tools: RebornTools,
	stage: string,
	options: ToolOptions
): Promise<void> {
	const { signal, progress } = options
	signal.throwIfAborted()
	await checkFolder(stage)
	const metadata = await verifiedFile(tools, 'metadata', signal)
	await verifiedFile(tools, 'torrent', signal)
	signal.throwIfAborted()
	await checkFolder(stage)
	const path = join(stage, 'reborn-68.torrent')
	// Keep the partial pack, but make torrent_pp recheck pieces instead of trusting a stale bitmap.
	await discardStageFile(join(stage, '.resume_file'))
	await discardStageFile(path)
	await writeFile(path, metadata, { flag: 'wx', signal })
	const staged = await lstat(path)
	if (
		!staged.isFile() ||
		staged.nlink !== 1 ||
		staged.size !== metadata.length ||
		relative(path, await realpath(path)) ||
		!metadata.equals(await readFile(path, { signal }))
	) {
		throw new Error('Файл раздачи Reborn изменился перед загрузкой.')
	}
	let complete = false
	await runTool(tools.torrent, ['torrent', path, stage], stage, signal, (event) => {
		switch (event.type) {
			case 'checking':
				if (
					typeof event.progress === 'number' &&
					event.progress >= 0 &&
					event.progress <= 1
				) {
					progress({
						phase: 'checking',
						file: 'Sirus Reborn',
						done: Math.round(event.progress * 100),
						total: 100
					})
				}
				break
			case 'progress':
				progress({
					phase: 'downloading',
					file: 'Sirus Reborn',
					done: count(event.bytes_done),
					total: count(event.bytes)
				})
				break
			case 'download-done':
				complete = true
				break
			case 'torrent-get-error':
			case 'download-error':
				throw new Error(
					'Не удалось скачать Reborn. Проверьте соединение и продолжите загрузку.'
				)
		}
	})
	if (!complete) throw new Error('Загрузка Reborn не подтверждена. Продолжите загрузку.')
}

async function casc(
	tools: RebornTools,
	folder: string,
	signal: AbortSignal,
	options?: ToolOptions
): Promise<{ sequence: number; updated: boolean }> {
	signal.throwIfAborted()
	await checkFolder(folder)
	await verifiedFile(tools, 'casc', signal)
	let sequence = 0
	let updated = false
	const activated = await runTool(
		tools.casc,
		[options ? 'update' : 'inspect', folder],
		dirname(tools.casc),
		signal,
		(event) => {
			if ('sequence' in event) {
				sequence = count(event.sequence)
				updated = event.updated === true
			} else if (options && [1, 2, 3, 5].includes(count(event.phase))) {
				options.progress({
					phase: 'casc',
					file: 'CASC',
					done: count(event.done),
					total: count(event.total)
				})
			}
		},
		options?.beforeReplace
	)
	if (!sequence || (updated && !activated && options)) {
		throw new Error('Не удалось подтвердить действующий индекс Reborn.')
	}
	return { sequence, updated }
}

export async function inspectCasc(
	tools: RebornTools,
	folder: string,
	signal: AbortSignal
): Promise<number> {
	return (await casc(tools, folder, signal)).sequence
}

export async function updateCasc(
	tools: RebornTools,
	folder: string,
	options: ToolOptions
): Promise<boolean> {
	return (await casc(tools, folder, options.signal, options)).updated
}
