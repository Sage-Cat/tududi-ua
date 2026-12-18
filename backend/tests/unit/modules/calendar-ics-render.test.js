const ICAL = require('ical.js');
const moment = require('moment-timezone');
const {
    renderCalendar,
    vtimezone,
    foldLine,
    escapeText,
} = require('../../../modules/calendar/icsRender');

describe('iCalendar writing', () => {
    it('escapes text and folds long lines on character boundaries', () => {
        expect(escapeText('a,b;c\\d\ne')).toBe('a\\,b\\;c\\\\d\\ne');
        const long = `SUMMARY:${'Задача '.repeat(30)}`;
        const folded = foldLine(long);
        for (const part of folded.split('\r\n')) {
            expect(Buffer.byteLength(part, 'utf8')).toBeLessThanOrEqual(75);
        }
        expect(folded.replace(/\r\n /g, '')).toBe(long);
    });

    it('builds a VTIMEZONE that gives the same instants as the timezone database', () => {
        const from = new Date('2026-01-01T00:00:00Z');
        const to = new Date('2027-12-31T00:00:00Z');
        const text = renderCalendar({
            name: 'Tududi tasks',
            timezone: 'Europe/Kyiv',
            from,
            to,
            events: [
                {
                    uid: 'a@tududi',
                    summary: 'Winter',
                    start: moment.tz('2026-12-18 10:00', 'Europe/Kyiv'),
                    end: moment.tz('2026-12-18 11:00', 'Europe/Kyiv'),
                    stamp: new Date('2026-12-01T00:00:00Z'),
                },
                {
                    uid: 'b@tududi',
                    summary: 'Summer',
                    start: moment.tz('2027-07-01 10:00', 'Europe/Kyiv'),
                    end: moment.tz('2027-07-01 11:00', 'Europe/Kyiv'),
                    stamp: new Date('2026-12-01T00:00:00Z'),
                },
            ],
        });

        const root = new ICAL.Component(ICAL.parse(text));
        const zone = new ICAL.Timezone(root.getFirstSubcomponent('vtimezone'));
        expect(zone.tzid).toBe('Europe/Kyiv');
        for (const vevent of root.getAllSubcomponents('vevent')) {
            const start = vevent.getFirstProperty('dtstart');
            const time = start.getFirstValue();
            time.zone = zone;
            const expected = moment
                .tz(
                    `${time.year}-${time.month}-${time.day} ${time.hour}:00`,
                    'YYYY-M-D H:mm',
                    'Europe/Kyiv'
                )
                .valueOf();
            expect(time.toUnixTime() * 1000).toBe(expected);
        }
    });

    it('lists each clock change inside the range with its offsets', () => {
        const lines = vtimezone(
            'Europe/Kyiv',
            new Date('2026-01-01T00:00:00Z'),
            new Date('2026-12-31T00:00:00Z')
        );
        const text = lines.join('\n');
        expect(text).toContain('TZOFFSETFROM:+0200\nTZOFFSETTO:+0300');
        expect(text).toContain('TZOFFSETFROM:+0300\nTZOFFSETTO:+0200');
        expect(text).toContain('DTSTART:20260329T030000');
        expect(text).toContain('DTSTART:20261025T040000');
    });

    it('writes all-day events as DATE values ending the next day', () => {
        const text = renderCalendar({
            name: 'T',
            timezone: 'Europe/Kyiv',
            from: new Date('2026-12-01T00:00:00Z'),
            to: new Date('2026-12-31T00:00:00Z'),
            events: [
                {
                    uid: 'd@tududi',
                    summary: 'Deadline: x',
                    allDay: true,
                    date: '2026-12-31',
                    transparent: true,
                    stamp: new Date('2026-12-01T00:00:00Z'),
                },
            ],
        });
        expect(text).toContain('DTSTART;VALUE=DATE:20261231');
        expect(text).toContain('DTEND;VALUE=DATE:20270101');
        expect(text).toContain('TRANSP:TRANSPARENT');
        expect(text.endsWith('\r\n')).toBe(true);
    });
});
