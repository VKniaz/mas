export const REFERENCES_CACHE_TTL_MS = 60_000;

const REQUEST_TIMEOUT_MS = 30_000;

/**
 * Shares bounded requests across callers and batch ids. Scope changes and clears forget cached
 * results without interrupting existing callers. Credentials are compared, never used as cache keys.
 */
export function createReferenceCache() {
    const entries = new Map();
    let currentScope = [];
    const clear = () => entries.clear();
    const forget = (request) => {
        for (const id of request.ids) {
            if (entries.get(id) === request) entries.delete(id);
        }
    };
    const start = (ids, load, now) => {
        const request = {
            ids,
            controller: new AbortController(),
            waiting: 0,
            settled: false,
            expiresAt: now + REFERENCES_CACHE_TTL_MS,
        };
        const { signal } = request.controller;
        let stop;
        const stopped = new Promise((resolve, reject) => {
            stop = () => {
                forget(request);
                reject(signal.reason);
            };
            signal.addEventListener('abort', stop, { once: true });
        });
        const timer = setTimeout(
            () => request.controller.abort(new DOMException('Reference lookup timed out', 'TimeoutError')),
            REQUEST_TIMEOUT_MS,
        );
        for (const id of ids) entries.set(id, request);
        request.promise = Promise.race([load(ids, request.controller), stopped])
            .then(
                (value) => {
                    if (value === null) forget(request);
                    return value;
                },
                (error) => {
                    forget(request);
                    throw error;
                },
            )
            .finally(() => {
                request.settled = true;
                clearTimeout(timer);
                signal.removeEventListener('abort', stop);
            });
        return request;
    };
    const wait = async (requestsById, signal) => {
        const requests = new Set(requestsById.values());
        for (const request of requests) request.waiting += 1;
        let waiting = true;
        let stopWaiting;
        const stopped = new Promise((resolve, reject) => {
            stopWaiting = () => {
                if (!waiting) return;
                waiting = false;
                signal?.removeEventListener('abort', stopWaiting);
                reject(signal?.reason);
                for (const request of requests) {
                    request.waiting -= 1;
                    if (!request.waiting && !request.settled) request.controller.abort(signal?.reason);
                }
            };
            signal?.addEventListener('abort', stopWaiting, { once: true });
            if (signal?.aborted) stopWaiting();
        });
        try {
            const values = Promise.all(Array.from(requestsById, async ([id, request]) => [id, await request.promise])).then(
                (items) => new Map(items),
            );
            return await Promise.race([values, stopped]);
        } finally {
            stopWaiting();
        }
    };
    const get = async (ids, { scope, signal, batchSize = 1, load }) => {
        signal?.throwIfAborted();
        if (scope.length !== currentScope.length || scope.some((value, index) => value !== currentScope[index])) {
            clear();
            currentScope = scope;
        }
        const now = Date.now();
        for (const [id, request] of entries) {
            if (request.settled && request.expiresAt <= now) entries.delete(id);
        }
        const missing = [...new Set(ids)].filter((id) => !entries.has(id));
        for (let index = 0; index < missing.length; index += batchSize) {
            start(missing.slice(index, index + batchSize), load, now);
        }
        return wait(new Map(ids.map((id) => [id, entries.get(id)])), signal);
    };
    return { get, clear };
}
