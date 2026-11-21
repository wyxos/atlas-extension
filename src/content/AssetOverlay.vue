<script setup>
import { computed, ref, shallowRef } from "vue";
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

defineEmits(["dismiss-error", "batch-toggle", "close-mode-change", "confirm", "delete", "open-file", "placement-change", "placement-reset", "rate", "react", "reaction-confirm"]);
const settingsBadgeId = ref(null);
const settingsOpen = ref(false);
const settingsTrigger = shallowRef(null);
const settingsBadge = computed(() => props.badges.find(badge => badge.id === settingsBadgeId.value) ?? null);
function openSettings(id, trigger) {
  settingsBadgeId.value = id;
  settingsTrigger.value = trigger;
  settingsOpen.value = true;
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
      />
      <AssetBadge
        v-else
        :badge="badge"
        @batch-toggle="$emit('batch-toggle', { id: badge.id, checked: $event })"
        @delete="$emit('delete', { id: badge.id })"
        @open-file="$emit('open-file', { id: badge.id, ...($event === false ? { activate: false } : {}) })"
        @placement-change="$emit('placement-change', { id: badge.id, ...$event })"
        @rate="$emit('rate', { id: badge.id, contentRating: $event })"
        @react="$emit('react', { id: badge.id, type: $event })"
        @settings="openSettings(badge.id, $event)"
      />
    </Teleport>
    <template v-else>
      <ReferrerAssetBadge
        v-if="badge.variant === 'referrer'"
        :badge="badge"
      />
      <AssetBadge
        v-else
        :badge="badge"
        @batch-toggle="$emit('batch-toggle', { id: badge.id, checked: $event })"
        @delete="$emit('delete', { id: badge.id })"
        @open-file="$emit('open-file', { id: badge.id, ...($event === false ? { activate: false } : {}) })"
        @placement-change="$emit('placement-change', { id: badge.id, ...$event })"
        @rate="$emit('rate', { id: badge.id, contentRating: $event })"
        @react="$emit('react', { id: badge.id, type: $event })"
        @settings="openSettings(badge.id, $event)"
      />
    </template>
  </template>
  <WidgetSettingsDialog
    :badge="settingsBadge"
    :open="settingsOpen && settingsBadge !== null"
    :portal-target="portalTarget"
    :return-focus="settingsTrigger"
    @cancel="settingsOpen = false"
    @close-mode-change="$emit('close-mode-change', { mode: $event })"
    @placement-reset="$emit('placement-reset', { id: settingsBadge.id })"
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
