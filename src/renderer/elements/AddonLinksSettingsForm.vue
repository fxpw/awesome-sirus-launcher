<script setup lang="ts">
import { computed, ref } from 'vue'
import { FolderOpen, Plus, X } from '@lucide/vue'
import type { LauncherSettings } from '@shared/contracts'
import { launcherApi } from '@renderer/api/launcherApi'
import BaseButton from '@renderer/components/BaseButton.vue'
import BasePanel from '@renderer/components/BasePanel.vue'
import TextField from '@renderer/components/TextField.vue'
import ToggleField from '@renderer/components/ToggleField.vue'
import { useLocale } from '@renderer/composables/useLocale'
import { getUserErrorMessage } from '@renderer/shared/errors'
import { getActiveClient } from '@renderer/shared/clients'
import { resolveAddonStorePath } from '@shared/addons/storePath'

const props = defineProps<{
	settings: LauncherSettings
}>()

const emit = defineEmits<{
	update: [settings: LauncherSettings]
}>()

const { t } = useLocale()
const reborn = computed(() => getActiveClient(props.settings)?.flavor === 'reborn')
const busy = ref(false)
const error = ref('')

async function run(action: () => Promise<LauncherSettings>): Promise<void> {
	if (busy.value) return
	busy.value = true
	error.value = ''
	try {
		emit('update', await action())
	} catch (err) {
		error.value = getUserErrorMessage(err, t('addonLinks.error'))
	} finally {
		busy.value = false
	}
}

function toggleLinks(): Promise<void> {
	return run(async () => {
		if (props.settings.addonLinksEnabled) {
			return launcherApi.settings.save({ addonLinksEnabled: false })
		}
		const current = props.settings.addonStorePath
			? props.settings
			: await launcherApi.settings.selectAddonStorePath()
		if (!current.addonStorePath) return current
		return launcherApi.settings.save({ addonLinksEnabled: true })
	})
}

async function removeSourcePath(path: string): Promise<void> {
	if (!confirm(t('addonLinks.sources.removeConfirm', { path }))) return
	await run(() => launcherApi.settings.removeAddonSourcePath({ path }))
}
</script>

<template>
	<BasePanel>
		<div>
			<h3>{{ t('addonLinks.title') }}</h3>
			<p>{{ t('addonLinks.description') }}</p>
		</div>

		<ToggleField
			:checked="settings.addonLinksEnabled"
			:label="t('addonLinks.enable')"
			@toggle="toggleLinks"
		/>

		<template v-if="settings.addonLinksEnabled">
			<p class="path-hint">{{ t('addonLinks.disableHint') }}</p>

			<div class="field-label">
				<span>{{ t('addonLinks.storePath') }}</span>
				<div class="path-row addon-links-store-row">
					<TextField
						:model-value="settings.addonStorePath"
						:placeholder="t('addonLinks.storePlaceholder')"
						:aria-label="t('addonLinks.storePath')"
						readonly
					/>
					<BaseButton
						variant="secondary"
						:disabled="busy"
						@click="run(() => launcherApi.settings.selectAddonStorePath())"
					>
						<FolderOpen :size="15" />
						{{ t('addonLinks.selectStore') }}
					</BaseButton>
				</div>
			</div>

			<p v-if="reborn" class="path-hint">
				{{
					t('addonLinks.reborn', {
						path: resolveAddonStorePath(settings.addonStorePath, 'reborn')
					})
				}}
			</p>
			<div v-else class="addon-sources">
				<div class="panel-heading">
					<div>
						<h4>{{ t('addonLinks.sources.title') }}</h4>
						<p>{{ t('addonLinks.sources.description') }}</p>
					</div>
					<BaseButton
						variant="secondary"
						:disabled="busy"
						@click="run(() => launcherApi.settings.addAddonSourcePath())"
					>
						<Plus :size="15" />
						{{ t('addonLinks.sources.add') }}
					</BaseButton>
				</div>

				<p v-if="settings.addonSourcePaths.length === 0" class="path-hint">
					{{ t('addonLinks.sources.empty') }}
				</p>
				<ul v-else class="backup-list">
					<li v-for="path in settings.addonSourcePaths" :key="path" class="backup-row">
						<span class="path-text">{{ path }}</span>
						<BaseButton
							class="addon-delete-button"
							variant="secondary"
							:title="t('addonLinks.sources.remove')"
							:aria-label="t('addonLinks.sources.remove')"
							:disabled="busy"
							@click="removeSourcePath(path)"
						>
							<X :size="16" />
						</BaseButton>
					</li>
				</ul>
			</div>
		</template>

		<p v-if="error" class="error" role="alert">{{ error }}</p>
	</BasePanel>
</template>
