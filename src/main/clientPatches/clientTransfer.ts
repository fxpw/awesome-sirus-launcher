import type { ClientUpdateProgress } from '@shared/contracts'
import type { ClientPatchManifestFile } from '@core/clientPatches/clientPatches'
import type { DownloadFile } from './clientPatchService'

export type UpdateProgressHandler = (event: ClientUpdateProgress) => void

function fileRef({ fileName, relativePath }: ClientPatchManifestFile) {
	return { fileName, relativePath }
}

export interface ClientTransfer {
	signal: AbortSignal
	download(tempPath: string): Promise<void>
	verify(): void
	install(): void
}

export function createTransferQueue(
	patches: ClientPatchManifestFile[],
	downloadFile: DownloadFile,
	signal: AbortSignal,
	emit: UpdateProgressHandler
) {
	const totalBytes = patches.reduce((sum, patch) => sum + patch.size, 0)
	let completedBytes = 0
	// Keep the window across small files, excluding time spent hashing and installing.
	let transferTime = 0
	const samples = [{ time: 0, bytes: 0 }]
	let speed = 0
	function sample(time: number, bytes: number) {
		const last = samples[samples.length - 1]
		if (time - last.time < 200) return
		while (samples.length > 1 && time - samples[1].time >= 5000) samples.shift()
		const first = samples[0]
		const elapsed = time - first.time
		speed = elapsed >= 500 ? Math.round(((bytes - first.bytes) * 1000) / elapsed) : 0
		samples.push({ time, bytes })
	}
	emit({ phase: 'queue', files: patches.map(fileRef), totalBytes })

	return function transfer(patch: ClientPatchManifestFile, index: number): ClientTransfer {
		const file = fileRef(patch)
		let received = 0

		function report(phase: 'downloading' | 'verifying' | 'installing', bytesPerSecond = 0) {
			emit({
				phase,
				file,
				current: index + 1,
				total: patches.length,
				fileBytes: received,
				fileSize: patch.size,
				downloadedBytes: completedBytes + received,
				totalBytes,
				bytesPerSecond
			})
		}

		return {
			signal,
			async download(tempPath: string) {
				const start = performance.now()
				report('downloading', speed)
				const timer = setInterval(() => {
					sample(transferTime + performance.now() - start, completedBytes + received)
					report('downloading', speed)
				}, 250)
				try {
					await downloadFile(patch.downloadUrl, tempPath, {
						signal,
						onBytes: (bytes) => {
							received = bytes
						}
					})
				} finally {
					clearInterval(timer)
					transferTime += performance.now() - start
					sample(transferTime, completedBytes + received)
				}
			},
			verify() {
				received = patch.size
				report('verifying')
			},
			install() {
				report('installing')
				completedBytes += patch.size
			}
		}
	}
}
