import { copyFile, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { getWowPaths } from '@core/wow/wowPaths'
import type { SirusCharacter } from '@shared/contracts'

export async function readLaunchConfig(wowPath: string) {
	const path = getWowPaths(wowPath).configWtfPath
	const text = existsSync(path) ? await readFile(path, 'utf8') : ''
	const realm = text.match(/^\s*SET[ \t]+realmName[ \t]+"([^"]*)"/im)?.[1]?.trim() ?? ''
	const offset = /^ProxyEU/i.test(realm) ? 130 : /^Proxy/i.test(realm) ? 100 : 0
	return {
		offset,
		async clearLegacyLogin() {
			const bom = text.startsWith('\uFEFF') ? '\uFEFF' : ''
			const updated =
				bom +
				text
					.slice(bom.length)
					.replace(
						/^[ \t]*SET[ \t]+(?:accountName|readTerminationWithoutNotice)[ \t]+[^\r\n]*(?:\r?\n|$)/gim,
						''
					)
			if (updated === text) return
			await copyFile(path, path + '.' + Date.now() + '.bak')
			await writeFile(path, updated, 'utf8')
		}
	}
}

export function gameArgs(
	ticket: { account: string; character?: SirusCharacter; key: string },
	offset: number
) {
	const args = ['-autologin', ticket.account, ticket.key]
	if (ticket.character) {
		const realm = ticket.character.realmId + offset
		if (!Number.isInteger(realm) || realm < 1 || realm > 255)
			throw new Error('Недоступный игровой мир.')
		args.push('-realm', String(realm), '-char', ticket.character.name)
	}
	return [...args, '-waitServerAlert']
}
