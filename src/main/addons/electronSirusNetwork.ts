import { net, session, type Session } from 'electron'
import { Readable } from 'node:stream'
import type { GitHubNetworkService } from '@main/github/githubNetworkService'
import { createSirusDownloader, type ArchiveReply } from './sirusDownload'

export function createSirusNetwork(network: GitHubNetworkService<Session>) {
	const sirusSession = () => session.fromPartition('sirus-addons', { cache: false })

	function withDownloader(
		run: (service: ReturnType<typeof createSirusDownloader>) => Promise<void>
	) {
		return network.withSession((github, usingProxy) => {
			const downloader = createSirusDownloader((url, method, signal) => {
				const target = url.hostname === 'sirus.su' ? sirusSession() : github
				return requestArchive(target, url, method, signal)
			}, usingProxy)
			return run(downloader)
		})
	}

	return {
		async getJson(url: string): Promise<unknown> {
			const response = await sirusSession().fetch(url, {
				signal: AbortSignal.timeout(6000),
				credentials: 'omit',
				redirect: 'error'
			})
			if (!response.ok) throw new Error('Sirus HTTP ' + response.status)
			return response.json()
		},
		download: (url: string, path: string) =>
			withDownloader((service) => service.download(url, path)),
		async testConnection() {
			const result = await network.testConnection()
			await withDownloader((service) => service.testConnection())
			return result
		}
	}
}

function requestArchive(
	session: Session,
	url: URL,
	method: 'GET' | 'HEAD',
	signal: AbortSignal
): Promise<ArchiveReply> {
	return new Promise((resolve, reject) => {
		signal.throwIfAborted()
		const request = net.request({
			session,
			url: url.href,
			method,
			redirect: 'manual',
			credentials: 'omit'
		})
		const cancel = () => {
			request.abort()
			reject(signal.reason)
		}
		signal.addEventListener('abort', cancel, { once: true })
		request.once('close', () => signal.removeEventListener('abort', cancel))
		request.on('error', reject)
		request.once('redirect', (status, _method, location) => {
			resolve({ status, location })
		})
		request.once('response', (response) => {
			if (!(response instanceof Readable)) {
				request.abort()
				reject(new Error('Invalid response stream'))
				return
			}
			const body: Readable = response
			request.on('error', (error) => body.destroy(error))
			response.once('aborted', () => body.destroy(new Error('ERR_CONNECTION_CLOSED')))
			resolve({
				status: response.statusCode,
				contentType: String(response.headers['content-type'] ?? ''),
				body
			})
		})
		request.end()
	})
}
