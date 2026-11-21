<script setup>
import { ExternalLink, LoaderCircle, RotateCcw, Trash2 } from "@lucide/vue";
import { computed, ref, watch } from "vue";
import ExtensionDialog from "./ExtensionDialog.vue";
import { closeTabModes } from "../shared/close-tab-preferences.js";

const props = defineProps({
  badge: { type: Object, default: null },
  open: { type: Boolean, default: false },
  portalTarget: { type: null, default: null },
  returnFocus: { type: null, default: null },
});
const emit = defineEmits(["cancel", "close-mode-change", "delete", "open-file", "placement-reset"]);
const deleteButton = ref(null);
const doneButton = ref(null);
const fileActionsBusy = computed(() => props.badge?.isBusy || props.badge?.isDeleting || props.badge?.isRatingSaving);

watch(() => props.badge?.canDeleteFile, available => {
  if (!available && props.open && deleteButton.value?.getRootNode().activeElement === deleteButton.value) {
    doneButton.value?.focus({ preventScroll: true });
  }
});

const closeOptions = [
  { label: "Off", value: closeTabModes.off },
  { label: "After download queues", value: closeTabModes.afterQueue },
  { label: "After download completes", value: closeTabModes.onComplete },
];
</script>

<template>
  <ExtensionDialog
    :open="open"
    :portal-target="portalTarget"
    :return-focus="returnFocus"
    title="Atlas widget settings"
    settings
    @cancel="$emit('cancel')"
  >
    <div v-if="badge?.canOpenFile || badge?.canDeleteFile || badge?.fileActionError" class="atlas-widget-file" role="group" aria-label="File actions">
      <div class="atlas-widget-file-actions">
        <button
          v-if="badge.canOpenFile"
          type="button"
          data-slot="alert-dialog-cancel"
          class="atlas-widget-icon-action"
          :disabled="fileActionsBusy"
          @click.stop.prevent="emit('open-file')"
          @mousedown.middle.stop.prevent
          @auxclick.middle.stop.prevent="emit('open-file', false)"
        >
          <ExternalLink :size="14" aria-hidden="true" />
          Open in Atlas
        </button>
        <button
          v-if="badge.canDeleteFile"
          ref="deleteButton"
          type="button"
          data-slot="alert-dialog-action"
          class="atlas-widget-icon-action atlas-widget-delete"
          :aria-disabled="fileActionsBusy || undefined"
          aria-description="Deletes the downloaded file and its Atlas record"
          title="Delete the downloaded file and its Atlas record"
          @click="!fileActionsBusy && emit('delete')"
        >
          <LoaderCircle v-if="badge.isDeleting" class="atlas-static-spinner" :size="14" aria-hidden="true" />
          <Trash2 v-else :size="14" aria-hidden="true" />
          {{ badge.isDeleting ? "Deleting…" : "Delete from Atlas" }}
        </button>
      </div>
      <p v-if="badge.fileActionError" class="atlas-widget-setting-error" role="alert">
        {{ badge.fileActionError }}
      </p>
    </div>
    <div v-if="badge?.closeTab?.available" class="atlas-widget-setting">
      <div class="atlas-widget-setting-label">
        Close tab
      </div>
      <div class="atlas-widget-setting-options" role="group" aria-label="Close tab">
        <button
          v-for="option in closeOptions"
          :key="option.value"
          type="button"
          :aria-pressed="badge.closeTab.mode === option.value"
          :disabled="!badge.closeTab.supported"
          :aria-disabled="badge.closeTab.saving || undefined"
          @click="!badge.closeTab.saving && $emit('close-mode-change', option.value)"
        >
          {{ option.label }}
        </button>
      </div>
      <p v-if="badge.closeTabModeError || !badge.closeTab.supported" role="status">
        {{ badge.closeTabModeError || badge.closeTab.unsupportedMessage }}
      </p>
    </div>
    <p v-if="badge?.widgetPlacementError" class="atlas-widget-setting-error" role="status">
      {{ badge.widgetPlacementError }}
    </p>
    <div data-slot="alert-dialog-footer">
      <button
        type="button"
        data-slot="alert-dialog-cancel"
        class="atlas-widget-icon-action"
        :aria-disabled="!badge?.hasCustomPlacement"
        @click="badge?.hasCustomPlacement && $emit('placement-reset')"
      >
        <RotateCcw :size="14" aria-hidden="true" />
        Reset position
      </button>
      <button ref="doneButton" type="button" data-slot="alert-dialog-action" data-autofocus @click="$emit('cancel')">
        Done
      </button>
    </div>
  </ExtensionDialog>
</template>
