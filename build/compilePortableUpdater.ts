import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'

export function compilePortableUpdater(outputDirectory: string): string {
	return compileWindowsExecutable(
		resolve('src/main/updater/PortableUpdater.cs'),
		join(outputDirectory, 'PortableUpdater.exe')
	)
}

export function compileWindowsExecutable(source: string, output: string): string {
	const compiler = join(
		process.env.SystemRoot ?? 'C:\\Windows',
		'Microsoft.NET',
		'Framework',
		'v4.0.30319',
		'csc.exe'
	)
	execFileSync(
		compiler,
		['/nologo', '/target:winexe', '/optimize+', '/platform:anycpu', '/out:' + output, source],
		{ windowsHide: true }
	)
	return output
}
