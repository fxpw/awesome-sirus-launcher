import { join } from 'node:path'
import { z } from 'zod'
import type { AddonCatalogEntry } from '@shared/contracts'
import bundled from '@shared/addons/sirusCatalog.json'
import {
	descriptionText,
	officialAuctionatorId,
	parseSirusCatalog,
	sirusCatalogUrl,
	sirusSlug
} from '@core/addons/sirusCatalog'
import { compareAddonVersions } from '@core/addons/addons'
import { readJsonFile, writeJsonFile } from '@main/files/jsonFile'

const hour = 3600000
const infoSchema = z.object({ description: z.string() })
type Catalog = { entries: AddonCatalogEntry[]; fallback: boolean }
export type SirusCatalogService = ReturnType<typeof createSirusCatalogService>

export function createSirusCatalogService(
	getUserDataPath: () => string,
	getJson: (url: string) => Promise<unknown>,
	download: (url: string, path: string) => Promise<void>,
	getAuctionatorManifest?: () => Promise<string>
) {
	const file = () => join(getUserDataPath(), 'sirus-addons.json')
	let current: Catalog | undefined
	let loadedAt = 0
	let pending: Promise<Catalog> | undefined
	const descriptions = new Map<string, Promise<string>>()

	async function lastCatalog(): Promise<AddonCatalogEntry[]> {
		if (current) return current.entries
		try {
			return parseSirusCatalog(await readJsonFile(file()))
		} catch {
			return parseSirusCatalog(bundled)
		}
	}

	async function readManifestRevision() {
		if (!getAuctionatorManifest) return
		try {
			const manifest = await getAuctionatorManifest()
			return /^version:\s*(\d+)\s*$/m.exec(manifest)?.[1]
		} catch {
			console.warn('[addons] Манифест Auctionator недоступен, используем ревизию каталога')
		}
	}

	async function refresh(): Promise<Catalog> {
		let fallback = false
		let entries: AddonCatalogEntry[]
		const manifest = readManifestRevision()
		try {
			entries = parseSirusCatalog(await getJson(sirusCatalogUrl))
		} catch {
			console.warn(
				'[addons] Каталог Sirus недоступен, используем последнюю проверенную копию'
			)
			fallback = true
			entries = [...(await lastCatalog())]
		}
		const revision = await manifest
		const index = entries.findIndex(
			(x) => x.id === officialAuctionatorId && x.repo === 'sirus-addons/Auctionator'
		)
		const auctionator = entries[index]
		let revisionChanged = false
		if (auctionator?.sirus && getAuctionatorManifest) {
			const known =
				revision ??
				(await lastCatalog()).find(
					(x) => x.id === auctionator.id && x.repo === auctionator.repo
				)?.sirus?.version
			if (known && compareAddonVersions(known, auctionator.sirus.version) > 0) {
				entries[index] = { ...auctionator, sirus: { ...auctionator.sirus, version: known } }
				revisionChanged = true
			}
		}
		if (!fallback || revisionChanged) {
			const saved = entries.map((x) => ({
				name: x.name,
				repository: x.repo,
				version: x.sirus!.version,
				category: x.category,
				downloads: x.sirus!.downloads,
				repo_updated_at: x.sirus!.updatedAt
			}))
			await writeJsonFile(file(), saved).catch(() =>
				console.warn('[addons] Не удалось сохранить каталог Sirus')
			)
			descriptions.clear()
		}
		return { entries, fallback }
	}

	async function get(force: boolean | 'launch' = false): Promise<Catalog> {
		if (pending) return pending
		const maxAge = force === 'launch' ? 30000 : current?.fallback ? 60000 : hour
		if (force !== true && current && Date.now() - loadedAt < maxAge) return current
		pending = refresh()
			.then((result) => {
				current = result
				loadedAt = Date.now()
				return result
			})
			.finally(() => {
				pending = undefined
			})
		return pending
	}

	async function info(id: string): Promise<string> {
		const row = (await get()).entries.find((x) => x.id === id)
		if (!row?.repo) return ''
		const slug = sirusSlug(row.repo)
		const cached = descriptions.get(slug)
		if (cached) return cached
		const task = getJson(sirusCatalogUrl + '/' + slug)
			.then((data) => descriptionText(infoSchema.parse(data).description))
			.catch(() => {
				descriptions.delete(slug)
				return ''
			})
		descriptions.set(slug, task)
		return task
	}

	return {
		get,
		info,
		download: (repo: string, path: string) =>
			download(sirusCatalogUrl + '/download/' + sirusSlug(repo), path)
	}
}
