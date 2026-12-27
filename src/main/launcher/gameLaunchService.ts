import { dirname } from 'node:path'
import type { GameLaunchResult, GameLaunchInput, WowFlavor } from '@shared/contracts'
import { getActiveWowFlavor } from '@core/settings/launcherSettings'
import { validateWowPath } from '@core/wow/wowPaths'
import type { SettingsStore } from '@main/settings/fileSettingsStore'

export type LaunchProcess = (executablePath: string, cwd: string, args: string[]) => Promise<void>
export type BeforeGameLaunch = (
	wowPath: string,
	clientId: string,
	manual: boolean,
	flavor: WowFlavor
) => Promise<void | string[][]>

export interface GameLaunchService {
	launch(input?: GameLaunchInput): Promise<GameLaunchResult>
}

export function createGameLaunchService(
	settingsStore: SettingsStore,
	launchProcess: LaunchProcess,
	beforeLaunch: BeforeGameLaunch = async () => undefined
): GameLaunchService {
	let launching = false
	return {
		async launch(input) {
			if (launching) throw new Error('Игра уже запускается.')
			launching = true
			try {
				return await start(input)
			} finally {
				launching = false
			}
		}
	}
	async function start(input?: GameLaunchInput) {
		const settings = await settingsStore.get()
		if (!settings.wowPath) throw new Error('Сначала выберите папку WoW')

		const flavor = getActiveWowFlavor(settings)
		const validation = validateWowPath(settings.wowPath, flavor)
		if (!validation.valid) {
			throw new Error(`Клиент WoW не готов: ${validation.missing.join(', ')}`)
		}

		if (input && input.clientId !== settings.activeClientId)
			throw new Error('Выбран другой клиент. Повторите запуск.')
		const launches = (await beforeLaunch(
			settings.wowPath,
			settings.activeClientId,
			input?.manual === true,
			flavor
		)) ?? [[]]
		for (const [i, args] of launches.entries()) {
			try {
				await launchProcess(
					validation.executablePath,
					dirname(validation.executablePath),
					args
				)
			} catch {
				throw new Error(
					i
						? 'Первое окно запущено, второе открыть не удалось.'
						: 'Не удалось запустить игру.'
				)
			}
		}

		return {
			launchedAt: new Date().toISOString(),
			executablePath: validation.executablePath
		}
	}
}
