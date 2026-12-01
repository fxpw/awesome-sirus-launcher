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

defineProps<{
	appInfo: AppInfo | null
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
</script>

<template>
	<aside class="sidebar">
		<div class="sidebar__brand">
			<p class="eyebrow">{{ t('app.eyebrow') }}</p>
			<h1>{{ t('app.title') }}</h1>
		</div>
		<nav>
			<button
				v-for="item in navItems"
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
