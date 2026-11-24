<script setup>
import { ChevronDown, ExternalLink, EyeOff, Layers, LoaderCircle, RotateCcw, Settings, Timer, Trash2, X } from "@lucide/vue";
import { computed, ref, watch } from "vue";
import ExtensionDialog from "./ExtensionDialog.vue";
import { closeTabModes } from "../shared/close-tab-preferences.js";

const props = defineProps({
  badge: { type: Object, default: null },
  open: { type: Boolean, default: false },
  portalTarget: { type: null, default: null },
  returnFocus: { type: null, default: null },
});
const emit = defineEmits(["batch-toggle", "cancel", "close-mode-change", "delete", "dismiss", "open-file", "placement-reset"]);
const deleteButton = ref(null);
const closeButton = ref(null);
const closeTabExpanded = ref(true);
const fileActionsBusy = computed(() => props.badge?.isBusy || props.badge?.isDeleting || props.badge?.isRatingSaving);

const closeOptions = [
  { label: "Off", shortLabel: "Off", value: closeTabModes.off },
  { label: "After download queues", shortLabel: "After queue", value: closeTabModes.afterQueue },
  { label: "After download completes", shortLabel: "On complete", value: closeTabModes.onComplete },
];
const selectedCloseOption = computed(() => closeOptions.find(option => option.value === props.badge?.closeTab?.mode));
const closeModeError = computed(() => props.badge?.closeTabModeError || props.badge?.closeTab?.unsupportedMessage);
const radioKeys = [" ", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];

function guardCloseModeInput(event) {
  if (props.badge?.closeTab?.saving && (event.type === "click" || radioKeys.includes(event.key))) {
    event.preventDefault();
  }
}

watch(() => props.badge?.canDeleteFile, available => {
  if (!available && props.open && deleteButton.value?.getRootNode().activeElement === deleteButton.value) {
    closeButton.value?.focus({ preventScroll: true });
  }
});
</script>

<template>
  <ExtensionDialog
    :open="open"
    :portal-target="portalTarget"
    :return-focus="returnFocus"
    title="Widget options"
    settings
    @cancel="emit('cancel')"
  >
    <template #title-icon>
      <Settings :size="16" aria-hidden="true" />
    </template>
    <template #header-action>
      <button
        ref="closeButton"
        type="button"
        class="atlas-widget-options-close"
        aria-label="Close widget options"
        data-autofocus
        @click="emit('cancel')"
      >
        <X :size="16" aria-hidden="true" />
      </button>
    </template>

    <div class="atlas-widget-options-list">
      <button
        v-if="badge?.canOpenFile"
        type="button"
        class="atlas-widget-option"
        :disabled="fileActionsBusy"
        @click.stop.prevent="emit('open-file')"
        @mousedown.middle.stop.prevent
        @auxclick.middle.stop.prevent="emit('open-file', false)"
      >
        <ExternalLink :size="16" aria-hidden="true" />
        <span>Open in Atlas</span>
      </button>

      <div v-if="badge?.closeTab?.available" class="atlas-widget-close-tab">
        <button
          type="button"
          class="atlas-widget-option"
          :aria-expanded="closeTabExpanded"
          aria-controls="atlas-widget-close-tab-options"
          @click="closeTabExpanded = !closeTabExpanded"
        >
          <Timer :size="16" aria-hidden="true" />
          <span>Close tab</span>
          <span class="atlas-widget-option-current">{{ selectedCloseOption?.shortLabel }}</span>
          <ChevronDown class="atlas-widget-option-chevron" :size="16" aria-hidden="true" />
        </button>
        <div id="atlas-widget-close-tab-options" class="atlas-widget-close-tab-content" :inert="!closeTabExpanded">
          <div class="atlas-widget-close-tab-body">
            <div class="atlas-widget-close-tab-choices" role="radiogroup" aria-label="When to close the tab">
              <label v-for="option in closeOptions" :key="option.value" class="atlas-widget-close-tab-choice">
                <input
                  type="radio"
                  name="atlas-widget-close-tab"
                  :value="option.value"
                  :checked="selectedCloseOption?.value === option.value"
                  :disabled="!badge.closeTab.supported"
                  :aria-disabled="badge.closeTab.saving || undefined"
                  @click="guardCloseModeInput"
                  @keydown="guardCloseModeInput"
                  @change="emit('close-mode-change', option.value)"
                >
                <span>{{ option.label }}</span>
              </label>
            </div>
          </div>
        </div>
      </div>
      <p v-if="closeModeError" class="atlas-widget-option-error" role="status">
        {{ closeModeError }}
      </p>

      <template v-if="badge?.batch?.available">
        <label class="atlas-widget-option atlas-widget-batch">
          <Layers :size="16" aria-hidden="true" />
          <span class="atlas-widget-batch-copy">
            <span id="atlas-widget-batch-label">Batch mode</span>
            <span id="atlas-widget-batch-description">Queue all files in a post when you react.</span>
          </span>
          <input
            type="checkbox"
            aria-labelledby="atlas-widget-batch-label"
            aria-describedby="atlas-widget-batch-description"
            :checked="badge.batch.checked"
            :disabled="badge.isBusy || badge.isDeleting || badge.batch.supported === false"
            :aria-disabled="badge.batch.saving || undefined"
            @click="badge.batch.saving && $event.preventDefault()"
            @change="emit('batch-toggle', $event.target.checked)"
          >
        </label>
        <p v-if="badge.batch.error || badge.batch.unsupportedMessage" class="atlas-widget-option-error" role="status">
          {{ badge.batch.error || badge.batch.unsupportedMessage }}
        </p>
      </template>

      <button
        type="button"
        class="atlas-widget-option"
        :aria-disabled="!badge?.hasCustomPlacement"
        @click="badge?.hasCustomPlacement && emit('placement-reset')"
      >
        <RotateCcw :size="16" aria-hidden="true" />
        <span>Reset position</span>
      </button>
      <p v-if="badge?.widgetPlacementError" class="atlas-widget-option-error" role="status">
        {{ badge.widgetPlacementError }}
      </p>

      <button
        type="button"
        class="atlas-widget-option"
        aria-description="Hidden until the page is refreshed"
        @click="emit('dismiss')"
      >
        <EyeOff :size="16" aria-hidden="true" />
        <span>Hide this widget</span>
      </button>

      <div v-if="badge?.canDeleteFile" class="atlas-widget-option-danger">
        <button
          ref="deleteButton"
          type="button"
          class="atlas-widget-option"
          :aria-disabled="fileActionsBusy || undefined"
          aria-description="Deletes the downloaded file and its Atlas record"
          title="Delete the downloaded file and its Atlas record"
          @click="!fileActionsBusy && emit('delete')"
        >
          <LoaderCircle v-if="badge.isDeleting" class="atlas-static-spinner" :size="16" aria-hidden="true" />
          <Trash2 v-else :size="16" aria-hidden="true" />
          <span>{{ badge.isDeleting ? "Deleting…" : "Delete from Atlas" }}</span>
        </button>
      </div>
      <p v-if="badge?.fileActionError" class="atlas-widget-option-error" role="alert">
        {{ badge.fileActionError }}
      </p>
    </div>
  </ExtensionDialog>
</template>
