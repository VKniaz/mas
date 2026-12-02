/**
 * Fragment usage read action (MWPW-185891).
 *
 * Serves the pre-aggregated pages written by rollup.js. This path never touches Grafana, so it is
 * fast, cannot leak the service token, and cannot be made expensive by opening many fragments.
 *
 * Returns the pages that requested the fragment and, for each, the countries they were served
 * from, so the caller can group them by region.
 *
 * `{ fragmentIds: [...] }` reads up to MAX_BATCH_FRAGMENT_IDS fragments in one call, for the delete
 * dialog, which needs a card and all its variations at once. Each id gets the same body the
 * single-id request returns, minus `available` and `fragmentId`.
 */

const { Core } = require('@adobe/aio-sdk');
const stateLib = require('@adobe/aio-lib-state');

const { getBearerToken, isAllowed, parseOwBody } = require('../../utils.js');
const { FRAGMENT_ID_PATTERN, prunePages, toEpochHour, topPages } = require('./pages');
const { readUsage } = require('./state');
const { exposeRequestId } = require('../response-headers.js');

const MAX_BATCH_FRAGMENT_IDS = 100;

/** State reads in flight for a batch; a full batch takes ten rounds instead of a hundred. */
const BATCH_READ_CONCURRENCY = 10;

/**
 * The usage a fragment's record holds.
 *
 * No record means the rollup has never seen a request for this fragment. That is a real answer --
 * no page requested it -- not an error, so the UI shows an empty list rather than "unavailable".
 *
 * The rollup only prunes fragments it rewrites, so a fragment that went quiet keeps its old hours
 * until the record expires. Pruning here keeps the list true to its 7-day label.
 * @param {object|null} record stored usage record
 * @returns {{ updatedAt: string|null, pages: Array }}
 */
function toUsage(record) {
    const pages = prunePages(record?.pages || {}, toEpochHour(Date.now()));
    return { updatedAt: record?.updatedAt || null, pages: topPages(pages) };
}

/**
 * Reads usage for every id, sharing one State client.
 * @param {Array<string>} fragmentIds distinct, validated ids
 * @returns {Promise<object>} id -> usage
 */
async function readUsages(fragmentIds) {
    const state = await stateLib.init();
    const items = {};
    for (let start = 0; start < fragmentIds.length; start += BATCH_READ_CONCURRENCY) {
        const chunk = fragmentIds.slice(start, start + BATCH_READ_CONCURRENCY);
        const records = await Promise.all(chunk.map((fragmentId) => readUsage(fragmentId, state)));
        for (const [index, fragmentId] of chunk.entries()) {
            items[fragmentId] = toUsage(records[index]);
        }
    }
    return items;
}

function isValidBatch(fragmentIds) {
    return (
        Array.isArray(fragmentIds) &&
        fragmentIds.length > 0 &&
        fragmentIds.length <= MAX_BATCH_FRAGMENT_IDS &&
        fragmentIds.every((fragmentId) => typeof fragmentId === 'string' && FRAGMENT_ID_PATTERN.test(fragmentId))
    );
}

/**
 * @param {object} params action inputs
 * @returns {Promise<object>} usage for one fragment, or for each fragment of a batch
 */
async function main(params) {
    const logger = Core.Logger('fragment-usage', { level: params.LOG_LEVEL || 'info' });
    try {
        // `allowedClientId` is the package's Studio IMS client, so a valid token issued to any
        // other client is still refused.
        if (!(await isAllowed(getBearerToken(params), params.allowedClientId))) {
            return { statusCode: 401, body: 'Unauthorized: token is missing or invalid' };
        }

        // Fragment ids are UUIDs. Anything else is rejected rather than sanitised.
        const { fragmentId, fragmentIds } = parseOwBody(params);
        if (fragmentIds !== undefined) {
            if (!isValidBatch(fragmentIds)) {
                return {
                    statusCode: 400,
                    body: `fragmentIds must be 1 to ${MAX_BATCH_FRAGMENT_IDS} valid fragment ids`,
                };
            }
            return { statusCode: 200, body: { available: true, items: await readUsages([...new Set(fragmentIds)]) } };
        }
        if (!fragmentId || !FRAGMENT_ID_PATTERN.test(fragmentId)) {
            return { statusCode: 400, body: 'A valid fragmentId is required' };
        }

        return { statusCode: 200, body: { available: true, fragmentId, ...toUsage(await readUsage(fragmentId)) } };
    } catch (error) {
        logger.error('fragment usage read failed', error);
        return { statusCode: 500, body: 'ERROR in fragment usage' };
    }
}

exports.main = exposeRequestId(main);
