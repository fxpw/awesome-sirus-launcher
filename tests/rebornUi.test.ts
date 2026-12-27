import { nextTick, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import type { LauncherApi, RebornProgress, RebornResult } from '../src/shared/contracts'
import { defaultLauncherSettings } from '../src/core/settings/launcherSettings'
import { useReborn } from '../src/renderer/composables/useReborn'
import { translate } from '../src/renderer/shared/i18n'

const folder = 'D:\\Games\\Reborn'
const ready: RebornResult = {
	folder,
	sequence: 68,
	needed: [],
	updated: [],
	cancelled: false,
	needsTools: false,
	settings: defaultLauncherSettings
}

function createView(active = '') {
	const path = ref(active)
	const blocked = ref(false)
	const confirm = vi.fn((_text: string) => true)
	const apply = vi.fn(async () => undefined)
	const remove = vi.fn()
	let progress!: (event: RebornProgress) => void
	const api = {
		chooseFolder: vi.fn(async (): Promise<string | null> => folder),
		chooseTools: vi.fn(async (): Promise<string | null> => 'C:\\Sirus'),
		run: vi.fn<LauncherApi['reborn']['run']>().mockResolvedValue(ready),
		cancel: vi.fn(async () => undefined),
		onProgress: (listen: typeof progress) => {
			progress = listen
			return remove
		}
	}
	const view = useReborn({
		api: () => api,
		blocked: () => blocked.value,
		currentFolder: () => path.value,
		apply,
		confirm,
		t: (key, params) => translate('en', key, params)
	})
	return {
		api,
		view,
		remove,
		confirm,
		apply,
		blocked,
		path,
		emit: (e: RebornProgress) => progress(e)
	}
}

describe('Reborn installer UI', () => {
	it('requires the selected destination and explicit P2P consent before writing', async () => {
		const { view, api, confirm, apply } = createView()
		view.setSetup(true)
		await view.run('update')
		expect(confirm).not.toHaveBeenCalled()
		await view.chooseFolder()
		confirm.mockReturnValueOnce(false)
		await view.run('update')
		const prompt = confirm.mock.calls[0][0]
		expect(prompt).toContain(folder)
		expect(prompt).toContain('P2P')
		expect(prompt).toContain('41 GiB')
		expect(api.run).not.toHaveBeenCalled()
		await view.run('update')
		expect(api.run).toHaveBeenCalledWith({ folder, action: 'update' })
		expect(apply).toHaveBeenCalledWith(ready.settings)
		expect(view.status).toBe('Reborn is ready')
	})

	it('keeps checks read-only, suppresses conflicting jobs and resets stale results', async () => {
		const { view, api, confirm, apply, path, blocked } = createView(folder)
		blocked.value = true
		await view.run('check')
		expect(api.run).not.toHaveBeenCalled()
		blocked.value = false
		api.run.mockResolvedValueOnce({ ...ready, needed: ['Data', 'Wow-64.exe'] })
		await view.run('check')
		expect(view.status).toContain('2')
		expect(api.run).toHaveBeenCalledWith({ folder, action: 'check' })
		await view.run('check')
		expect(view.status).toBe('No issues found')
		expect(apply).not.toHaveBeenCalled()
		expect(confirm).not.toHaveBeenCalled()
		path.value = ''
		await nextTick()
		expect(view.result).toBeNull()
		expect(view.folder).toBe('')
	})

	it('retains the job lock until cancellation completes and resumes in the same folder', async () => {
		const { api, view, emit, remove, apply } = createView()
		view.setSetup(true)
		await view.chooseFolder()
		let finish!: (value: RebornResult) => void
		api.run.mockImplementationOnce(
			() =>
				new Promise((resolve) => {
					finish = resolve
				})
		)
		const pending = view.run('update')
		expect(view.busy).toBe(true)
		await view.run('check')
		await view.chooseFolder()
		view.setSetup(false)
		expect(view.setup).toBe(true)
		expect(api.run).toHaveBeenCalledTimes(1)
		expect(api.chooseFolder).toHaveBeenCalledTimes(1)
		emit({ phase: 'downloading', file: 'Data', done: 0, total: 0 })
		expect(view.percent).toBeNull()
		emit({ phase: 'verifying', file: 'Data', done: 1, total: 3 })
		expect(view.percent).toBe(33)
		expect(view.status).toBe('Verifying downloaded data')
		await view.stop()
		await view.stop()
		expect(api.cancel).toHaveBeenCalledTimes(1)
		expect(view.stopping).toBe(true)
		expect(view.busy).toBe(true)
		finish({ ...ready, cancelled: true })
		await pending
		expect(view.busy).toBe(false)
		expect(view.status).toContain('stopped')
		expect(apply).not.toHaveBeenCalled()
		expect(remove).toHaveBeenCalledTimes(1)
		await view.run('update')
		expect(api.run).toHaveBeenLastCalledWith({ folder, action: 'update' })
		expect(remove).toHaveBeenCalledTimes(2)
	})

	it('retries the same action after locating Sirus tools without asking twice', async () => {
		const { view, api, confirm, apply } = createView(folder)
		api.run.mockResolvedValueOnce({ ...ready, needsTools: true })
		await view.run('update')
		expect(view.result?.needsTools).toBe(true)
		expect(apply).not.toHaveBeenCalled()
		api.chooseTools.mockResolvedValueOnce(null)
		await view.run('update', true)
		expect(api.run).toHaveBeenCalledTimes(1)
		await view.run('update', true)
		expect(api.run).toHaveBeenCalledTimes(2)
		expect(confirm).toHaveBeenCalledTimes(1)
		expect(apply).toHaveBeenCalledTimes(1)
	})

	it('reports errors without an IPC prefix and keeps incomplete installations inactive', async () => {
		const { view, api, apply, remove } = createView(folder)
		api.run.mockRejectedValueOnce(
			new Error("Error invoking remote method 'reborn:run': Error: Retry later")
		)
		await view.run('update')
		expect(view.error).toBe('Retry later')
		expect(view.busy).toBe(false)
		expect(remove).toHaveBeenCalledTimes(1)
		api.run.mockResolvedValueOnce({ ...ready, needed: ['Data'] })
		await view.run('update')
		expect(view.error).toBe('')
		expect(apply).not.toHaveBeenCalled()
	})
})
