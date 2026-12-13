import type { AddonSummary } from '@shared/contracts'
import { getClientLinkState } from './addonClientLinks'

const nameCollator = new Intl.Collator('ru')

function installPriority(addon: AddonSummary, activeClientId?: string): number {
	if (activeClientId) {
		const state = getClientLinkState(addon.clientLinks, activeClientId)
		if (state === 'linked' || state === 'partial' || state === 'copy' || state === 'external') {
			return 0
		}
	}

	return addon.status === 'not-installed' ? 2 : 1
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
