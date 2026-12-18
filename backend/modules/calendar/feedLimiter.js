'use strict';

// Fixed-window counters for the public task feed. Kept in this file, not in
// express-rate-limit: behind a proxy such as Tailscale Funnel every request
// has the same client address, so a per-address limit would let one caller
// shut every subscriber out, and the library's address checks would turn a
// proxy setting into a 500 for anonymous callers.
//
// Buckets: one per valid token (keyed by the token's hash, never the token)
// and one shared bucket for every unknown or malformed address. Guessing
// therefore never uses up a real subscriber's budget.

const WINDOW_MS = 60 * 1000;
const VALID_LIMIT = 30;
const UNKNOWN_LIMIT = 60;
const MAX_BUCKETS = 10000;

const buckets = new Map();

// True while the bucket is within its limit for this window.
function allow(key, limit, now = Date.now()) {
    let bucket = buckets.get(key);
    if (!bucket || now - bucket.start >= WINDOW_MS) {
        if (buckets.size >= MAX_BUCKETS) {
            for (const [k, b] of buckets) {
                if (now - b.start >= WINDOW_MS) buckets.delete(k);
            }
            if (buckets.size >= MAX_BUCKETS) buckets.clear();
        }
        bucket = { start: now, count: 0 };
        buckets.set(key, bucket);
    }
    bucket.count += 1;
    return bucket.count <= limit;
}

const allowUnknown = (now) => allow('unknown', UNKNOWN_LIMIT, now);
const allowToken = (tokenHash, now) =>
    allow(`token:${tokenHash}`, VALID_LIMIT, now);

function reset() {
    buckets.clear();
}

module.exports = {
    WINDOW_MS,
    VALID_LIMIT,
    UNKNOWN_LIMIT,
    allowUnknown,
    allowToken,
    reset,
};
