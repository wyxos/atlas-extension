<script setup>
import {
  ExternalLink,
  ImageIcon,
  LoaderCircle,
  GripHorizontal,
  Settings,
  ShieldAlert,
  ShieldCheck,
  ShieldHalf,
  Trash2,
  Video,
  Volume2,
} from "@lucide/vue";
import { reactionFromBadgeShortcutEvent } from "./asset-shortcuts.js";
import { reactionOptions } from "./reaction-options.js";

defineProps({
  badge: {
    type: Object,
    required: true,
  },
});

const emit = defineEmits(["batch-toggle", "delete", "open-file", "placement-change", "rate", "react", "settings"]);

const iconSize = 18;
const metaIconSize = 14;

const ratings = [
  { value: "sfw", label: "SFW", icon: ShieldCheck },
  { value: "sketchy", label: "Sketchy", icon: ShieldHalf },
  { value: "nsfw", label: "NSFW", icon: ShieldAlert },
];

const assetTypes = {
  audio: {
    icon: Volume2,
    label: "Audio",
  },
  image: {
    icon: ImageIcon,
    label: "Image",
  },
  video: {
    icon: Video,
    label: "Video",
  },
};

const reactions = reactionOptions;

let dragPointerId = null;

function beginDrag(event) {
  dragPointerId = event.pointerId;
  event.currentTarget?.setPointerCapture?.(event.pointerId);
  emitPlacement(event, false);
}

function continueDrag(event) {
  if (dragPointerId === event.pointerId) emitPlacement(event, false);
}

function endDrag(event) {
  if (dragPointerId !== event.pointerId) return;
  emitPlacement(event, true);
  dragPointerId = null;
}

function moveWithKeyboard(event) {
  const steps = {
    ArrowDown: [0, 1],
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
  };
  const direction = steps[event.key];
  if (!direction) return;
  event.preventDefault();
  const step = event.shiftKey ? 0.1 : 0.02;
  emit('placement-change', {
    commit: true,
    deltaXRatio: direction[0] * step,
    deltaYRatio: direction[1] * step,
  });
}

function emitPlacement(event, commit) {
  emit('placement-change', {
    clientX: event.clientX,
    clientY: event.clientY,
    commit,
  });
}

function progressStyle(badge) {
  return {
    transform: `scaleX(${badge.progressPercent / 100})`,
  };
}

function progressClass(badge) {
  return `atlas-static-progress-fill-${badge.progressTone}`;
}

function assetTypeFor(badge) {
  return assetTypes[badge.type] ?? assetTypes.image;
}

function handleBadgeShortcut(event) {
  const type = reactionFromBadgeShortcutEvent(event);

  if (type === null) {
    return;
  }

  event.preventDefault();
  event.stopPropagation();
  emit("react", type);
}
</script>

<template>
  <div
    data-atlas-asset-badge="true"
    :data-atlas-asset-source="badge.source"
    :style="badge.style"
    @click="handleBadgeShortcut"
    @contextmenu="handleBadgeShortcut"
    @mousedown="handleBadgeShortcut"
  >
    <div class="atlas-static-meta">
      <span
        class="atlas-static-asset-kind"
        :title="assetTypeFor(badge).label"
      >
        <component
          :is="assetTypeFor(badge).icon"
          :size="metaIconSize"
          :stroke-width="2"
        />
        <span v-if="badge.resolutionLabel">{{ badge.resolutionLabel }}</span>
      </span>
      <button
        type="button"
        class="atlas-static-drag-handle"
        aria-label="Move Atlas widget"
        title="Move Atlas widget"
        @keydown.stop="moveWithKeyboard"
        @pointerdown.stop.prevent="beginDrag"
        @pointermove.stop.prevent="continueDrag"
        @pointerup.stop.prevent="endDrag"
        @pointercancel.stop.prevent="endDrag"
      >
        <GripHorizontal :size="16" :stroke-width="2" />
      </button>
      <span
        class="atlas-static-timestamp"
        :title="badge.timestampLabel"
      >{{ badge.timestampLabel }}</span>
      <button
        type="button"
        class="atlas-static-icon atlas-static-settings"
        aria-label="Atlas widget settings"
        aria-haspopup="dialog"
        title="Atlas widget settings"
        @click.stop.prevent="emit('settings', $event.currentTarget)"
      >
        <Settings :size="metaIconSize" aria-hidden="true" />
      </button>
    </div>

    <div
      v-if="badge.batch?.available"
      class="atlas-static-controls"
    >
      <label
        class="atlas-static-batch"
        :title="badge.batch.supported === false
          ? badge.batch.unsupportedMessage
          : 'Queue every file in this post'"
      >
        <input
          type="checkbox"
          :checked="badge.batch.checked"
          :disabled="badge.isBusy || badge.isDeleting || badge.batch.saving || badge.batch.supported === false"
          @change.stop="$emit('batch-toggle', $event.target.checked)"
          @click.stop
        >
        <span>Batch</span>
      </label>
      <span
        v-if="badge.batch?.supported === false"
        class="atlas-static-close-mode-unavailable"
        role="status"
      >{{ badge.batch.unsupportedMessage }}</span>
    </div>

    <div class="atlas-static-icons">
      <div class="atlas-static-icon-group" role="group" aria-label="Reactions">
        <button
          v-for="reaction in reactions"
          :key="reaction.type"
          type="button"
          class="atlas-static-icon"
          :class="{
            'atlas-static-icon-active': badge.activeReaction === reaction.type,
            [`atlas-static-icon-${reaction.type}`]: true,
          }"
          :disabled="badge.isBusy || badge.isDeleting || badge.isRatingSaving"
          :aria-label="reaction.label"
          :aria-pressed="badge.activeReaction === reaction.type"
          :title="reaction.label"
          @click.stop.prevent="$emit('react', reaction.type)"
        >
          <LoaderCircle
            v-if="badge.submittingReaction === reaction.type"
            class="atlas-static-spinner"
            :size="iconSize"
            :stroke-width="2"
          />
          <component
            v-else
            :is="reaction.icon"
            :size="iconSize"
            :stroke-width="2"
          />
        </button>
      </div>

      <div class="atlas-static-rating-group">
        <span class="atlas-static-rating-divider" role="separator" aria-orientation="vertical" />
        <div class="atlas-static-icon-group" role="group" aria-label="Content rating" :aria-busy="badge.isRatingSaving || undefined">
          <button
            v-for="rating in ratings"
            :key="rating.value"
            type="button"
            class="atlas-static-icon atlas-static-rating"
            :class="{ 'atlas-static-rating-draft': badge.draftRating === rating.value }"
            :disabled="badge.isBusy || badge.isDeleting"
            :aria-disabled="badge.isRatingSaving || undefined"
            :aria-label="`Rate ${rating.label}`"
            :aria-pressed="badge.activeRating === rating.value"
            :aria-description="badge.draftRating === rating.value ? 'Saves with your reaction' : undefined"
            :title="badge.draftRating === rating.value ? `${rating.label} · Saves with your reaction` : `Rate ${rating.label}`"
            @click.stop.prevent="!badge.isRatingSaving && emit('rate', rating.value)"
          >
            <component :is="rating.icon" :size="iconSize" aria-hidden="true" />
          </button>
        </div>
      </div>

      <button
        v-if="badge.canOpenFile"
        type="button"
        class="atlas-static-file-action"
        :disabled="badge.isBusy || badge.isDeleting || badge.isRatingSaving"
        aria-label="Open file in Atlas"
        title="Open file in Atlas"
        @click.stop.prevent="emit('open-file')"
        @mousedown.middle.stop.prevent
        @auxclick.middle.stop.prevent="emit('open-file', false)"
      >
        <ExternalLink
          :size="iconSize"
          :stroke-width="2"
        />
      </button>

      <button
        v-if="badge.canDeleteFile"
        type="button"
        class="atlas-static-file-action atlas-static-file-action-danger"
        :disabled="badge.isBusy || badge.isDeleting || badge.isRatingSaving"
        aria-label="Delete downloaded file from Atlas"
        title="Delete downloaded file from Atlas"
        @click.stop.prevent="$emit('delete')"
      >
        <LoaderCircle
          v-if="badge.isDeleting"
          class="atlas-static-spinner"
          :size="iconSize"
          :stroke-width="2"
        />
        <Trash2
          v-else
          :size="iconSize"
          :stroke-width="2"
        />
      </button>
    </div>

    <div v-if="badge.progressLabel" class="atlas-static-progress">
      <div
        class="atlas-static-progress-fill"
        :class="progressClass(badge)"
        :style="progressStyle(badge)"
      ></div>
      <div
        class="atlas-static-progress-text"
      >
        {{ badge.progressLabel }}
      </div>
    </div>
    <p
      v-if="badge.fileActionError"
      class="atlas-static-close-error"
      role="alert"
    >
      {{ badge.fileActionError }}
    </p>
    <p
      v-if="badge.failureMessage"
      class="atlas-static-close-error"
      role="status"
    >
      {{ badge.failureMessage }}
    </p>
    <p
      v-else-if="badge.batch?.error"
      class="atlas-static-close-error"
      role="status"
    >
      {{ badge.batch.error }}
    </p>
    <p
      v-else-if="badge.closeTabError"
      class="atlas-static-close-error"
      role="status"
    >
      Could not close tab: {{ badge.closeTabError }}
    </p>
    <p
      v-else-if="badge.widgetPlacementError"
      class="atlas-static-close-error"
      role="status"
    >
      {{ badge.widgetPlacementError }}
    </p>
  </div>
</template>
