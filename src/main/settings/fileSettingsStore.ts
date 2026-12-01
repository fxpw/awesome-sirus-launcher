import { join } from 'node:path'
import type { LauncherSettings, LauncherSettingsPatch } from '@shared/contracts'
import {
	applyLauncherSettingsPatch,
	normalizeLauncherSettings
} from '@core/settings/launcherSettings'
import { readJsonFile, writeJsonFile } from '@main/files/jsonFile'

type LauncherSettingsMutator = (current: LauncherSettings) => LauncherSettings

export interface SettingsStore {
	get(): Promise<LauncherSettings>
	save(patch: LauncherSettingsPatch): Promise<LauncherSettings>
	update(mutator: LauncherSettingsMutator): Promise<LauncherSettings>
}

export function createFileSettingsStore(getUserDataPath: () => string): SettingsStore {
	const getFilePath = () => join(getUserDataPath(), 'settings.json')
	let updateQueue: Promise<unknown> = Promise.resolve()

	function update(mutator: LauncherSettingsMutator): Promise<LauncherSettings> {
		const next = updateQueue
			.catch(() => undefined)
			.then(async () => {
				const settings = normalizeLauncherSettings(
					mutator(await readSettings(getFilePath()))
				)
				await writeJsonFile(getFilePath(), settings)
				return settings
			})
		updateQueue = next
		return next
	}

	return {
		async get() {
			return readSettings(getFilePath())
		},
		save(patch) {
			return update((current) => applyLauncherSettingsPatch(current, patch))
		},
		update
	}
}

async function readSettings(filePath: string): Promise<LauncherSettings> {
	return normalizeLauncherSettings(await readJsonFile(filePath))
}
