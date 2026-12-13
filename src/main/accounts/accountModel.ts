import { z } from 'zod'
const id = z.string().min(1).max(128)
const characterId = z.string().regex(/^\d+:\d+$/)
export const nameSchema = z
	.string()
	.trim()
	.min(1)
	.max(48)
	.regex(/^[\p{L}][\p{L}'-]*$/u)
export const gameAccountSchema = z
	.string()
	.trim()
	.regex(/^[a-zA-Z0-9._-]{1,64}$/)
export const launchPlanSchema = z
	.object({
		clientId: id,
		targets: z
			.array(z.object({ accountId: id, characterId: characterId.optional() }).strict())
			.max(2)
	})
	.strict()
export const favoriteSchema = z.object({ accountId: id, characterId }).strict()
export const profileSchema = z.object({
	id,
	login: z.string(),
	sirus: z
		.object({
			characters: z.array(
				z.object({
					id: characterId,
					name: nameSchema,
					realmId: z.number().int().min(1).max(255),
					realm: z.string(),
					classId: z.number().int(),
					level: z.number().int()
				})
			),
			favorites: z.array(characterId),
			expired: z.boolean()
		})
		.optional()
})
