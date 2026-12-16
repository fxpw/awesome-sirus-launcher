import type { AddonSummary } from '@shared/contracts'
import { getClientLinkState } from './addonClientLinks'

const nameCollator = new Intl.Collator('ru')

function presentOnClient(addon: AddonSummary, activeClientId?: string): boolean {
	if (!activeClientId || addon.switchSource) return false
	const state = getClientLinkState(addon.clientLinks, activeClientId)
	return state === 'linked' || state === 'partial' || state === 'copy' || state === 'external'
}

function installPriority(addon: AddonSummary, activeClientId?: string): number {
	if (presentOnClient(addon, activeClientId)) return 0
	return addon.status === 'not-installed' ? 2 : 1
}

export function filterAddons(
	addons: AddonSummary[],
	search: string,
	installedOnly: boolean,
	activeClientId?: string
): AddonSummary[] {
	const query = search.trim().toLocaleLowerCase('ru')
	if (!query && !installedOnly) return addons
	return addons.filter((addon) => {
		if (
			installedOnly &&
			addon.status === 'not-installed' &&
			!presentOnClient(addon, activeClientId)
		)
			return false
		return !query || addon.name.toLocaleLowerCase('ru').includes(query)
	})
}

export function sortAddons(
	addons: AddonSummary[],
	key: 'name' | 'status',
	direction: 'asc' | 'desc',
	activeClientId?: string
): AddonSummary[] {
	const order = direction === 'asc' ? 1 : -1

	return [...addons].sort((left, right) => {
		const leftOutdated = left.status === 'outdated'
		const rightOutdated = right.status === 'outdated'
		if (leftOutdated !== rightOutdated) return leftOutdated ? -1 : 1

		if (key === 'status' && !leftOutdated) {
			const diff =
				installPriority(left, activeClientId) - installPriority(right, activeClientId)
			if (diff !== 0) return diff * order
		}

		return nameCollator.compare(left.name, right.name) * order
	})
}
