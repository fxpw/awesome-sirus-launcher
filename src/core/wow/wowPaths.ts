import { join, normalize, resolve } from 'node:path'
import { statSync } from 'node:fs'
import type { WowFlavor, WowPathValidation } from '@shared/contracts'

function isFile(path: string): boolean {
	return statSync(path, { throwIfNoEntry: false })?.isFile() === true
}

function rebornExecutable(wowPath: string): string | undefined {
	return ['Reborn.exe', 'Wow-64.exe', 'Wow-64-dev.exe']
		.map((name) => join(wowPath, name))
		.find(isFile)
}

export function assertLegacyPatchTarget(wowPath: string, flavor?: WowFlavor): void {
	if (flavor === 'reborn' || rebornExecutable(wowPath) || isFile(join(wowPath, 'active.json'))) {
		throw new Error('Проверка файлов и патчи 3.3.5 недоступны для Reborn.')
	}
}

export function getWowPaths(wowPath: string): Omit<WowPathValidation, 'valid' | 'missing'> {
	const root = normalize(resolve(wowPath))
	const interfacePath = join(root, 'Interface')
	const wtfPath = join(root, 'WTF')

	return {
		wowPath: root,
		executablePath: join(root, 'run.exe'),
		dataPath: join(root, 'Data'),
		localeDataPath: join(root, 'Data', 'ruRU'),
		interfacePath,
		addonsPath: join(interfacePath, 'AddOns'),
		wtfPath,
		configWtfPath: join(wtfPath, 'Config.wtf')
	}
}

export function validateWowPath(wowPath: string, flavor: WowFlavor = '335'): WowPathValidation {
	const paths = getWowPaths(wowPath)
	const reborn = rebornExecutable(paths.wowPath)
	const missing: string[] = []
	if (flavor === 'reborn') {
		paths.executablePath = reborn ?? join(paths.wowPath, 'Reborn.exe')
		if (!reborn) missing.push('Reborn.exe, Wow-64.exe или Wow-64-dev.exe')
	} else if (reborn || !isFile(paths.executablePath)) {
		missing.push(reborn ? 'клиент 3.3.5 (выберите Reborn)' : 'run.exe')
	}
	const required = [
		['Data', paths.dataPath],
		['Interface', paths.interfacePath],
		['WTF', paths.wtfPath]
	] as const
	for (const [label, path] of required) {
		if (!statSync(path, { throwIfNoEntry: false })?.isDirectory()) missing.push(label)
	}

	return {
		...paths,
		valid: missing.length === 0,
		missing
	}
}
