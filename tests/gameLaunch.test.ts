import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { defaultLauncherSettings } from '../src/core/settings/launcherSettings'
import { createGameLaunchService } from '../src/main/launcher/gameLaunchService'
import type { SettingsStore } from '../src/main/settings/fileSettingsStore'
import type { LauncherSettings } from '../src/shared/contracts'

describe('game launch service', () => {
	it('resolves Reborn executables without falling back to the classic launcher', async () => {
		const wowPath = await mkdtemp(join(tmpdir(), 'sirus-game-reborn-'))
		for (const dir of ['WTF', 'Data', 'Interface']) await mkdir(join(wowPath, dir))
		await writeFile(join(wowPath, 'run.exe'), '')
		const launched: string[] = []
		const service = createGameLaunchService(
			createMemorySettingsStore({
				wowPath,
				activeClientId: 'new',
				clients: [
					{
						id: 'new',
						name: 'Reborn',
						path: wowPath,
						flavor: 'reborn',
						patchListType: ''
					}
				]
			}),
			async (exe) => {
				launched.push(exe)
			}
		)
		await expect(service.launch()).rejects.toThrow('Wow-64')
		await writeFile(join(wowPath, 'Wow-64-dev.exe'), '')
		await service.launch()
		await writeFile(join(wowPath, 'Wow-64.exe'), '')
		await service.launch()
		await writeFile(join(wowPath, 'Reborn.exe'), '')
		await service.launch()
		expect(launched).toEqual(
			['Wow-64-dev.exe', 'Wow-64.exe', 'Reborn.exe'].map((name) => join(wowPath, name))
		)
	})

	it('launches validated run.exe from the selected wow path', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-game-launch-'))
		const wowPath = join(root, 'wow')
		await mkdir(join(wowPath, 'Data'), { recursive: true })
		await mkdir(join(wowPath, 'Interface'), { recursive: true })
		await mkdir(join(wowPath, 'WTF'), { recursive: true })
		await writeFile(join(wowPath, 'run.exe'), '')

		const launched: Array<{ executablePath: string; cwd: string }> = []
		const service = createGameLaunchService(
			createMemorySettingsStore({ wowPath }),
			async (executablePath, cwd) => {
				launched.push({ executablePath, cwd })
			}
		)

		const result = await service.launch()

		expect(launched).toEqual([{ executablePath: join(wowPath, 'run.exe'), cwd: wowPath }])
		expect(result.executablePath).toBe(join(wowPath, 'run.exe'))
	})

	it('guards the active client, prevents overlapping launches and reports a partial start', async () => {
		const wowPath = await mkdtemp(join(tmpdir(), 'sirus-dual-launch-'))
		for (const dir of ['WTF', 'Data', 'Interface']) await mkdir(join(wowPath, dir))
		await writeFile(join(wowPath, 'run.exe'), '')
		const calls: string[][] = []
		const service = createGameLaunchService(
			createMemorySettingsStore({ wowPath, activeClientId: 'main' }),
			async (_, __, args) => {
				calls.push(args)
				if (calls.length === 2) throw new Error('test-only-sensitive-data')
			},
			async (_, clientId, manual) => {
				expect(clientId).toBe('main')
				return manual ? [[]] : [['first'], ['second']]
			}
		)
		await expect(service.launch({ clientId: 'other', manual: false })).rejects.toThrow(
			/другой клиент/
		)
		const first = service.launch()
		await expect(service.launch()).rejects.toThrow(/уже запускается/)
		await expect(first).rejects.toThrow(/^Первое окно запущено, второе открыть не удалось\.$/)
		await service.launch({ clientId: 'main', manual: true })
		expect(calls).toEqual([['first'], ['second'], []])
	})

	it('rejects launch when run.exe is missing', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-game-launch-missing-'))
		const wowPath = join(root, 'wow')
		await mkdir(join(wowPath, 'Data'), { recursive: true })
		await mkdir(join(wowPath, 'Interface'), { recursive: true })
		await mkdir(join(wowPath, 'WTF'), { recursive: true })

		const service = createGameLaunchService(
			createMemorySettingsStore({ wowPath }),
			async () => undefined
		)

		await expect(service.launch()).rejects.toThrow('run.exe')
	})

	it('runs before-launch hook before starting run.exe', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-game-launch-account-'))
		const wowPath = join(root, 'wow')
		await mkdir(join(wowPath, 'Data'), { recursive: true })
		await mkdir(join(wowPath, 'Interface'), { recursive: true })
		await mkdir(join(wowPath, 'WTF'), { recursive: true })
		await writeFile(join(wowPath, 'run.exe'), '')

		const calls: string[] = []
		const service = createGameLaunchService(
			createMemorySettingsStore({ wowPath }),
			async () => {
				calls.push('launch')
			},
			async (nextWowPath) => {
				expect(nextWowPath).toBe(wowPath)
				calls.push('before')
			}
		)

		await service.launch()

		expect(calls).toEqual(['before', 'launch'])
	})
})

function createMemorySettingsStore(patch: Partial<LauncherSettings>): SettingsStore {
	const settings: LauncherSettings = {
		...defaultLauncherSettings,
		checkClientBeforeLaunch: true,
		...patch
	}

	return {
		async get() {
			return settings
		},
		async save(nextPatch) {
			Object.assign(settings, nextPatch)
			return settings
		},
		async update(mutator) {
			Object.assign(settings, mutator(settings))
			return settings
		}
	}
}
