<script setup lang="ts">
import {
	Check,
	Play,
	Plus,
	RefreshCw,
	Star,
	Trash2,
	X,
	Users,
	Shield,
	Swords,
	WandSparkles,
	Leaf,
	Cross,
	Skull,
	Flame,
	PawPrint,
	Sun,
	Zap,
	UserRound
} from '@lucide/vue'
import type { AccountListResult, WowClient } from '@shared/contracts'
import BaseButton from '@renderer/components/BaseButton.vue'
import TextField from '@renderer/components/TextField.vue'
import { useLocale } from '@renderer/composables/useLocale'
import { useRoster } from '@renderer/composables/useRoster'
import { targetLabel } from '@shared/launchPlan'

const props = defineProps<{ client: WowClient; canPlay: boolean }>()
const accounts = defineModel<AccountListResult>({ required: true })
const emit = defineEmits<{ close: []; play: []; manual: [] }>()
const { t } = useLocale()
const {
	mode,
	login,
	password,
	code,
	needsCode,
	busy,
	error,
	query,
	targets,
	show,
	submit,
	setPlan,
	selected,
	toggle,
	favorite,
	remove,
	refresh,
	characters
} = useRoster(accounts, props.client.id)
const icons: Record<number, typeof Shield> = {
	1: Shield,
	2: Sun,
	3: PawPrint,
	4: Swords,
	5: Cross,
	6: Skull,
	7: Zap,
	8: WandSparkles,
	9: Flame,
	11: Leaf
}
</script>

<template>
	<div class="modal-overlay" @keydown.esc="!busy && $emit('close')">
		<section
			class="modal-shell roster"
			role="dialog"
			aria-modal="true"
			aria-labelledby="roster-title"
		>
			<div class="modal-heading">
				<div>
					<p class="eyebrow">{{ client.name }}</p>
					<h3 id="roster-title">
						{{
							t(
								mode === 'roster'
									? 'roster.title'
									: mode === 'online'
										? 'roster.signIn'
										: 'roster.local'
							)
						}}
					</h3>
				</div>
				<button
					class="icon-button"
					type="button"
					:disabled="busy"
					:aria-label="t('account.close')"
					@click="emit('close')"
				>
					<X :size="20" />
				</button>
			</div>
			<template v-if="mode === 'roster'">
				<div class="roster__toolbar">
					<BaseButton :disabled="busy || !accounts.sirusAvailable" @click="show('online')"
						><Plus :size="15" />{{ t('roster.signIn') }}</BaseButton
					>
					<BaseButton variant="secondary" :disabled="busy" @click="show('local')">{{
						t('roster.local')
					}}</BaseButton>
					<TextField
						v-if="accounts.accounts.some((a) => a.sirus)"
						v-model="query"
						:placeholder="t('roster.search')"
						:aria-label="t('roster.search')"
					/>
				</div>
				<p v-if="!accounts.sirusAvailable" class="roster__hint">
					{{ t('roster.unavailable') }}
				</p>
				<div class="roster__list">
					<p v-if="!accounts.accounts.length" class="roster__empty">
						{{ t('roster.empty') }}
					</p>
					<article v-for="a in accounts.accounts" :key="a.id" class="roster__account">
						<div class="roster__row">
							<Users :size="16" />
							<strong>{{ a.login }}</strong>
							<span class="roster__tag">{{
								a.sirus ? 'Sirus' : t('roster.legacy')
							}}</span>
							<span class="roster__space" />
							<template v-if="a.sirus?.expired">
								<span class="roster__expired">{{ t('roster.expired') }}</span>
								<BaseButton
									:disabled="busy || !accounts.sirusAvailable"
									@click="show('online', a)"
									>{{ t('roster.again') }}</BaseButton
								>
							</template>
							<template v-else>
								<BaseButton
									:variant="selected(a.id) ? 'primary' : 'ghost'"
									:disabled="busy || Boolean(a.sirus && !accounts.sirusAvailable)"
									@click="setPlan(selected(a.id) ? [] : [{ accountId: a.id }])"
								>
									<Check v-if="selected(a.id)" :size="14" />{{
										t(a.sirus ? 'roster.toList' : 'roster.choose')
									}}</BaseButton
								>
								<button
									v-if="a.sirus"
									type="button"
									class="icon-button"
									:title="t('roster.refresh')"
									:aria-label="t('roster.refresh')"
									:disabled="busy || !accounts.sirusAvailable"
									@click="refresh(a.id)"
								>
									<RefreshCw :size="15" />
								</button>
							</template>
							<button
								class="icon-button"
								type="button"
								:aria-label="t('account.deleteLabel', { login: a.login })"
								:disabled="busy"
								@click="remove(a)"
							>
								<Trash2 :size="15" />
							</button>
						</div>
						<template v-if="a.sirus">
							<p v-if="a.sirus.characters.length === 0" class="roster__empty">
								{{ t('roster.noCharacters') }}
							</p>
							<div
								v-for="c in characters(a.sirus)"
								:key="c.id"
								class="roster__character"
								:class="{ 'is-selected': selected(a.id, c.id) }"
							>
								<button
									class="icon-button"
									:disabled="busy"
									:aria-label="t('roster.favorite', { name: c.name })"
									:aria-pressed="a.sirus.favorites.includes(c.id)"
									@click="favorite(a.id, c.id)"
								>
									<Star
										:size="16"
										:fill="
											a.sirus.favorites.includes(c.id)
												? 'currentColor'
												: 'none'
										"
									/>
								</button>
								<button
									class="roster__pick"
									:disabled="busy || a.sirus.expired || !accounts.sirusAvailable"
									:aria-pressed="selected(a.id, c.id)"
									@click="toggle(a.id, c.id)"
								>
									<span class="roster__name" :data-class="c.classId"
										><component
											:is="icons[c.classId] || UserRound"
											:size="17"
										/>{{ c.name }}</span
									>
									<span>{{ c.realm }}</span>
									<span>{{ t('roster.level', { level: c.level }) }}</span>
									<Check v-if="selected(a.id, c.id)" :size="16" /><Plus
										v-else
										:size="15"
									/>
								</button>
							</div>
						</template>
					</article>
				</div>
				<p v-if="accounts.accounts.some((a) => a.sirus)" class="roster__hint">
					{{ t('roster.hint') }}
				</p>
				<div class="roster__actions">
					<BaseButton
						variant="secondary"
						:disabled="busy || !canPlay"
						@click="emit('manual')"
						><Play :size="14" />{{ t('roster.manual') }}</BaseButton
					>
					<span class="roster__selection">{{
						targets.map((target) => targetLabel(accounts, target)).join(' + ')
					}}</span>
					<BaseButton variant="accent" :disabled="busy || !canPlay" @click="emit('play')"
						><Play :size="15" />{{
							targets.length > 1 ? t('roster.two') : t('game.launch')
						}}</BaseButton
					>
				</div>
			</template>
			<form v-else class="roster__form" @submit.prevent="submit">
				<p>{{ t(mode === 'online' ? 'roster.info' : 'account.modalDescription') }}</p>
				<TextField
					v-model="login"
					:placeholder="t('account.login')"
					:aria-label="t('account.login')"
					:disabled="busy"
				/>
				<TextField
					v-model="password"
					type="password"
					:placeholder="t('account.password')"
					:aria-label="t('account.password')"
					:disabled="busy"
				/>
				<TextField
					v-if="needsCode"
					v-model="code"
					inputmode="numeric"
					maxlength="6"
					:placeholder="t('roster.code')"
					:aria-label="t('roster.code')"
					:disabled="busy"
				/>
				<div class="modal-actions">
					<BaseButton variant="secondary" :disabled="busy" @click="show('roster')">{{
						t('account.cancel')
					}}</BaseButton>
					<button
						class="button button--primary"
						type="submit"
						:disabled="
							busy ||
							!login.trim() ||
							!password ||
							(needsCode && !/^\d{6}$/.test(code))
						"
					>
						{{
							busy
								? t('roster.wait')
								: t(mode === 'online' ? 'roster.enter' : 'account.save')
						}}
					</button>
				</div>
			</form>
			<p v-if="error" class="error" role="alert">{{ error }}</p>
		</section>
	</div>
</template>
