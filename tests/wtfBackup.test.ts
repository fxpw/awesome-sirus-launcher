import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, normalize, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
	createWtfBackupFileName,
	createWtfBackupPlan,
	createWtfRestorePlan,
	resolveWtfBackupsDir
} from '../src/core/backup/wtfBackup'
import { normalizeLauncherSettings, selectWowClient } from '../src/core/settings/launcherSettings'
import { createWtfBackupService } from '../src/main/backup/wtfBackupService'

describe('wtf backup core', () => {
	it('creates stable backup file name', () => {
		expect(createWtfBackupFileName(new Date('2026-06-14T10:20:30.000Z'))).toBe(
			'wtf-backup-2026-06-14-10-20-30.zip'
		)
	})

	it('creates backup plan from wow path and backups dir', () => {
		const plan = createWtfBackupPlan(
			'F:/games/sirus/World of Warcraft Sirus',
			'C:/Users/fxpw/AppData/Roaming/launcher/backups/wtf',
			new Date('2026-06-14T10:20:30.000Z')
		)

		expect(plan.sourceDir).toMatch(/World of Warcraft Sirus[\\/]WTF$/)
		expect(plan.archivePath).toMatch(/wtf-backup-2026-06-14-10-20-30\.zip$/)
		expect(plan.createdAt).toBe('2026-06-14T10:20:30.000Z')
	})

	it('creates restore plan with safety backup', () => {
		const plan = createWtfRestorePlan(
			'F:/games/sirus/World of Warcraft Sirus',
			'C:/launcher/backups/wtf',
			'C:/launcher/backups/wtf/wtf-backup-2026-06-14-10-20-30.zip',
			new Date('2026-06-15T10:20:30.000Z')
		)

		expect(plan.targetDir).toMatch(/World of Warcraft Sirus[\\/]WTF$/)
		expect(plan.archivePath).toMatch(/wtf-backup-2026-06-14-10-20-30\.zip$/)
		expect(plan.safetyBackupPlan.fileName).toBe('wtf-backup-2026-06-15-10-20-30.zip')
	})

	it('resolves default backups dir next to wow path', () => {
		expect(resolveWtfBackupsDir('F:/games/sirus/World of Warcraft Sirus')).toMatch(
			/World of Warcraft Sirus[\\/]wtf_backup$/
		)
	})

	it('prefers custom backups dir when provided', () => {
		expect(resolveWtfBackupsDir('F:/games/sirus', 'D:/backups/wtf')).toMatch(
			/D:[\\/]backups[\\/]wtf$/
		)
	})

	it('keeps backups of every client apart inside a custom backups dir', () => {
		const customDir = normalize(resolve('D:/backups/wtf'))

		expect(resolveWtfBackupsDir('F:/games/sirus', 'D:/backups/wtf', 'main')).toBe(customDir)
		expect(resolveWtfBackupsDir('F:/games/test', 'D:/backups/wtf', 'test-a1b2c3')).toBe(
			join(customDir, 'test-a1b2c3')
		)
		expect(resolveWtfBackupsDir('F:/games/test', '', 'test-a1b2c3')).toBe(
			join(normalize(resolve('F:/games/test')), 'wtf_backup')
		)
	})
})

describe('wtf backup service', () => {
	it('creates and lists backups in the folder of the active client', async () => {
		const root = await mkdtemp(join(tmpdir(), 'sirus-wtf-clients-'))
		const mainPath = join(root, 'main')
		const testPath = join(root, 'test')
		const customDir = join(root, 'backups')
		for (const clientPath of [mainPath, testPath]) {
			await mkdir(join(clientPath, 'WTF'), { recursive: true })
			await writeFile(join(clientPath, 'WTF', 'Config.wtf'), 'SET locale "ruRU"')
		}
		let settings = normalizeLauncherSettings({
			activeClientId: 'test-a1b2c3',
			wtfBackupPath: customDir,
			clients: [
				{ id: 'main', path: mainPath },
				{ id: 'test-a1b2c3', path: testPath }
			]
		})
		const service = createWtfBackupService({
			get: async () => settings,
			save: async () => settings,
			update: async () => settings
		})

		const created = await service.create()

		expect(dirname(created.backup.archivePath)).toBe(join(customDir, 'test-a1b2c3'))
		await expect(service.list()).resolves.toHaveLength(1)
		settings = selectWowClient(settings, 'main')
		await expect(service.getBackupsDir()).resolves.toBe(customDir)
		await expect(service.list()).resolves.toEqual([])
	})
})
