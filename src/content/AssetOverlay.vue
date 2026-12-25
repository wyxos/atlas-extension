<script setup>
import { computed, nextTick, ref, shallowRef, watch } from "vue";
import AssetBadge from "./AssetBadge.vue";
import AssetSheet from "./AssetSheet.vue";
import ReactionUpdateDialog from "./ReactionUpdateDialog.vue";
import ReferrerAssetBadge from "./ReferrerAssetBadge.vue";
import ReferrerOpenDialog from "./ReferrerOpenDialog.vue";
import WidgetSettingsDialog from "./WidgetSettingsDialog.vue";

const props = defineProps({
  collectionActive: { type: Boolean, default: false },
  cancelInspection: { type: Function, default: null },
  errorMessage: { type: String, default: null },
  flipCloseHeld: { type: Boolean, default: false },
  inspectReaction: { type: Function, default: null },
  badges: {
    type: Array,
    required: true,
  },
  confirmRequest: {
    type: Object,
    required: false,
    default: null,
  },
  portalTarget: {
    type: null,
    required: false,
  },
  reactionRequest: {
    type: Object,
    required: false,
    default: null,
  },
});

const emit = defineEmits(["dismiss-badge", "dismiss-error", "batch-toggle", "cancel-download", "close-mode-change", "confirm", "delete", "open-file", "placement-change", "placement-reset", "rate", "react", "reaction-confirm", "video-download-change"]);
const settingsAsset = shallowRef(null);
const settingsOpen = ref(false);
const settingsTrigger = shallowRef(null);
const settingsBadge = computed(() => props.badges.find(badge => (
  badge.id === settingsAsset.value?.id && badge.source === settingsAsset.value?.source
)) ?? null);
watch(settingsBadge, badge => {
  if (!badge) settingsOpen.value = false;
});
function openSettings(badge, trigger) {
  settingsAsset.value = { id: badge.id, source: badge.source };
  settingsTrigger.value = trigger;
  settingsOpen.value = true;
}
async function dismissSettingsBadge() {
  const badge = settingsBadge.value;
  if (!badge) return;
  settingsOpen.value = false;
  await nextTick();
  // Let the dialog finish restoring focus before moving it to the media.
  await nextTick();
  emit('dismiss-badge', badge.id);
}
</script>

<template>
  <Teleport :to="portalTarget" :disabled="!portalTarget">
    <div v-if="errorMessage" class="atlas-operation-error" role="alert">
      <span>{{ errorMessage }}</span>
      <button type="button" aria-label="Dismiss error" @click="$emit('dismiss-error')">
        Dismiss
      </button>
    </div>
  </Teleport>
  <template
    v-for="badge in badges"
    :key="badge.id"
  >
    <Teleport
      v-if="badge.portalTarget"
      :to="badge.portalTarget"
    >
      <ReferrerAssetBadge
        v-if="badge.variant === 'referrer'"
        :badge="badge"
        @dismiss="emit('dismiss-badge', badge.id)"
      />
      <AssetBadge
        v-else
        :badge="badge"
        :flip-close-held="flipCloseHeld"
        @cancel-download="$emit('cancel-download', { id: badge.id })"
        @placement-change="$emit('placement-change', { id: badge.id, ...$event })"
        @rate="$emit('rate', { id: badge.id, contentRating: $event })"
        @react="(type, options) => $emit('react', { id: badge.id, type, ...options })"
        @settings="openSettings(badge, $event)"
      />
    </Teleport>
    <template v-else>
      <ReferrerAssetBadge
        v-if="badge.variant === 'referrer'"
        :badge="badge"
        @dismiss="emit('dismiss-badge', badge.id)"
      />
      <AssetBadge
        v-else
        :badge="badge"
        :flip-close-held="flipCloseHeld"
        @cancel-download="$emit('cancel-download', { id: badge.id })"
        @placement-change="$emit('placement-change', { id: badge.id, ...$event })"
        @rate="$emit('rate', { id: badge.id, contentRating: $event })"
        @react="(type, options) => $emit('react', { id: badge.id, type, ...options })"
        @settings="openSettings(badge, $event)"
      />
    </template>
  </template>
  <WidgetSettingsDialog
    :badge="settingsBadge"
    :open="settingsOpen && settingsBadge !== null"
    :portal-target="portalTarget"
    :return-focus="settingsTrigger"
    @batch-toggle="$emit('batch-toggle', { id: settingsBadge.id, checked: $event })"
    @cancel="settingsOpen = false"
    @close-mode-change="$emit('close-mode-change', { mode: $event })"
    @delete="$emit('delete', { id: settingsBadge.id })"
    @dismiss="dismissSettingsBadge"
    @open-file="$emit('open-file', { id: settingsBadge.id, ...($event === false ? { activate: false } : {}) })"
    @placement-reset="$emit('placement-reset', { id: settingsBadge.id })"
    @video-download-change="$emit('video-download-change', $event)"
  />
  <ReferrerOpenDialog
    :portal-target="portalTarget"
    :request="confirmRequest"
    @resolve="$emit('confirm', $event)"
  />
  <ReactionUpdateDialog
    :portal-target="portalTarget"
    :request="reactionRequest"
    @resolve="$emit('reaction-confirm', $event)"
  />
  <AssetSheet
    :collection-active="collectionActive"
    :cancel-inspection="cancelInspection"
    :inspect-reaction="inspectReaction"
    :badges="badges"
    :portal-target="portalTarget"
    @react="$emit('react', $event)"
  />
</template>
