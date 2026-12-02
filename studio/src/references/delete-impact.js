import {
    BULK_PUBLISH_PROJECT_MODEL_PATH,
    BULK_PUBLISH_PROJECTS_FOLDER,
    PROMOTION_MODEL_PATH,
    ROOT_PATH,
    TAG_PROMOTION_PREFIX,
    TRANSLATION_PROJECT_MODEL_PATH,
} from '../constants.js';
import { processConcurrently, VARIATIONS_CONCURRENCY_LIMIT } from '../common/utils/item-loading.js';
import {
    findPromotionProjectIdByTag,
    getPromoNameFromPromoVariationPath,
    getPromotionTagFromFragment,
    isPromoVariationPath,
} from '../promotions/promotion-model.js';
import * as promotionsRepository from '../promotions/promotions-repository.js';
import {
    bucketReferences,
    getFragmentTokens,
    getReferencingItems,
    isExcludedReference,
    isSelfLocaleVariationPath,
} from './references-repository.js';
import { canFetchFragmentUsage, fetchFragmentsUsage, resolveRegion } from './usage-repository.js';

export const DELETE_IMPACT_TIMEOUT_MS = 10_000;

const PROJECT_FOLDERS = [
    { pattern: new RegExp(`^${ROOT_PATH}/promotions/`), modelPath: PROMOTION_MODEL_PATH },
    { pattern: new RegExp(`^${ROOT_PATH}/[^/]+/translations/`), modelPath: TRANSLATION_PROJECT_MODEL_PATH },
    {
        pattern: new RegExp(`^${ROOT_PATH}/[^/]+/${BULK_PUBLISH_PROJECTS_FOLDER}/`),
        modelPath: BULK_PUBLISH_PROJECT_MODEL_PATH,
    },
];

/**
 * Model of a project, inferred from the folder it is stored in. The POST `referencedBy` endpoint
 * returns no model, so this classifies a parent whose fragment could not be resolved.
 *
 * @param {string} path
 * @returns {{ path: string }|undefined}
 */
function getProjectModelFromFolder(path) {
    const folder = PROJECT_FOLDERS.find(({ pattern }) => pattern.test(path));
    return folder ? { path: folder.modelPath } : undefined;
}

/**
 * Runs `work` with an abort controller that fires on the caller's abort or after `timeoutMs`, and
 * settles as soon as it fires, even if `work` ignores the signal. `work` is not started once the
 * caller has aborted.
 *
 * @template T
 * @param {AbortController} abortController
 * @param {number} timeoutMs
 * @param {(controller: AbortController) => Promise<T>} work
 * @returns {Promise<T>}
 */
export async function withDeadline(abortController, timeoutMs, work) {
    abortController.signal.throwIfAborted();
    const signal = AbortSignal.any([abortController.signal, AbortSignal.timeout(timeoutMs)]);
    const controller = new AbortController();
    let abort;
    const aborted = new Promise((resolve, reject) => {
        abort = () => {
            controller.abort(signal.reason);
            reject(signal.reason);
        };
        signal.addEventListener('abort', abort, { once: true });
    });
    try {
        return await Promise.race([work(controller), aborted]);
    } finally {
        signal.removeEventListener('abort', abort);
    }
}

/**
 * Lists the parents the POST `referencedBy` endpoint knows about but the GET-by-id endpoint missed,
 * resolved to their fragment for `id` and `model`. A parent that cannot be resolved keeps its POST
 * title and a model inferred from its folder, and gets no link. A locale variation of the fragment
 * is dropped by its path before resolving, since the POST gives it no model to exclude it by.
 *
 * @returns {Promise<Array<Object>>}
 */
async function resolveMissingReferrers(aem, parentReferences, knownPaths, fragmentTokens, deadline) {
    const missing = parentReferences
        .filter(({ path }) => {
            if (knownPaths.has(path)) return false;
            knownPaths.add(path);
            return true;
        })
        .map(({ path, title }) => ({ path, title, model: getProjectModelFromFolder(path) }))
        .filter(
            (reference) =>
                !isExcludedReference(reference, fragmentTokens) &&
                (reference.model || !isSelfLocaleVariationPath(reference.path, fragmentTokens)),
        );
    const resolved = await processConcurrently(
        missing,
        async (reference) => {
            try {
                const fragment = await deadline((controller) =>
                    aem.sites.cf.fragments.getByPath(reference.path, { references: 'none', signal: controller.signal }),
                );
                return { ...reference, id: fragment.id, title: fragment.title ?? reference.title, model: fragment.model };
            } catch {
                return reference;
            }
        },
        VARIATIONS_CONCURRENCY_LIMIT,
    );
    return resolved.filter((reference) => !isExcludedReference(reference, fragmentTokens));
}

/**
 * Looks up the fragment being deleted with both `referencedBy` endpoints, adding the parents only
 * the POST finds. Either endpoint failing is reported as `error`, keeping what the other found.
 *
 * @returns {Promise<{ items: Array<Object>, error?: Error }>}
 */
async function lookUpFragment(aem, fragment, ignoredPaths, deadline) {
    const [byId, byPath] = await Promise.allSettled([
        deadline((controller) => getReferencingItems(aem, fragment, { signal: controller.signal })),
        deadline((controller) => aem.sites.cf.fragments.getReferencedBy(fragment.path, controller)),
    ]);
    const found = byId.status === 'fulfilled' ? byId.value : [];
    const error = byId.reason ?? byPath.reason;
    if (byPath.status === 'rejected') return { items: found, error };
    const knownPaths = new Set([...ignoredPaths, ...found.map(({ path }) => path)]);
    const fragmentTokens = getFragmentTokens(fragment);
    const missing = await resolveMissingReferrers(aem, byPath.value.parentReferences, knownPaths, fragmentTokens, deadline);
    return { items: [...found, ...missing], error };
}

/**
 * Resolves the id of each variation deleted with the fragment, by path when the fragment's references
 * do not carry it, so every id is known before any `referencedBy` lookup finishes.
 *
 * @returns {Promise<Map<string, { id?: string, error?: Error }>>}
 */
async function resolveVariationIds(aem, paths, idsByPath, deadline) {
    const ids = await processConcurrently(
        paths,
        async (path) => {
            const knownId = idsByPath.get(path);
            if (knownId) return { id: knownId };
            try {
                const { id } = await deadline((controller) =>
                    aem.sites.cf.fragments.getByPath(path, { references: 'none', signal: controller.signal }),
                );
                return { id };
            } catch (error) {
                return { error };
            }
        },
        VARIATIONS_CONCURRENCY_LIMIT,
    );
    return new Map(paths.map((path, index) => [path, ids[index]]));
}

/**
 * Looks up a variation deleted with the fragment by its resolved id.
 *
 * @returns {Promise<{ items: Array<Object>, error?: Error }>}
 */
async function lookUpVariation(aem, path, { id, error }, deadline) {
    if (error) return { items: [], error };
    try {
        return { items: await deadline((controller) => getReferencingItems(aem, { id, path }, { signal: controller.signal })) };
    } catch (lookupError) {
        return { items: [], error: lookupError };
    }
}

/**
 * Merges the pages that requested any of the targets into one list, busiest first. A page requested
 * through several targets is listed once with its requests summed, and `via` names the variations it
 * requested (none when it requested the fragment itself), in path order. Its region is resolved
 * again from the requests each target's region sent it, so it falls back to Global when no region
 * dominates the merged traffic.
 *
 * @param {Array<{ path: string|null, usage: { updatedAt: string|null, pages: Array<Object> } }>} targets
 * @returns {{ updatedAt: string|null, pages: Array<Object> }}
 */
export function mergeUsagePages(targets) {
    const pages = new Map();
    let updatedAt = null;
    const orderedTargets = [...targets].sort((a, b) => (a.path ?? '').localeCompare(b.path ?? ''));
    for (const { path, usage } of orderedTargets) {
        if (usage.updatedAt && (!updatedAt || usage.updatedAt > updatedAt)) updatedAt = usage.updatedAt;
        for (const page of usage.pages) {
            const key = `${page.url}#${page.locale}`;
            const merged = pages.get(key);
            if (!merged) {
                pages.set(key, {
                    ...page,
                    direct: !path,
                    via: new Set(path ? [path] : []),
                    requestsByRegion: { [page.region]: page.requests },
                });
                continue;
            }
            merged.requests += page.requests;
            merged.requestsByRegion[page.region] = (merged.requestsByRegion[page.region] ?? 0) + page.requests;
            merged.region = resolveRegion(null, merged.requests, merged.requestsByRegion);
            if (path) merged.via.add(path);
            else merged.direct = true;
        }
    }
    return {
        updatedAt,
        pages: Array.from(pages.values(), ({ direct, via, requestsByRegion, ...page }) => ({
            ...page,
            via: direct ? [] : [...via],
        })).sort((a, b) => b.requests - a.requests || a.url.localeCompare(b.url) || a.locale.localeCompare(b.locale)),
    };
}

/**
 * Lists the live pages that requested the fragment or a variation deleted with it, in one request.
 *
 * @returns {Promise<{ available: boolean, updatedAt?: string|null, pages?: Array<Object> }|null>} null when skipped
 */
async function findLivePages(fetchUsage, idsByTarget, deadline, signal) {
    if (!fetchUsage) return null;
    try {
        const response = await deadline((controller) => fetchUsage([...idsByTarget.keys()], { signal: controller.signal }));
        if (!response.available) return { available: false };
        const targets = Array.from(idsByTarget, ([id, path]) => ({ path, usage: response.items[id] }));
        return { available: true, ...mergeUsagePages(targets) };
    } catch (error) {
        if (signal.aborted) return null;
        console.error('Delete impact: live page lookup failed:', error);
        return { available: false };
    }
}

/**
 * Lists the promotion projects the fragment and the promo variations deleted with it belong to.
 * `referencedBy` never returns them: a project's `fragments` field holds the default card, so the
 * fragment's `mas:promotion/` tag, or the promotions folder of a deleted promo variation, is the only
 * link. A failed lookup is reported rather than thrown, so it does not discard the references found.
 *
 * @returns {Promise<{ referrers: Array<{ item: Object, via?: string }>, failed: boolean }>}
 */
async function findPromotionProjects(repository, fragment, variationsToDelete, deadline, signal) {
    const promotionTags = [
        { tagId: getPromotionTagFromFragment(fragment) },
        ...variationsToDelete
            .filter(isPromoVariationPath)
            .map((path) => ({ tagId: `${TAG_PROMOTION_PREFIX}${getPromoNameFromPromoVariationPath(path)}`, via: path })),
    ].filter(({ tagId }) => tagId);
    if (!promotionTags.length) return { referrers: [], failed: false };
    try {
        const projects = await deadline(() =>
            promotionsRepository.getPromotionProjectsForProbe(() => repository.loadPromotions({ rethrow: true })),
        );
        const referrers = promotionTags.flatMap(({ tagId, via }) => {
            const projectId = findPromotionProjectIdByTag(tagId, projects);
            const project = projects.find(({ id }) => id === projectId);
            return project ? [{ item: { ...project, model: { path: PROMOTION_MODEL_PATH } }, via }] : [];
        });
        return { referrers, failed: false };
    } catch (error) {
        if (signal.aborted) return { referrers: [], failed: false };
        console.error('Failed to resolve the promotion project:', error);
        return { referrers: [], failed: true };
    }
}

/**
 * Lists what deleting a fragment takes with it: the collections, cards and projects that reference the
 * fragment or any of the variations deleted with it, bucketed for display.
 *
 * Every target (the fragment and each variation) is looked up with the GET-by-id `referencedBy`
 * endpoint, a few at a time. The GET under-reports heavily referenced fragments, so the fragment
 * itself is also looked up with the POST endpoint, and the parents only the POST finds are added.
 * Referrers that are deleted too (or the parent of a deleted variation) are dropped; one referenced
 * by several targets is listed once, with `via` naming the variations it was reached through (none
 * when it references the fragment itself). Promotion projects, which `referencedBy` never returns,
 * are matched by the fragment's promotion tag and by the folder of each promo variation deleted with it.
 *
 * Variation ids missing from the fragment's references are resolved by path first. One batched
 * `fragment-usage` request, run alongside the `referencedBy` lookups, then lists the live pages that
 * requested the fragment or any variation with a known id (`usage`, see `mergeUsagePages`). It is
 * skipped, leaving `usage` null, when Studio has no IO backend.
 *
 * Every request is aborted after `timeoutMs`. A target whose lookup fails is listed in
 * `failedTargets` instead of failing the whole load, so the result is always usable. Once
 * `abortController` aborts, the remaining targets are skipped and none is reported as failed.
 *
 * @param {import('../mas-repository.js').MasRepository} repository
 * @param {Object} fragment the fragment being deleted
 * @param {string[]} variationsToDelete paths of the variations deleted with it
 * @param {Object} options
 * @param {AbortController} options.abortController
 * @param {string} [options.parentPath] parent of a variation being deleted; its link is removed, not the parent
 * @param {(progress: { checked: number, total: number }) => void} [options.onProgress]
 * @param {number} [options.timeoutMs]
 * @param {typeof fetchFragmentsUsage|null} [options.fetchUsage] live page lookup; null skips it
 * @returns {Promise<{ buckets: Array<Object>, usage: Object|null, checked: number, total: number, failedTargets: string[], promotionLookupFailed: boolean }>}
 */
export async function loadDeleteImpact(
    repository,
    fragment,
    variationsToDelete,
    {
        abortController,
        parentPath,
        onProgress,
        timeoutMs = DELETE_IMPACT_TIMEOUT_MS,
        fetchUsage = canFetchFragmentUsage() ? fetchFragmentsUsage : null,
    },
) {
    const { aem } = repository;
    const { signal } = abortController;
    const deadline = (work) => withDeadline(abortController, timeoutMs, work);
    const fragmentTokens = getFragmentTokens(fragment);
    const ignoredPaths = new Set([fragment.path, ...variationsToDelete, parentPath].filter(Boolean));
    const idsByPath = new Map((fragment.references ?? []).map((reference) => [reference.path, reference.id]));
    const referrers = new Map();
    const usageTargets = new Map([[fragment.id, null]]);
    const failedTargets = new Set();
    const total = variationsToDelete.length + 1;
    let checked = 0;

    const addReferrers = (items, viaPath) => {
        for (const item of items) {
            if (ignoredPaths.has(item.path)) continue;
            if (!referrers.has(item.path)) referrers.set(item.path, { item, direct: false, via: new Set() });
            const referrer = referrers.get(item.path);
            if (!referrer.item.id && item.id) referrer.item = item;
            if (viaPath) referrer.via.add(viaPath);
            else referrer.direct = true;
        }
    };

    const promotionLookup = findPromotionProjects(repository, fragment, variationsToDelete, deadline, signal);

    onProgress?.({ checked, total });
    const variationIds = await resolveVariationIds(aem, variationsToDelete, idsByPath, deadline);
    for (const [path, { id }] of variationIds) if (id) usageTargets.set(id, path);
    const liveLookup = findLivePages(fetchUsage, usageTargets, deadline, signal);
    await processConcurrently(
        [null, ...variationsToDelete],
        async (path) => {
            if (signal.aborted) return;
            const { items, error } = path
                ? await lookUpVariation(aem, path, variationIds.get(path), deadline)
                : await lookUpFragment(aem, fragment, ignoredPaths, deadline);
            if (signal.aborted) return;
            addReferrers(items, path);
            if (error) {
                const target = path ?? fragment.path;
                failedTargets.add(target);
                console.error('Delete impact: reference lookup failed for', target, error);
            }
            checked += 1;
            onProgress?.({ checked, total });
        },
        VARIATIONS_CONCURRENCY_LIMIT,
    );
    const [promotion, usage] = await Promise.all([promotionLookup, liveLookup]);
    for (const { item, via } of promotion.referrers) addReferrers([item], via);

    const items = Array.from(referrers.values(), ({ item, direct, via }) => ({ ...item, via: direct ? [] : [...via] }));
    return {
        buckets: bucketReferences(items, fragmentTokens, fragment.locale ?? fragmentTokens.parsedLocale),
        usage,
        checked,
        total,
        failedTargets: [...failedTargets],
        promotionLookupFailed: promotion.failed,
    };
}
