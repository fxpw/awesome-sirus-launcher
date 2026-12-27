import type { WowFlavor } from '@shared/contracts'

export function resolveAddonStorePath(basePath: string, flavor: WowFlavor): string {
	return basePath && flavor === 'reborn' ? `${basePath}-reborn` : basePath
}
