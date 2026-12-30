<script setup>
import { computed } from "vue";
import ExtensionDialog from "./ExtensionDialog.vue";
import { reactionPromptText } from "./reaction-prompt.js";

const props = defineProps({
  portalTarget: {
    type: null,
    required: false,
  },
  request: {
    type: Object,
    required: false,
    default: null,
  },
});

const emit = defineEmits(["resolve"]);

const text = computed(() => reactionPromptText(props.request));
</script>

<template>
  <ExtensionDialog
    :open="request !== null"
    :portal-target="portalTarget"
    :title="text.title"
    :description="text.description"
    @cancel="emit('resolve', 'cancel')"
  >
    <div data-slot="alert-dialog-footer">
      <button
        data-slot="alert-dialog-cancel"
        data-autofocus
        type="button"
        @click="emit('resolve', 'cancel')"
      >
        Cancel
      </button>
      <button
        data-slot="alert-dialog-cancel"
        type="button"
        @click="emit('resolve', 'update-only')"
      >
        {{ text.reactOnly }}
      </button>
      <button
        data-slot="alert-dialog-action"
        type="button"
        @click="emit('resolve', 'redownload')"
      >
        {{ text.download }}
      </button>
    </div>
  </ExtensionDialog>
</template>
