const timeoutMs = 20_000

export async function fetchJson(
	url: string,
	options: { signal?: AbortSignal } = {}
): Promise<unknown> {
	const controller = new AbortController()
	const timeout = setTimeout(() => controller.abort(), timeoutMs)

	try {
		const response = await fetch(url, {
			signal: options.signal
				? AbortSignal.any([options.signal, controller.signal])
				: controller.signal
		})
		if (!response.ok) {
			throw new Error(`Request failed ${response.status} ${response.statusText}`.trim())
		}

		return await response.json()
	} catch (error) {
		if (!controller.signal.aborted) throw error
		throw new Error(`Источник не ответил за ${timeoutMs / 1000} с`, { cause: error })
	} finally {
		clearTimeout(timeout)
	}
}
