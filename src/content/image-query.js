// A provider can name a larger version of an image through its address. Only
// values the address already has are replaced, so other images stay as they are.
export function applyImageQuery(source, rule) {
  if (!rule) return source;
  try {
    const url = new URL(source);
    if (url.protocol !== 'https:' || !rule.hosts.includes(url.hostname) || !url.pathname.startsWith(rule.pathPrefix)) return source;
    let changed = false;
    for (const [name, value] of Object.entries(rule.replace)) {
      if (!url.searchParams.has(name) || url.searchParams.get(name) === value) continue;
      url.searchParams.set(name, value);
      changed = true;
    }
    return changed ? url.href : source;
  } catch { return source; }
}
