import { computed, shallowRef } from 'vue'
import { describe, expect, it } from 'vitest'
import type { AddonSummary } from '@shared/contracts'
import { useAddonProgress } from '../src/renderer/composables/useAddonProgress'
import { sortAddons } from '../src/renderer/shared/addonSort'

function createCatalog() {
	const addon: AddonSummary = {
		id: 'chat',
		name: 'Chat',
		status: 'not-installed',
		source: 'sirus',
		branch: 'main',
		clientLinks: [],
		folders: ['Chat'],
		installedFolders: [],
		missingFolders: [],
		gitFolders: [],
		linkedFolders: []
	}
	const catalog = shallowRef([{ ...addon, id: 'bags', name: 'Bags' }, addon])
	const progress = useAddonProgress(computed(() => catalog.value))
	const order = () => sortAddons(progress.rows.value, 'status', 'asc').map((item) => item.id)
	return { addon, catalog, order, ...progress }
}

describe('addon installation progress', () => {
	it('starts immediately and keeps the original sort until the catalog check finishes', () => {
		const {
			addon,
			catalog,
			order,
			beginInstall,
			installingId,
			addonProgress,
			finishOperation
		} = createCatalog()
		beginInstall(addon)
		expect(installingId.value).toBe('chat')
		expect(addonProgress.value).toMatchObject({
			phase: 'preparing',
			percent: 0,
			addonName: 'Chat'
		})
		catalog.value = [catalog.value[0], { ...addon, status: 'installed' }]
		addonProgress.value = {
			operation: 'install',
			phase: 'completed',
			completed: 1,
			total: 1,
			percent: 100
		}
		expect(order()).toEqual(['bags', 'chat'])
		finishOperation()
		expect(order()).toEqual(['chat', 'bags'])
		expect(installingId.value).toBeUndefined()
		expect(addonProgress.value?.percent).toBe(100)
	})

	it('clears unfinished progress on failure and starts the next attempt from zero', () => {
		const { addon, order, beginInstall, installingId, addonProgress, finishOperation } =
			createCatalog()
		beginInstall(addon)
		addonProgress.value = {
			operation: 'install',
			phase: 'downloading',
			completed: 0,
			total: 1,
			percent: 25
		}
		finishOperation()
		expect(installingId.value).toBeUndefined()
		expect(addonProgress.value).toBeNull()
		expect(order()).toEqual(['bags', 'chat'])
		beginInstall(addon)
		expect(addonProgress.value?.percent).toBe(0)
	})

	it('keeps batch progress in the header without selecting a row', () => {
		const { installingId, addonProgress } = createCatalog()
		addonProgress.value = {
			operation: 'update-all',
			phase: 'downloading',
			completed: 1,
			total: 2,
			percent: 63
		}
		expect(installingId.value).toBeUndefined()
	})
})
