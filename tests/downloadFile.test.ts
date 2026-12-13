import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { downloadFile } from '../src/main/downloads/downloadFile'
import { fetchJson } from '../src/main/downloads/fetchJson'

const stalledMessage = /Источник перестал отдавать данные/

function track(promise: Promise<void>): { settled: () => boolean; result: Promise<void> } {
	let settled = false
	const result = promise.finally(() => {
		settled = true
	})
	result.catch(() => undefined)
	return { settled: () => settled, result }
}

describe('download file', () => {
	let root: string

	beforeEach(async () => {
		root = await mkdtemp(join(tmpdir(), 'sirus-download-'))
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
	})

	afterEach(() => {
		vi.useRealTimers()
		vi.unstubAllGlobals()
	})

	it('reports cumulative bytes and distinguishes a user stop from a timeout', async () => {
		const controller = new AbortController()
		const bytes: number[] = []
		vi.stubGlobal(
			'fetch',
			async () =>
				new Response(
					new ReadableStream({
						start(stream) {
							stream.enqueue(new Uint8Array([1, 2, 3]))
						}
					})
				)
		)
		const request = downloadFile('https://example.test/patch', join(root, 'patch.tmp'), {
			signal: controller.signal,
			onBytes: (received) => {
				bytes.push(received)
				controller.abort()
			}
		})
		await expect(request).rejects.toMatchObject({ name: 'AbortError' })
		expect(bytes).toEqual([3])
		expect(vi.getTimerCount()).toBe(0)
	})

	it('aborts a download whose body stops sending data', async () => {
		vi.stubGlobal('fetch', async () => {
			return new Response(
				new ReadableStream({
					start(controller) {
						controller.enqueue(new Uint8Array([1, 2, 3]))
					}
				})
			)
		})

		const download = track(downloadFile('https://example.test/file', join(root, 'file.tmp')))
		await vi.advanceTimersByTimeAsync(29_000)
		expect(download.settled()).toBe(false)

		await vi.advanceTimersByTimeAsync(2_000)
		await expect(download.result).rejects.toThrow(stalledMessage)
	})

	it('aborts a request that sends no response headers', async () => {
		vi.stubGlobal(
			'fetch',
			(_url: string, init: RequestInit) =>
				new Promise((_resolve, reject) => {
					init.signal?.addEventListener('abort', () => reject(init.signal?.reason))
				})
		)

		const download = track(downloadFile('https://example.test/file', join(root, 'file.tmp')))
		await vi.advanceTimersByTimeAsync(30_000)
		await expect(download.result).rejects.toThrow(stalledMessage)
	})

	it('keeps a slow download alive while chunks keep arriving', async () => {
		let sent = 0
		vi.stubGlobal('fetch', async () => {
			return new Response(
				new ReadableStream({
					async pull(controller) {
						await new Promise((resolve) => setTimeout(resolve, 20_000))
						if (sent === 5) {
							controller.close()
							return
						}
						sent += 1
						controller.enqueue(new Uint8Array([sent]))
					}
				})
			)
		})

		const targetPath = join(root, 'file.tmp')
		const bytes: number[] = []
		const download = track(
			downloadFile('https://example.test/file', targetPath, { onBytes: (n) => bytes.push(n) })
		)
		await vi.advanceTimersByTimeAsync(120_000)
		await expect(download.result).resolves.toBeUndefined()
		expect(sent).toBe(5)
		expect(bytes).toEqual([1, 2, 3, 4, 5])
		expect([...(await readFile(targetPath))]).toEqual([1, 2, 3, 4, 5])
	})

	it('gives up a JSON request that sends no response headers', async () => {
		vi.stubGlobal(
			'fetch',
			(_url: string, init: RequestInit) =>
				new Promise((_resolve, reject) => {
					init.signal?.addEventListener('abort', () => reject(init.signal?.reason))
				})
		)

		const request = fetchJson('https://example.test/api/client/list')
		const settled = vi.fn()
		request.then(settled, settled)
		await vi.advanceTimersByTimeAsync(19_000)
		expect(settled).not.toHaveBeenCalled()

		await vi.advanceTimersByTimeAsync(2_000)
		await expect(request).rejects.toThrow('Источник не ответил за 20 с')
	})
})
