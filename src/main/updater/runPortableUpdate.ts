import { spawn } from 'node:child_process'
import { copyFile, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { LauncherError } from '@shared/errors'
import type { PortableUpdateInput } from './appUpdateService'

interface PortableUpdateHost {
	launcherPid: number
	bundledUpdater: string
	updateDirectory: string
}

export async function runPortableUpdate(
	{ downloadedPath, executablePath }: PortableUpdateInput,
	{ launcherPid, bundledUpdater, updateDirectory }: PortableUpdateHost
): Promise<void> {
	const updater = join(updateDirectory, 'PortableUpdater.exe')
	try {
		await mkdir(updateDirectory, { recursive: true })
		await copyFile(bundledUpdater, updater)
		const child = spawn(updater, [String(launcherPid), executablePath, downloadedPath], {
			cwd: dirname(executablePath),
			detached: true,
			stdio: ['ignore', 'pipe', 'ignore'],
			windowsHide: true
		})
		await new Promise<void>((resolve, reject) => {
			const timeout = setTimeout(() => {
				child.kill()
				reject(new Error('Portable updater startup timed out'))
			}, 15000)
			const onFailure = (error: Error) => {
				clearTimeout(timeout)
				reject(error)
			}
			const onClose = (code: number | null) =>
				onFailure(new Error(`Portable updater exited before readiness (${code})`))
			child.once('error', onFailure)
			child.once('close', onClose)
			let output = ''
			child.stdout.setEncoding('utf8').on('data', (text: string) => {
				output += text
				if (!output.includes('READY')) return
				clearTimeout(timeout)
				child.off('close', onClose)
				child.stdout.destroy()
				child.unref()
				resolve()
			})
		})
	} catch (error) {
		throw new LauncherError(
			'Не удалось запустить обновление portable-версии. Проверь доступ к папке лаунчера или скачай Portable вручную из GitHub Releases.',
			'PORTABLE_UPDATE_START_FAILED',
			error
		)
	}
}
