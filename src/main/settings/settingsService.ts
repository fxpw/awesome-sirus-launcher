import { randomBytes } from 'node:crypto'
import { mkdir, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { LauncherSettings } from '@shared/contracts'
import {
	addWowClient,
	applyLauncherSettingsPatch,
	createWowClientId,
	findWowClientByPath
} from '@core/settings/launcherSettings'
import { validateWowPath } from '@core/wow/wowPaths'
import type { SettingsStore } from '@main/settings/fileSettingsStore'

export interface SettingsService {
	addClient(wowPath: string): Promise<LauncherSettings>
	setAddonStorePath(storePath: string): Promise<LauncherSettings>
}

export function createSettingsService(
	settingsStore: SettingsStore,
	detectPatchListType: (wowPath: string) => Promise<string>
): SettingsService {
	return {
		async addClient(wowPath) {
			const validation = validateWowPath(wowPath)
			if (!validation.valid) {
				throw new Error(
					`Папка не похожа на клиент Sirus: нет ${validation.missing.join(', ')}`
				)
			}

			const registered = findWowClientByPath(await settingsStore.get(), validation.wowPath)
			const patchListType = registered ? '' : await detectPatchListType(validation.wowPath)
			const id = createWowClientId(validation.wowPath, randomBytes(3).toString('hex'))

			return settingsStore.update((settings) =>
				addWowClient(settings, { id, path: validation.wowPath, patchListType })
			)
		},
		async setAddonStorePath(storePath) {
			const current = await settingsStore.get()
			const next = applyLauncherSettingsPatch(current, { addonStorePath: storePath })
			if (!next.addonStorePath) return settingsStore.save({ addonStorePath: '' })

			if (next.addonStorePath !== current.addonStorePath) {
				const entries = await readStoreEntries(next.addonStorePath)
				if (entries.length > 0 && !entries.includes(addonStoreMarkerName)) {
					throw new Error(
						'Для хранения аддонов выберите пустую папку: лаунчер сам обновляет и удаляет аддоны в ней'
					)
				}
			}
			await mkdir(next.addonStorePath, { recursive: true })
			await writeFile(join(next.addonStorePath, addonStoreMarkerName), '')

			return settingsStore.save({ addonStorePath: storePath })
		}
	}
}

export const addonStoreMarkerName = '.awesome-sirus-launcher-store'

async function readStoreEntries(storePath: string): Promise<string[]> {
	try {
		return await readdir(storePath)
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
		throw error
	}
}
