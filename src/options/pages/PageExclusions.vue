<script setup>
import { nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { Button } from "@ui/button";
import {
  loadPageExclusions,
  observePageExclusions,
  setPageExclusion,
  widgetExclusionScopes,
} from "../../shared/page-exclusions.js";

const rules = ref([]);
const loading = ref(true);
const failure = ref("");
const pending = ref(null);
const heading = ref(null);
const list = ref(null);
let revision = 0;
const ruleLabels = {
  domain: { description: "Domain and subdomains", action: "Re-enable", accessibleAction: "Re-enable Atlas" },
  url: { description: "Exact URL", action: "Re-enable", accessibleAction: "Re-enable Atlas" },
  [widgetExclusionScopes.image]: {
    description: "Image widgets hidden", action: "Show image widgets", accessibleAction: "Show image widgets",
  },
  [widgetExclusionScopes.video]: {
    description: "Video widgets hidden", action: "Show video widgets", accessibleAction: "Show video widgets",
  },
  [widgetExclusionScopes.audio]: {
    description: "Audio widgets hidden", action: "Show audio widgets", accessibleAction: "Show audio widgets",
  },
};
let unsubscribe;

onMounted(() => {
  unsubscribe = observePageExclusions(applyRules);
  void load();
});
onBeforeUnmount(() => unsubscribe?.());

function applyRules(next) {
  revision += 1;
  rules.value = next;
}

async function load() {
  failure.value = "";
  loading.value = true;
  const startingRevision = revision;
  try {
    const saved = await loadPageExclusions();
    if (startingRevision === revision) applyRules(saved);
  } catch {
    failure.value = "Could not load page controls.";
  } finally {
    loading.value = false;
  }
}

async function enable(rule, index, event) {
  if (pending.value) return;
  const button = event.currentTarget;
  const hadFocus = document.activeElement === button;
  failure.value = "";
  pending.value = rule;
  const startingRevision = revision;
  try {
    const saved = await setPageExclusion(rule, false);
    if (startingRevision === revision) applyRules(saved);
  } catch {
    failure.value = "Could not save the change. Try again.";
  } finally {
    pending.value = null;
  }
  await nextTick();
  if (hadFocus && (document.activeElement === document.body || document.activeElement === button)) {
    const buttons = list.value?.querySelectorAll("button");
    const nextButton = failure.value ? button : buttons?.[Math.min(index, buttons.length - 1)];
    (nextButton ?? heading.value)?.focus();
  }
}
</script>

<template>
  <section class="space-y-3 rounded-lg border border-border bg-card p-4" aria-labelledby="page-exclusions-title">
    <h2 id="page-exclusions-title" ref="heading" tabindex="-1" class="text-lg font-semibold">
      Page controls
    </h2>
    <p v-if="loading" class="text-sm text-muted-foreground" role="status">
      Loading page controls…
    </p>
    <p v-else-if="!failure && !rules.length" class="text-sm text-muted-foreground">
      Use the Atlas toolbar popup to disable Atlas on a URL or domain, or hide image, video or audio widgets on a page.
    </p>
    <p v-if="failure" class="text-sm text-danger" role="alert">
      {{ failure }}
    </p>
    <Button v-if="failure && !loading && !rules.length" size="sm" variant="outline" @click="load">
      Try again
    </Button>
    <ul v-if="rules.length" ref="list" class="divide-y divide-border">
      <li
        v-for="(rule, index) in rules"
        :key="`${rule.scope}:${rule.value}`"
        class="flex flex-wrap items-center justify-between gap-2 py-3 first:pt-0 last:pb-0 sm:flex-nowrap"
      >
        <div class="min-w-0">
          <p class="break-all text-sm font-medium">
            {{ rule.value }}
          </p>
          <p class="text-xs text-muted-foreground">
            {{ ruleLabels[rule.scope].description }}
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          class="shrink-0 max-sm:min-h-11"
          :aria-label="`${ruleLabels[rule.scope].accessibleAction} for ${rule.value}`"
          :disabled="Boolean(pending)"
          @click="enable(rule, index, $event)"
        >
          {{ pending === rule ? "Saving…" : ruleLabels[rule.scope].action }}
        </Button>
      </li>
    </ul>
  </section>
</template>
