import { deriveAssetMatchIdentity, deriveReferrerMatchIdentity } from '../shared/asset-match-identity.js';
import { browserPageContext } from './browser-page-context.js';
import { captureProviderIdentity } from './provider-identities.js';
import { assetStatusSource } from './asset-status-source.js';

export function decorateAssetWithMatchIdentity({
  asset,
  pageUrl,
  preferences,
  referrerUrl,
  siteDomain,
  documentContext = globalThis.document,
  pageContext = browserPageContext.get(pageUrl),
}) {
  const providerIdentity = captureProviderIdentity({ documentContext, pageUrl, pageContext });
  // A provider page can expose a gallery asset without an item UUID. Retain
  // its page for Desktop's provider-owned asset matching and status lookup.
  if (pageContext?.provider) asset = { ...asset, providerReferrerUrl: asset.linkUrl ?? pageUrl };
  if (providerIdentity) asset = { ...asset, providerIdentity, providerReferrerUrl: asset.linkUrl ?? pageUrl };
  const result = deriveAssetMatchIdentity({
    asset: asset.statusSource ? { ...asset, source: assetStatusSource(asset) } : asset,
    pageUrl,
    preferences,
    referrerUrl,
    siteDomain,
  });

  return result.matchIdentity === null
    ? asset
    : {
        ...asset,
        matchIdentity: result.matchIdentity,
        ...(pageContext?.preserveReferrer === true ? { providerReferrerUrl: result.rawReferrerUrl } : {}),
      };
}

export function decorateReferrerWithMatchIdentity({ asset, preferences }) {
  return { ...asset, matchIdentity: deriveReferrerMatchIdentity({ referrerUrl: asset.referrerUrl, preferences }) };
}

export function statusMatchItemForAsset(asset, variant) {
  if (!asset?.matchIdentity) {
    return null;
  }

  const targetKey = variant === 'referrer' ? asset.referrerUrl : assetStatusSource(asset);
  if (typeof targetKey !== 'string' || targetKey.trim() === '') {
    return null;
  }

  return {
    ...asset.matchIdentity,
    ...(asset.providerIdentity ? { provider_identity: asset.providerIdentity } : {}),
    lookup_id: lookupIdForTarget(variant, targetKey),
    ...(variant === 'asset' && asset.providerReferrerUrl ? {
      referrer_url: asset.providerReferrerUrl,
      asset_url: assetStatusSource(asset),
    } : {}),
  };
}

function lookupIdForTarget(variant, targetKey) {
  return `${variant}:${stableLookupHash(`${variant}\n${targetKey}`)}`;
}

function stableLookupHash(value) {
  let hash = 5381;

  for (let index = 0; index < value.length; index += 1) {
    hash = ((hash << 5) + hash + value.charCodeAt(index)) >>> 0;
  }

  return hash.toString(36);
}
