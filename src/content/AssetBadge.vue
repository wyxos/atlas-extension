<script setup>
import {
  ImageIcon,
  LoaderCircle,
  GripHorizontal,
  Pin,
  Settings,
  ShieldAlert,
  ShieldCheck,
  ShieldHalf,
  Video,
  Volume2,
  X,
} from "@lucide/vue";
import { computed } from "vue";
import { closeTabModes } from "../shared/close-tab-preferences.js";
import { claimShortcutEvent, flipCloseTabOption, reactionFromBadgeShortcutEvent } from "./asset-shortcuts.js";
import { reactionOptions } from "./reaction-options.js";

const props = defineProps({
  badge: {
    type: Object,
    required: true,
  },
  flipCloseHeld: { type: Boolean, default: false },
});

const emit = defineEmits(["cancel-download", "placement-change", "rate", "react", "settings"]);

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

// What Ctrl + Alt will do to this tab: the opposite of the site's close setting.
const flipCloseHint = computed(() => {
  const closeTab = props.badge.closeTab;
  if (closeTab?.available !== true || closeTab.supported === false) return null;
  return closeTab.mode === closeTabModes.off
    ? { tone: "closes", label: "Closes tab", icon: X }
    : { tone: "stays", label: "Stays open", icon: Pin };
});
const flipCloseShown = computed(() => props.flipCloseHeld && flipCloseHint.value !== null);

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

  claimShortcutEvent(event);
  emit("react", type, flipCloseTabOption(event));
}
</script>

<template>
  <div
    data-atlas-asset-badge="true"
    :data-atlas-asset-source="badge.source"
    :class="flipCloseHint ? `atlas-flip-close-${flipCloseHint.tone}` : null"
    :data-flip-close-held="flipCloseShown || undefined"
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
        :aria-hidden="flipCloseShown || undefined"
      >{{ badge.timestampLabel }}</span>
      <span
        v-if="flipCloseHint"
        class="atlas-flip-close-chip"
        :aria-hidden="!flipCloseShown || undefined"
      >
        <component :is="flipCloseHint.icon" :size="11" :stroke-width="2.5" aria-hidden="true" />
        {{ flipCloseHint.label }}
      </span>
      <button
        type="button"
        class="atlas-static-icon atlas-static-settings"
        aria-label="Widget options"
        aria-haspopup="dialog"
        title="Widget options"
        @click.stop.prevent="emit('settings', $event.currentTarget)"
      >
        <Settings :size="metaIconSize" aria-hidden="true" />
      </button>
    </div>

    <div class="atlas-static-icons">
      <div class="atlas-static-icon-group" role="group" aria-label="Reactions">
        <button
          v-for="reaction in reactions"
          :key="reaction.type"
          type="button"
          class="atlas-static-icon"
          :data-reaction="reaction.type"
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
            :data-rating="rating.value"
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
    <button
      v-if="badge.canCancelDownload"
      type="button"
      class="atlas-static-cancel"
      aria-label="Cancel download"
      title="Cancel download"
      :aria-disabled="badge.isCanceling || undefined"
      @click.stop.prevent="!badge.isCanceling && emit('cancel-download')"
    >
      <LoaderCircle v-if="badge.isCanceling" class="atlas-static-spinner" :size="10" :stroke-width="3" aria-hidden="true" />
      <X v-else :size="11" :stroke-width="3" aria-hidden="true" />
    </button>
    <p
      v-if="badge.failureMessage"
      class="atlas-static-close-error"
      role="status"
    >
      {{ badge.failureMessage }}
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
