import { z } from 'zod'
import bundled from '@shared/addons/sirusCatalog.json'
import type { AddonCatalogEntry, AddonCompatibilityWarning } from '@shared/contracts'
import { isSafeAddonFolderName } from './addonLinks'
import { compareAddonVersions, parseTocVersion } from './addons'

export const sirusCatalogUrl = 'https://sirus.su/api/base/addons'
export const innkAuctionatorId = 'community:auctionator'
export const officialAuctionatorId = 'sirus:auctionator'
const categories = [
	'',
	'Чат и общение',
	'Аукцион и торговля',
	'Звук и видео',
	'PvP',
	'Бафы и дебафы',
	'Стилизация',
	'Экспорт данных',
	'Гильдия',
	'Сумки и инвентарь',
	'Библиотеки',
	'Карта и миникарта',
	'Почта',
	'Задания и прокачка',
	'Сражения с боссами',
	'Профессии',
	'Рамки портретов',
	'Разное',
	'Панели команд',
	'Бой',
	'Классовые',
	'Всплывающие подсказки',
	'Достижения'
]
const requirements: Record<string, string[]> = {
	'sirus:badboy_ccleaner': ['sirus:badboy'],
	'sirus:recountguessedabsorbs': ['sirus:recount'],
	'sirus:recounthealandguessedabsorbs': ['sirus:recount']
}
const slugPattern = /^[a-z0-9_][a-z0-9_.-]*$/i
export function sirusSlug(repository: string): string {
	const parts = repository.split('/')
	if (parts.length > 2 || !parts.every((part) => slugPattern.test(part) && !part.endsWith('.'))) {
		throw new Error('Некорректный адрес аддона Sirus')
	}
	return parts[parts.length - 1]
}

const rowSchema = z.object({
	name: z.string().refine((name) => isSafeAddonFolderName(name) && !name.startsWith('.')),
	repository: z.string().nullish(),
	slug: z.string().nullish(),
	version: z
		.union([z.number(), z.string()])
		.transform(String)
		.pipe(z.string().regex(/^\d+(?:\.\d+)*$/)),
	category: z.union([z.string(), z.number()]).nullish(),
	downloads: z.number().nullish(),
	repo_updated_at: z.string().nullish()
})
export function parseSirusCatalog(data: unknown): AddonCatalogEntry[] {
	const rows = z.array(rowSchema).min(1).parse(data)
	const seen = new Set<string>()
	return rows.map((row) => {
		const id = 'sirus:' + row.name.toLowerCase()
		if (seen.has(id)) throw new Error('В каталоге Sirus повторяется имя аддона')
		seen.add(id)
		const source = row.repository || row.slug || ''
		const slug = sirusSlug(source)
		const repo = source.includes('/') ? source : 'sirus-addons/' + slug
		const seed = bundled.find((x) => x.repository === repo && x.name === row.name)
		const version =
			seed && compareAddonVersions(seed.version, row.version) > 0 ? seed.version : row.version
		return {
			id,
			name: row.name,
			source: 'sirus',
			repo,
			githubUrl: 'https://github.com/' + repo,
			branch: 'master',
			folders: seed ? [...seed.folders] : [row.name],
			category: categories[Number(row.category)] || String(row.category ?? ''),
			author: 'Sirus',
			requires: requirements[id],
			sirus: {
				version,
				downloads: row.downloads ?? undefined,
				updatedAt: row.repo_updated_at ?? undefined
			}
		}
	})
}

export function mergeCatalog(community: AddonCatalogEntry[], official: AddonCatalogEntry[]) {
	const names = new Set(official.map((x) => x.name.toLowerCase()))
	const repos = new Set(official.map((x) => x.repo?.toLowerCase()))
	return [
		...community.filter(
			(x) =>
				x.id === innkAuctionatorId ||
				(!names.has(x.name.toLowerCase()) &&
					!repos.has(x.repo?.toLowerCase()) &&
					!x.folders.some((folder) => names.has(folder.toLowerCase())))
		),
		...official
	]
}

export function parseSirusRevision(toc: string): string | undefined {
	return /^##\s*Notes:[^\r\n]*?\|@Version:\s*(\d+)@\|/im.exec(toc)?.[1]
}

export function isInnKAuctionator(toc: string): boolean {
	return (
		/^##\s*Author:[^\r\n]*\b(?:Accidev|InnK-Addons)\b/im.test(toc) ||
		/^##\s*X-Sirus-Update:[^\r\n]*github\.com\/InnK-Addons\/Auctionator-Sirus\b/im.test(toc)
	)
}

export function auctionatorWarning(
	toc: string,
	latestRevision?: string
): AddonCompatibilityWarning | undefined {
	if (!latestRevision || !isInnKAuctionator(toc)) return
	const revision = parseSirusRevision(toc)
	if (revision && compareAddonVersions(revision, latestRevision) >= 0) return
	return { name: 'Auctionator', version: parseTocVersion(toc), revision, latestRevision }
}

export function descriptionText(html: string): string {
	return html
		.replace(/<(script|style|dialog)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
		.replace(/<[^>]*>/g, ' ')
		.replace(/&nbsp;/gi, ' ')
		.replace(/&quot;/gi, '"')
		.replace(/&amp;/gi, '&')
		.replace(/&#39;/g, "'")
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, 800)
}
