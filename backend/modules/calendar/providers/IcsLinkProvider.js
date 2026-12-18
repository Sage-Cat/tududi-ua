'use strict';

const CalendarProvider = require('./CalendarProvider');
const calendarFeedsService = require('../../calendar-feeds/service');

// Calendars added by their ICS address (Proton "Share with anyone", Google
// secret address, Apple, Nextcloud...). One-way: Tududi reads the address
// and never writes to it.
class IcsLinkProvider extends CalendarProvider {
    constructor() {
        super({
            id: 'ics',
            label: 'ICS link',
            capabilities: { read: true, write: false },
        });
    }

    async listCalendars(user) {
        return calendarFeedsService.list(user.id);
    }

    async fetchEvents(user, { start, end, refresh = false, shownOnly = true }) {
        return calendarFeedsService.eventsBetween(user, start, end, {
            refresh,
            shownOnly,
        });
    }
}

module.exports = IcsLinkProvider;
