import type { ClientCheckResult, ClientUpdateProgress } from '@shared/contracts'
import { createClientFileKey, type ClientFileRow } from './clientPatchFiles'
import type { MessageKey } from './i18n'

type Transfer = Extract<ClientUpdateProgress, { downloadedBytes: number }>
type Stage = Exclude<ClientUpdateProgress, { phase: 'installed' | 'deleted' | 'cancelled' }>
type Translate = (key: MessageKey, params?: Record<string, string | number>) => string

export interface ClientUpdateState {
	status: 'running' | 'stopping' | 'cancelled' | 'failed' | 'finished'
	stage: Stage
	queued: Set<string>
	installed: Set<string>
	deleted: number
	bytes: number
	elapsed: number
	error: string
	remaining: number
}

export function startClientUpdate(): ClientUpdateState {
	return {
		status: 'running',
		stage: { phase: 'manifest' },
		queued: new Set(),
		installed: new Set(),
		deleted: 0,
		bytes: 0,
		elapsed: 0,
		error: '',
		remaining: 0
	}
}

export function applyClientProgress(
	state: ClientUpdateState,
	event: ClientUpdateProgress,
	check: ClientCheckResult | null
) {
	if (event.phase === 'cancelled') {
		state.status = 'cancelled'
		return
	}
	if (event.phase === 'installed' || event.phase === 'deleted') {
		const key = createClientFileKey(event.file)
		const index = check?.files.findIndex((file) => createClientFileKey(file) === key) ?? -1
		if (event.phase === 'installed') {
			state.installed.add(key)
			state.bytes += event.file.expectedSize
		} else {
			state.deleted++
		}
		if (check && index >= 0) {
			check[check.files[index].status]--
			if (event.phase === 'installed') {
				check.files[index] = event.file
				check.ok++
			} else {
				check.files.splice(index, 1)
				check.total--
			}
		}
		return
	}
	if (event.phase === 'queue') state.queued = new Set(event.files.map(createClientFileKey))
	state.stage = event
}

export function percent(bytes: number, total: number) {
	return total > 0 ? Math.min(100, Math.floor((100 * bytes) / total)) : 0
}

export function updateRows(rows: ClientFileRow[], state: ClientUpdateState | null) {
	if (!state) return rows
	const stage = state.stage
	const activeKey = 'file' in stage ? createClientFileKey(stage.file) : null
	const busy = state.status === 'running' || state.status === 'stopping'
	const index = rows.findIndex((row) => row.key === activeKey)
	if (index > 0 && (busy || state.status === 'failed')) rows.unshift(...rows.splice(index, 1))
	for (const row of rows) {
		if (state.installed.has(row.key) && (row.status === 'ok' || row.status === 'pending'))
			row.status = 'installed'
		else if (row.key === activeKey && state.status === 'failed') row.status = 'failed'
		else if (busy && 'file' in stage && row.key === activeKey) row.status = stage.phase
		else if (busy && state.queued.has(row.key)) row.status = 'queued'
	}
	return rows
}

export function formatBytes(bytes: number, t: Translate) {
	const units = [
		'clientUpdate.b',
		'clientUpdate.kb',
		'clientUpdate.mb',
		'clientUpdate.gb'
	] as const
	let index = 0
	while (bytes >= 1024 && index < units.length - 1) {
		bytes /= 1024
		index++
	}
	const size = Number(bytes.toFixed(index === 0 ? 0 : index === 3 ? 2 : 1))
	return t(units[index], { size })
}

function duration(seconds: number, t: Translate) {
	const time = Math.max(1, Math.ceil(seconds))
	const minutes = Math.floor(time / 60)
	return [
		minutes >= 60 ? t('clientUpdate.hours', { n: Math.floor(minutes / 60) }) : '',
		minutes % 60 ? t('clientUpdate.minutes', { n: minutes % 60 }) : '',
		minutes < 60 && time % 60 ? t('clientUpdate.seconds', { n: time % 60 }) : ''
	]
		.filter(Boolean)
		.join(' ')
}

function transferStats(stage: Transfer, t: Translate) {
	const speed = stage.bytesPerSecond
	const left = stage.totalBytes - stage.downloadedBytes
	return {
		percent: percent(stage.downloadedBytes, stage.totalBytes),
		filePercent: percent(stage.fileBytes, stage.fileSize),
		total: formatBytes(stage.downloadedBytes, t) + ' / ' + formatBytes(stage.totalBytes, t),
		file: formatBytes(stage.fileBytes, t) + ' / ' + formatBytes(stage.fileSize, t),
		speed: speed ? t('clientUpdate.speed', { speed: formatBytes(speed, t) }) : '',
		eta: speed && left > 0 ? t('clientUpdate.eta', { time: duration(left / speed, t) }) : ''
	}
}

export function describeUpdate(state: ClientUpdateState, t: Translate) {
	const stage = state.stage
	const running = state.status === 'running' || state.status === 'stopping'
	const stats = running && 'file' in stage ? transferStats(stage, t) : null
	const title =
		state.status === 'finished' && state.remaining
			? t('clientUpdate.remaining', { count: state.remaining })
			: state.status === 'running'
				? t(`clientUpdate.${stage.phase}`)
				: t(`clientUpdate.${state.status}`)
	const fileName =
		'file' in stage ? stage.file.fileName : 'fileName' in stage ? stage.fileName : ''
	const position = running && 'current' in stage ? stage.current + ' / ' + stage.total : ''
	const summary =
		t('clientUpdate.summary', {
			count: state.installed.size,
			size: formatBytes(state.bytes, t),
			time: duration(state.elapsed, t)
		}) + (state.deleted ? ' · ' + t('clientUpdate.deleted', { count: state.deleted }) : '')
	const footer = running
		? [title, stats ? stats.percent + '%' : '', stats?.speed, position, fileName]
				.filter(Boolean)
				.join(' · ')
		: [title, state.status === 'failed' ? fileName : '', summary].filter(Boolean).join(' · ')
	return { title, running, fileName, stats, position, summary, footer }
}
