'use strict';

// Writes iCalendar (RFC 5545) text: escaping, folding and a VTIMEZONE built
// from the timezone database, so clients that do not know the zone still
// place events right.

const moment = require('moment-timezone');

const CRLF = '\r\n';

function escapeText(value) {
    return String(value ?? '')
        .replace(/\\/g, '\\\\')
        .replace(/;/g, '\\;')
        .replace(/,/g, '\\,')
        .replace(/\r\n|\r|\n/g, '\\n');
}

// Lines longer than 75 octets continue on the next line after a space.
// Splits fall between characters, never inside a multi-byte one.
function foldLine(line) {
    if (Buffer.byteLength(line, 'utf8') <= 75) return line;
    const parts = [];
    let current = '';
    let size = 0;
    let limit = 75;
    for (const char of line) {
        const bytes = Buffer.byteLength(char, 'utf8');
        if (size + bytes > limit) {
            parts.push(current);
            current = '';
            size = 0;
            limit = 74;
        }
        current += char;
        size += bytes;
    }
    parts.push(current);
    return parts.join(`${CRLF} `);
}

const pad = (n, width = 2) => String(n).padStart(width, '0');

const formatUtc = (date) => moment.utc(date).format('YYYYMMDD[T]HHmmss[Z]');
const formatLocal = (m) => m.format('YYYYMMDD[T]HHmmss');
const formatDate = (dateString) => dateString.replace(/-/g, '');

function formatOffset(minutesEast) {
    const sign = minutesEast < 0 ? '-' : '+';
    const abs = Math.abs(minutesEast);
    return `${sign}${pad(Math.floor(abs / 60))}${pad(abs % 60)}`;
}

// VTIMEZONE for `timezone` covering [from, to]: the offset in force at the
// start plus every change inside the range, each as its own observance.
function vtimezone(timezone, from, to) {
    const zone = moment.tz.zone(timezone);
    const lines = ['BEGIN:VTIMEZONE', `TZID:${timezone}`];
    // moment's offsets are minutes WEST of UTC.
    const eastAt = (ms) => -zone.utcOffset(ms);
    const nameAt = (ms) => zone.abbr(ms);
    const fromMs = from.valueOf();
    const toMs = to.valueOf();

    const initialEast = eastAt(fromMs);
    lines.push(
        'BEGIN:STANDARD',
        `TZNAME:${nameAt(fromMs)}`,
        `TZOFFSETFROM:${formatOffset(initialEast)}`,
        `TZOFFSETTO:${formatOffset(initialEast)}`,
        'DTSTART:19700101T000000',
        'END:STANDARD'
    );

    for (let i = 0; i < zone.untils.length; i++) {
        const until = zone.untils[i];
        if (!Number.isFinite(until) || until <= fromMs) continue;
        if (until > toMs) break;
        const before = -zone.offsets[i];
        const after = -zone.offsets[i + 1];
        if (after === undefined || before === after) continue;
        const name = zone.abbrs[i + 1];
        // Wall-clock time of the change as read before it happens.
        const local = moment.utc(until).add(before, 'minutes');
        const type = after > before ? 'DAYLIGHT' : 'STANDARD';
        lines.push(
            `BEGIN:${type}`,
            `TZNAME:${name}`,
            `TZOFFSETFROM:${formatOffset(before)}`,
            `TZOFFSETTO:${formatOffset(after)}`,
            `DTSTART:${formatLocal(local)}`,
            `END:${type}`
        );
    }
    lines.push('END:VTIMEZONE');
    return lines;
}

// A property line: NAME[;params]:value, folded.
const prop = (name, value, params = '') =>
    foldLine(`${name}${params}:${value}`);

// events: [{ uid, summary, description?, allDay?, date? (all day, YYYY-MM-DD),
//            start? (moment in tz), end? (moment), transparent?, categories?,
//            priority?, stamp (Date), modified (Date), extra?: [lines] }]
function renderCalendar({ name, timezone, from, to, events, prodId }) {
    const lines = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        `PRODID:${prodId || '-//tududi//task feed//EN'}`,
        'CALSCALE:GREGORIAN',
        'METHOD:PUBLISH',
        prop('X-WR-CALNAME', escapeText(name)),
        `X-WR-TIMEZONE:${timezone}`,
        'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
        'X-PUBLISHED-TTL:PT1H',
        ...vtimezone(timezone, from, to),
    ];

    for (const event of events) {
        lines.push('BEGIN:VEVENT');
        lines.push(prop('UID', event.uid));
        lines.push(`DTSTAMP:${formatUtc(event.stamp)}`);
        if (event.modified) {
            lines.push(`LAST-MODIFIED:${formatUtc(event.modified)}`);
        }
        if (event.allDay) {
            const next = moment(event.date).add(1, 'day').format('YYYY-MM-DD');
            lines.push(`DTSTART;VALUE=DATE:${formatDate(event.date)}`);
            lines.push(`DTEND;VALUE=DATE:${formatDate(next)}`);
        } else {
            lines.push(
                `DTSTART;TZID=${timezone}:${formatLocal(event.start)}`,
                `DTEND;TZID=${timezone}:${formatLocal(event.end)}`
            );
        }
        lines.push(prop('SUMMARY', escapeText(event.summary)));
        if (event.url) lines.push(prop('URL', event.url));
        if (event.description) {
            lines.push(prop('DESCRIPTION', escapeText(event.description)));
        }
        if (event.categories) {
            lines.push(
                prop(
                    'CATEGORIES',
                    [].concat(event.categories).map(escapeText).join(',')
                )
            );
        }
        if (event.priority) lines.push(`PRIORITY:${event.priority}`);
        lines.push(
            `TRANSP:${event.transparent ? 'TRANSPARENT' : 'OPAQUE'}`,
            'STATUS:CONFIRMED',
            ...(event.extra || []),
            'END:VEVENT'
        );
    }
    lines.push('END:VCALENDAR');
    return lines.join(CRLF) + CRLF;
}

module.exports = { renderCalendar, vtimezone, foldLine, escapeText };
