<script setup lang="ts">
import {
	Archive,
	ExternalLink,
	Gauge,
	HandHeart,
	LayoutDashboard,
	Pickaxe,
	Puzzle,
	SearchCheck,
	Settings
} from '@lucide/vue'
import { launcherReleasesUrl, type AppInfo } from '@shared/contracts'
import { useLocale } from '@renderer/composables/useLocale'
import { computed } from 'vue'

const props = defineProps<{
	appInfo: AppInfo | null
	legacyPatches: boolean
	activeSection: string
}>()

defineEmits<{
	navigate: [section: string]
}>()

const { t } = useLocale()

const navItems = [
	{ id: 'dashboard', label: 'nav.dashboard', icon: LayoutDashboard },
	{ id: 'addons', label: 'nav.addons', icon: Puzzle },
	{ id: 'client', label: 'nav.client', icon: SearchCheck },
	{ id: 'patch', label: 'nav.patch', icon: Gauge },
	{ id: 'wtf', label: 'nav.wtf', icon: Archive },
	{ id: 'mining', label: 'nav.mining', icon: Pickaxe },
	{ id: 'settings', label: 'nav.settings', icon: Settings },
	{ id: 'thanks', label: 'nav.thanks', icon: HandHeart }
] as const
const visibleItems = computed(() =>
	navItems.filter((item) => props.legacyPatches || (item.id !== 'client' && item.id !== 'patch'))
)
</script>

<template>
	<aside class="sidebar">
		<div class="sidebar__brand">
			<span class="sidebar__logo">
				<svg viewBox="0 0 60 70" width="24" height="28" aria-hidden="true">
					<rect x="5" y="21.5" width="50" height="5" fill="#b46bff" />
					<rect x="5" y="43.5" width="50" height="5" fill="#b46bff" />
					<rect
						x="5"
						y="3"
						width="50"
						height="64"
						rx="18"
						fill="none"
						stroke="#fff"
						stroke-width="4"
					/>
				</svg>
			</span>
			<div>
				<p class="eyebrow">{{ t('app.eyebrow') }}</p>
				<h1>{{ t('app.title') }}</h1>
			</div>
		</div>
		<nav>
			<button
				v-for="item in visibleItems"
				:key="item.id"
				class="nav-item"
				:class="{ active: activeSection === item.id }"
				type="button"
				@click="$emit('navigate', item.id)"
			>
				<component :is="item.icon" :size="17" aria-hidden="true" />
				{{ t(item.label) }}
			</button>
		</nav>
		<a
			v-if="appInfo"
			class="app-release-link"
			:href="launcherReleasesUrl"
			target="_blank"
			rel="noreferrer"
			:aria-label="t('app.openReleases')"
		>
			<span class="version">
				{{ t('app.versionToken', { name: appInfo.name, version: appInfo.version }) }}
			</span>
			<ExternalLink :size="13" aria-hidden="true" />
		</a>
	</aside>
</template>
