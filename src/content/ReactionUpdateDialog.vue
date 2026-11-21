<script setup>
import ExtensionDialog from "./ExtensionDialog.vue";
import { reactionOptions, reactionStatusLabel } from "./reaction-options.js";

defineProps({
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

function descriptionFor(request) {
  const current = reactionStatusLabel(request?.currentReaction);
  const next = reactionOptions.find(option => option.type === request?.nextReaction)?.label ?? "reaction";

  return `The current reaction is ${current}. Change it to ${next} and choose whether to download the asset again.`;
}

</script>

<template>
  <ExtensionDialog
    :open="request !== null"
    :portal-target="portalTarget"
    title="Update reaction?"
    :description="descriptionFor(request)"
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
        data-slot="alert-dialog-action"
        type="button"
        @click="emit('resolve', 'update-only')"
      >
        Update reaction only
      </button>
      <button
        data-slot="alert-dialog-action"
        type="button"
        @click="emit('resolve', 'redownload')"
      >
        React + redownload
      </button>
    </div>
  </ExtensionDialog>
</template>
