<script setup>
import { ChevronDown } from "@lucide/vue";
import { computed, ref } from "vue";

const props = defineProps({
  expanded: { type: Boolean, default: false },
  groupLabel: { type: String, required: true },
  label: { type: String, required: true },
  name: { type: String, required: true },
  options: { type: Array, required: true },
  setting: { type: Object, required: true },
});
const emit = defineEmits(["change"]);
const open = ref(props.expanded);
const selected = computed(() => props.options.find(option => option.value === props.setting.mode));
const radioKeys = [" ", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];

function guardInput(event) {
  if (props.setting.saving && (event.type === "click" || radioKeys.includes(event.key))) {
    event.preventDefault();
  }
}
</script>

<template>
  <div class="atlas-widget-radio">
    <button
      type="button"
      class="atlas-widget-option"
      :aria-expanded="open"
      :aria-controls="`${name}-options`"
      @click="open = !open"
    >
      <slot name="icon" />
      <span>{{ label }}</span>
      <span class="atlas-widget-option-current">{{ selected?.shortLabel ?? selected?.label }}</span>
      <ChevronDown class="atlas-widget-option-chevron" :size="16" aria-hidden="true" />
    </button>
    <div :id="`${name}-options`" class="atlas-widget-radio-content" :inert="!open">
      <div class="atlas-widget-radio-body">
        <div class="atlas-widget-radio-choices" role="radiogroup" :aria-label="groupLabel">
          <label v-for="option in options" :key="option.value" class="atlas-widget-radio-choice">
            <input
              type="radio"
              :name="name"
              :value="option.value"
              :checked="selected?.value === option.value"
              :disabled="!setting.supported"
              :aria-disabled="setting.saving || undefined"
              @click="guardInput"
              @keydown="guardInput"
              @change="emit('change', option.value)"
            >
            <span>{{ option.label }}</span>
          </label>
        </div>
      </div>
    </div>
  </div>
</template>
