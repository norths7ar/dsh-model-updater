import { resolveModelsUrl } from "./endpoints.js";
export { MODEL_FIELDS, compareCatalog, mergeModels } from "./diff.js";
export { normalizeInputModalities as inputTypes, normalizeModelValues as modelValues, parseRemoteCatalog as parseCatalog, fetchRemoteCatalog as fetchCatalog, } from "./remote.js";
export function listingTarget(provider, profile) {
    const result = resolveModelsUrl(provider, profile);
    if (!result.ok)
        return { reason: result.reason };
    return {
        endpoint: result.url,
        api: result.protocol,
        ...(result.requiresAuth ? { requiresAuth: true } : {}),
    };
}
