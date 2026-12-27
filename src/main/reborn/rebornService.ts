import { mkdir, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import type { RebornInput, RebornProgress, RebornResult } from '@shared/contracts'
import type { SettingsStore } from '@main/settings/fileSettingsStore'
import type { SettingsService } from '@main/settings/settingsService'
import { readJsonFile, writeJsonFile } from '@main/files/jsonFile'
import { assertTarget, checkTree, fileInfo, requireStopped, safePath } from './paths'
import { findRebornTools, inspectCasc, updateCasc, type ToolOptions } from './tools'
import { activeRelease, packSnapshot, readRelease, scanPack } from './verify'
import { installPack, missingDefaults } from './install'
import { syncRebornBinaries } from './binaries'

type Progress = (event: RebornProgress) => void

export function createRebornService(
	store: SettingsStore,
	clients: SettingsService,
	userData: () => string
) {
	const preference = () => join(userData(), 'reborn-tools.json')
	let selected: string | undefined
	let current: AbortController | undefined
	let launching = false

	async function chooseFolder(folder: string) {
		const path = await realpath(folder)
		selected = await assertTarget(folder, await store.get(), path)
		return selected
	}

	async function chooseTools(folder: string) {
		if (!(await findRebornTools(folder)))
			throw new Error(
				'В этой папке нет совместимых компонентов Sirus Launcher для Reborn. Выберите папку Sirus Launcher или resources.'
			)
		await writeJsonFile(preference(), folder)
		return folder
	}

	async function execute(input: RebornInput, result: RebornResult, options: ToolOptions) {
		const { folder, action } = input
		const { signal, progress } = options
		const update = action === 'update'
		const location = await readJsonFile(preference())
		const tools =
			(typeof location === 'string' ? await findRebornTools(location) : undefined) ??
			(await findRebornTools())
		if (!tools) return { ...result, needsTools: true }
		if (update) await options.beforeReplace()
		const guardedPaths = [
			'Data',
			'generations',
			'previous.json',
			'generation.lock',
			'release-etag.json',
			'update.lock'
		]
		for (const path of guardedPaths) await checkTree(join(folder, path), signal)
		let snapshot = await packSnapshot(folder)
		const beforeReplace = async () => {
			await options.beforeReplace()
			if ((await packSnapshot(folder)) !== snapshot)
				throw new Error('Файлы Reborn изменились во время операции. Повторите проверку.')
			signal.throwIfAborted()
		}
		const active = await readRelease(folder, signal)
		if (active) {
			const sequence = await inspectCasc(tools, folder, signal)
			if (sequence !== active.sequence)
				throw new Error('Во время проверки сменилась версия Reborn. Повторите проверку.')
			result.sequence = sequence
			if (sequence < 68) {
				if (update)
					throw new Error(
						'Для этой версии Reborn нужна установка в отдельную пустую папку.'
					)
				result.needed.push('CASC 68+')
			}
		}
		const pack = await scanPack(folder, options)
		result.partialCheck = !pack.canRepair
		const missing = (await missingDefaults(folder)).filter(
			(name) => name !== 'WTF/Config.wtf' || !active
		)
		if (!active) result.needed.push('active.json / CASC')
		result.needed.push(...pack.needed, ...missing)
		if (update && result.needed.length) {
			if (!active && ((await activeRelease(folder))?.sequence ?? 0) > 68)
				throw new Error(
					'Индекс нового выпуска CASC повреждён. Восстановите его через Sirus Launcher или выберите пустую папку. Текущий выпуск сохранён.'
				)
			if (!pack.canRepair)
				throw new Error(
					'Найдена другая базовая сборка Reborn с недостающими файлами. Выберите пустую папку для установки или восстановите эту сборку через Sirus Launcher.'
				)
			await beforeReplace()
			await installPack(tools, folder, { ...options, beforeReplace }, !!active, pack.needed)
			snapshot = await packSnapshot(folder)
			result.updated.push(...result.needed)
			result.needed = []
		}

		signal.throwIfAborted()
		progress({ phase: 'binaries', file: '', done: 0, total: 0 })
		const binaries = await syncRebornBinaries(folder, {
			update,
			signal,
			beforeReplace,
			onProgress: (file, done, total) => progress({ phase: 'binaries', file, done, total })
		})
		if (!update) {
			result.needed.push(...binaries.needed)
			return result
		}
		result.updated.push(...binaries.updated)
		for (const path of guardedPaths) await checkTree(join(folder, path), signal, true)
		await beforeReplace()
		progress({ phase: 'casc', file: 'CASC', done: 0, total: 0 })
		if (await updateCasc(tools, folder, { ...options, beforeReplace }))
			result.updated.push('CASC')
		const release = await readRelease(folder, signal)
		if (
			!release ||
			release.sequence < (result.sequence ?? 68) ||
			(await inspectCasc(tools, folder, signal)) !== release.sequence
		)
			throw new Error(
				'Не удалось подтвердить обновлённый индекс CASC. Повторите проверку Reborn.'
			)
		result.sequence = release.sequence
		await options.beforeReplace()
		for (const dir of ['WTF', 'Interface', 'Interface/AddOns']) {
			// Существующие пользовательские папки дополнений оставляем как есть.
			if (!(await fileInfo(join(folder, dir)))) await mkdir(await safePath(folder, dir))
		}
		result.settings = await clients.addClient(folder, 'reborn')
		return result
	}

	async function run(input: RebornInput, emit: Progress) {
		if (current || launching) throw new Error('Дождитесь окончания текущей операции.')
		const controller = new AbortController()
		current = controller
		const signal = controller.signal
		const result: RebornResult = {
			folder: input.folder,
			sequence: null,
			needed: [],
			updated: [],
			needsTools: false,
			cancelled: false
		}
		let last = 0
		let phase = ''
		const progress: Progress = (event) => {
			const now = Date.now()
			if (event.phase === phase && now - last < 100 && event.done !== event.total) return
			last = now
			phase = event.phase
			emit(event)
		}
		try {
			progress({ phase: 'checking', file: '', done: 0, total: 0 })
			const original = await fileInfo(
				await assertTarget(input.folder, await store.get(), selected)
			)
			const beforeReplace = async () => {
				signal.throwIfAborted()
				await requireStopped()
				const info = await fileInfo(
					await assertTarget(input.folder, await store.get(), selected)
				)
				if (!original || !info || info.dev !== original.dev || info.ino !== original.ino)
					throw new Error('Папка Reborn изменилась. Выберите её заново.')
				signal.throwIfAborted()
			}
			return await execute(input, result, { signal, progress, beforeReplace })
		} catch (error) {
			if (
				signal.aborted &&
				(error === signal.reason || (error instanceof Error && error.name === 'AbortError'))
			)
				return { ...result, cancelled: true }
			throw error
		} finally {
			current = undefined
		}
	}
	return {
		chooseFolder,
		chooseTools,
		run,
		cancel() {
			current?.abort()
		},
		get busy() {
			return !!current
		},
		async withLaunch<T>(start: () => Promise<T>) {
			if (current || launching)
				throw new Error('Дождитесь завершения операции перед запуском игры.')
			launching = true
			try {
				return await start()
			} finally {
				launching = false
			}
		}
	}
}
