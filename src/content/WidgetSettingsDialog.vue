<script setup>
import { RotateCcw } from "@lucide/vue";
import ExtensionDialog from "./ExtensionDialog.vue";
import { closeTabModes } from "../shared/close-tab-preferences.js";

defineProps({
  badge: { type: Object, default: null },
  open: { type: Boolean, default: false },
  portalTarget: { type: null, default: null },
  returnFocus: { type: null, default: null },
});
defineEmits(["cancel", "close-mode-change", "placement-reset"]);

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
        class="atlas-widget-reset"
        :aria-disabled="!badge?.hasCustomPlacement"
        @click="badge?.hasCustomPlacement && $emit('placement-reset')"
      >
        <RotateCcw :size="14" aria-hidden="true" />
        Reset position
      </button>
      <button type="button" data-slot="alert-dialog-action" data-autofocus @click="$emit('cancel')">
        Done
      </button>
    </div>
  </ExtensionDialog>
</template>
