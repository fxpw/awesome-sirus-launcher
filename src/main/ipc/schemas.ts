import { z } from 'zod'
import { profileSchema, launchPlanSchema } from '@main/accounts/accountModel'
import { launcherThemes } from '@shared/contracts'
import { isSafeAddonFolderName } from '@core/addons/addonLinks'
import { parseGitHubProxyUrl } from '@core/github/githubProxy'

export const voidInputSchema = z.undefined()
export const voidOutputSchema = z.undefined()
export const launcherThemeSchema = z.enum(launcherThemes)

export const appInfoSchema = z.object({
	name: z.string(),
	version: z.string()
})

const releaseAssetSchema = z.object({
	name: z.string(),
	downloadUrl: z.string(),
	size: z.number().optional()
})

const appReleaseSchema = z.object({
	version: z.string(),
	url: z.string(),
	notes: z.string().optional(),
	prerelease: z.boolean(),
	assets: z.array(releaseAssetSchema)
})

export const appUpdateCheckSchema = z.object({
	currentVersion: z.string(),
	latest: appReleaseSchema.optional(),
	updateAvailable: z.boolean()
})

export const appUpdateInstallResultSchema = z.object({
	installedAt: z.string(),
	version: z.string(),
	asset: releaseAssetSchema,
	downloadedPath: z.string()
})

export const githubTokenStatusSchema = z.object({
	configured: z.boolean()
})

export const githubTokenInputSchema = z.object({
	token: z.string().trim().min(1, 'GitHub token пустой')
})

export const githubConnectionCheckSchema = z.object({
	connected: z.literal(true),
	usingProxy: z.boolean(),
	checkedAt: z.string()
})

const githubProxyUrlSchema = z.string().trim().max(2048, 'Адрес прокси слишком длинный')

export const wowFlavorSchema = z.enum(['335', 'reborn'])

const wowClientSchema = z.object({
	id: z.string(),
	name: z.string(),
	path: z.string(),
	flavor: wowFlavorSchema.optional(),
	patchListType: z.string()
})

export const launcherSettingsSchema = z.object({
	wowPath: z.string(),
	clients: z.array(wowClientSchema),
	activeClientId: z.string(),
	wtfBackupPath: z.string(),
	closeOnLaunch: z.boolean(),
	checkClientBeforeLaunch: z.boolean(),
	autoUpdateAddons: z.boolean(),
	allowPrereleaseUpdates: z.boolean(),
	githubProxyEnabled: z.boolean(),
	githubProxyUrl: z.string(),
	addonLinksEnabled: z.boolean(),
	addonStorePath: z.string(),
	addonSourcePaths: z.array(z.string())
})

const rebornPathSchema = z
	.string()
	.min(1)
	.max(32767)
	.refine((path) => !path.includes('\0'))
export const rebornFolderSchema = rebornPathSchema.nullable()
export const rebornInputSchema = z
	.object({
		folder: rebornPathSchema,
		action: z.enum(['check', 'update'])
	})
	.strict()
export const rebornResultSchema = z.object({
	folder: rebornPathSchema,
	sequence: z.number().int().positive().nullable(),
	needed: z.array(z.string()),
	updated: z.array(z.string()),
	cancelled: z.boolean(),
	needsTools: z.boolean(),
	partialCheck: z.boolean().optional(),
	settings: launcherSettingsSchema.optional()
})
export const rebornProgressSchema = z.object({
	phase: z.enum(['checking', 'downloading', 'verifying', 'binaries', 'casc', 'installing']),
	file: z.string(),
	done: z.number().nonnegative(),
	total: z.number().nonnegative()
})

const clientIdSchema = z.string().trim().min(1, 'Не выбран клиент')
const clientPatchListTypeInputSchema = z
	.string()
	.trim()
	.toUpperCase()
	.regex(/^([A-Z0-9_-]{1,32})?$/, 'Некорректный тип клиента')

export const wowClientIdInputSchema = z.object({ clientId: clientIdSchema }).strict()

export const updateWowClientInputSchema = z
	.object({
		clientId: clientIdSchema,
		flavor: wowFlavorSchema.optional(),
		name: z.string().trim().max(64, 'Название клиента длиннее 64 символов').optional(),
		patchListType: clientPatchListTypeInputSchema.optional()
	})
	.strict()

export const addonSourcePathInputSchema = z
	.object({ path: z.string().trim().min(1, 'Не указана папка с аддонами') })
	.strict()

export const launcherSettingsPatchSchema = z
	.object({
		wowPath: z.string().optional(),
		wtfBackupPath: z.string().optional(),
		closeOnLaunch: z.boolean().optional(),
		checkClientBeforeLaunch: z.boolean().optional(),
		autoUpdateAddons: z.boolean().optional(),
		allowPrereleaseUpdates: z.boolean().optional(),
		githubProxyEnabled: z.boolean().optional(),
		githubProxyUrl: githubProxyUrlSchema.optional(),
		addonLinksEnabled: z.boolean().optional(),
		addonStorePath: z.string().optional()
	})
	.strict()
	.superRefine((value, context) => {
		if (value.githubProxyEnabled === true && !value.githubProxyUrl) {
			context.addIssue({
				code: 'custom',
				path: ['githubProxyUrl'],
				message: 'Укажи адрес прокси, например http://127.0.0.1:7890'
			})
			return
		}
		if (value.githubProxyEnabled === false || !value.githubProxyUrl) return
		try {
			parseGitHubProxyUrl(value.githubProxyUrl)
		} catch (error) {
			context.addIssue({
				code: 'custom',
				path: ['githubProxyUrl'],
				message: error instanceof Error ? error.message : 'Некорректный адрес прокси'
			})
		}
	})

export const wowPathInputSchema = z.string()

export const wowPathValidationSchema = z.object({
	wowPath: z.string(),
	valid: z.boolean(),
	executablePath: z.string(),
	dataPath: z.string(),
	localeDataPath: z.string(),
	interfacePath: z.string(),
	addonsPath: z.string(),
	wtfPath: z.string(),
	configWtfPath: z.string(),
	missing: z.array(z.string())
})

export const accountConfigInputSchema = z.object({
	configText: z.string(),
	login: z.string(),
	password: z.string()
})

export const accountConfigPreviewSchema = z.object({
	changed: z.boolean(),
	text: z.string(),
	touchedKeys: z.array(z.string())
})

export const accountListResultSchema = z.object({
	accounts: z.array(profileSchema),
	selectedAccountId: z.string().optional(),
	plans: z.array(launchPlanSchema).optional(),
	sirusAvailable: z.boolean().optional()
})
export const signInResultSchema = z.union([
	z.object({ kind: z.enum(['code', 'invalidCode']) }),
	z.object({ kind: z.literal('signedIn'), list: accountListResultSchema })
])
export const signInInputSchema = z
	.object({
		login: z.string().trim().min(1).max(255),
		password: z.string().min(1).max(512),
		code: z
			.string()
			.trim()
			.regex(/^\d{6}$/)
			.optional(),
		accountId: z.string().min(1).optional()
	})
	.strict()
export const gameLaunchInputSchema = z
	.object({ manual: z.boolean(), clientId: z.string().min(1) })
	.strict()
	.optional()

export const addAccountInputSchema = z
	.object({
		clientId: z.string().min(1).max(128).optional(),
		login: z.string().trim().min(1, 'Логин аккаунта пустой'),
		password: z.string().min(1, 'Пароль аккаунта пустой')
	})
	.strict()

export const selectAccountInputSchema = z
	.object({
		accountId: z.string().min(1)
	})
	.strict()

export const deleteAccountInputSchema = z
	.object({
		accountId: z.string().min(1)
	})
	.strict()

const wtfBackupSummarySchema = z.object({
	id: z.string(),
	fileName: z.string(),
	archivePath: z.string(),
	size: z.number(),
	createdAt: z.string()
})

export const wtfBackupListSchema = z.array(wtfBackupSummarySchema)

export const createWtfBackupResultSchema = z.object({
	backup: wtfBackupSummarySchema
})

export const wtfBackupActionInputSchema = z.object({
	id: z.string().min(1)
})

export const restoreWtfBackupResultSchema = z.object({
	restored: wtfBackupSummarySchema,
	safetyBackup: wtfBackupSummarySchema
})

export const deleteWtfBackupResultSchema = z.object({
	deletedId: z.string()
})

export const fpsPatchStatusSchema = z.object({
	installed: z.boolean(),
	patchPath: z.string(),
	size: z.number().optional(),
	updatedAt: z.string().optional(),
	freshness: z.enum(['missing', 'latest', 'outdated', 'unknown']),
	localHash: z.string().optional(),
	remoteBuild: z.number().optional(),
	remoteHash: z.string().optional(),
	remoteSize: z.number().optional(),
	remoteUpdatedAt: z.string().optional(),
	remoteSourceUrl: z.string().optional(),
	checkError: z.string().optional(),
	sourceUrls: z.array(z.string())
})

export const fpsPatchInstallResultSchema = z.object({
	status: fpsPatchStatusSchema,
	sourceUrl: z.string()
})

export const fpsPatchDeleteResultSchema = z.object({
	status: fpsPatchStatusSchema,
	deleted: z.boolean()
})

export const gameLaunchResultSchema = z.object({
	launchedAt: z.string(),
	executablePath: z.string()
})

const clientPatchFileStatusSchema = z.enum(['ok', 'missing', 'outdated', 'obsolete'])

const clientPatchCheckFileSchema = z.object({
	fileName: z.string(),
	relativePath: z.string(),
	targetPath: z.string(),
	expectedMd5: z.string(),
	actualMd5: z.string().optional(),
	expectedSize: z.number(),
	actualSize: z.number().optional(),
	downloadUrl: z.string(),
	status: clientPatchFileStatusSchema
})

const clientPatchManifestFileSchema = z.object({
	fileName: z.string(),
	relativePath: z.string(),
	targetPath: z.string(),
	expectedMd5: z.string(),
	expectedSize: z.number(),
	downloadUrl: z.string(),
	updatedAt: z.string().optional()
})

export const clientPatchManifestResultSchema = z.object({
	loadedAt: z.string(),
	sourceUrl: z.string(),
	availableSourceUrls: z.array(z.string()),
	patchListType: z.string(),
	total: z.number(),
	files: z.array(clientPatchManifestFileSchema)
})

export const clientCheckResultSchema = z.object({
	checkedAt: z.string(),
	sourceUrl: z.string(),
	availableSourceUrls: z.array(z.string()),
	patchListType: z.string(),
	total: z.number(),
	ok: z.number(),
	missing: z.number(),
	outdated: z.number(),
	obsolete: z.number(),
	files: z.array(clientPatchCheckFileSchema)
})

export const clientPatchTypesResultSchema = z.object({
	loadedAt: z.string(),
	sourceUrl: z.string().optional(),
	types: z.array(
		z.object({
			type: z.string(),
			name: z.string(),
			releaseAt: z.string().optional()
		})
	)
})

export const clientPatchFileInputSchema = z
	.object({
		fileName: z.string().min(1),
		relativePath: z.string(),
		sourceUrl: z.string().optional()
	})
	.strict()

export const clientPatchSourceInputSchema = z
	.object({
		sourceUrl: z.string().optional()
	})
	.strict()
	.optional()

const updateFileSchema = clientPatchFileInputSchema.omit({ sourceUrl: true })
const count = z.number().int().nonnegative()
export const clientUpdateProgressSchema = z.discriminatedUnion('phase', [
	z.object({ phase: z.enum(['manifest', 'cancelled']) }),
	z.object({
		phase: z.enum(['scanning', 'cleaning', 'finalizing']),
		current: count,
		total: count,
		fileName: z.string()
	}),
	z.object({ phase: z.literal('queue'), files: z.array(updateFileSchema), totalBytes: count }),
	z.object({
		phase: z.enum(['downloading', 'verifying', 'installing']),
		file: updateFileSchema,
		current: count,
		total: count,
		fileBytes: count,
		fileSize: count,
		downloadedBytes: count,
		totalBytes: count,
		bytesPerSecond: count
	}),
	z.object({ phase: z.literal('installed'), file: clientPatchCheckFileSchema }),
	z.object({ phase: z.literal('deleted'), file: updateFileSchema })
])

export const clientPatchDownloadResultSchema = z.object({
	check: clientCheckResultSchema,
	downloadedAt: z.string(),
	file: clientPatchCheckFileSchema
})

export const clientPatchDownloadAllResultSchema = z.object({
	check: clientCheckResultSchema,
	downloadedAt: z.string(),
	total: z.number(),
	files: z.array(clientPatchCheckFileSchema),
	deletedFiles: z.array(z.string())
})

const addonCatalogSourceSchema = z.enum(['community', 'sirus', 'custom', 'local'])
const addonStatusSchema = z.enum([
	'not-installed',
	'installed',
	'outdated',
	'manual-git',
	'linked',
	'unknown'
])
const addonClientLinkSchema = z.object({
	clientId: z.string(),
	state: z.enum(['linked', 'partial', 'missing', 'copy', 'external', 'broken', 'unavailable'])
})

export const addonInfoSchema = z.string()
const compatibilityWarningSchema = z.object({
	name: z.string(),
	version: z.string().optional(),
	revision: z.string().optional(),
	latestRevision: z.string()
})
export const addonCompatibilitySchema = z.array(compatibilityWarningSchema)

export const addonCatalogEntrySchema = z.object({
	sirus: z
		.object({
			version: z.string(),
			downloads: z.number().optional(),
			updatedAt: z.string().optional()
		})
		.optional(),
	patchListType: z.string().optional(),
	id: z.string(),
	source: addonCatalogSourceSchema,
	name: z.string(),
	versionUrl: z.string().optional(),
	archiveUrl: z.string().optional(),
	versionFolder: z.string().optional(),
	versionFile: z.string().optional(),
	branch: z.string(),
	folders: z.array(z.string()),
	description: z.string().optional(),
	githubUrl: z.string().optional(),
	repo: z.string().optional(),
	forumUrl: z.string().optional(),
	bugReportUrl: z.string().optional(),
	author: z.string().optional(),
	category: z.string().optional(),
	localPath: z.string().optional(),
	requires: z.array(z.string()).optional()
})

const addonSummarySchema = addonCatalogEntrySchema.extend({
	switchSource: z.boolean().optional(),
	installedSirusRevision: z.string().optional(),
	compatibility: compatibilityWarningSchema.optional(),
	status: addonStatusSchema,
	installedVersion: z.string().optional(),
	remoteVersion: z.string().optional(),
	installedFolders: z.array(z.string()),
	missingFolders: z.array(z.string()),
	gitFolders: z.array(z.string()),
	linkedFolders: z.array(z.string()),
	clientLinks: z.array(addonClientLinkSchema),
	error: z.string().optional()
})

export const addonsListResultSchema = z.object({
	sirusFallback: z.boolean().optional(),
	loadedAt: z.string(),
	total: z.number(),
	community: z.number(),
	sirus: z.number(),
	custom: z.number(),
	local: z.number(),
	addons: z.array(addonSummarySchema)
})

export const addonActionInputSchema = z
	.object({
		addonId: z.string().min(1)
	})
	.strict()

export const addonInstallInputSchema = z
	.object({
		replaceSource: z.boolean().optional(),
		addonId: z.string().min(1),
		clientIds: z.array(z.string().min(1)).optional()
	})
	.strict()

export const addonInstallResultSchema = z.object({
	installedAt: z.string(),
	addon: addonSummarySchema,
	installedFolders: z.array(z.string()),
	skippedGitFolders: z.array(z.string()),
	linkedClientIds: z.array(z.string())
})

export const addonSetClientsInputSchema = z
	.object({
		addonId: z.string().min(1),
		clientIds: z.array(z.string().min(1)),
		replace: z.boolean().optional()
	})
	.strict()

export const addonSetClientsResultSchema = z.object({
	updatedAt: z.string(),
	addon: addonSummarySchema,
	linkedClientIds: z.array(z.string()),
	unlinkedClientIds: z.array(z.string()),
	skipped: z.array(z.object({ clientId: z.string(), reason: z.string() }))
})

export const addonDeleteResultSchema = z.object({
	deletedAt: z.string(),
	addon: addonSummarySchema,
	deletedFolders: z.array(z.string())
})

export const addonsUpdateAllResultSchema = z.object({
	updatedAt: z.string(),
	total: z.number(),
	installed: z.array(addonInstallResultSchema),
	skipped: z.array(addonSummarySchema)
})

export const customAddonsTransferResultSchema = z
	.object({
		filePath: z.string(),
		total: z.number(),
		addons: z.array(addonCatalogEntrySchema)
	})
	.optional()

const miningStatusSchema = z.enum(['not-configured', 'stopped', 'running', 'failed'])

const miningConfigSchema = z.object({
	consentAccepted: z.boolean(),
	minerPath: z.string(),
	arguments: z.string(),
	poolUrl: z.string(),
	walletAddress: z.string(),
	workerName: z.string(),
	coinSymbol: z.string()
})

export const miningConfigInputSchema = z
	.object({
		consentAccepted: z.boolean().optional(),
		arguments: z.string().optional(),
		poolUrl: z.string().optional(),
		walletAddress: z.string().optional(),
		workerName: z.string().optional(),
		coinSymbol: z.string().optional()
	})
	.strict()

export const minerPathInputSchema = z.string()

export const miningStateSchema = z.object({
	status: miningStatusSchema,
	config: miningConfigSchema,
	commandPreview: z.string(),
	startedAt: z.string().optional(),
	stoppedAt: z.string().optional(),
	hashrate: z.string(),
	acceptedSharesTotal: z.number(),
	acceptedSharesSession: z.number(),
	lastOutput: z.string(),
	error: z.string().optional()
})

export const addCustomAddonInputSchema = z
	.object({
		name: z.string().trim().min(1, 'Название аддона пустое'),
		githubUrl: z.string().trim().url('Нужна ссылка на GitHub репозиторий'),
		branch: z.string().trim().optional(),
		folders: z
			.array(
				z
					.string()
					.trim()
					.min(1)
					.refine(isSafeAddonFolderName, 'Некорректное имя папки аддона')
			)
			.optional(),
		versionUrl: z.string().trim().url().optional(),
		versionFolder: z.string().trim().min(1).optional(),
		versionFile: z.string().trim().min(1).optional(),
		description: z.string().trim().optional()
	})
	.strict()
