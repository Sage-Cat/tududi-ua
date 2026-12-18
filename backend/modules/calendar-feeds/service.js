'use strict';

const crypto = require('crypto');
const { CalendarFeed, User } = require('../../models');
const { logError } = require('../../services/logService');
const secretCipher = require('../../shared/crypto/secretCipher');
const { ValidationError, NotFoundError } = require('../../shared/errors');
const {
    getSafeTimezone,
    getCurrentDateInTimezone,
} = require('../../utils/timezone-utils');
const { fetchFeed, normalizeFeedUrl, FeedFetchError } = require('./fetcher');
const {
    parseCalendar,
    dropPastEvents,
    dayNumber,
    eventsForRange,
} = require('./icsEvents');
const moment = require('moment-timezone');

const CACHE_TTL_MS = 15 * 60 * 1000;
// A manual refresh still reuses a copy this fresh, so repeated clicks do
// not hammer the calendar host.
const MIN_REFRESH_MS = 30 * 1000;
const MAX_FEEDS_PER_USER = 10;
const MAX_RANGE_DAYS = 62;
const COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
const MAX_CACHED_RANGES = 12;
// One-off events that ended longer ago than this are not kept from a feed.
const KEEP_PAST_DAYS = 400;

function trimFeed(text) {
    const now = new Date();
    const today = dayNumber(
        now.getUTCFullYear(),
        now.getUTCMonth() + 1,
        now.getUTCDate()
    );
    return dropPastEvents(text, today - KEEP_PAST_DAYS);
}

function readFeed(text) {
    return parseCalendar(trimFeed(text));
}

// What counts as "the calendar changed": sources such as Proton stamp every
// event with a fresh DTSTAMP on each download, which says nothing about the
// events themselves.
function contentHash(trimmedText) {
    const normalized = trimmedText
        .split(/\r?\n/)
        .filter((line) => !/^DTSTAMP[;:]/i.test(line))
        .join('\n');
    return crypto.createHash('sha256').update(normalized).digest('hex');
}

// A copy older than this is reported as stale even without an error, e.g.
// when the background refresh is not running. Proton alone can lag 8 hours.
const STALE_AFTER_MS = 12 * 60 * 60 * 1000;
// Feeds refreshed per background run at the same time.
const REFRESH_CONCURRENCY = 4;

// Parsed feeds per process, keyed by feed uid, with the ranges already
// expanded from each copy. The copy itself lives in the database
// (snapshot_ics); this only saves parsing it again.
const cache = new Map();

function newCacheEntry(events, hash) {
    return { events, hash, ranges: new Map() };
}

// ok: fresh copy. error: the last attempt failed (the last good copy, if
// any, is still shown). stale: no error but the copy is old. pending: never
// fetched.
function feedStatus(feed) {
    if (!feed.last_fetched_at) return feed.last_error ? 'error' : 'pending';
    if (feed.last_error) return 'error';
    const age = Date.now() - new Date(feed.last_fetched_at).getTime();
    return age > STALE_AFTER_MS ? 'stale' : 'ok';
}

function serializeFeed(feed) {
    return {
        uid: feed.uid,
        name: feed.name,
        url_host: feed.url_host,
        color: feed.color,
        last_fetched_at: feed.last_fetched_at,
        last_attempt_at: feed.last_attempt_at,
        last_changed_at: feed.last_changed_at,
        last_error: feed.last_error,
        show_on_calendar: feed.show_on_calendar,
        has_snapshot: Boolean(feed.snapshot_ics),
        status: feedStatus(feed),
        provider: 'ics',
        mode: 'read_only',
    };
}

function validateName(name) {
    if (typeof name !== 'string' || !name.trim()) {
        throw new ValidationError('Give the calendar a name');
    }
    return name.trim().slice(0, 100);
}

function validateColor(color) {
    if (color === undefined || color === null || color === '') return null;
    if (typeof color !== 'string' || !COLOR_PATTERN.test(color)) {
        throw new ValidationError('color must be a #rrggbb value');
    }
    return color;
}

function encryptUrl(url) {
    if (!secretCipher.hasKeyMaterial()) {
        throw new ValidationError(
            'Cannot save a calendar address: set TUDUDI_ENCRYPTION_KEY (or TUDUDI_SESSION_SECRET) on the server first'
        );
    }
    return secretCipher.encrypt(url);
}

// Fetches and parses once up front so a wrong or private address is
// rejected when it is added, not later on the Today page.
async function loadAndCheck(url) {
    try {
        const { text } = await fetchFeed(url);
        const trimmed = trimFeed(text);
        return {
            trimmed,
            hash: contentHash(trimmed),
            events: parseCalendar(trimmed),
        };
    } catch (err) {
        if (err instanceof FeedFetchError) {
            throw new ValidationError(err.message);
        }
        throw new ValidationError('That address did not return a calendar');
    }
}

async function findOwned(userId, uid) {
    const feed = await CalendarFeed.findOne({
        where: { user_id: userId, uid },
    });
    if (!feed) throw new NotFoundError('Calendar not found');
    return feed;
}

async function list(userId) {
    const feeds = await CalendarFeed.findAll({
        where: { user_id: userId },
        order: [['created_at', 'ASC']],
    });
    return feeds.map(serializeFeed);
}

async function create(userId, body = {}) {
    const count = await CalendarFeed.count({ where: { user_id: userId } });
    if (count >= MAX_FEEDS_PER_USER) {
        throw new ValidationError(
            `You can add up to ${MAX_FEEDS_PER_USER} calendars`
        );
    }

    const name = validateName(body.name);
    const color = validateColor(body.color);
    const url = normalizeFeedUrl(body.url);
    const loaded = await loadAndCheck(url);
    const now = new Date();

    const feed = await CalendarFeed.create({
        user_id: userId,
        name,
        color,
        url_encrypted: encryptUrl(url),
        url_host: new URL(url).host,
        ...snapshotFields(loaded, now),
    });
    cache.set(feed.uid, newCacheEntry(loaded.events, loaded.hash));
    return serializeFeed(feed);
}

async function update(userId, uid, body = {}) {
    const feed = await findOwned(userId, uid);
    const updates = {};
    if (body.name !== undefined) updates.name = validateName(body.name);
    if (body.color !== undefined) updates.color = validateColor(body.color);
    if (body.show_on_calendar !== undefined) {
        if (typeof body.show_on_calendar !== 'boolean') {
            throw new ValidationError('show_on_calendar must be true or false');
        }
        updates.show_on_calendar = body.show_on_calendar;
    }
    if (body.url !== undefined && body.url !== '') {
        const url = normalizeFeedUrl(body.url);
        const loaded = await loadAndCheck(url);
        updates.url_encrypted = encryptUrl(url);
        updates.url_host = new URL(url).host;
        Object.assign(updates, snapshotFields(loaded, new Date()));
        cache.set(feed.uid, newCacheEntry(loaded.events, loaded.hash));
    }
    await feed.update(updates);
    return serializeFeed(feed);
}

async function remove(userId, uid) {
    const feed = await findOwned(userId, uid);
    cache.delete(feed.uid);
    await feed.destroy();
}

// Columns that hold a freshly fetched copy of a feed.
function snapshotFields(loaded, now) {
    return {
        snapshot_ics: loaded.trimmed,
        content_hash: loaded.hash,
        etag: loaded.etag ?? null,
        last_modified_header: loaded.lastModified ?? null,
        last_fetched_at: now,
        last_attempt_at: now,
        last_changed_at: now,
        last_error: null,
    };
}

// Fetches the feed once and keeps the result. A copy that did not change
// (304, or the same content) only moves the fetch times. A failure records
// the error and leaves the last good copy in place. Resolves to the feed.
async function refreshFeed(feed) {
    const now = new Date();
    try {
        const url = secretCipher.decrypt(feed.url_encrypted);
        const haveCopy = Boolean(feed.snapshot_ics);
        const result = await fetchFeed(url, {
            etag: haveCopy ? feed.etag : null,
            lastModified: haveCopy ? feed.last_modified_header : null,
        });
        if (result.notModified && haveCopy) {
            await feed.update({
                last_fetched_at: now,
                last_attempt_at: now,
                last_error: null,
            });
            return feed;
        }

        const trimmed = trimFeed(result.text);
        const hash = contentHash(trimmed);
        if (haveCopy && hash === feed.content_hash) {
            await feed.update({
                etag: result.etag,
                last_modified_header: result.lastModified,
                last_fetched_at: now,
                last_attempt_at: now,
                last_error: null,
            });
            return feed;
        }

        const events = parseCalendar(trimmed);
        await feed.update(
            snapshotFields(
                {
                    trimmed,
                    hash,
                    etag: result.etag,
                    lastModified: result.lastModified,
                },
                now
            )
        );
        cache.set(feed.uid, newCacheEntry(events, hash));
    } catch (err) {
        const message =
            err instanceof FeedFetchError
                ? err.message
                : 'Could not read this calendar';
        try {
            await feed.update({ last_error: message, last_attempt_at: now });
        } catch (updateErr) {
            logError('Could not record a calendar feed error', updateErr);
        }
    }
    return feed;
}

// The parsed copy of what the database holds, or null when there is none.
function entryOf(feed) {
    const cached = cache.get(feed.uid);
    if (cached && cached.hash === feed.content_hash) return cached;
    if (!feed.snapshot_ics) return null;
    try {
        const entry = newCacheEntry(
            parseCalendar(feed.snapshot_ics),
            feed.content_hash
        );
        cache.set(feed.uid, entry);
        return entry;
    } catch {
        return null;
    }
}

async function loadFeedEntry(feed, refresh = false) {
    const maxAge = refresh ? MIN_REFRESH_MS : CACHE_TTL_MS;
    const lastAttempt = feed.last_attempt_at || feed.last_fetched_at;
    const fresh =
        feed.snapshot_ics &&
        lastAttempt &&
        Date.now() - new Date(lastAttempt).getTime() < maxAge;
    if (!fresh) await refreshFeed(feed);

    // After a failed attempt the last good copy is still shown rather than
    // an empty day; the error stays on the feed for the UI.
    const entry = entryOf(feed);
    if (!entry) {
        throw new FeedFetchError(
            feed.last_error || 'Could not read this calendar'
        );
    }
    return entry;
}

// Background job: keeps every feed's stored copy up to date so events do not
// wait for someone to open the app, and a source that is down is noticed.
async function refreshAll({ concurrency = REFRESH_CONCURRENCY } = {}) {
    // Feeds of people who switched the Calendar feature off, and feeds
    // hidden from the calendar, are left alone.
    const all = await CalendarFeed.findAll({
        where: { show_on_calendar: true },
        include: [{ model: User, as: 'User', attributes: ['id', 'features'] }],
        order: [['id', 'ASC']],
    });
    const feeds = all.filter((feed) => {
        let features = feed.User?.features;
        if (typeof features === 'string') {
            try {
                features = JSON.parse(features);
            } catch {
                features = null;
            }
        }
        return features?.calendar_enabled === true;
    });
    let next = 0;
    const worker = async () => {
        while (next < feeds.length) {
            const feed = feeds[next++];
            try {
                await refreshFeed(feed);
            } catch (err) {
                // One feed failing to record its error must not stop the rest
                logError(`Calendar feed refresh failed for ${feed.uid}`, err);
            }
        }
    };
    await Promise.all(
        Array.from({ length: Math.min(concurrency, feeds.length) }, worker)
    );
    return { refreshed: feeds.length };
}

async function refreshOne(userId, uid) {
    const feed = await findOwned(userId, uid);
    // Pressing the button again at once shows the state as it is.
    const last = feed.last_attempt_at
        ? new Date(feed.last_attempt_at).getTime()
        : 0;
    if (Date.now() - last >= MIN_REFRESH_MS) await refreshFeed(feed);
    return serializeFeed(feed);
}

function expandedRange(entry, startDate, endDate, timezone) {
    const key = `${startDate}|${endDate}|${timezone}`;
    let expanded = entry.ranges.get(key);
    if (!expanded) {
        expanded = eventsForRange(entry.events, startDate, endDate, timezone);
        if (entry.ranges.size >= MAX_CACHED_RANGES) {
            entry.ranges.delete(entry.ranges.keys().next().value);
        }
        entry.ranges.set(key, expanded);
    }
    return expanded;
}

function validDay(value, name) {
    if (!moment(value, 'YYYY-MM-DD', true).isValid()) {
        throw new ValidationError(`${name} must be a YYYY-MM-DD date`);
    }
    return value;
}

async function eventsBetween(
    user,
    startDate,
    endDate,
    { refresh = false, shownOnly = false } = {}
) {
    const timezone = getSafeTimezone(user.timezone);

    const where = { user_id: user.id };
    if (shownOnly) where.show_on_calendar = true;
    const feeds = await CalendarFeed.findAll({
        where,
        order: [['created_at', 'ASC']],
    });

    const events = [];
    const errors = [];
    // Feeds shown from a stored copy that is old or failed its last fetch.
    const stale = [];
    await Promise.all(
        feeds.map(async (feed) => {
            try {
                const entry = await loadFeedEntry(feed, refresh);
                const status = feedStatus(feed);
                if (status !== 'ok') {
                    stale.push({
                        feed_uid: feed.uid,
                        feed_name: feed.name,
                        status,
                        last_fetched_at: feed.last_fetched_at,
                        last_changed_at: feed.last_changed_at,
                        message: feed.last_error,
                    });
                }
                for (const event of expandedRange(
                    entry,
                    startDate,
                    endDate,
                    timezone
                )) {
                    events.push({
                        ...event,
                        feed_uid: feed.uid,
                        feed_name: feed.name,
                        color: feed.color,
                    });
                }
            } catch (err) {
                errors.push({ feed_uid: feed.uid, message: err.message });
            }
        })
    );

    events.sort((a, b) => {
        if (a.date !== b.date) return a.date < b.date ? -1 : 1;
        if (a.all_day !== b.all_day) return a.all_day ? -1 : 1;
        return (a.start_minute ?? 0) - (b.start_minute ?? 0);
    });

    return { events, errors, stale };
}

// The day view feeds Today, the planner and the AI draft, so a calendar
// switched off in Profile -> Calendars is left out of all three.
async function eventsForDay(user, date, { refresh = false } = {}) {
    const day = date
        ? validDay(date, 'date')
        : getCurrentDateInTimezone(getSafeTimezone(user.timezone));
    const { events, errors, stale } = await eventsBetween(user, day, day, {
        refresh,
        shownOnly: true,
    });
    return {
        date: day,
        events: events.map(({ date: _date, ...event }) => event),
        errors,
        stale,
    };
}

// Feeds hidden from the Calendar page are still returned: the page filters
// them client-side so a toggle is instant.
async function eventsForRangeOfDays(
    user,
    start,
    end,
    { refresh = false } = {}
) {
    validDay(start, 'start');
    validDay(end, 'end');
    const days = moment(end).diff(moment(start), 'days');
    if (days < 0) {
        throw new ValidationError('end must not be before start');
    }
    if (days >= MAX_RANGE_DAYS) {
        throw new ValidationError(
            `Ask for at most ${MAX_RANGE_DAYS} days at a time`
        );
    }
    const result = await eventsBetween(user, start, end, { refresh });
    return { start, end, ...result };
}

function clearCache() {
    cache.clear();
}

module.exports = {
    feedStatus,
    serializeFeed,
    refreshAll,
    refreshOne,
    list,
    create,
    update,
    remove,
    eventsBetween,
    eventsForDay,
    eventsForRangeOfDays,
    clearCache,
};
