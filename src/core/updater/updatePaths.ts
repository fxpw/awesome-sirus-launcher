import { dirname, join } from 'node:path'

export function getPortableUpdateDownloadPath(assetName: string, executablePath: string): string {
	return join(dirname(executablePath), `${sanitizeFileName(assetName)}.download`)
}

export function sanitizeFileName(fileName: string): string {
	return fileName.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
}
