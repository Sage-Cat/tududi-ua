'use strict';

/**
 * A source of calendar events.
 *
 * A provider says what it can do through `capabilities`:
 *   read  - events can be fetched into Tududi
 *   write - Tududi can create or change events there (two-way)
 *
 * Methods:
 *   listCalendars(user)             -> [{ uid, name, color, ... }]
 *   fetchEvents(user, { start, end, refresh, shownOnly })
 *                                   -> { events, errors, stale }
 *       start/end are YYYY-MM-DD in the user's timezone, both inclusive.
 *       Every event carries date, title, all_day, busy, start_minute,
 *       end_minute (minutes after local midnight, clipped to the day),
 *       feed_uid / feed_name and color.
 *
 * Only `read` providers exist today. Writing back (CalDAV) is described in
 * CalDavProvider.js; until it exists nothing in Tududi pretends to change a
 * calendar.
 */
class CalendarProvider {
    constructor({ id, label, capabilities, implemented = true }) {
        this.id = id;
        this.label = label;
        this.capabilities = { read: false, write: false, ...capabilities };
        this.implemented = implemented;
    }

    // 'read_only', 'two_way' or 'unavailable', for labels in the API and the UI.
    get mode() {
        if (!this.implemented) return 'unavailable';
        return this.capabilities.write ? 'two_way' : 'read_only';
    }

    describe() {
        return {
            id: this.id,
            label: this.label,
            capabilities: { ...this.capabilities },
            mode: this.mode,
            implemented: this.implemented,
        };
    }

    async listCalendars() {
        throw new Error(`${this.id}: listCalendars is not implemented`);
    }

    async fetchEvents() {
        throw new Error(`${this.id}: fetchEvents is not implemented`);
    }
}

module.exports = CalendarProvider;
