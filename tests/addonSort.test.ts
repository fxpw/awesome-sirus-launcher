import { describe, expect, it } from 'vitest'
import type { AddonClientLink, AddonStatus, AddonSummary } from '@shared/contracts'
import { sortAddons } from '../src/renderer/shared/addonSort'

function addon(
	name: string,
	status: AddonStatus,
	clientLinks: AddonClientLink[] = []
): AddonSummary {
	return {
		id: name,
		name,
		status,
		clientLinks,
		source: 'community',
		branch: 'main',
		folders: [name],
		installedFolders: status === 'not-installed' ? [] : [name],
		missingFolders: [],
		gitFolders: [],
		linkedFolders: []
	}
}

describe('addon sorting', () => {
	it('puts updates above all installed statuses and sorts each group by name', () => {
		const addons = [
			addon('A', 'not-installed'),
			addon('B', 'unknown'),
			addon('Z', 'outdated'),
			addon('D', 'manual-git'),
			addon('C', 'linked'),
			addon('Y', 'outdated'),
			addon('E', 'installed')
		]
		const sorted = sortAddons(addons, 'status', 'asc')
		expect(sorted.map((item) => item.name)).toEqual(['Y', 'Z', 'B', 'C', 'D', 'E', 'A'])
		expect(addons[0].name).toBe('A')
	})

	it('prioritizes the selected client over the store and other clients', () => {
		const missing = addon('A', 'not-installed')
		const stored = addon('B', 'installed')
		const main = addon('C', 'installed', [{ clientId: 'main', state: 'linked' }])
		const ptr = addon('D', 'installed', [{ clientId: 'ptr', state: 'partial' }])
		const update = addon('Z', 'outdated')
		const addons = [missing, stored, main, ptr, update]
		expect(sortAddons(addons, 'status', 'asc', 'main')).toEqual([
			update,
			main,
			stored,
			ptr,
			missing
		])
		expect(sortAddons(addons, 'status', 'asc', 'ptr')).toEqual([
			update,
			ptr,
			stored,
			main,
			missing
		])
	})

	it('counts copies and working external links as present, excluding broken or missing links', () => {
		const addons = (['broken', 'missing', 'unavailable', 'copy', 'external'] as const).map(
			(state) => addon(state, 'not-installed', [{ clientId: 'main', state }])
		)
		const sorted = sortAddons(addons, 'status', 'asc', 'main')
		expect(sorted.map((item) => item.name)).toEqual([
			'copy',
			'external',
			'broken',
			'missing',
			'unavailable'
		])
	})

	it('keeps updates on top when sorting manually by name or reversing status', () => {
		const missing = addon('A', 'not-installed')
		const update = addon('B', 'outdated')
		const installed = addon('C', 'installed')
		const addons = [missing, installed, update]
		expect(sortAddons(addons, 'name', 'asc')).toEqual([update, missing, installed])
		expect(sortAddons(addons, 'name', 'desc')).toEqual([update, installed, missing])
		expect(sortAddons(addons, 'status', 'desc')).toEqual([update, missing, installed])
	})
})
