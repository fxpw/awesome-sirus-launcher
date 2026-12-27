import { spawn, type ChildProcess } from 'node:child_process'
import { EventEmitter } from 'node:events'
import {
	link,
	mkdir,
	mkdtemp,
	readFile,
	realpath,
	rm,
	stat,
	symlink,
	truncate,
	writeFile
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
	downloadPack,
	findRebornTools,
	inspectCasc,
	updateCasc,
	type RebornTools
} from '../src/main/reborn/tools'

// Only sparse test fixtures are accepted by the mock. No Sirus binary is bundled or run.
vi.mock('node:child_process', () => ({ spawn: vi.fn() }))
vi.mock('node:crypto', async (importOriginal) => {
	const crypto = await importOriginal<typeof import('node:crypto')>()
	return {
		...crypto,
		hash(algorithm: string, data: Buffer) {
			if (algorithm === 'sha256' && data[0] === 0) {
				if (data.length === 9048064)
					return 'a6d5e734526ee1d0ea5fee70ec53a2e1f1fd75c55971d2278080c9efdb138f27'
				if (data.length === 4429824)
					return 'a8b94661b66ac1d5bfaeb64f40d2111c56c907f263348610b50a8d71d456b2c8'
				if (data.length === 214619)
					return 'b570f9c489e137ebed3fae5d3c026ade4915d13576a93d07cd70ab7cdf6c99a6'
			}
			return crypto.hash(algorithm, data)
		}
	}
})

let root: string
let installation: string
let stage: string
let tools: RebornTools

async function fixtureFile(path: string, size: number) {
	await mkdir(dirname(path), { recursive: true })
	await writeFile(path, '')
	await truncate(path, size)
}

beforeEach(async () => {
	root = await realpath(await mkdtemp(join(tmpdir(), 'reborn-tools-')))
	installation = join(root, 'Programs', 'sirus-open-launcher')
	stage = join(root, 'stage')
	await mkdir(stage)
	const resources = join(installation, 'resources')
	tools = {
		torrent: join(resources, 'bin', 'torrent_pp.exe'),
		casc: join(resources, 'bin', 'reborn-casc', 'win', 'reborn-casc-x64.exe'),
		metadata: join(resources, 'assets', 'reborn', 'sirus-reborn-68.torrent')
	}
	await Promise.all([
		fixtureFile(tools.torrent, 9048064),
		fixtureFile(tools.casc, 4429824),
		fixtureFile(tools.metadata, 214619)
	])
	vi.stubEnv('LOCALAPPDATA', root)
	vi.stubEnv('ProgramFiles', join(root, 'Programs'))
})

afterEach(async () => {
	vi.resetAllMocks()
	vi.unstubAllEnvs()
	await rm(root, { force: true, recursive: true })
})

function deferred() {
	let resolve!: () => void
	const promise = new Promise<void>((complete) => {
		resolve = complete
	})
	return { resolve, promise }
}

function fakeTool() {
	const controller = new AbortController()
	const options = {
		signal: controller.signal,
		progress: vi.fn(),
		beforeReplace: vi.fn(async () => {})
	}
	const started = deferred()
	const child = Object.assign(new EventEmitter(), {
		stdin: new PassThrough(),
		stdout: new PassThrough(),
		kill: vi.fn(() => {
			queueMicrotask(() => child.emit('close', null))
			return true
		})
	})
	let input = ''
	child.stdin.setEncoding('utf8').on('data', (text: string) => {
		input += text
	})
	vi.mocked(spawn).mockImplementation(() => {
		started.resolve()
		return child as unknown as ChildProcess
	})
	function send(message: unknown) {
		child.stdout.write(JSON.stringify(message) + '\r\n')
	}
	return { child, options, controller, started: started.promise, send, input: () => input }
}

describe('Reborn tool discovery', () => {
	it('supports the installation directory, resources and local program locations', async () => {
		expect(await findRebornTools()).toEqual(tools)
		vi.stubEnv('LOCALAPPDATA', join(root, 'missing'))
		expect(await findRebornTools()).toEqual(tools)
		expect(await findRebornTools(installation)).toEqual(tools)
		expect(await findRebornTools(join(installation, 'resources'))).toEqual(tools)
		expect(await findRebornTools(stage)).toBeUndefined()
		expect(await findRebornTools('relative')).toBeUndefined()
		expect(spawn).not.toHaveBeenCalled()
	})

	it.each(['torrent', 'casc', 'metadata'] as const)(
		'rejects a modified %s even with the original size',
		async (key) => {
			const file = tools[key]
			const size = (await stat(file)).size
			await writeFile(file, 'changed')
			await truncate(file, size)
			expect(await findRebornTools(installation)).toBeUndefined()
			const { options } = fakeTool()
			const result =
				key === 'casc'
					? inspectCasc(tools, stage, options.signal)
					: downloadPack(tools, stage, options)
			await expect(result).rejects.toThrow('проверить')
			expect(spawn).not.toHaveBeenCalled()
		}
	)

	it('rejects linked directories and non-unique files', async () => {
		const alias = join(root, 'alias')
		await symlink(installation, alias, 'junction')
		expect(await findRebornTools(alias)).toBeUndefined()
		await link(tools.casc, join(root, 'second.exe'))
		expect(await findRebornTools(installation)).toBeUndefined()
		expect(spawn).not.toHaveBeenCalled()
	})
})

describe('Reborn pack download', () => {
	it('accepts a confirmed download only on a clean close', async () => {
		const { options, child, started, send } = fakeTool()
		const download = downloadPack(tools, stage, options)
		await started
		send({ type: 'download-done' })
		child.emit('close', 0)
		await expect(download).resolves.toBeUndefined()
	})

	it('stops and redacts native diagnostics on a download error', async () => {
		const { options, child, started, send } = fakeTool()
		const download = downloadPack(tools, stage, options)
		await started
		send({ type: 'download-error', message: 'test-only-sensitive-data' })
		await expect(download).rejects.toThrow(
			/^Не удалось скачать Reborn\. Проверьте соединение и продолжите загрузку\.$/
		)
		expect(child.kill).toHaveBeenCalledOnce()
	})

	it('keeps partial data, rechecks pieces, streams JSONL, and waits for close after done', async () => {
		const { options, child, send, started } = fakeTool()
		const torrentPath = join(stage, 'reborn-68.torrent')
		const resume = join(stage, '.resume_file')
		const part = join(stage, 'Sirus Reborn', 'Data', 'data', 'data.000')
		await mkdir(dirname(part), { recursive: true })
		await writeFile(part, 'partial')
		await writeFile(torrentPath, 'old')
		await writeFile(resume, 'old')
		const download = downloadPack(tools, stage, options)
		await started
		expect(spawn).toHaveBeenCalledWith(
			tools.torrent,
			['torrent', torrentPath, stage],
			expect.objectContaining({
				cwd: stage,
				shell: false,
				windowsHide: true
			})
		)
		expect(vi.mocked(spawn).mock.calls[0][2]?.env).not.toHaveProperty('NODE_OPTIONS')
		expect((await stat(torrentPath)).size).toBe(214619)
		await expect(stat(resume)).rejects.toMatchObject({ code: 'ENOENT' })
		expect(await readFile(part, 'utf8')).toBe('partial')
		child.stdout.write('info\n{"type":"check')
		child.stdout.write('ing","progress":0.4}\n')
		send({ type: 'progress', bytes_done: 42, bytes: 100 })
		send({ type: 'download-done' })
		expect(options.progress.mock.calls.map(([event]) => event)).toEqual([
			{ phase: 'checking', file: 'Sirus Reborn', done: 40, total: 100 },
			{ phase: 'downloading', file: 'Sirus Reborn', done: 42, total: 100 }
		])
		child.emit('close', 1)
		await expect(download).rejects.toThrow('не завершил')
	})

	it('requires the completion signal even after a clean exit', async () => {
		const { options, child, started } = fakeTool()
		const download = downloadPack(tools, stage, options)
		await started
		child.emit('close', 0)
		await expect(download).rejects.toThrow('не подтверждена')
	})

	it('handles cancellation and waits for the process to stop', async () => {
		const { options, child, controller, started } = fakeTool()
		const download = downloadPack(tools, stage, options)
		await started
		controller.abort()
		await expect(download).rejects.toMatchObject({ name: 'AbortError' })
		expect(child.kill).toHaveBeenCalledOnce()
	})

	it('keeps a linked resume file intact and never starts the tool', async () => {
		const { options } = fakeTool()
		const original = join(root, 'keep')
		await writeFile(original, 'keep')
		await link(original, join(stage, '.resume_file'))
		await expect(downloadPack(tools, stage, options)).rejects.toThrow('ссылка')
		expect(await readFile(original, 'utf8')).toBe('keep')
		expect(spawn).not.toHaveBeenCalled()
	})
})

describe('Reborn CASC', () => {
	it('never starts an already cancelled process', async () => {
		const { options, controller } = fakeTool()
		controller.abort()
		await expect(inspectCasc(tools, stage, options.signal)).rejects.toMatchObject({
			name: 'AbortError'
		})
		expect(spawn).not.toHaveBeenCalled()
	})

	it('rejects spawn errors without exposing raw output', async () => {
		const { options, child, started } = fakeTool()
		const result = inspectCasc(tools, stage, options.signal)
		await started
		child.emit('error', new Error('test-only-sensitive-data'))
		await expect(result).rejects.toThrow(/^Ошибка запуска или связи с reborn-casc-x64\.exe\.$/)
	})

	it('returns false for a current release without activating it again', async () => {
		const { options, child, started, send, input } = fakeTool()
		const result = updateCasc(tools, stage, options)
		await started
		send({ sequence: 72, updated: false })
		child.emit('close', 0)
		await expect(result).resolves.toBe(false)
		expect(input()).toBe('')
		expect(options.beforeReplace).not.toHaveBeenCalled()
	})

	it('reads only a successful inspect result', async () => {
		const { options, child, started, send } = fakeTool()
		const result = inspectCasc(tools, stage, options.signal)
		await started
		expect(spawn).toHaveBeenCalledWith(
			tools.casc,
			['inspect', stage],
			expect.objectContaining({ shell: false })
		)
		send({ sequence: 72 })
		child.emit('close', 0)
		expect(await result).toBe(72)
	})

	it('waits for the final safety check before activation', async () => {
		const { options, child, started, send, input } = fakeTool()
		const gate = deferred()
		options.beforeReplace.mockReturnValueOnce(gate.promise)
		const result = updateCasc(tools, stage, options)
		await started
		send({ phase: 3, done: 6, total: 9 })
		send({ phase: 4 })
		expect(input()).toBe('')
		expect(options.beforeReplace).toHaveBeenCalledOnce()
		expect(options.progress).toHaveBeenCalledWith({
			phase: 'casc',
			file: 'CASC',
			done: 6,
			total: 9
		})
		gate.resolve()
		await gate.promise
		expect(input()).toBe('activate\n')
		send({ sequence: 73, updated: true })
		child.emit('close', 0)
		expect(await result).toBe(true)
	})

	it('does not activate after an abort during the safety check', async () => {
		const { options, started, send, input, controller } = fakeTool()
		const gate = deferred()
		options.beforeReplace.mockReturnValueOnce(gate.promise)
		const result = updateCasc(tools, stage, options)
		await started
		send({ phase: 4 })
		controller.abort()
		gate.resolve()
		await expect(result).rejects.toMatchObject({ name: 'AbortError' })
		expect(input()).toBe('cancel\n')
	})

	it('lets an authorized activation finish before cancelling', async () => {
		const { options, child, started, send, input, controller } = fakeTool()
		const result = updateCasc(tools, stage, options)
		await started
		send({ phase: 4 })
		await Promise.resolve()
		expect(input()).toBe('activate\n')
		controller.abort()
		expect(child.kill).not.toHaveBeenCalled()
		send({ sequence: 73, updated: true })
		child.emit('close', 0)
		await expect(result).rejects.toMatchObject({ name: 'AbortError' })
	})

	it('cancels on a running game and retains the reason', async () => {
		const { options, started, send, input } = fakeTool()
		options.beforeReplace.mockRejectedValueOnce(new Error('Игра открыта'))
		const result = updateCasc(tools, stage, options)
		await started
		send({ phase: 4 })
		await expect(result).rejects.toThrow('Игра открыта')
		expect(input()).toBe('cancel\n')
	})
})
