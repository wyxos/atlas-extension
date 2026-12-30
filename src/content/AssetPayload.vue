<script setup>
import { LoaderCircle, RefreshCw } from '@lucide/vue';
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { jsonLines } from './json-lines.js';
import { shouldSkipDownload } from './reaction-download-action.js';
import { reactionOptions } from './reaction-options.js';

const props = defineProps({
  asset: { type: Object, required: true },
  cancelInspection: { type: Function, default: null },
  inspectReaction: { type: Function, required: true },
});
const reaction = ref('love');
const defaultAction = () => props.asset.activeReaction || shouldSkipDownload(props.asset) ? 'skip' : 'queue';
const downloadAction = ref(defaultAction());
const lines = shallowRef([]);
const error = ref('');
const loading = ref(false);
// Preparing a gallery's payload moves the page through the gallery, so it only
// starts when asked.
const isGallery = computed(() => props.asset.batch?.checked === true);
const galleryRequested = ref(false);
let revision = 0;
let running = null;

async function load() {
  const current = ++revision;
  if (isGallery.value) galleryRequested.value = true;
  lines.value = [];
  error.value = '';
  loading.value = true;
  // The page prepares one request at a time. Wait, then prepare the latest choice.
  while (running) await running;
  if (current !== revision) return;
  try {
    const request = props.inspectReaction({
      id: props.asset.id, type: reaction.value,
      downloadAction: reaction.value === 'blacklist' || downloadAction.value === 'queue'
        ? undefined : downloadAction.value,
      useBrowserDownload: false,
    });
    const settled = Promise.resolve(request).then(() => {}, () => {}).then(() => {
      if (running === settled) running = null;
    });
    running = settled;
    const payload = await request;
    if (current === revision) lines.value = jsonLines(payload);
  } catch (cause) {
    if (current === revision) error.value = cause?.message ?? 'Could not load this payload.';
  } finally {
    if (current === revision) loading.value = false;
  }
}

function stop(id = props.asset.id) {
  revision += 1;
  galleryRequested.value = false;
  loading.value = false;
  lines.value = [];
  error.value = '';
  props.cancelInspection?.({ id });
}

function update() {
  galleryRequested.value = false;
  if (isGallery.value) stop();
  else void load();
}

onMounted(update);
watch(() => props.asset.id, (_, previous) => stop(previous), { flush: 'sync' });
watch(defaultAction, action => { if (!galleryRequested.value) downloadAction.value = action; });
watch([reaction, downloadAction, () => props.asset.id], update);
// Stepping through a gallery changes the asset's picture and gallery state.
watch([isGallery, () => props.asset.source], () => { if (!galleryRequested.value) update(); });
onBeforeUnmount(() => stop());
</script>

<template>
  <section class="atlas-asset-payload" aria-label="Request payload">
    <div class="atlas-asset-payload-tools">
      <label>Reaction
        <select v-model="reaction">
          <option v-for="option in reactionOptions" :key="option.type" :value="option.type">{{ option.label }}</option>
        </select>
      </label>
      <label v-if="reaction !== 'blacklist'">Download
        <select v-model="downloadAction">
          <option v-if="!asset.activeReaction" value="queue">Queue download</option>
          <option value="skip">Update reaction only</option>
          <option value="force">React + redownload</option>
        </select>
      </label>
      <button
        type="button"
        class="atlas-asset-payload-refresh"
        aria-label="Refresh payload"
        title="Refresh payload"
        :disabled="loading"
        @click="load"
      >
        <RefreshCw :size="16" :stroke-width="2" />
      </button>
    </div>

    <div v-if="loading" class="atlas-asset-payload-state" role="status">
      <LoaderCircle class="atlas-static-spinner" :size="20" :stroke-width="2" aria-label="Loading payload" />
      <button v-if="galleryRequested && cancelInspection" type="button" class="atlas-asset-payload-button" @click="stop()">
        Cancel
      </button>
    </div>
    <p v-else-if="error" class="atlas-asset-payload-error" role="alert">
      {{ error }}
    </p>
    <div v-else-if="lines.length === 0" class="atlas-asset-payload-state">
      <button type="button" class="atlas-asset-payload-button" @click="load">
        Show payload
      </button>
    </div>
    <div v-else class="atlas-asset-payload-json" role="region" tabindex="0" aria-label="Payload JSON">
      <div v-for="(line, index) in lines" :key="index" :style="{ '--indent': `${line.depth * 2 + 2}ch` }">
        <span>{{ ' '.repeat(line.depth * 2) }}</span><template v-for="(part, position) in line.tokens" :key="position">
          <a v-if="part.href" :href="part.href" target="_blank" rel="noopener noreferrer">{{ part.text }}</a>
          <span v-else :class="`atlas-json-${part.kind}`">{{ part.text }}</span>
        </template>
      </div>
    </div>
  </section>
</template>
