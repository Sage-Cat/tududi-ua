'use strict';

const CalendarProvider = require('./CalendarProvider');

/**
 * Placeholder for two-way calendar sync over CalDAV. Not implemented.
 *
 * What exists today: backend/modules/caldav syncs tasks (VTODO) only. A
 * provider for events (VEVENT) would need, in this order:
 *   1. listCalendars: PROPFIND on the calendar home set, keep collections
 *      that support VEVENT.
 *   2. fetchEvents: REPORT calendar-query for the range with expand, or fetch
 *      and expand locally with calendar-feeds/icsEvents.eventsForRange.
 *   3. write (capabilities.write = true): PUT/DELETE a VEVENT with If-Match on
 *      the ETag; schedule_task would then also create the event.
 * Proton Calendar has no CalDAV endpoint, so this would serve Nextcloud,
 * Fastmail, iCloud and the like, not Proton.
 *
 * Until then the provider reports read: false, write: false and
 * implemented: false, so the API and the UI never offer it as a source.
 */
class CalDavProvider extends CalendarProvider {
    constructor() {
        super({
            id: 'caldav',
            label: 'CalDAV',
            capabilities: { read: false, write: false },
            implemented: false,
        });
    }

    async listCalendars() {
        return [];
    }

    async fetchEvents() {
        return { events: [], errors: [], stale: [] };
    }
}

module.exports = CalDavProvider;
