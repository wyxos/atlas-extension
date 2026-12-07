import { getDomain } from 'tldts';

export const pageExclusionsKey = 'atlasExtensionPageExclusions';
export const widgetExclusionScopes = { image: 'image-widgets', video: 'video-widgets', audio: 'audio-widgets' };

function parseWebUrl(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

export function normalizeExclusionUrl(value) {
  return parseWebUrl(value)?.href ?? null;
}

export function getExclusionDomain(value) {
  const hostname = parseWebUrl(value)?.hostname.replace(/\.$/, '');
  return hostname ? getDomain(hostname, { allowPrivateDomains: true }) ?? hostname : null;
}

function normalizeRule(rule) {
  if (rule?.scope === 'url' || Object.values(widgetExclusionScopes).includes(rule?.scope)) {
    const value = normalizeExclusionUrl(rule.value);
    return value ? { scope: rule.scope, value } : null;
  }
  if (rule?.scope === 'domain' && typeof rule.value === 'string' && !/[/\\?#@\s]/.test(rule.value)) {
    const url = parseWebUrl(`https://${rule.value}`);
    const value = url?.hostname.replace(/\.$/, '');
    return value && !url.port ? { scope: 'domain', value } : null;
  }
  return null;
}

function normalizeRules(rules) {
  return Array.isArray(rules) ? rules.map(normalizeRule).filter(Boolean) : [];
}

export function findPageExclusion(rules, value) {
  const url = parseWebUrl(value);
  if (!url) return null;
  const host = url.hostname.replace(/\.$/, '');
  return rules.find(rule => rule.scope === 'domain' && (host === rule.value || host.endsWith(`.${rule.value}`)))
    ?? rules.find(rule => rule.scope === 'url' && url.href === rule.value)
    ?? null;
}

export function getHiddenWidgetTypes(rules, value) {
  const url = normalizeExclusionUrl(value);
  return Object.keys(widgetExclusionScopes).filter(type => url !== null
    && rules.some(rule => rule.scope === widgetExclusionScopes[type] && rule.value === url));
}

export async function loadPageExclusions(chromeApi = globalThis.chrome) {
  const values = await chromeApi?.storage?.local?.get(pageExclusionsKey);
  return normalizeRules(values?.[pageExclusionsKey]);
}

export function observePageExclusions(onChanged, chromeApi = globalThis.chrome) {
  const events = chromeApi?.storage?.onChanged;
  const receive = (changes, area) => {
    if (area === 'local' && Object.hasOwn(changes, pageExclusionsKey)) {
      onChanged(normalizeRules(changes[pageExclusionsKey].newValue));
    }
  };
  events?.addListener(receive);
  return () => events?.removeListener(receive);
}

export function setPageExclusion(rule, excluded, chromeApi = globalThis.chrome) {
  return setPageExclusions([rule], excluded, chromeApi);
}

export async function setPageExclusions(changedRules, excluded, chromeApi = globalThis.chrome) {
  const normalized = changedRules.map(normalizeRule);
  if (normalized.includes(null)) throw new Error('Atlas cannot save an exclusion for this page.');
  const storage = chromeApi?.storage?.local;
  if (!storage) throw new Error('Atlas settings are unavailable.');

  const update = async () => {
    const rules = await loadPageExclusions(chromeApi);
    const next = rules.filter(({ scope, value }) =>
      !normalized.some(rule => rule.scope === scope && rule.value === value));
    if (excluded) next.push(...normalized);
    await storage.set({ [pageExclusionsKey]: next });
    return next;
  };

  // Popup and Options share this origin. Serialize overlapping edits so an
  // edit in one view cannot discard a rule just saved by the other.
  const locks = globalThis.navigator?.locks;
  return locks ? locks.request(pageExclusionsKey, update) : update();
}
