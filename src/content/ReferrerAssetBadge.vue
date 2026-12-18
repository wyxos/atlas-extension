<script setup>
import {
  Download,
  ExternalLink,
  Focus,
  X,
} from "@lucide/vue";
import { computed } from "vue";
import { reactionOptions, reactionStatusLabel } from "./reaction-options.js";

const props = defineProps({
  badge: {
    type: Object,
    required: true,
  },
});
defineEmits(['dismiss']);

const iconSize = 30;

const pageStatuses = {
  downloaded: {
    icon: Download,
    label: "Downloaded",
  },
  'current-page': {
    icon: Focus,
    label: "Current page",
  },
  'opened-elsewhere': {
    icon: ExternalLink,
    label: "Open in another tab",
  },
};

const status = computed(() => {
  const reaction = reactionOptions.find(option => option.type === props.badge.activeReaction);
  if (reaction) return { icon: reaction.icon, label: reactionStatusLabel(reaction.type), reaction: reaction.type };
  return pageStatuses[props.badge.referrerStatus] ?? null;
});

function progressStyle(badge) {
  return {
    transform: `scaleX(${badge.progressPercent / 100})`,
  };
}

function progressClass(badge) {
  return `atlas-static-progress-fill-${badge.progressTone}`;
}
</script>

<template>
  <div
    data-atlas-referrer-badge="true"
    :data-atlas-asset-source="badge.source"
    :style="badge.style"
  >
    <button
      type="button"
      class="atlas-static-icon atlas-referrer-dismiss"
      aria-label="Hide this widget"
      aria-description="Hidden until the page is refreshed"
      title="Hide this widget"
      @click.stop.prevent="$emit('dismiss')"
      @mousedown.middle.stop.prevent
      @auxclick.stop.prevent
    >
      <X :size="14" aria-hidden="true" />
    </button>
    <div class="atlas-referrer-status">
      <span
        v-if="status"
        class="atlas-referrer-reaction"
        :class="status.reaction ? undefined : `atlas-referrer-reaction-${badge.referrerStatus}`"
        :data-reaction="status.reaction"
        :aria-label="status.label"
        :title="status.label"
      >
        <component
          :is="status.icon"
          :size="iconSize"
          :stroke-width="2"
        />
      </span>
    </div>

    <div
      class="atlas-referrer-progress"
      role="progressbar"
      aria-label="Download progress"
      :aria-valuenow="badge.progressPercent"
    >
      <div
        class="atlas-static-progress-fill"
        :class="progressClass(badge)"
        :style="progressStyle(badge)"
      ></div>
    </div>
  </div>
</template>
