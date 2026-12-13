import { createWriteStream } from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { Readable, Transform } from 'node:stream'

const idleTimeoutMs = 30_000

export interface DownloadOptions {
	signal?: AbortSignal
	onBytes?: (received: number) => void
}

export async function downloadFile(
	url: string,
	targetPath: string,
	options: DownloadOptions = {}
): Promise<void> {
	const controller = new AbortController()
	const signal = options.signal
		? AbortSignal.any([controller.signal, options.signal])
		: controller.signal
	let received = 0
	let timeout = setTimeout(() => controller.abort(), idleTimeoutMs)
	const refreshTimeout = () => {
		clearTimeout(timeout)
		timeout = setTimeout(() => controller.abort(), idleTimeoutMs)
	}

	try {
		const response = await fetch(url, { signal })
		if (!response.ok || !response.body) {
			throw new Error(`Download failed ${response.status} ${response.statusText}`.trim())
		}
		refreshTimeout()

		await pipeline(
			Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]),
			new Transform({
				transform(chunk, _encoding, callback) {
					refreshTimeout()
					received += chunk.length
					options.onBytes?.(received)
					callback(null, chunk)
				}
			}),
			createWriteStream(targetPath),
			{ signal }
		)
	} catch (error) {
		if (!controller.signal.aborted) throw error
		throw new Error(
			`Источник перестал отдавать данные: за ${idleTimeoutMs / 1000} с не пришло ни одного байта`,
			{ cause: error }
		)
	} finally {
		clearTimeout(timeout)
	}
}
