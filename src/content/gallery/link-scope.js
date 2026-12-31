// Reads which gallery image a link opens. The profile's path is fixed text
// around the gallery key and a position that starts at 1.
function linkPathParts(profile) {
  const [beforeKey, afterKey] = profile.gallery.linkPath.split('{key}');
  return { item: `${beforeKey}${profile.galleryKey}`, position: afterKey.replace('{index}', '') };
}
function pagePath(value, profile) {
  try {
    const url = new URL(value, profile.url);
    return url.origin === new URL(profile.url).origin ? url.pathname : null;
  } catch { return null; }
}

export function isLinkGallery(profile) {
  return profile?.gallery?.kind === 'links' && Boolean(profile.galleryKey);
}
// Opening or changing the photo in a viewer also changes the page's path.
export function isLinkGalleryPage(profile, href) {
  const path = pagePath(href, profile);
  return path !== null && `${path}/`.includes(`${linkPathParts(profile).item}/`);
}
export function linkGalleryPosition(profile, href) {
  const { item, position } = linkPathParts(profile);
  const path = pagePath(href, profile);
  const start = path?.indexOf(`${item}${position}`) ?? -1;
  if (start < 0) return null;
  const value = path.slice(start + item.length + position.length);
  return /^[1-9]\d{0,3}$/.test(value) ? Number(value) : null;
}

// Another item can quote this gallery and repeat some of its links. The
// gallery's own item is the one that links to the most images.
export function linkGalleryItems(profile, documentContext) {
  const groups = new Map();
  for (const link of documentContext?.querySelectorAll?.(profile.gallery.linkSelector) ?? []) {
    const position = linkGalleryPosition(profile, link.href);
    const root = position === null ? null : link.closest(profile.gallery.rootSelector);
    if (!root) continue;
    if (!groups.has(root)) groups.set(root, new Map());
    const links = groups.get(root);
    links.set(position, [...(links.get(position) ?? []), link]);
  }
  let largest = { root: null, links: new Map() };
  for (const [root, links] of groups) if (links.size > largest.links.size) largest = { root, links };
  return largest;
}
export function hasUnsupportedLinkGalleryMedia(profile, root) {
  return root.querySelector(profile.gallery.unsupportedSelector) !== null;
}

// Linked images normally only show the state of the page they open. Images of
// the current page's own gallery can be reacted to where they are.
export function linkGalleryImageUrl(profile, element) {
  if (!isLinkGallery(profile)) return null;
  const link = element?.closest?.('a[href]');
  if (!link || linkGalleryPosition(profile, link.href) === null) return null;
  const documentContext = element.ownerDocument;
  if (documentContext.querySelector(profile.gallery.viewerSelector)) return null;
  const { root, links } = linkGalleryItems(profile, documentContext);
  return links.size > 1 && root.contains(link) ? new URL(link.href).href : null;
}
