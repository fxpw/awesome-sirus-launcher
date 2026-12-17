import { open } from 'node:fs/promises'

export async function hasZipSignature(filePath: string): Promise<boolean> {
	const handle = await open(filePath, 'r')
	try {
		const signature = Buffer.alloc(4)
		const { bytesRead } = await handle.read(signature, 0, signature.length, 0)
		if (bytesRead !== signature.length) return false
		return (
			signature.equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])) ||
			signature.equals(Buffer.from([0x50, 0x4b, 0x05, 0x06])) ||
			signature.equals(Buffer.from([0x50, 0x4b, 0x07, 0x08]))
		)
	} finally {
		await handle.close()
	}
}
