import { spawn } from 'node:child_process'
import { once } from 'node:events'
import {
	access,
	appendFile,
	copyFile,
	mkdtemp,
	readFile,
	readdir,
	realpath,
	rm
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { compilePortableUpdater, compileWindowsExecutable } from '../build/compilePortableUpdater'
import { getPortableUpdateDownloadPath } from '../src/core/updater/updatePaths'
import { runPortableUpdate } from '../src/main/updater/runPortableUpdate'

it('stages portable updates next to the executable', () => {
	const launcher = join('Launcher', 'App.exe')
	expect(getPortableUpdateDownloadPath('Portable.exe', launcher)).toBe(
		join('Launcher', 'Portable.exe.download')
	)
})

describe.runIf(process.platform === 'win32')('Windows portable updater', () => {
	let root: string
	let bundledUpdater: string
	let stub: string

	beforeAll(async () => {
		root = await mkdtemp(join(tmpdir(), 'sirus-portable-'))
		bundledUpdater = compilePortableUpdater(root)
		stub = compileWindowsExecutable(
			resolve('tests/fixtures/PortableApp.cs'),
			join(root, 'stub.exe')
		)
	}, 60000)

	afterAll(async () => {
		if (root) await rm(root, { recursive: true, force: true, maxRetries: 12, retryDelay: 100 })
	}, 15000)

	async function fixture() {
		const dir = await mkdtemp(join(root, "Загрузки [x64] O'Brien "))
		const executablePath = join(dir, 'Мой лаунчер.exe')
		const downloadedPath = getPortableUpdateDownloadPath('Portable.exe', executablePath)
		await copyFile(stub, executablePath)
		const start = (launcherPid: number) =>
			runPortableUpdate(
				{ executablePath, downloadedPath },
				{ launcherPid, bundledUpdater, updateDirectory: join(dir, 'updates') }
			)
		return { dir, executablePath, downloadedPath, start }
	}

	async function expectStartedIn(dir: string) {
		const reported = await readFile(join(dir, 'started'), 'utf8')
		const [actual, expected] = await Promise.all([realpath(reported), realpath(dir)])
		expect(actual).toBe(expected)
	}

	it('refuses to close the launcher if the helper cannot prepare the update', async () => {
		const { start, executablePath } = await fixture()
		await expect(start(process.pid)).rejects.toMatchObject({
			code: 'PORTABLE_UPDATE_START_FAILED'
		})
		expect(await readFile(executablePath)).toEqual(await readFile(stub))
	})

	it('waits for the launcher and the portable wrapper before replacing and restarting', async () => {
		const { dir, executablePath, downloadedPath, start } = await fixture()
		await appendFile(executablePath, 'old build')
		await copyFile(stub, downloadedPath)
		const wrapper = spawn(executablePath, ['hold'], { windowsHide: true })
		const launcher = spawn(stub, ['hold'], { windowsHide: true })
		try {
			await start(launcher.pid!)
			await access(downloadedPath)
			const exited = once(launcher, 'exit')
			launcher.stdin.end()
			await exited
			await delay(750)
			await access(downloadedPath)
			await expect(access(join(dir, 'started'))).rejects.toMatchObject({ code: 'ENOENT' })
			wrapper.stdin.end()
			await vi.waitFor(
				async () => {
					await expectStartedIn(dir)
					expect((await readdir(dir)).filter((name) => name.endsWith('.bak'))).toEqual([])
				},
				{ timeout: 10000, interval: 150 }
			)
			expect(await readFile(executablePath)).toEqual(await readFile(stub))
			await expect(access(downloadedPath)).rejects.toMatchObject({ code: 'ENOENT' })
		} finally {
			launcher.stdin.end()
			wrapper.stdin.end()
		}
	}, 20000)

	it('restores and opens the previous build if the new process exits immediately', async () => {
		const { dir, executablePath, downloadedPath, start } = await fixture()
		await copyFile(bundledUpdater, downloadedPath)
		const launcher = spawn(stub, ['hold'], { windowsHide: true })
		try {
			await start(launcher.pid!)
		} finally {
			launcher.stdin.end()
		}
		await vi.waitFor(() => expectStartedIn(dir), { timeout: 8000 })
		expect(await readFile(executablePath)).toEqual(await readFile(stub))
		expect(await readFile(executablePath + '.update.log', 'utf8')).toContain(
			'exited immediately'
		)
		await expect(access(downloadedPath)).rejects.toMatchObject({ code: 'ENOENT' })
	}, 15000)
})
