import {
	normalizeClientPatchManifest,
	readClientPatchManifestListType,
	type ClientPatchManifestFile
} from '@core/clientPatches/clientPatches'
import { isRecord } from '@core/isRecord'
import { clientPatchSourceUrls } from '@shared/contracts'

const binaryNames = ['Client.dll', 'casc_runtime.dll', 'Reborn.exe'] as const
const downloadOrigins = new Set([
	'https://update.scourge.tech',
	...clientPatchSourceUrls.map((url) => new URL(url).origin)
])

export function readRebornBinaries(raw: unknown): ClientPatchManifestFile[] {
	if (
		!isRecord(raw) ||
		readClientPatchManifestListType(raw) !== 'TEST' ||
		!Array.isArray(raw.patches)
	) {
		throw new Error('Сервер не вернул список обновлений Reborn (TEST)')
	}

	const entries = raw.patches.filter(isRecord)
	const named = (name: string) =>
		entries.filter(
			(entry) =>
				typeof entry.filename === 'string' &&
				entry.filename.toLowerCase() === name.toLowerCase()
		)
	return binaryNames.map((fileName) => {
		let matches = named(fileName)
		// В TEST исполняемый файл пока публикуется под старым именем.
		if (!matches.length && fileName === 'Reborn.exe') matches = named('Wow-64-dev.exe')
		const entry = matches[0]
		if (
			matches.length !== 1 ||
			typeof entry.path !== 'string' ||
			!['', '/', './'].includes(entry.path)
		) {
			throw new Error(`Ожидался один файл ${fileName} в корне Reborn`)
		}

		const [patch] = normalizeClientPatchManifest([{ ...entry, path: '/', filename: fileName }])
		if (!patch.size) throw new Error(`Не указан размер ${fileName}`)
		const url = URL.parse(patch.downloadUrl)
		if (
			!url ||
			url.protocol !== 'https:' ||
			!downloadOrigins.has(url.origin) ||
			url.username ||
			url.password ||
			url.pathname === '/'
		) {
			throw new Error(`Недопустимый адрес загрузки ${fileName}`)
		}
		return patch
	})
}
