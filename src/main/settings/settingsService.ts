import { randomBytes } from 'node:crypto'
import { mkdir, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { LauncherSettings, UpdateWowClientInput, WowFlavor } from '@shared/contracts'
import {
	addWowClient,
	applyLauncherSettingsPatch,
	createWowClientId,
	findWowClientByPath,
	updateWowClient
} from '@core/settings/launcherSettings'
import { validateWowPath } from '@core/wow/wowPaths'
import type { SettingsStore } from '@main/settings/fileSettingsStore'

export interface SettingsService {
	addClient(wowPath: string, flavor?: WowFlavor): Promise<LauncherSettings>
	updateClient(input: UpdateWowClientInput): Promise<LauncherSettings>
	setAddonStorePath(storePath: string): Promise<LauncherSettings>
}

export function createSettingsService(
	settingsStore: SettingsStore,
	detectPatchListType: (wowPath: string) => Promise<string>
): SettingsService {
	return {
		async addClient(wowPath, flavor) {
			const registered = findWowClientByPath(await settingsStore.get(), wowPath)
			if (registered && flavor && flavor !== (registered.flavor ?? '335')) {
				throw new Error('Эта папка уже добавлена. Измените редакцию в настройках клиента.')
			}
			const validation = requireWowPath(wowPath, flavor ?? registered?.flavor)
			const patchListType =
				registered || flavor === 'reborn'
					? ''
					: await detectPatchListType(validation.wowPath)
			const id = createWowClientId(validation.wowPath, randomBytes(3).toString('hex'))

			return settingsStore.update((settings) =>
				addWowClient(settings, { id, path: validation.wowPath, patchListType, flavor })
			)
		},
		async updateClient(input) {
			return settingsStore.update((settings) => {
				const next = updateWowClient(settings, input)
				if (input.flavor) {
					const client = next.clients.find((item) => item.id === input.clientId)!
					requireWowPath(client.path, input.flavor)
				}
				return next
			})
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

export function requireWowPath(wowPath: string, flavor?: WowFlavor) {
	const validation = validateWowPath(wowPath, flavor)
	if (!validation.valid) {
		throw new Error(`Папка не похожа на клиент Sirus: нет ${validation.missing.join(', ')}`)
	}
	return validation
}

async function readStoreEntries(storePath: string): Promise<string[]> {
	try {
		return await readdir(storePath)
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
		throw error
	}
}
