import type {
	ClientCheckResult,
	ClientPatchCheckFile,
	ClientPatchFileInput,
	ClientPatchFileStatus,
	ClientPatchManifestFile,
	ClientPatchManifestResult
} from '@shared/contracts'

export interface ClientFileRow {
	key: string
	file: ClientPatchManifestFile | ClientPatchCheckFile
	status:
		| ClientPatchFileStatus
		| 'pending'
		| 'installed'
		| 'failed'
		| 'queued'
		| 'downloading'
		| 'verifying'
		| 'installing'
	size: number
}

export function createClientFileKey(
	file: Pick<ClientPatchFileInput, 'fileName' | 'relativePath'>
): string {
	return `${file.relativePath}\u0000${file.fileName}`
}

export function countClientProblems(result: ClientCheckResult | null): number {
	return result ? result.missing + result.outdated + result.obsolete : 0
}

export function countCheckedManifestFiles(result: ClientCheckResult | null): number {
	return result ? result.total - result.obsolete : 0
}

export function createClientFileRows(
	manifest: ClientPatchManifestResult | null,
	result: ClientCheckResult | null
): ClientFileRow[] {
	const checkedFiles = result?.files ?? []
	const checkedByKey = new Map(checkedFiles.map((file) => [createClientFileKey(file), file]))
	const obsoleteFiles = manifest ? checkedFiles.filter((file) => file.status === 'obsolete') : []

	return [...(manifest?.files ?? checkedFiles), ...obsoleteFiles].map((file) => {
		const key = createClientFileKey(file)
		const checked = checkedByKey.get(key)
		return {
			key,
			file,
			status: checked?.status ?? 'pending',
			size: checked?.status === 'obsolete' ? (checked.actualSize ?? 0) : file.expectedSize
		}
	})
}
