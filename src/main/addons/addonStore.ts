import { existsSync } from 'node:fs'
import { mkdir, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isPathInside } from '@core/addons/addonLinks'
import { getActiveWowFlavor } from '@core/settings/launcherSettings'
import { validateWowPath } from '@core/wow/wowPaths'
import { resolveAddonStorePath } from '@shared/addons/storePath'
import type { LauncherSettings, WowClient } from '@shared/contracts'
import { isFolderLink } from './addonLinks'

const rebornMarker = '.awesome-sirus-launcher-store-reborn'

export function matchesActiveClient(settings: LauncherSettings, client: WowClient): boolean {
	return (client.flavor ?? '335') === getActiveWowFlavor(settings)
}

export function validateStoreClients(settings: LauncherSettings, targets: WowClient[]): void {
	for (const client of settings.clients) {
		const active = client.id === settings.activeClientId
		if (!active && (!targets.includes(client) || !existsSync(client.path))) continue
		if (!validateWowPath(client.path, client.flavor).valid) {
			throw new Error(`Проверьте папку и версию игры для клиента «${client.name}»`)
		}
	}
}

export function getStorePath(settings: LauncherSettings): string {
	return settings.addonLinksEnabled
		? resolveAddonStorePath(settings.addonStorePath, getActiveWowFlavor(settings))
		: ''
}

// The sibling directory is derived from the user's choice and may already contain other files.
export async function checkAddonStore(settings: LauncherSettings, prepare = false): Promise<void> {
	const root = getStorePath(settings)
	if (!root) return
	const marker = join(root, rebornMarker)
	if (getActiveWowFlavor(settings) !== 'reborn') {
		if (existsSync(marker)) throw new Error('Эта папка хранения уже используется для Reborn')
		return
	}

	const reserved = [
		...settings.clients.map((client) => client.path),
		...settings.addonSourcePaths
	]
	if (
		reserved.some((path) => isPathInside(root, path) || isPathInside(path, root)) ||
		(await isFolderLink(root))
	) {
		throw new Error('Папка хранения Reborn пересекается с другой установкой или источником')
	}
	if (existsSync(marker)) return
	if (existsSync(root) && (await readdir(root)).length) {
		throw new Error(`Папка хранения Reborn уже занята: ${root}`)
	}
	if (prepare) {
		await mkdir(root, { recursive: true })
		await writeFile(marker, '', { flag: 'wx' })
	}
}
