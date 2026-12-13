import { describe, expect, it, vi } from 'vitest'
import type {
	ClientPatchCheckFile,
	ClientCheckResult,
	ClientUpdateProgress
} from '@shared/contracts'
import {
	applyClientProgress,
	describeUpdate,
	startClientUpdate,
	updateRows
} from '../src/renderer/shared/clientUpdate'
import { createClientFileRows } from '../src/renderer/shared/clientPatchFiles'
import { translate, type MessageKey } from '../src/renderer/shared/i18n'
import { createTransferQueue } from '../src/main/clientPatches/clientTransfer'

const t = (key: MessageKey, params?: Record<string, string | number>) =>
	translate('ru', key, params)
const file = { fileName: 'patch.mpq', relativePath: '/Data/' }
const active = { ...file, relativePath: '/Data/ruRU/' }
const transfer = {
	phase: 'downloading',
	current: 2,
	total: 3,
	file: active,
	fileSize: 120,
	fileBytes: 60,
	downloadedBytes: 80,
	totalBytes: 400,
	bytesPerSecond: 10
} as const

function checked(input: typeof file): ClientPatchCheckFile {
	return {
		...input,
		status: 'missing',
		expectedSize: 20,
		expectedMd5: '',
		targetPath: '',
		downloadUrl: ''
	}
}

describe('client update display', () => {
	it('distinguishes per-file and total progress and hides unavailable estimates', () => {
		const state = startClientUpdate()
		applyClientProgress(state, transfer, null)
		expect(describeUpdate(state, t).stats).toMatchObject({
			percent: 20,
			filePercent: 50,
			speed: '10 Б/с',
			eta: 'Осталось ≈ 32 с'
		})
		applyClientProgress(state, { ...transfer, bytesPerSecond: 0 }, null)
		expect(describeUpdate(state, t).stats).toMatchObject({ speed: '', eta: '' })
		applyClientProgress(
			state,
			{ ...transfer, phase: 'installing', fileSize: 0, totalBytes: 0, bytesPerSecond: 0 },
			null
		)
		expect(describeUpdate(state, t).stats).toMatchObject({ percent: 0, filePercent: 0 })
	})

	it('pins the active path, updates counts and clears the queue after an interruption', () => {
		const state = startClientUpdate()
		const third = { ...file, fileName: 'other.mpq' }
		const files = [file, third, active]
		const check: ClientCheckResult = {
			files: files.map(checked),
			obsolete: 0,
			outdated: 0,
			ok: 0,
			missing: 3,
			total: 3,
			patchListType: 'LIVE',
			checkedAt: '',
			sourceUrl: '',
			availableSourceUrls: []
		}
		const rows = () => updateRows(createClientFileRows(null, check), state)
		applyClientProgress(state, { phase: 'queue', files, totalBytes: 400 }, check)
		applyClientProgress(
			state,
			{ phase: 'installed', file: { ...checked(file), status: 'ok' } },
			check
		)
		applyClientProgress(state, transfer, check)
		expect(check).toMatchObject({ ok: 1, missing: 2 })
		expect(rows().map((row) => row.status)).toEqual(['downloading', 'installed', 'queued'])
		expect(rows()[0].file.relativePath).toBe(active.relativePath)
		state.status = 'failed'
		expect(rows().map((row) => row.status)).toEqual(['failed', 'installed', 'missing'])
		expect(describeUpdate(state, t).footer).toContain(file.fileName)
		applyClientProgress(state, { phase: 'cancelled' }, check)
		expect(rows().map((row) => row.status)).toEqual(['installed', 'missing', 'missing'])
		expect(describeUpdate(state, t).summary).toContain('20 Б')
	})

	it('preserves speed across a queue of short downloads', async () => {
		vi.useFakeTimers()
		try {
			const patch = { ...active, size: 100, md5: '', downloadUrl: '' }
			const events: ClientUpdateProgress[] = []
			const queue = createTransferQueue(
				[patch, patch, patch],
				async (_url, _path, opts) => {
					opts?.onBytes?.(100)
					await vi.advanceTimersByTimeAsync(250)
				},
				new AbortController().signal,
				(e) => events.push(e)
			)
			for (let index = 0; index < 3; index++) {
				const file = queue(patch, index)
				await file.download('unused')
				file.verify()
				await vi.advanceTimersByTimeAsync(5000)
				file.install()
			}
			expect(events.find((e) => e.phase === 'downloading' && e.current === 3)).toMatchObject({
				bytesPerSecond: 400,
				downloadedBytes: 200
			})
		} finally {
			vi.useRealTimers()
		}
	})

	it('emits smoothed byte progress during a long file, decays on a stall and clears the timer', async () => {
		vi.useFakeTimers()
		try {
			const events: ClientUpdateProgress[] = []
			const patch = { ...active, size: 400, md5: '', downloadUrl: '' }
			const queue = createTransferQueue(
				[patch],
				async (_url, _path, opts) => {
					opts?.onBytes?.(100)
					await vi.advanceTimersByTimeAsync(500)
					expect(events.at(-1)).toMatchObject({
						phase: 'downloading',
						fileBytes: 100,
						bytesPerSecond: 200
					})
					await vi.advanceTimersByTimeAsync(5250)
					expect(events.at(-1)).toMatchObject({ bytesPerSecond: 0 })
				},
				new AbortController().signal,
				(e) => events.push(e)
			)
			await queue(patch, 0).download('unused')
			expect(vi.getTimerCount()).toBe(0)
		} finally {
			vi.useRealTimers()
		}
	})
})
