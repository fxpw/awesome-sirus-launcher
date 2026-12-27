import { existsSync } from 'node:fs'
import { lstat, mkdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtemp } from 'node:fs/promises'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import {
	compareAddonVersions,
	createCustomAddonEntry,
	parseGitHubRepoUrl,
	parseTocVersion
} from '../src/core/addons/addons'
import { createAddonService } from '../src/main/addons/addonService'
import { parseSirusCatalog } from '../src/core/addons/sirusCatalog'
import bundled from '../src/shared/addons/sirusCatalog.json'
import { createSirusCatalogService } from '../src/main/addons/sirusCatalogService'
import addonCatalog from '../src/shared/addons/addonCatalog.json'
import type { AddonCatalogEntry } from '../src/shared/contracts'
import type { SettingsStore } from '../src/main/settings/fileSettingsStore'
import type { SecretStore } from '../src/main/secrets/memorySecretStore'
import type { LauncherSettings } from '../src/shared/contracts'

describe('addons core', () => {
	it('parses GitHub repo URLs and toc versions', () => {
		expect(parseGitHubRepoUrl('https://github.com/fxpw/AckisRecipeList-for-sirus/')).toBe(
			'fxpw/AckisRecipeList-for-sirus'
		)
		expect(parseTocVersion('## Interface: 30300\n## Version: 1.2.3\n')).toBe('1.2.3')
	})

	it('compares addon versions by semver, dotted numeric, plain number and string fallback', () => {
		expect(parseTocVersion('## Interface: 30300\n## Version: 5.21.6\n')).toBe('5.21.6')
		expect(compareAddonVersions('5.21.5', '5.21.6')).toBeLessThan(0)
		expect(compareAddonVersions('v5.22.0', '5.21.6')).toBeGreaterThan(0)
		expect(compareAddonVersions('1.123124123', '1.123124124')).toBeLessThan(0)
		expect(compareAddonVersions('123', '124')).toBeLessThan(0)
		expect(compareAddonVersions('release-a', 'release-b')).toBeLessThan(0)
		expect(compareAddonVersions('release-a', 'release-a')).toBe(0)
	})

	it('creates custom addon entries with safe defaults', () => {
		const entry = createCustomAddonEntry(
			{
				name: 'My Addon',
				githubUrl: 'https://github.com/example/my-addon'
			},
			1
		)

		expect(entry).toMatchObject({
			id: 'custom:my-addon:1',
			source: 'custom',
			branch: 'main',
			folders: [],
			repo: 'example/my-addon'
		})
	})

	it('keeps EPGP and EPGP_Auction folder ownership separated', () => {
		const addons = (addonCatalog as { addons: AddonCatalogEntry[] }).addons
		const epgp = parseSirusCatalog(bundled).find((addon) => addon.id === 'sirus:epgp')
		const epgpAuction = addons.find((addon) => addon.id === 'community:epgp_auction')

		expect(epgp?.folders).toEqual(['EPGP', 'EPGP_Lootmaster', 'EPGP_Lootmaster_ML'])
		expect(epgpAuction?.folders).toEqual(['EPGP_Auction'])
	})

	it('defines explicit version toc paths for DBM and Details packages', () => {
		const addons = (addonCatalog as { addons: AddonCatalogEntry[] }).addons
		const dbm = addons.find((addon) => addon.id === 'community:dbm')
		const details = addons.find((addon) => addon.id === 'community:details')

		expect(dbm).toMatchObject({
			versionFolder: 'DBM-Core',
			versionFile: 'DBM-Core.toc',
			requires: ['community:innk-libs'],
			patchListType: 'PTR'
		})
		expect(dbm?.folders).toHaveLength(34)
		expect(dbm?.folders).toContain('DBM-StatusBarTimers')
		expect(dbm?.folders).toContain('DBM-SirusKeys')
		for (const removed of ['DBM-PvP', 'DBM-SpellTimers', 'DBM-VPVEM']) {
			expect(dbm?.folders).not.toContain(removed)
		}
		expect(dbm?.folders).toContain('DBM-TolGarodePrison')
		expect(dbm?.folders).not.toContain("DBM-Tol'GarodePrison")
		expect(dbm?.folders).not.toContain('DBM-BronzeSanctuary')
		expect(details).toMatchObject({
			versionUrl:
				'https://raw.githubusercontent.com/InnK-Addons/Details_Sirus/master/Details/Details.toc',
			versionFolder: 'Details',
			versionFile: 'Details.toc'
		})
		expect(details?.folders).toContain('Details_TinyThreat')
		expect(details?.folders).not.toContain('Details_CustomAbsorbDmg')
		expect(details?.folders).not.toContain('Details_CustomTankInfo')
	})

	it('defines correct remote toc paths for affected addons', () => {
		const addons = (addonCatalog as { addons: AddonCatalogEntry[] }).addons
		const ethnoProf = addons.find((addon) => addon.id === 'community:ethnoprof')
		const att = parseSirusCatalog(bundled).find((addon) => addon.id === 'sirus:att')

		expect(ethnoProf?.versionUrl).toBe(
			'https://raw.githubusercontent.com/Minpromtorg/EthnoProf/master/EthnoProf.toc'
		)
		expect(att?.repo).toBe('sirus-addons/ATT')
		expect(att?.versionUrl).toBeUndefined()
	})

	it('lists the Accidev ElvUI package and its available modules', () => {
		const addons = (addonCatalog as { addons: AddonCatalogEntry[] }).addons
		const elvui = addons.find((addon) => addon.id === 'community:elvui')
		const modules = addons.filter((addon) => addon.id.startsWith('community:elvui_'))

		expect(elvui).toMatchObject({
			repo: 'InnK-Addons/ElvUI-for-Sirus',
			folders: ['ElvUI', 'ElvUI_Libraries', 'ElvUI_Options']
		})
		expect(modules.map((addon) => addon.repo).sort()).toEqual([
			'InnK-Addons/ElvUI_AddOnSkins',
			'InnK-Addons/ElvUI_DmgAtNameplates',
			'InnK-Addons/ElvUI_SwingBar',
			'InnK-Addons/ElvUI_WindTools'
		])
	})

	it('keeps supported entries from the Mr-Dan community catalog', () => {
		const addons = (addonCatalog as { addons: AddonCatalogEntry[] }).addons
		const community = addons.filter((addon) => addon.source === 'community')
		const aeonoPlates = community.find((addon) => addon.id === 'community:aeonoplates')
		const nezvezdi = community.find((addon) => addon.id === 'community:nezvezdi')
		const weakAuras = community.find((addon) => addon.id === 'community:weakauras')

		expect(aeonoPlates).toMatchObject({
			name: 'AeonoPlates',
			repo: 'Aeonoscul/AeonoPlates',
			folders: ['AeonoPlates']
		})
		expect(nezvezdi).toBeUndefined()
		expect(addons.find((a) => a.id === 'community:dbm')?.repo).toBe('InnK-Addons/DBM_For_Sirus')
		expect(addons.find((a) => a.name === 'WhisperMessenger')?.repo).toBe(
			'AmonRay/WhisperMessenger-Sirus'
		)
		expect(addons.find((a) => a.name === 'Binder')?.archiveUrl).toContain(
			'/InnK-Addons/Binder/releases/'
		)
		expect(addons.find((a) => a.name === 'LuwiFriends')).toMatchObject({
			requires: ['community:innk-libs'],
			patchListType: 'PTR'
		})
		expect(addons.some((a) => a.repo?.startsWith('L0uten/'))).toBe(false)
		expect(
			addons.filter((a) => bundled.some((row) => row.name === a.name)).map((a) => a.name)
		).toEqual(['Auctionator'])
		expect(weakAuras?.folders).not.toContain('WeakAurasSounds')
	})

	it('does not include catalog entries whose GitHub repositories are unavailable', () => {
		const addons = parseSirusCatalog(bundled)

		expect(addons.find((addon) => addon.id === 'sirus:advancedwotlkcombatlog')).toBeUndefined()
		expect(
			addons.find((addon) => addon.id === 'sirus:advancedwotlkcombatlog_helper')
		).toBeUndefined()
	})
})

describe('addon service', () => {
	it('skips installed addon folders that contain .git', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-addons-'))
		const wowPath = join(root, 'wow')
		const addonPath = join(wowPath, 'Interface', 'AddOns', 'AckisRecipeList')
		await mkdir(join(wowPath, 'Data'), { recursive: true })
		await mkdir(join(wowPath, 'Interface'), { recursive: true })
		await mkdir(join(wowPath, 'WTF'), { recursive: true })
		await mkdir(join(addonPath, '.git'), { recursive: true })
		await writeFile(join(wowPath, 'run.exe'), '')
		await writeFile(join(addonPath, 'AckisRecipeList.toc'), '## Version: local\n')

		const service = createAddonService(
			() => root,
			createMemorySettingsStore({ wowPath }),
			createMemorySecretStore(),
			async () => undefined,
			async () => undefined
		)

		const checked = await service.list()
		const addon = checked.addons.find((item) => item.name === 'AckisRecipeList')

		expect(addon?.status).toBe('manual-git')
		await expect(service.install({ addonId: addon?.id ?? '' })).rejects.toThrow(
			'Аддон установлен из git'
		)
	})

	it('installs addons whose repository has toc files at zip root', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response('## Version: 1.0.0\n'))
		)

		const root = await mkdtemp(join(tmpdir(), 'sirus-addons-root-toc-'))
		const wowPath = join(root, 'wow')
		const addonPath = join(wowPath, 'Interface', 'AddOns', 'AeonoPlates')

		try {
			await mkdir(join(wowPath, 'Data'), { recursive: true })
			await mkdir(join(wowPath, 'Interface'), { recursive: true })
			await mkdir(join(wowPath, 'WTF'), { recursive: true })
			await writeFile(join(wowPath, 'run.exe'), '')

			const service = createAddonService(
				() => root,
				createMemorySettingsStore({ wowPath }),
				createMemorySecretStore(),
				async () => undefined,
				async (_archivePath, targetDir) => {
					const archiveRoot = join(targetDir, 'AeonoPlates-main')
					await mkdir(archiveRoot, { recursive: true })
					await writeFile(join(archiveRoot, 'AeonoPlates.toc'), '## Version: 1.0.0\n')
					await writeFile(join(archiveRoot, 'AeonoPlates.xml'), '<Ui />')
				}
			)

			const result = await service.install({ addonId: 'community:aeonoplates' })

			expect(result.installedFolders).toEqual(['AeonoPlates'])
			await expect(readFile(join(addonPath, 'AeonoPlates.toc'), 'utf8')).resolves.toContain(
				'1.0.0'
			)
			expect(result.addon.status).toBe('installed')
			expect(result.addon.installedVersion).toBe('1.0.0')
		} finally {
			vi.unstubAllGlobals()
		}
	})

	it('reports addon install progress', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response('## Version: 1.0.0\n'))
		)

		const root = await mkdtemp(join(tmpdir(), 'sirus-addons-progress-'))
		const wowPath = join(root, 'wow')
		const progress: Array<{ phase: string; percent: number }> = []

		try {
			await mkdir(join(wowPath, 'Data'), { recursive: true })
			await mkdir(join(wowPath, 'Interface'), { recursive: true })
			await mkdir(join(wowPath, 'WTF'), { recursive: true })
			await writeFile(join(wowPath, 'run.exe'), '')

			const service = createAddonService(
				() => root,
				createMemorySettingsStore({ wowPath }),
				createMemorySecretStore(),
				async () => undefined,
				async (_archivePath, targetDir) => {
					const archiveRoot = join(targetDir, 'AeonoPlates-main')
					await mkdir(archiveRoot, { recursive: true })
					await writeFile(join(archiveRoot, 'AeonoPlates.toc'), '## Version: 1.0.0\n')
				}
			)

			await service.install({ addonId: 'community:aeonoplates' }, (entry) => {
				progress.push({ phase: entry.phase, percent: entry.percent })
			})

			expect(progress).toEqual([
				{ phase: 'preparing', percent: 0 },
				{ phase: 'downloading', percent: 25 },
				{ phase: 'extracting', percent: 50 },
				{ phase: 'installing', percent: 75 },
				{ phase: 'completed', percent: 100 }
			])
		} finally {
			vi.unstubAllGlobals()
		}
	})

	it('installs and updates an addon from its release archives', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-addons-release-'))
		const downloads: string[] = []
		let releaseVersion = 'v2.1.11'

		try {
			const client = await createWowClient(root, 'wow')
			const service = createAddonService(
				() => root,
				createMemorySettingsStore({ wowPath: client.path }),
				createMemorySecretStore(),
				async (url) => {
					downloads.push(url)
				},
				async (_archivePath, targetDir) => {
					await createAddonDir(
						join(targetDir, 'WhisperMessenger'),
						'WhisperMessenger',
						releaseVersion
					)
				},
				async (url) => {
					if (url.endsWith('/WhisperMessenger.toc'))
						return `## Version: ${releaseVersion}\n`
					throw new Error(`unexpected fetch: ${url}`)
				}
			)

			const result = await service.install({ addonId: 'community:whispermessenger-sirus' })
			expect(result.installedFolders).toEqual(['WhisperMessenger'])
			expect(result.addon.installedVersion).toBe('v2.1.11')

			releaseVersion = 'v2.1.12'
			const updated = await service.updateAll()
			expect(updated.installed.map(({ addon }) => addon.installedVersion)).toEqual([
				'v2.1.12'
			])
			expect(updated.skipped).toEqual([])
			expect(downloads).toEqual([
				'https://github.com/AmonRay/WhisperMessenger-Sirus/releases/download/v2.1.11/WhisperMessenger-v2.1.11-sirus.zip',
				'https://github.com/AmonRay/WhisperMessenger-Sirus/releases/download/v2.1.12/WhisperMessenger-v2.1.12-sirus.zip'
			])
			await expect(
				readToc(join(client.addonsPath, 'WhisperMessenger'), 'WhisperMessenger')
			).resolves.toContain('v2.1.12')
		} finally {
			await rm(root, { recursive: true, force: true })
		}
	})

	it('rejects imported release archives outside the addon GitHub repository', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-addons-release-import-'))
		try {
			const client = await createWowClient(root, 'wow')
			const importPath = join(root, 'import.json')
			await writeFile(
				importPath,
				JSON.stringify([
					{
						name: 'Imported',
						githubUrl: 'https://github.com/example/addon',
						repo: 'example/addon',
						archiveUrl:
							'https://example.com/example/addon/releases/download/v1/addon.zip'
					}
				])
			)
			const download = vi.fn(async () => undefined)
			const service = createAddonService(
				() => root,
				createMemorySettingsStore({ wowPath: client.path }),
				createMemorySecretStore(),
				download,
				async () => undefined
			)

			const { addons } = await service.importCustom(importPath)
			await expect(service.install({ addonId: addons[0].id })).rejects.toThrow(
				'GitHub Releases'
			)
			expect(download).not.toHaveBeenCalled()
		} finally {
			await rm(root, { recursive: true, force: true })
		}
	})

	it('checks only installed catalog addons matched by folder name', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response('## Version: 2.0.0\n'))
		)

		try {
			const root = await mkdtemp(join(tmpdir(), 'sirus-addons-check-'))
			const wowPath = join(root, 'wow')
			const addonPath = join(wowPath, 'Interface', 'AddOns', 'AckisRecipeList')
			await mkdir(join(wowPath, 'Data'), { recursive: true })
			await mkdir(join(wowPath, 'Interface'), { recursive: true })
			await mkdir(join(wowPath, 'WTF'), { recursive: true })
			await mkdir(addonPath, { recursive: true })
			await mkdir(join(wowPath, 'Interface', 'AddOns', 'NotInCatalog'), { recursive: true })
			await writeFile(join(wowPath, 'run.exe'), '')
			await writeFile(join(addonPath, 'AckisRecipeList.toc'), '## Version: 1.0.0\n')

			const service = createAddonService(
				() => root,
				createMemorySettingsStore({ wowPath }),
				createMemorySecretStore(),
				async () => undefined,
				async () => undefined
			)

			const checked = await service.check()

			expect(checked.total).toBe(1)
			expect(checked.addons).toHaveLength(1)
			expect(checked.addons[0].name).toBe('AckisRecipeList')
			expect(checked.addons[0].status).toBe('outdated')
			expect(fetch).toHaveBeenCalledTimes(1)
		} finally {
			vi.unstubAllGlobals()
		}
	})

	it('keeps the reason when update-all cannot download an addon', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-addons-update-failure-'))
		const wowPath = join(root, 'wow')
		const addonPath = join(wowPath, 'Interface', 'AddOns', 'AckisRecipeList')
		await mkdir(join(wowPath, 'Data'), { recursive: true })
		await mkdir(join(wowPath, 'WTF'), { recursive: true })
		await mkdir(addonPath, { recursive: true })
		await writeFile(join(wowPath, 'run.exe'), '')
		await writeFile(join(addonPath, 'AckisRecipeList.toc'), '## Version: 1.0.0\n')

		const service = createAddonService(
			() => root,
			createMemorySettingsStore({ wowPath }),
			createMemorySecretStore(),
			async () => {
				throw new Error('GitHub недоступен: проверь VPN или прокси')
			},
			async () => undefined,
			async () => '## Version: 2.0.0\n'
		)

		const result = await service.updateAll()

		expect(result.total).toBe(0)
		expect(result.skipped).toEqual([
			expect.objectContaining({
				name: 'AckisRecipeList',
				error: 'GitHub недоступен: проверь VPN или прокси'
			})
		])
	})

	it('does not retry or duplicate an addon whose remote check already failed', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-addons-check-failure-'))
		const wowPath = join(root, 'wow')
		const addonPath = join(wowPath, 'Interface', 'AddOns', 'Atlas')
		await mkdir(join(wowPath, 'Data'), { recursive: true })
		await mkdir(join(wowPath, 'WTF'), { recursive: true })
		await mkdir(addonPath, { recursive: true })
		await writeFile(join(wowPath, 'run.exe'), '')
		await writeFile(join(addonPath, 'Atlas.toc'), '## Version: 1.0.0\n')
		const downloadFile = vi.fn(async () => undefined)

		const service = createAddonService(
			() => root,
			createMemorySettingsStore({ wowPath }),
			createMemorySecretStore(),
			downloadFile,
			async () => undefined,
			async () => {
				throw new Error('GitHub заблокирован сетью')
			}
		)

		const result = await service.updateAll()

		expect(result.total).toBe(0)
		expect(result.skipped).toHaveLength(1)
		expect(result.skipped[0]).toMatchObject({
			id: 'community:atlas',
			error: 'GitHub заблокирован сетью'
		})
		expect(downloadFile).not.toHaveBeenCalled()
	})

	it('deletes installed addon folders and returns not-installed status', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-addons-delete-'))
		const wowPath = join(root, 'wow')
		const addonPath = join(wowPath, 'Interface', 'AddOns', 'AeonoPlates')
		await mkdir(join(wowPath, 'Data'), { recursive: true })
		await mkdir(join(wowPath, 'Interface'), { recursive: true })
		await mkdir(join(wowPath, 'WTF'), { recursive: true })
		await mkdir(addonPath, { recursive: true })
		await writeFile(join(wowPath, 'run.exe'), '')
		await writeFile(join(addonPath, 'AeonoPlates.toc'), '## Version: 1.0.0\n')

		const service = createAddonService(
			() => root,
			createMemorySettingsStore({ wowPath }),
			createMemorySecretStore(),
			async () => undefined,
			async () => undefined
		)

		const result = await service.delete({ addonId: 'community:aeonoplates' })

		expect(result.deletedFolders).toEqual(['AeonoPlates'])
		expect(result.addon.status).toBe('not-installed')
		await expect(readFile(join(addonPath, 'AeonoPlates.toc'), 'utf8')).rejects.toThrow()
	})

	it('uses addon name folder for installed version when package has helper folders', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response('## Version: 5.21.6\n'))
		)

		try {
			const root = await mkdtemp(join(tmpdir(), 'sirus-addons-version-folder-'))
			const wowPath = join(root, 'wow')
			const addonsPath = join(wowPath, 'Interface', 'AddOns')
			await mkdir(join(wowPath, 'Data'), { recursive: true })
			await mkdir(join(wowPath, 'Interface'), { recursive: true })
			await mkdir(join(wowPath, 'WTF'), { recursive: true })
			await mkdir(join(addonsPath, 'APIDocumentation'), { recursive: true })
			await mkdir(join(addonsPath, 'WeakAuras'), { recursive: true })
			await writeFile(join(wowPath, 'run.exe'), '')
			await writeFile(
				join(addonsPath, 'APIDocumentation', 'APIDocumentation.toc'),
				'## Version: 1.0.1\n'
			)
			await writeFile(join(addonsPath, 'WeakAuras', 'WeakAuras.toc'), '## Version: 5.21.6\n')

			const service = createAddonService(
				() => root,
				createMemorySettingsStore({ wowPath }),
				createMemorySecretStore(),
				async () => undefined,
				async () => undefined
			)

			const checked = await service.check()
			const weakAuras = checked.addons.find((addon) => addon.name === 'WeakAuras')

			expect(weakAuras?.installedVersion).toBe('5.21.6')
			expect(weakAuras?.remoteVersion).toBe('5.21.6')
			expect(weakAuras?.status).toBe('outdated')
		} finally {
			vi.unstubAllGlobals()
		}
	})

	it('uses explicit version folder and toc file for DBM packages', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response('## Version: 9.2.126\n'))
		)

		try {
			const root = await mkdtemp(join(tmpdir(), 'sirus-addons-dbm-version-'))
			const wowPath = join(root, 'wow')
			const addonsPath = join(wowPath, 'Interface', 'AddOns')
			await mkdir(join(wowPath, 'Data'), { recursive: true })
			await mkdir(join(wowPath, 'Interface'), { recursive: true })
			await mkdir(join(wowPath, 'WTF'), { recursive: true })
			await mkdir(join(addonsPath, 'DBM-AQ20'), { recursive: true })
			await mkdir(join(addonsPath, 'DBM-Core'), { recursive: true })
			await writeFile(join(wowPath, 'run.exe'), '')
			await writeFile(join(addonsPath, 'DBM-AQ20', 'DBM-AQ20.toc'), '## Interface: 30300\n')
			await writeFile(join(addonsPath, 'DBM-Core', 'DBM-Core.toc'), '## Version: 9.2.123\n')

			const service = createAddonService(
				() => root,
				createMemorySettingsStore({ wowPath }),
				createMemorySecretStore(),
				async () => undefined,
				async () => undefined
			)

			const checked = await service.check()
			const dbm = checked.addons.find((addon) => addon.name === 'DBM')

			expect(dbm?.installedVersion).toBe('9.2.123')
			expect(dbm?.remoteVersion).toBe('9.2.126')
			expect(dbm?.status).toBe('outdated')
		} finally {
			vi.unstubAllGlobals()
		}
	})

	it('exports and imports per-user custom addons without duplicates', async () => {
		const sourceRoot = await mkdtemp(join(tmpdir(), 'sirus-addons-export-'))
		const targetRoot = await mkdtemp(join(tmpdir(), 'sirus-addons-import-'))
		const exportPath = join(sourceRoot, 'custom-addons.json')
		const source = createAddonService(
			() => sourceRoot,
			createMemorySettingsStore({}),
			createMemorySecretStore(),
			async () => undefined,
			async () => undefined
		)
		const target = createAddonService(
			() => targetRoot,
			createMemorySettingsStore({}),
			createMemorySecretStore(),
			async () => undefined,
			async () => undefined
		)

		await source.addCustom({
			name: 'Custom',
			githubUrl: 'https://github.com/example/custom'
		})

		const exported = await source.exportCustom(exportPath)
		expect(exported.total).toBe(1)

		const firstImport = await target.importCustom(exportPath)
		const secondImport = await target.importCustom(exportPath)

		expect(firstImport.total).toBe(1)
		expect(secondImport.total).toBe(1)
		expect((await target.list()).custom).toBe(1)
	})

	it('reads settings and the GitHub token once per list, not per addon', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-addons-single-read-'))
		const wowPath = join(root, 'wow')
		const addonsPath = join(wowPath, 'Interface', 'AddOns')
		await mkdir(join(wowPath, 'Data'), { recursive: true })
		await mkdir(join(wowPath, 'WTF'), { recursive: true })
		await mkdir(join(addonsPath, 'AckisRecipeList'), { recursive: true })
		await mkdir(join(addonsPath, 'Atlas'), { recursive: true })
		await writeFile(join(wowPath, 'run.exe'), '')
		const settingsStore = createMemorySettingsStore({ wowPath })
		const secretStore = createMemorySecretStore()
		const readSettings = vi.spyOn(settingsStore, 'get')
		const readToken = vi.spyOn(secretStore, 'get')

		const service = createAddonService(
			() => root,
			settingsStore,
			secretStore,
			async () => undefined,
			async () => undefined,
			async () => '## Version: 1.0.0\n'
		)

		const listed = await service.list()
		const checked = await service.check()

		expect(listed.total).toBeGreaterThan(2)
		expect(checked.total).toBe(2)
		expect(readSettings).toHaveBeenCalledTimes(2)
		expect(readToken).toHaveBeenCalledTimes(1)
	})
})

describe('addon junctions', () => {
	it('keeps junction folders of the active client untouched in normal mode', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-addons-linked-'))
		const client = await createWowClient(root, 'wow')
		const devAddon = join(root, 'ElvUI v2', 'ElvUI')
		await mkdir(join(root, 'ElvUI v2', '.git'), { recursive: true })
		await createAddonDir(devAddon, 'ElvUI', 'dev')
		await createAddonDir(join(client.addonsPath, 'ElvUI_Options'), 'ElvUI_Options', '1.0.0')
		await symlink(devAddon, join(client.addonsPath, 'ElvUI'), 'junction')
		const downloadFile = vi.fn(async () => undefined)
		const service = createAddonService(
			() => root,
			createMemorySettingsStore({ wowPath: client.path }),
			createMemorySecretStore(),
			downloadFile,
			async () => undefined,
			async () => '## Version: 99.0.0\n'
		)

		const listed = await service.list()

		expect(listed.local).toBe(0)
		expect(listed.addons.find((addon) => addon.id === 'community:elvui')).toMatchObject({
			status: 'linked',
			linkedFolders: ['ElvUI'],
			clientLinks: []
		})
		await expect(service.install({ addonId: 'community:elvui' })).rejects.toThrow('junction')

		const updated = await service.updateAll()

		expect(updated.skipped.map((addon) => addon.id)).toContain('community:elvui')
		expect(downloadFile).not.toHaveBeenCalled()
		expect((await lstat(join(client.addonsPath, 'ElvUI'))).isSymbolicLink()).toBe(true)
		await expect(readToc(devAddon, 'ElvUI')).resolves.toContain('dev')
	})

	it('never replaces a junction with a copy while installing archive folders', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-addons-install-link-'))
		const client = await createWowClient(root, 'wow')
		const devAddon = join(root, 'dev', 'Linked')
		await createAddonDir(devAddon, 'Linked', 'dev')
		await symlink(devAddon, join(client.addonsPath, 'Linked'), 'junction')
		const service = createAddonService(
			() => root,
			createMemorySettingsStore({ wowPath: client.path }),
			createMemorySecretStore(),
			async () => undefined,
			async (_archivePath, targetDir) => {
				await createAddonDir(join(targetDir, 'custom-main', 'Custom'), 'Custom', '1.0.0')
				await createAddonDir(join(targetDir, 'custom-main', 'Linked'), 'Linked', '1.0.0')
			}
		)
		await service.addCustom({ name: 'Custom', githubUrl: 'https://github.com/example/custom' })

		const result = await service.install({ addonId: 'custom:custom:1' })

		expect(result.installedFolders).toEqual(['Custom'])
		expect(result.skippedGitFolders).toEqual(['Linked'])
		expect((await lstat(join(client.addonsPath, 'Linked'))).isSymbolicLink()).toBe(true)
		await expect(readToc(devAddon, 'Linked')).resolves.toContain('dev')
	})

	it('ignores custom addon folders that would escape the AddOns folder', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-addons-unsafe-folder-'))
		const client = await createWowClient(root, 'wow')
		const interfaceMarker = join(client.path, 'Interface', 'keep.txt')
		await writeFile(interfaceMarker, 'keep')
		await writeFile(
			join(root, 'custom-addons.json'),
			JSON.stringify([
				{
					id: 'custom:unsafe:1',
					source: 'custom',
					name: 'Unsafe',
					branch: 'main',
					folders: ['..'],
					githubUrl: 'https://github.com/example/unsafe',
					repo: 'example/unsafe'
				}
			])
		)
		const service = createAddonService(
			() => root,
			createMemorySettingsStore({ wowPath: client.path }),
			createMemorySecretStore(),
			async () => undefined,
			async (_archivePath, targetDir) =>
				createAddonDir(join(targetDir, 'unsafe-main', 'Unsafe'), 'Unsafe', '1.0.0')
		)

		const deleted = await service.delete({ addonId: 'custom:unsafe:1' })

		expect(deleted.deletedFolders).toEqual([])
		await expect(service.install({ addonId: 'custom:unsafe:1' })).rejects.toThrow(
			'В архиве не найдены папки аддона'
		)
		await expect(readFile(interfaceMarker, 'utf8')).resolves.toBe('keep')
		expect(existsSync(client.addonsPath)).toBe(true)
	})

	it('removes only the junction on delete and refuses folders with .git', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-addons-delete-link-'))
		const client = await createWowClient(root, 'wow')
		const devAddon = join(root, 'dev', 'ElvUI')
		const gitAddon = join(client.addonsPath, 'AckisRecipeList')
		await createAddonDir(devAddon, 'ElvUI', 'dev')
		await symlink(devAddon, join(client.addonsPath, 'ElvUI'), 'junction')
		await createAddonDir(join(client.addonsPath, 'ElvUI_Options'), 'ElvUI_Options', '1.0.0')
		await createAddonDir(gitAddon, 'AckisRecipeList', 'git')
		await mkdir(join(gitAddon, '.git'))
		const service = createAddonService(
			() => root,
			createMemorySettingsStore({ wowPath: client.path }),
			createMemorySecretStore(),
			async () => undefined,
			async () => undefined
		)

		const result = await service.delete({ addonId: 'community:elvui' })

		expect(result.deletedFolders).toEqual(['ElvUI', 'ElvUI_Options'])
		expect(existsSync(join(client.addonsPath, 'ElvUI'))).toBe(false)
		expect(existsSync(join(client.addonsPath, 'ElvUI_Options'))).toBe(false)
		await expect(readToc(devAddon, 'ElvUI')).resolves.toContain('dev')
		await expect(service.delete({ addonId: 'community:ackisrecipelist' })).rejects.toThrow(
			'.git'
		)
		await expect(readToc(gitAddon, 'AckisRecipeList')).resolves.toContain('git')
	})

	it('installs into the store and links clients without replacing copies', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-addons-store-install-'))
		const main = await createWowClient(root, 'main')
		const test = await createWowClient(root, 'test')
		await createAddonDir(join(test.addonsPath, 'AeonoPlates'), 'AeonoPlates', 'copy')
		const service = createAddonService(
			() => root,
			createMemorySettingsStore(createJunctionSettings(root, [main, test])),
			createMemorySecretStore(),
			async () => undefined,
			async (_archivePath, targetDir) =>
				createAddonDir(join(targetDir, 'AeonoPlates-main'), 'AeonoPlates', '1.0.0'),
			async () => '## Version: 1.0.0\n'
		)

		const result = await service.install({ addonId: 'community:aeonoplates' })
		const repeated = await service.install({
			addonId: 'community:aeonoplates',
			clientIds: ['main', 'test']
		})

		expect(result.linkedClientIds).toEqual(['main'])
		expect(result.addon).toMatchObject({
			status: 'installed',
			installedVersion: '1.0.0',
			clientLinks: [
				{ clientId: 'main', state: 'linked' },
				{ clientId: 'test', state: 'copy' }
			]
		})
		await expect(readToc(join(root, 'store', 'AeonoPlates'), 'AeonoPlates')).resolves.toContain(
			'1.0.0'
		)
		expect((await lstat(join(main.addonsPath, 'AeonoPlates'))).isSymbolicLink()).toBe(true)
		expect(repeated.linkedClientIds).toEqual(['main'])
		await expect(
			readToc(join(test.addonsPath, 'AeonoPlates'), 'AeonoPlates')
		).resolves.toContain('copy')
		await expect(
			service.install({ addonId: 'community:aeonoplates', clientIds: ['unknown'] })
		).rejects.toThrow('Клиент не найден')
	})

	it('links, replaces and unlinks a store addon per client', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-addons-set-clients-'))
		const main = await createWowClient(root, 'main')
		const test = await createWowClient(root, 'test')
		const other = await createWowClient(root, 'other')
		const storeAddon = join(root, 'store', 'AeonoPlates')
		const devAddon = join(root, 'dev', 'AeonoPlates')
		const removedAddon = join(root, 'removed', 'AeonoPlates')
		const trashDir = join(root, 'trash')
		await createAddonDir(storeAddon, 'AeonoPlates', '1.0.0')
		await createAddonDir(devAddon, 'AeonoPlates', 'dev')
		await createAddonDir(removedAddon, 'AeonoPlates', 'removed')
		await createAddonDir(join(test.addonsPath, 'AeonoPlates'), 'AeonoPlates', 'copy')
		await symlink(removedAddon, join(main.addonsPath, 'AeonoPlates'), 'junction')
		await symlink(devAddon, join(other.addonsPath, 'AeonoPlates'), 'junction')
		await rm(removedAddon, { recursive: true })
		await mkdir(trashDir)
		const trashItem = vi.fn(async (path: string) => rename(path, join(trashDir, 'AeonoPlates')))
		const settings = createJunctionSettings(root, [
			main,
			test,
			other,
			{ id: 'missing', path: join(root, 'missing') }
		])
		const service = createAddonService(
			() => root,
			createMemorySettingsStore(settings),
			createMemorySecretStore(),
			async () => undefined,
			async () => undefined,
			async () => '## Version: 1.0.0\n',
			trashItem
		)
		const addonId = 'community:aeonoplates'

		const untouched = await service.setClients({ addonId, clientIds: [] })

		expect(untouched.unlinkedClientIds).toEqual([])
		expect(untouched.addon.clientLinks).toEqual([
			{ clientId: 'main', state: 'broken' },
			{ clientId: 'test', state: 'copy' },
			{ clientId: 'other', state: 'external' },
			{ clientId: 'missing', state: 'unavailable' }
		])

		const linked = await service.setClients({
			addonId,
			clientIds: ['main', 'test', 'other', 'missing']
		})

		expect(linked.linkedClientIds).toEqual(['main'])
		expect(linked.skipped.map((skip) => skip.clientId)).toEqual(['test', 'other', 'missing'])
		expect(trashItem).not.toHaveBeenCalled()
		await expect(
			readToc(join(test.addonsPath, 'AeonoPlates'), 'AeonoPlates')
		).resolves.toContain('copy')
		await expect(
			readToc(join(other.addonsPath, 'AeonoPlates'), 'AeonoPlates')
		).resolves.toContain('dev')

		const replaced = await service.setClients({
			addonId,
			clientIds: ['main', 'test', 'other'],
			replace: true
		})

		expect(replaced.linkedClientIds).toEqual(['main', 'test', 'other'])
		expect(trashItem).toHaveBeenCalledWith(join(test.addonsPath, 'AeonoPlates'))
		await expect(readToc(join(trashDir, 'AeonoPlates'), 'AeonoPlates')).resolves.toContain(
			'copy'
		)
		await expect(
			readToc(join(other.addonsPath, 'AeonoPlates'), 'AeonoPlates')
		).resolves.toContain('1.0.0')
		await expect(readToc(devAddon, 'AeonoPlates')).resolves.toContain('dev')

		const unlinked = await service.setClients({ addonId, clientIds: ['test'] })

		expect(unlinked.unlinkedClientIds).toEqual(['main', 'other'])
		expect(existsSync(join(main.addonsPath, 'AeonoPlates'))).toBe(false)
		expect((await lstat(join(test.addonsPath, 'AeonoPlates'))).isSymbolicLink()).toBe(true)
		await expect(readToc(storeAddon, 'AeonoPlates')).resolves.toContain('1.0.0')
	})

	it('never sends a client folder with .git to the trash when replacing it with a link', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-addons-set-clients-git-'))
		const main = await createWowClient(root, 'main')
		await createAddonDir(join(root, 'store', 'AeonoPlates'), 'AeonoPlates', '1.0.0')
		const repoCopy = join(main.addonsPath, 'AeonoPlates')
		await createAddonDir(repoCopy, 'AeonoPlates', 'repo')
		await mkdir(join(repoCopy, '.git'))
		const trashItem = vi.fn(async () => undefined)
		const service = createAddonService(
			() => root,
			createMemorySettingsStore(createJunctionSettings(root, [main])),
			createMemorySecretStore(),
			async () => undefined,
			async () => undefined,
			async () => '## Version: 1.0.0\n',
			trashItem
		)

		const result = await service.setClients({
			addonId: 'community:aeonoplates',
			clientIds: ['main'],
			replace: true
		})

		expect(result.linkedClientIds).toEqual([])
		expect(result.skipped).toEqual([
			{ clientId: 'main', reason: 'AeonoPlates: в папке есть .git — уберите её вручную' }
		])
		expect(trashItem).not.toHaveBeenCalled()
		expect((await lstat(repoCopy)).isSymbolicLink()).toBe(false)
		await expect(readToc(repoCopy, 'AeonoPlates')).resolves.toContain('repo')
	})

	it('validates set-clients requests', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-addons-set-clients-errors-'))
		const main = await createWowClient(root, 'main')
		const settings = createJunctionSettings(root, [main])
		const createService = (patch: Partial<LauncherSettings>) =>
			createAddonService(
				() => root,
				createMemorySettingsStore({ ...settings, ...patch }),
				createMemorySecretStore(),
				async () => undefined,
				async () => undefined
			)
		const addonId = 'community:aeonoplates'

		await expect(
			createService({ addonLinksEnabled: false }).setClients({ addonId, clientIds: ['main'] })
		).rejects.toThrow('Включите установку аддонов через junction в настройках')
		await expect(
			createService({}).setClients({ addonId, clientIds: ['unknown'] })
		).rejects.toThrow('Клиент не найден')
		await expect(
			createService({}).setClients({ addonId, clientIds: ['main'] })
		).rejects.toThrow('Сначала установите аддон')
	})

	it('removes store junctions from every client before deleting the store copy', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-addons-store-delete-'))
		const main = await createWowClient(root, 'main')
		const test = await createWowClient(root, 'test')
		const storeAddon = join(root, 'store', 'AeonoPlates')
		const devAddon = join(root, 'dev', 'AeonoPlates')
		await createAddonDir(storeAddon, 'AeonoPlates', '1.0.0')
		await createAddonDir(devAddon, 'AeonoPlates', 'dev')
		await symlink(storeAddon, join(main.addonsPath, 'AeonoPlates'), 'junction')
		await symlink(devAddon, join(test.addonsPath, 'AeonoPlates'), 'junction')
		const service = createAddonService(
			() => root,
			createMemorySettingsStore(createJunctionSettings(root, [main, test])),
			createMemorySecretStore(),
			async () => undefined,
			async () => undefined
		)

		const result = await service.delete({ addonId: 'community:aeonoplates' })

		expect(result.deletedFolders).toEqual(['AeonoPlates'])
		expect(result.addon.clientLinks).toEqual([
			{ clientId: 'main', state: 'missing' },
			{ clientId: 'test', state: 'external' }
		])
		expect(existsSync(storeAddon)).toBe(false)
		expect(existsSync(join(main.addonsPath, 'AeonoPlates'))).toBe(false)
		await expect(
			readToc(join(test.addonsPath, 'AeonoPlates'), 'AeonoPlates')
		).resolves.toContain('dev')
	})

	it('updates store copies without linking clients in junction mode', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-addons-store-update-'))
		const main = await createWowClient(root, 'main')
		const test = await createWowClient(root, 'test')
		const storeAddon = join(root, 'store', 'AckisRecipeList')
		await createAddonDir(storeAddon, 'AckisRecipeList', '1.0.0')
		await symlink(storeAddon, join(main.addonsPath, 'AckisRecipeList'), 'junction')
		const service = createAddonService(
			() => root,
			createMemorySettingsStore(createJunctionSettings(root, [main, test])),
			createMemorySecretStore(),
			async () => undefined,
			async (_archivePath, targetDir) =>
				createAddonDir(
					join(targetDir, 'AckisRecipeList-for-sirus-master', 'AckisRecipeList'),
					'AckisRecipeList',
					'2.0.0'
				),
			async () => '## Version: 2.0.0\n'
		)

		const result = await service.updateAll()

		expect(result.total).toBe(1)
		expect(result.installed[0]).toMatchObject({
			installedFolders: ['AckisRecipeList'],
			linkedClientIds: []
		})
		expect((await lstat(join(main.addonsPath, 'AckisRecipeList'))).isSymbolicLink()).toBe(true)
		await expect(
			readToc(join(main.addonsPath, 'AckisRecipeList'), 'AckisRecipeList')
		).resolves.toContain('2.0.0')
		expect(existsSync(join(test.addonsPath, 'AckisRecipeList'))).toBe(false)
	})

	it('lists local addons from explicit and implicit sources with a bounded scan', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-addons-local-'))
		const main = await createWowClient(root, 'main')
		const test = await createWowClient(root, 'test')
		const elvuiRepo = join(root, 'dev', 'ElvUI v2')
		const questieRepo = join(root, 'dev', 'Questie for Sirus')
		const elsewhere = join(root, 'elsewhere', 'Elsewhere')
		await mkdir(join(elvuiRepo, '.git'), { recursive: true })
		await createAddonDir(join(elvuiRepo, 'ElvUI'), 'ElvUI', 'dev')
		await createAddonDir(join(elvuiRepo, 'ElvUI_Options'), 'ElvUI_Options', 'dev')
		await createAddonDir(join(elvuiRepo, 'node_modules', 'Package'), 'Package', '1')
		await createAddonDir(join(elvuiRepo, '.github', 'Hidden'), 'Hidden', '1')
		await createAddonDir(join(elvuiRepo, 'a', 'b', 'c', 'd', 'Deep'), 'Deep', '1')
		await createAddonDir(elsewhere, 'Elsewhere', '1')
		await symlink(elsewhere, join(elvuiRepo, 'Elsewhere'), 'junction')
		await mkdir(join(questieRepo, '.git'), { recursive: true })
		await createAddonDir(join(questieRepo, 'QuestieSirus'), 'Questie for Sirus', '4.0.0')
		await symlink(
			join(questieRepo, 'QuestieSirus'),
			join(main.addonsPath, 'Questie for Sirus'),
			'junction'
		)
		const service = createAddonService(
			() => root,
			createMemorySettingsStore(
				createJunctionSettings(root, [main, test], { addonSourcePaths: [elvuiRepo] })
			),
			createMemorySecretStore(),
			async () => undefined,
			async () => undefined
		)

		const listed = await service.list()
		const local = listed.addons.filter((addon) => addon.source === 'local')

		expect(listed.local).toBe(2)
		expect(local).toEqual([
			expect.objectContaining({
				id: `local:${elvuiRepo.toLowerCase()}`,
				name: 'ElvUI v2',
				folders: ['ElvUI', 'ElvUI_Options'],
				localPath: elvuiRepo,
				status: 'installed',
				clientLinks: [
					{ clientId: 'main', state: 'missing' },
					{ clientId: 'test', state: 'missing' }
				]
			}),
			expect.objectContaining({
				name: 'Questie for Sirus',
				folders: ['Questie for Sirus'],
				localPath: questieRepo,
				installedVersion: '4.0.0',
				linkedFolders: ['Questie for Sirus'],
				clientLinks: [
					{ clientId: 'main', state: 'linked' },
					{ clientId: 'test', state: 'missing' }
				]
			})
		])

		const questieId = local[1].id
		await expect(service.install({ addonId: questieId })).rejects.toThrow('Локальный')
		await expect(service.delete({ addonId: questieId })).rejects.toThrow('Локальный')

		const linked = await service.setClients({ addonId: questieId, clientIds: ['main', 'test'] })

		expect(linked.linkedClientIds).toEqual(['main', 'test'])
		expect(linked.addon.clientLinks).toEqual([
			{ clientId: 'main', state: 'linked' },
			{ clientId: 'test', state: 'linked' }
		])
		await expect(
			readToc(join(test.addonsPath, 'Questie for Sirus'), 'Questie for Sirus')
		).resolves.toContain('4.0.0')
	})
})

describe('DBM installation', () => {
	const dbm = addonCatalog.addons.find((entry) => entry.id === 'community:dbm')!
	const version = '10.1.17-Sirus'

	function dbmService(root: string, settings: Partial<LauncherSettings>, downloads: string[]) {
		return createAddonService(
			() => root,
			createMemorySettingsStore(settings),
			createMemorySecretStore(),
			async (url) => {
				downloads.push(url)
			},
			async (archive, dir) => {
				if (archive.endsWith('InnK Libs.zip')) {
					return createAddonDir(join(dir, '!InnK-Libs'), '!InnK-Libs', '1.4.1')
				}
				for (const folder of dbm.folders) {
					await createAddonDir(join(dir, folder), folder, version)
				}
			},
			async (url) => `## Version: ${url === dbm.versionUrl ? version : '1.4.1'}\n`
		)
	}

	it('installs the DBM release with InnK Libs and keeps it current on the next check', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-dbm-install-'))
		try {
			const client = await createWowClient(root, 'df')
			const downloads: string[] = []
			const service = dbmService(root, { wowPath: client.path }, downloads)
			const result = await service.install({ addonId: dbm.id })

			expect(downloads).toEqual([
				'https://github.com/InnK-Addons/InnK-Libs/releases/download/v1.4.1/InnK-Libs-v1.4.1.zip',
				`https://github.com/InnK-Addons/DBM_For_Sirus/releases/download/v${version}/DBM-v${version}.zip`
			])
			expect(result.addon).toMatchObject({
				installedVersion: version,
				status: 'installed',
				missingFolders: []
			})
			for (const folder of ['!InnK-Libs', 'DBM-StatusBarTimers', 'DBM-SirusKeys']) {
				expect(existsSync(join(client.addonsPath, folder, `${folder}.toc`))).toBe(true)
			}
			expect((await service.updateAll()).total).toBe(0)
		} finally {
			await rm(root, { recursive: true, force: true })
		}
	})

	it('adds new DBM modules only to already connected clients on update all', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-dbm-update-'))
		try {
			const main = await createWowClient(root, 'main')
			const other = await createWowClient(root, 'other')
			const settings = createJunctionSettings(root, [main, other])
			const service = dbmService(root, settings, [])
			for (const folder of dbm.folders.filter((name) => name !== 'DBM-SirusKeys')) {
				const stored = join(root, 'store', folder)
				await createAddonDir(stored, folder, '9.2.135')
				await symlink(stored, join(main.addonsPath, folder), 'junction')
			}

			const result = await service.updateAll()

			expect(result.installed).toHaveLength(1)
			expect(result.installed[0].addon).toMatchObject({
				status: 'installed',
				clientLinks: [
					{ clientId: main.id, state: 'linked' },
					{ clientId: other.id, state: 'missing' }
				]
			})
			for (const folder of ['DBM-SirusKeys', '!InnK-Libs']) {
				expect((await lstat(join(main.addonsPath, folder))).isSymbolicLink()).toBe(true)
				expect(existsSync(join(other.addonsPath, folder))).toBe(false)
			}
		} finally {
			await rm(root, { recursive: true, force: true })
		}
	})
})

describe('addon requirements', () => {
	const libsId = 'community:innk-libs'
	const adiBagsId = 'community:adibags'

	function createRequirementsService(
		root: string,
		settings: Partial<LauncherSettings>,
		remote: { libs: string; adiBags: string },
		downloads: string[],
		failLibs = false
	) {
		return createAddonService(
			() => root,
			createMemorySettingsStore(settings),
			createMemorySecretStore(),
			async (url) => {
				downloads.push(url.includes('/InnK-Libs/') ? 'libs' : 'adibags')
				if (failLibs && url.includes('/InnK-Libs/')) throw new Error('GitHub недоступен')
			},
			async (archivePath, targetDir) =>
				archivePath.endsWith('InnK Libs.zip')
					? createAddonDir(join(targetDir, '!InnK-Libs'), '!InnK-Libs', remote.libs)
					: createAddonDir(
							join(targetDir, 'AdiBags-for-Sirus-main', 'AdiBags'),
							'AdiBags',
							remote.adiBags
						),
			async (url) =>
				`## Version: ${url.includes('/InnK-Libs/') ? remote.libs : remote.adiBags}\n`
		)
	}

	it('keeps every catalog requirement resolvable', () => {
		const addons = (addonCatalog as { addons: AddonCatalogEntry[] }).addons
		const ids = new Set(addons.map((addon) => addon.id))
		const dependents = addons.filter((addon) => addon.requires?.length)

		expect(addons.find((addon) => addon.id === libsId)).toMatchObject({
			repo: 'InnK-Addons/InnK-Libs',
			folders: ['!InnK-Libs']
		})
		expect(dependents.map((addon) => addon.name)).toContain('ElvUI')
		for (const addon of dependents) {
			expect(addon.requires?.every((id) => ids.has(id) && id !== addon.id)).toBe(true)
		}
		expect(addons.find((addon) => addon.id === libsId)?.requires).toBeUndefined()
	})

	it('installs a missing or outdated required addon before the addon itself', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-addons-requires-'))
		const main = await createWowClient(root, 'main')
		const remote = { libs: '1.0.0', adiBags: '1.0.0' }
		const downloads: string[] = []
		const progress: string[] = []
		const service = createRequirementsService(root, { wowPath: main.path }, remote, downloads)

		const result = await service.install({ addonId: adiBagsId }, (entry) => {
			progress.push(`${entry.addonName}:${entry.phase}`)
		})
		await service.install({ addonId: adiBagsId })
		remote.libs = '1.1.0'
		await service.install({ addonId: adiBagsId })

		expect(result.addon.status).toBe('installed')
		expect(progress.slice(0, 2)).toEqual(['InnK Libs:preparing', 'AdiBags:preparing'])
		expect(downloads).toEqual(['libs', 'adibags', 'adibags', 'libs', 'adibags'])
		await expect(readToc(join(main.addonsPath, '!InnK-Libs'), '!InnK-Libs')).resolves.toContain(
			'1.1.0'
		)
	})

	it('does not install the addon when its required addon cannot be downloaded', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-addons-requires-failure-'))
		const main = await createWowClient(root, 'main')
		const service = createRequirementsService(
			root,
			{ wowPath: main.path },
			{ libs: '1.0.0', adiBags: '1.0.0' },
			[],
			true
		)

		await expect(service.install({ addonId: adiBagsId })).rejects.toThrow(
			'Не удалось установить InnK Libs, нужный для AdiBags: GitHub недоступен'
		)
		expect(existsSync(join(main.addonsPath, 'AdiBags'))).toBe(false)
	})

	it('leaves a required addon installed from git untouched', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-addons-requires-git-'))
		const main = await createWowClient(root, 'main')
		const downloads: string[] = []
		await createAddonDir(join(main.addonsPath, '!InnK-Libs'), '!InnK-Libs', 'local')
		await mkdir(join(main.addonsPath, '!InnK-Libs', '.git'))
		const service = createRequirementsService(
			root,
			{ wowPath: main.path },
			{ libs: '1.0.0', adiBags: '1.0.0' },
			downloads
		)

		await service.install({ addonId: adiBagsId })

		expect(downloads).toEqual(['adibags'])
		await expect(readToc(join(main.addonsPath, '!InnK-Libs'), '!InnK-Libs')).resolves.toContain(
			'local'
		)
	})

	it('updates a required addon first and only once in update-all', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-addons-requires-update-'))
		const main = await createWowClient(root, 'main')
		const downloads: string[] = []
		await createAddonDir(join(main.addonsPath, 'AdiBags'), 'AdiBags', '1.0.0')
		await createAddonDir(join(main.addonsPath, '!InnK-Libs'), '!InnK-Libs', '1.0.0')
		const service = createRequirementsService(
			root,
			{ wowPath: main.path },
			{ libs: '2.0.0', adiBags: '2.0.0' },
			downloads
		)

		const result = await service.updateAll()

		expect(result.total).toBe(2)
		expect(downloads).toEqual(['libs', 'adibags'])
	})

	it('links a required addon into every client that gets the addon', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-addons-requires-store-'))
		const main = await createWowClient(root, 'main')
		const test = await createWowClient(root, 'test')
		const remote = { libs: '1.0.0', adiBags: '1.0.0' }
		const service = createRequirementsService(
			root,
			createJunctionSettings(root, [main, test]),
			remote,
			[]
		)
		const isLinked = async (client: TestWowClient, folder: string) =>
			existsSync(join(client.addonsPath, folder)) &&
			(await lstat(join(client.addonsPath, folder))).isSymbolicLink()

		await service.install({ addonId: adiBagsId, clientIds: ['main'] })

		expect(existsSync(join(root, 'store', '!InnK-Libs', '!InnK-Libs.toc'))).toBe(true)
		expect(await isLinked(main, '!InnK-Libs')).toBe(true)
		expect(await isLinked(test, '!InnK-Libs')).toBe(false)

		await service.setClients({ addonId: adiBagsId, clientIds: ['main', 'test'] })

		expect(await isLinked(test, 'AdiBags')).toBe(true)
		expect(await isLinked(test, '!InnK-Libs')).toBe(true)

		await rm(join(root, 'store', '!InnK-Libs'), { recursive: true, force: true })
		await rm(join(main.addonsPath, '!InnK-Libs'), { recursive: true, force: true })
		await rm(join(test.addonsPath, '!InnK-Libs'), { recursive: true, force: true })
		remote.adiBags = '2.0.0'
		const updated = await service.updateAll()

		expect(updated.total).toBe(1)
		expect(await isLinked(main, '!InnK-Libs')).toBe(true)
		expect(await isLinked(test, '!InnK-Libs')).toBe(true)
	})
})

describe('Sirus addon installations', () => {
	async function prepare() {
		const root = await mkdtemp(join(tmpdir(), 'asl-sirus-'))
		const main = await createWowClient(root, 'main')
		const rows = [
			{ name: 'Auctionator', repository: 'sirus-addons/Auctionator', version: '13' },
			{ name: 'NewAddon', repository: 'sirus-addons/NewAddon-Sirus', version: '9' }
		]
		const download = vi.fn(async (url: string, path: string) => writeFile(path, url))
		const api = createSirusCatalogService(
			() => root,
			async () => rows,
			download
		)
		const github = vi.fn(async (url: string, path: string) => writeFile(path, url))
		const store = createMemorySettingsStore({
			wowPath: main.path,
			clients: [{ ...main, name: 'main', patchListType: 'LIVE' }],
			activeClientId: main.id
		})
		const secrets = createMemorySecretStore()
		const getToken = vi.spyOn(secrets, 'get')
		const unpack = async (path: string, dir: string) => {
			const url = await readFile(path, 'utf8')
			const innk = url.includes('/InnK-Addons/')
			for (const name of url.endsWith('NewAddon-Sirus')
				? ['NewAddon', 'NewAddon_Options']
				: ['Auctionator']) {
				await mkdir(join(dir, name), { recursive: true })
				const revision = name.startsWith('NewAddon') ? '10' : innk ? '12' : '13'
				await writeFile(
					join(dir, name, name + '.toc'),
					'## Version: ' +
						(innk ? '9.1.5' : '9.1.3') +
						'\n## Author: ' +
						(innk ? 'Accidev' : 'Other') +
						'\n## Notes: |@Version: ' +
						revision +
						'@|'
				)
			}
		}
		const make = () =>
			createAddonService(
				() => root,
				store,
				secrets,
				github,
				unpack,
				async () => '## Version: 9.1.5',
				undefined,
				api
			)
		return { main, download, github, getToken, make, service: make(), rows }
	}
	it('installs a previously unknown package via Sirus, keeps both folders after restart and never downgrades a newer ZIP', async () => {
		const { service, make, download, github, getToken } = await prepare()
		const result = await service.install({ addonId: 'sirus:newaddon' })
		expect(result.installedFolders.sort()).toEqual(['NewAddon', 'NewAddon_Options'])
		expect(download).toHaveBeenCalledWith(
			'https://sirus.su/api/base/addons/download/NewAddon-Sirus',
			expect.any(String)
		)
		const reopened = make()
		expect((await reopened.check()).addons).toMatchObject([
			{ installedVersion: '10', remoteVersion: '9', status: 'installed' }
		])
		expect((await reopened.updateAll()).total).toBe(0)
		expect(github).not.toHaveBeenCalled()
		expect(getToken).not.toHaveBeenCalled()
		expect(
			(await reopened.delete({ addonId: 'sirus:newaddon' })).deletedFolders.sort()
		).toEqual(['NewAddon', 'NewAddon_Options'])
	})
	it('never switches between the two Auctionators during update all or a compatibility check', async () => {
		const { service, main, download, github } = await prepare()
		const innk = 'community:auctionator',
			official = 'sirus:auctionator'
		await service.install({ addonId: innk })
		const toc = join(main.addonsPath, 'Auctionator', 'Auctionator.toc')
		const before = await readFile(toc, 'utf8')
		expect((await service.check()).addons).toMatchObject([
			{
				id: innk,
				installedVersion: '9.1.5',
				installedSirusRevision: '12',
				remoteVersion: '9.1.5',
				status: 'installed',
				compatibility: { revision: '12', latestRevision: '13' }
			}
		])
		expect(await service.compatibility()).toMatchObject([
			{ name: 'Auctionator', latestRevision: '13' }
		])
		expect((await service.updateAll()).total).toBe(0)
		expect(download).not.toHaveBeenCalled()
		await expect(service.install({ addonId: official })).rejects.toThrow('Подтвердите')
		await expect(service.delete({ addonId: official })).rejects.toThrow('сборку')
		expect(await readFile(toc, 'utf8')).toBe(before)
		await service.install({ addonId: official, replaceSource: true })
		expect((await service.list()).addons.find((x) => x.id === innk)).toMatchObject({
			status: 'not-installed',
			switchSource: true,
			remoteVersion: '9.1.5'
		})
		expect(await service.compatibility()).toEqual([])
		expect((await service.check()).addons).toMatchObject([
			{ id: official, installedVersion: '13', remoteVersion: '13', status: 'installed' }
		])
		expect((await service.updateAll()).total).toBe(0)
		await expect(service.install({ addonId: innk })).rejects.toThrow('Подтвердите')
		expect(github).toHaveBeenCalledTimes(1)
		await service.install({ addonId: innk, replaceSource: true })
		expect(await readFile(toc, 'utf8')).toBe(before)
	})
	it('refuses downgrading an official Auctionator and leaves an unknown installation untouched', async () => {
		const { service, main, download } = await prepare()
		const folder = join(main.addonsPath, 'Auctionator')
		const file = join(folder, 'Auctionator.toc')
		await mkdir(folder)
		const actual = '## Notes: |@Version: 14@|'
		await writeFile(file, actual)
		await expect(service.install({ addonId: 'sirus:auctionator' })).rejects.toThrow(
			'устаревшую'
		)
		expect(await readFile(file, 'utf8')).toBe(actual)
		await mkdir(join(main.addonsPath, 'NewAddon'))
		expect((await service.updateAll()).total).toBe(0)
		await expect(service.install({ addonId: 'sirus:newaddon' })).rejects.toThrow('Подтвердите')
		expect(download).toHaveBeenCalledTimes(1)
	})
	it('checks missing compatibility metadata before launch without changing the user TOC', async () => {
		const { service, main, download } = await prepare()
		await createAddonDir(join(main.addonsPath, 'Auctionator'), 'Auctionator', '9.1.5')
		const toc = join(main.addonsPath, 'Auctionator', 'Auctionator.toc')
		const content = '## Author: Accidev\n## Version: 9.1.5'
		await writeFile(toc, content)
		expect(await service.compatibility()).toMatchObject([
			{ name: 'Auctionator', revision: undefined }
		])
		expect((await service.updateAll()).total).toBe(0)
		expect(download).not.toHaveBeenCalled()
		expect(await readFile(toc, 'utf8')).toBe(content)
	})
	it('warns only when the selected client actually loads the InnK build through its junction', async () => {
		const root = await mkdtemp(join(tmpdir(), 'asl-launch-'))
		const main = await createWowClient(root, 'main')
		const test = await createWowClient(root, 'test')
		const settings = createMemorySettingsStore(createJunctionSettings(root, [main, test]))
		const store = join(root, 'store', 'Auctionator')
		const source = '## Version: 9.1.5\n## Author: Accidev\n## Notes: |@Version: 5@|'
		await mkdir(store, { recursive: true })
		await writeFile(join(store, 'Auctionator.toc'), source)
		await symlink(store, join(test.addonsPath, 'Auctionator'), 'junction')
		const service = createAddonService(
			() => root,
			settings,
			createMemorySecretStore(),
			vi.fn(),
			vi.fn()
		)
		expect(await service.compatibility()).toEqual([])
		await settings.update((state) => ({
			...state,
			wowPath: test.path,
			activeClientId: test.id
		}))
		expect(await service.compatibility()).toMatchObject([
			{ name: 'Auctionator', revision: '5' }
		])
		expect(await readToc(store, 'Auctionator')).toBe(source)
	})
	it.each(['community:luwifriends', 'community:dbm'])(
		'rejects DF-only %s on a Legacy client',
		async (addonId) => {
			const { service, github } = await prepare()
			await expect(service.install({ addonId })).rejects.toThrow('Dragonflight')
			expect(github).not.toHaveBeenCalled()
		}
	)
})

describe('Reborn addon catalog', () => {
	const addonId = 'community:innk-libs'
	const folder = '!InnK-Libs'
	const base = 'https://github.com/InnK-Addons/InnK-Libs/releases/download/'
	const tocUrl =
		'https://raw.githubusercontent.com/InnK-Addons/InnK-Libs/reborn/!InnK-Libs/!InnK-Libs.toc'

	async function setup(links = false) {
		const root = await mkdtemp(join(tmpdir(), 'sirus-addon-flavor-'))
		const legacy = await createWowClient(root, 'main')
		const reborn = await createWowClient(root, 'reborn')
		await writeFile(join(reborn.path, 'Wow-64.exe'), '')
		const settings = createMemorySettingsStore({
			...createJunctionSettings(root, [legacy, reborn]),
			addonLinksEnabled: links,
			activeClientId: reborn.id,
			wowPath: reborn.path
		})
		await settings.update((state) => ({
			...state,
			clients: state.clients.map((client) =>
				client.id === reborn.id ? { ...client, flavor: 'reborn' } : client
			)
		}))
		const sirus = {
			get: vi.fn(async () => ({ entries: [], fallback: false })),
			info: vi.fn(async () => ''),
			download: vi.fn(async () => undefined)
		}
		const versions = { reborn: '0.2.0', main: '1.4.1' }
		const download = vi.fn(async (_url: string) => undefined)
		const fetch = vi.fn(async (url: string) => {
			const key = url.includes('/reborn/') ? 'reborn' : 'main'
			return `## Version: ${versions[key]}\n`
		})
		const unpack = vi.fn(async (_archive: string, dir: string) => {
			const url = download.mock.calls.at(-1)?.[0]
			const version = url?.includes('/reborn-v') ? versions.reborn : versions.main
			await createAddonDir(join(dir, folder), folder, version)
		})
		const service = createAddonService(
			() => root,
			settings,
			createMemorySecretStore(),
			download,
			unpack,
			fetch,
			undefined,
			sirus
		)
		return {
			root,
			legacy,
			reborn,
			settings,
			sirus,
			service,
			versions,
			download,
			fetch,
			unpack,
			select: (client: TestWowClient) =>
				settings.update((state) => ({
					...state,
					activeClientId: client.id,
					wowPath: client.path
				}))
		}
	}

	it('keeps Sirus, custom and local 3.3.5 sources out of Reborn', async ({ onTestFinished }) => {
		const { root, settings, sirus, service, download } = await setup(true)
		onTestFinished(() => rm(root, { recursive: true, force: true }))
		const source = join(root, 'local')
		await createAddonDir(join(source, 'PrivateAddon'), 'PrivateAddon', '1')
		await settings.update((state) => ({ ...state, addonSourcePaths: [source] }))
		const custom = { name: 'Custom', githubUrl: 'https://github.com/owner/custom' }
		await writeFile(
			join(root, 'custom-addons.json'),
			JSON.stringify([createCustomAddonEntry(custom, 1)])
		)
		const result = await service.list()
		expect(result).toMatchObject({
			total: 1,
			community: 1,
			sirus: 0,
			custom: 0,
			local: 0,
			sirusFallback: false
		})
		expect(result.addons[0]).toMatchObject({
			id: addonId,
			branch: 'reborn',
			versionUrl: tocUrl
		})
		expect((await service.check()).addons).toEqual([])
		expect(await service.compatibility()).toEqual([])
		expect(await service.info({ addonId: 'sirus:auctionator' })).toBe('')
		await expect(service.install({ addonId: 'community:dbm' })).rejects.toThrow('каталоге')
		await expect(service.delete({ addonId: 'custom:custom:1' })).rejects.toThrow('каталоге')
		await expect(service.addCustom(custom)).rejects.toThrow('Reborn')
		await expect(service.importCustom(join(root, 'absent.json'))).rejects.toThrow('Reborn')
		await expect(service.exportCustom(join(root, 'export.json'))).rejects.toThrow('Reborn')
		expect(sirus.get).not.toHaveBeenCalled()
		expect(sirus.info).not.toHaveBeenCalled()
		expect(sirus.download).not.toHaveBeenCalled()
		expect(download).not.toHaveBeenCalled()
	})

	it.each([false, true])(
		'uses the exact Reborn pre-release tag with launcher prereleases set to %s',
		async (allowPrereleaseUpdates) => {
			const { root, service, settings, download, fetch, sirus } = await setup()
			onTestFinished(() => rm(root, { recursive: true, force: true }))
			await settings.save({ allowPrereleaseUpdates })
			const result = await service.install({ addonId })
			expect(result.addon.installedVersion).toBe('0.2.0')
			expect(fetch.mock.calls.map(([url]) => url)).toEqual([tocUrl])
			expect(download.mock.calls.map(([url]) => url)).toEqual([
				base + 'reborn-v0.2.0/InnK-Libs-reborn-v0.2.0.zip'
			])
			expect(sirus.get).not.toHaveBeenCalled()
		}
	)

	it('preserves both clients on a Reborn pre-release 404 and retries only Reborn next time', async ({
		onTestFinished
	}) => {
		const { root, service, settings, reborn, legacy, download, fetch, unpack, sirus } =
			await setup()
		onTestFinished(() => rm(root, { recursive: true, force: true }))
		await settings.save({ autoUpdateAddons: true, allowPrereleaseUpdates: false })
		const previous = join(reborn.addonsPath, folder)
		const other = join(legacy.addonsPath, folder)
		await createAddonDir(previous, folder, '0.1.0')
		await createAddonDir(other, folder, '1.4.1')
		download.mockRejectedValueOnce(new Error('HTTP 404 Not Found'))
		const failed = await service.updateAll()
		expect(failed.total).toBe(0)
		expect(failed.skipped).toMatchObject([{ id: addonId, error: 'HTTP 404 Not Found' }])
		const expected = base + 'reborn-v0.2.0/InnK-Libs-reborn-v0.2.0.zip'
		expect(download.mock.calls.map(([url]) => url)).toEqual([expected])
		expect(unpack).not.toHaveBeenCalled()
		await expect(readToc(previous, folder)).resolves.toContain('0.1.0')
		await expect(readToc(other, folder)).resolves.toContain('1.4.1')
		expect((await service.updateAll()).total).toBe(1)
		expect(download.mock.calls.map(([url]) => url)).toEqual([expected, expected])
		expect(fetch.mock.calls.map(([url]) => url)).toEqual([tocUrl, tocUrl])
		expect(sirus.get).not.toHaveBeenCalled()
		await expect(readToc(previous, folder)).resolves.toContain('0.2.0')
	})

	it('keeps the original client and tag when profiles change during an update', async ({
		onTestFinished
	}) => {
		const { root, service, reborn, legacy, select, download, fetch } = await setup()
		onTestFinished(() => rm(root, { recursive: true, force: true }))
		await createAddonDir(join(reborn.addonsPath, folder), folder, '0.1.0')
		await createAddonDir(join(legacy.addonsPath, folder), folder, '1.4.1')
		fetch.mockImplementationOnce(async () => {
			await select(legacy)
			return '## Version: 0.2.0\n'
		})
		expect((await service.updateAll()).total).toBe(1)
		expect(download.mock.calls.map(([url]) => url)).toEqual([
			base + 'reborn-v0.2.0/InnK-Libs-reborn-v0.2.0.zip'
		])
		await expect(readToc(join(reborn.addonsPath, folder), folder)).resolves.toContain('0.2.0')
		await expect(readToc(join(legacy.addonsPath, folder), folder)).resolves.toContain('1.4.1')
	})

	it('isolates installs, automatic updates and deletion by the selected client', async ({
		onTestFinished
	}) => {
		const { root, legacy, reborn, service, select, versions, download, fetch } = await setup()
		onTestFinished(() => rm(root, { recursive: true, force: true }))
		await createAddonDir(join(legacy.addonsPath, folder), folder, '1.4.0')
		await service.install({ addonId })
		versions.reborn = '0.2.1'
		expect((await service.updateAll()).total).toBe(1)
		expect(fetch.mock.calls.every(([url]) => url === tocUrl)).toBe(true)
		await expect(readToc(join(legacy.addonsPath, folder), folder)).resolves.toContain('1.4.0')
		await select(legacy)
		expect((await service.updateAll()).total).toBe(1)
		expect(download.mock.calls.map(([url]) => url)).toEqual([
			base + 'reborn-v0.2.0/InnK-Libs-reborn-v0.2.0.zip',
			base + 'reborn-v0.2.1/InnK-Libs-reborn-v0.2.1.zip',
			base + 'v1.4.1/InnK-Libs-v1.4.1.zip'
		])
		await expect(readToc(join(reborn.addonsPath, folder), folder)).resolves.toContain('0.2.1')
		await select(reborn)
		await service.delete({ addonId })
		expect(existsSync(join(reborn.addonsPath, folder))).toBe(false)
		await expect(readToc(join(legacy.addonsPath, folder), folder)).resolves.toContain('1.4.1')
	})

	it('separates shared stores, refuses cross-client links and leaves existing targets intact', async ({
		onTestFinished
	}) => {
		const { root, legacy, reborn, service, select, download, versions } = await setup(true)
		onTestFinished(() => rm(root, { recursive: true, force: true }))
		const legacyStore = join(root, 'store', folder)
		const rebornStore = join(root, 'store-reborn', folder)
		await createAddonDir(legacyStore, folder, '1.4.1')
		await symlink(legacyStore, join(legacy.addonsPath, folder), 'junction')
		await symlink(legacyStore, join(reborn.addonsPath, folder), 'junction')
		await expect(service.install({ addonId, clientIds: [legacy.id] })).rejects.toThrow(
			'версиям'
		)
		expect(download).not.toHaveBeenCalled()
		const installed = await service.install({ addonId })
		expect(installed.addon.clientLinks).toEqual([{ clientId: reborn.id, state: 'external' }])
		await expect(readToc(join(reborn.addonsPath, folder), folder)).resolves.toContain('1.4.1')
		await expect(
			service.setClients({ addonId, clientIds: [legacy.id], replace: true })
		).rejects.toThrow('версиям')
		await service.setClients({ addonId, clientIds: [reborn.id], replace: true })
		await expect(readToc(join(reborn.addonsPath, folder), folder)).resolves.toContain('0.2.0')
		versions.reborn = '0.2.1'
		expect((await service.updateAll()).total).toBe(1)
		await expect(readToc(rebornStore, folder)).resolves.toContain('0.2.1')
		await select(legacy)
		await expect(service.setClients({ addonId, clientIds: [reborn.id] })).rejects.toThrow(
			'версиям'
		)
		await select(reborn)
		await service.delete({ addonId })
		expect(existsSync(rebornStore)).toBe(false)
		expect(existsSync(join(reborn.addonsPath, folder))).toBe(false)
		await expect(readToc(join(legacy.addonsPath, folder), folder)).resolves.toContain('1.4.1')
	})

	it('keeps installed files when a Reborn archive has the wrong version', async ({
		onTestFinished
	}) => {
		const { root, service, reborn, unpack } = await setup()
		onTestFinished(() => rm(root, { recursive: true, force: true }))
		const installed = join(reborn.addonsPath, folder)
		await createAddonDir(installed, folder, '0.1.0')
		unpack.mockImplementationOnce(async (_archive, dir) => {
			await createAddonDir(join(dir, folder), folder, '1.4.1')
		})
		await expect(service.install({ addonId })).rejects.toThrow('архива Reborn')
		await expect(readToc(installed, folder)).resolves.toContain('0.1.0')
	})

	it('checks the full Reborn TOC even for matching versions and accepts BOM and CRLF', async ({
		onTestFinished
	}) => {
		const { root, service, reborn, fetch, unpack } = await setup()
		onTestFinished(() => rm(root, { recursive: true, force: true }))
		const toc = '## Version: 0.2.0\n## Title: Reborn\nCore.xml\n'
		fetch.mockResolvedValue(toc)
		const installed = join(reborn.addonsPath, folder)
		await createAddonDir(installed, folder, '0.1.0')
		await expect(service.install({ addonId })).rejects.toThrow('архива Reborn')
		await expect(readToc(installed, folder)).resolves.toContain('0.1.0')
		unpack.mockImplementationOnce(async (_archive, dir) => {
			await mkdir(join(dir, folder), { recursive: true })
			await writeFile(
				join(dir, folder, folder + '.toc'),
				'\uFEFF' + toc.replaceAll('\n', '\r\n')
			)
		})
		expect((await service.install({ addonId })).installedFolders).toEqual([folder])
		await expect(readToc(installed, folder)).resolves.toContain('Reborn')
	})

	it('refuses writes when the executable no longer matches the configured client', async ({
		onTestFinished
	}) => {
		const { root, service, legacy, reborn, download, select } = await setup(true)
		onTestFinished(() => rm(root, { recursive: true, force: true }))
		await rm(join(reborn.path, 'Wow-64.exe'))
		await expect(service.install({ addonId })).rejects.toThrow('версию игры')
		await expect(service.setClients({ addonId, clientIds: [reborn.id] })).rejects.toThrow(
			'версию игры'
		)
		await select(legacy)
		await writeFile(join(legacy.path, 'Wow-64-dev.exe'), '')
		await expect(service.install({ addonId, clientIds: [] })).rejects.toThrow('версию игры')
		await expect(service.setClients({ addonId, clientIds: [legacy.id] })).rejects.toThrow(
			'версию игры'
		)
		expect(download).not.toHaveBeenCalled()
		expect(existsSync(join(root, 'store-reborn'))).toBe(false)
	})

	it('keeps Reborn store junction aliases out of the legacy local catalog', async ({
		onTestFinished
	}) => {
		const { root, service, settings, legacy, select } = await setup(true)
		onTestFinished(() => rm(root, { recursive: true, force: true }))
		await service.install({ addonId })
		await select(legacy)
		const source = join(root, 'alias')
		await symlink(join(root, 'store-reborn', folder), source, 'junction')
		await settings.update((state) => ({ ...state, addonSourcePaths: [source] }))
		expect((await service.list()).local).toBe(0)
		// Give the configured store its own alias too, independently of the source junction.
		const alias = join(root, 'store-alias')
		await symlink(join(root, 'store-reborn'), alias + '-reborn', 'junction')
		await settings.update((state) => ({ ...state, addonStorePath: alias }))
		expect((await service.list()).local).toBe(0)
		await expect(
			service.setClients({ addonId: 'local:' + source.toLowerCase(), clientIds: [legacy.id] })
		).rejects.toThrow('каталоге')
		expect(existsSync(join(legacy.addonsPath, folder))).toBe(false)
	})

	it('refuses to take over an inhabited sibling directory', async ({ onTestFinished }) => {
		const { root, service, download } = await setup(true)
		onTestFinished(() => rm(root, { recursive: true, force: true }))
		const occupied = join(root, 'store-reborn', folder)
		await createAddonDir(occupied, folder, 'other')
		await expect(service.install({ addonId })).rejects.toThrow('занята')
		await expect(service.delete({ addonId })).rejects.toThrow('занята')
		expect(download).not.toHaveBeenCalled()
		await expect(readToc(occupied, folder)).resolves.toContain('other')
	})
})

interface TestWowClient {
	id: string
	path: string
	addonsPath: string
}

async function createWowClient(root: string, id: string): Promise<TestWowClient> {
	const wowPath = join(root, id)
	const addonsPath = join(wowPath, 'Interface', 'AddOns')
	await mkdir(join(wowPath, 'Data'), { recursive: true })
	await mkdir(join(wowPath, 'WTF'), { recursive: true })
	await mkdir(addonsPath, { recursive: true })
	await writeFile(join(wowPath, 'run.exe'), '')
	return { id, path: wowPath, addonsPath }
}

async function createAddonDir(dirPath: string, tocName: string, version: string): Promise<void> {
	await mkdir(dirPath, { recursive: true })
	await writeFile(join(dirPath, `${tocName}.toc`), `## Version: ${version}\n`)
}

function readToc(dirPath: string, tocName: string): Promise<string> {
	return readFile(join(dirPath, `${tocName}.toc`), 'utf8')
}

function createJunctionSettings(
	root: string,
	clients: Array<Pick<TestWowClient, 'id' | 'path'>>,
	patch: Partial<LauncherSettings> = {}
): Partial<LauncherSettings> {
	return {
		wowPath: clients[0].path,
		clients: clients.map(({ id, path }) => ({ id, name: id, path, patchListType: '' })),
		activeClientId: clients[0].id,
		addonLinksEnabled: true,
		addonStorePath: join(root, 'store'),
		...patch
	}
}

function createMemorySettingsStore(patch: Partial<LauncherSettings>): SettingsStore {
	const settings: LauncherSettings = {
		wowPath: '',
		clients: [],
		activeClientId: '',
		wtfBackupPath: '',
		closeOnLaunch: false,
		checkClientBeforeLaunch: true,
		autoUpdateAddons: false,
		allowPrereleaseUpdates: false,
		githubProxyEnabled: false,
		githubProxyUrl: '',
		addonLinksEnabled: false,
		addonStorePath: '',
		addonSourcePaths: [],
		...patch
	}

	return {
		async get() {
			return settings
		},
		async save(nextPatch) {
			Object.assign(settings, nextPatch)
			return settings
		},
		async update(mutator) {
			Object.assign(settings, mutator(settings))
			return settings
		}
	}
}

function createMemorySecretStore(): SecretStore {
	return {
		async has() {
			return false
		},
		async get() {
			return undefined
		},
		async set() {
			return undefined
		},
		async delete() {
			return undefined
		}
	}
}
