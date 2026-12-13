import { computed, ref, type Ref } from 'vue'
import type {
	ClientCheckResult,
	ClientCheckProgress,
	ClientPatchFileInput
} from '@shared/contracts'
import { launcherApi } from '@renderer/api/launcherApi'
import {
	applyClientProgress,
	describeUpdate,
	startClientUpdate,
	type ClientUpdateState
} from '@renderer/shared/clientUpdate'
import { countClientProblems } from '@renderer/shared/clientPatchFiles'
import { getUserErrorMessage } from '@renderer/shared/errors'
import { useLocale } from './useLocale'

export function useClientUpdate(
	result: Ref<ClientCheckResult | null>,
	source: Ref<string>,
	checkProgress: Ref<ClientCheckProgress | null>,
	error: Ref<string>,
	notice: Ref<string>
) {
	const { t } = useLocale()
	const update = ref<ClientUpdateState | null>(null)
	const updating = ref(false)
	let lastFile: ClientPatchFileInput | undefined
	const updateLabel = computed(() => (update.value ? describeUpdate(update.value, t).footer : ''))

	function dismissUpdate() {
		if (!updating.value) update.value = null
	}

	async function runUpdate(file?: ClientPatchFileInput) {
		if (updating.value) return
		const obsolete = result.value?.obsolete ?? 0
		if (
			!file &&
			obsolete &&
			!confirm(t('clientCheck.deleteObsoleteConfirm', { count: obsolete }))
		)
			return
		lastFile = file
		error.value = ''
		notice.value = ''
		checkProgress.value = null
		updating.value = true
		update.value = startClientUpdate()
		const state = update.value
		const started = performance.now()
		let unsubscribe: (() => void) | undefined
		try {
			unsubscribe = launcherApi.client.onUpdateProgress((event) =>
				applyClientProgress(state, event, result.value)
			)
			const sourceUrl = source.value
			const response = file
				? await launcherApi.client.downloadFile({ ...file, sourceUrl })
				: await launcherApi.client.downloadMissing({ sourceUrl })
			result.value = response.check
			source.value = response.check.sourceUrl
			state.remaining = countClientProblems(response.check)
			state.status = 'finished'
		} catch (err) {
			if (state.status !== 'cancelled') {
				state.status = 'failed'
				const reason = getUserErrorMessage(err, t('clientCheck.downloadError'))
				state.error = /^(fetch failed|terminated|network error|socket hang up)$/i.test(
					reason
				)
					? t('clientUpdate.networkError')
					: reason
			}
		} finally {
			unsubscribe?.()
			state.elapsed = (performance.now() - started) / 1000
			updating.value = false
		}
	}

	async function stopUpdate() {
		const state = update.value
		if (!state || state.status !== 'running') return
		state.status = 'stopping'
		try {
			await launcherApi.client.cancelUpdate()
		} catch (err) {
			if (state.status === 'stopping') {
				state.status = 'running'
				error.value = getUserErrorMessage(err, t('clientUpdate.stopError'))
			}
		}
	}

	return {
		update,
		updating,
		updateLabel,
		runUpdate,
		stopUpdate,
		retryUpdate: () => runUpdate(lastFile),
		dismissUpdate
	}
}
