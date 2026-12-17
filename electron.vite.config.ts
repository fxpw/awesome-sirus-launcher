import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import vue from '@vitejs/plugin-vue'
import { compilePortableUpdater } from './build/compilePortableUpdater'

export default defineConfig({
	main: {
		plugins: [
			{
				name: 'portable-updater',
				writeBundle(options) {
					if (process.platform !== 'win32') return
					if (!options.dir) throw new Error('Не найдена папка сборки Windows')
					compilePortableUpdater(options.dir)
				}
			}
		],
		define: {
			'process.env.ASL_SIRUS_PUBLIC_CLIENT_ID': JSON.stringify(
				process.env.ASL_SIRUS_PUBLIC_CLIENT_ID?.trim() ?? ''
			)
		},
		resolve: {
			alias: {
				'@core': resolve('src/core'),
				'@shared': resolve('src/shared'),
				'@main': resolve('src/main')
			}
		}
	},
	preload: {
		resolve: {
			alias: {
				'@shared': resolve('src/shared')
			}
		}
	},
	renderer: {
		resolve: {
			alias: {
				'@renderer': resolve('src/renderer'),
				'@shared': resolve('src/shared')
			}
		},
		plugins: [vue()]
	}
})
