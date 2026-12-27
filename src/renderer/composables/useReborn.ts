import { computed, reactive, ref, watch } from 'vue'
import type {
	LauncherApi,
	LauncherSettings,
	RebornInput,
	RebornProgress,
	RebornResult
} from '@shared/contracts'
import { getUserErrorMessage } from '../shared/errors'
import type { MessageKey } from '../shared/i18n'

type Action = RebornInput['action']

interface RebornOptions {
	api: () => LauncherApi['reborn']
	currentFolder: () => string
	blocked: () => boolean
	apply: (next: LauncherSettings) => Promise<void>
	confirm: (message: string) => boolean
	t: (key: MessageKey, params?: Record<string, string | number>) => string
}

export function useReborn(options: RebornOptions) {
	const { t } = options
	const setup = ref(false)
	const folder = ref(options.currentFolder())
	const action = ref<Action>('check')
	const choosing = ref(false)
	const running = ref(false)
	const stopping = ref(false)
	const progress = ref<RebornProgress | null>(null)
	const result = ref<RebornResult | null>(null)
	const error = ref('')
	const busy = computed(() => choosing.value || running.value)
	const disabled = computed(() => busy.value || options.blocked())
	const percent = computed(() => {
		const stage = progress.value
		if (!stage || stage.total <= 0) return null
		return Math.min(100, Math.max(0, Math.floor((stage.done * 100) / stage.total)))
	})
	const status = computed(() => {
		if (stopping.value) return t('clientUpdate.stopping')
		if (running.value && action.value === 'check' && progress.value?.phase === 'binaries')
			return t('reborn.checkBinaries')
		if (running.value) return t(`reborn.phase.${progress.value?.phase ?? 'checking'}`)
		const outcome = result.value
		if (!outcome) return ''
		if (outcome.cancelled)
			return t(action.value === 'update' ? 'reborn.paused' : 'clientCheck.stopped')
		if (outcome.needsTools) return t('reborn.toolsMissing')
		if (outcome.needed.length) return t('reborn.needed', { count: outcome.needed.length })
		return t(action.value === 'check' ? 'reborn.checked' : 'reborn.ready')
	})

	function reset(path: string) {
		folder.value = path
		result.value = null
		progress.value = null
		error.value = ''
	}

	watch(options.currentFolder, (path) => {
		if (!setup.value && !busy.value) reset(path)
	})

	function setSetup(open: boolean) {
		if (busy.value || (open && options.blocked())) return
		setup.value = open
		reset(open ? '' : options.currentFolder())
	}

	async function chooseFolder() {
		if (disabled.value || !setup.value) return
		choosing.value = true
		try {
			const path = await options.api().chooseFolder()
			if (path) reset(path)
		} catch (err) {
			error.value = getUserErrorMessage(err, t('wow.selectError'))
		} finally {
			choosing.value = false
		}
	}

	async function run(next: Action, chooseTools = false) {
		if (disabled.value || !folder.value) return
		const retry = chooseTools && result.value?.needsTools && action.value === next
		if (
			next === 'update' &&
			!retry &&
			!options.confirm(t('reborn.confirm', { folder: folder.value }))
		)
			return

		error.value = ''
		let unsubscribe: (() => void) | undefined
		try {
			const api = options.api()
			if (retry) {
				choosing.value = true
				if (!(await api.chooseTools())) return
				choosing.value = false
			}
			action.value = next
			running.value = true
			progress.value = null
			result.value = null
			unsubscribe = api.onProgress((event) => {
				progress.value = event
			})
			const response = await api.run({ folder: folder.value, action: next })
			error.value = ''
			result.value = response
			if (
				next === 'update' &&
				!response.cancelled &&
				!response.needsTools &&
				!response.needed.length &&
				response.settings
			) {
				await options.apply(response.settings)
			}
		} catch (err) {
			const reason = getUserErrorMessage(err, t('reborn.error'))
			error.value = /^(fetch failed|terminated|network error|socket hang up)$/i.test(reason)
				? t('clientUpdate.networkError')
				: reason
		} finally {
			unsubscribe?.()
			choosing.value = false
			running.value = false
			stopping.value = false
		}
	}

	async function stop() {
		if (!running.value || stopping.value) return
		stopping.value = true
		try {
			await options.api().cancel()
		} catch (err) {
			if (!stopping.value) return
			error.value = getUserErrorMessage(err, t('clientUpdate.stopError'))
			stopping.value = false
		}
	}

	return reactive({
		setup,
		folder,
		busy,
		disabled,
		running,
		stopping,
		progress,
		result,
		error,
		action,
		percent,
		status,
		setSetup,
		chooseFolder,
		run,
		stop
	})
}
