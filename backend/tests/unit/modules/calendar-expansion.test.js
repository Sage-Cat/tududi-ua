const fs = require('fs');
const path = require('path');
const {
    parseCalendar,
    eventsForRange,
} = require('../../../modules/calendar-feeds/icsEvents');

const fixture = (name) =>
    parseCalendar(
        fs.readFileSync(
            path.join(__dirname, '../../fixtures/calendar', name),
            'utf8'
        )
    );

const TZ = 'Europe/Kyiv';
// One line per occurrence: "date title time"
const lines = (events) =>
    events.map(
        (e) =>
            `${e.date} ${e.title} ${
                e.all_day
                    ? 'all-day'
                    : `${e.start_minute / 60}-${e.end_minute / 60}`
            }`
    );
const range = (events, a, b = a) => lines(eventsForRange(events, a, b, TZ));

describe('Proton work calendar (Europe/Kyiv, recurring with exceptions)', () => {
    const work = fixture('proton-work-kyiv.ics');

    it('expands a weekly BYDAY series and stops at UNTIL', () => {
        const out = range(work, '2026-12-14', '2027-01-10');
        expect(out).toEqual([
            '2026-12-14 Standup 9.5-10',
            '2026-12-16 Standup 9.5-10',
            '2026-12-21 Standup 9.5-10',
            '2026-12-23 Standup 9.5-10',
            '2026-12-24 Winter break all-day',
            '2026-12-25 Winter break all-day',
            '2026-12-26 Winter break all-day',
            '2026-12-27 Winter break all-day',
            '2026-12-28 Standup 9.5-10',
            '2026-12-30 Standup 9.5-10',
        ]);
    });

    it('drops an EXDATE instance', () => {
        expect(range(work, '2026-10-14')).toEqual([]);
        expect(range(work, '2026-10-12')).toHaveLength(1);
    });

    it('moves a RECURRENCE-ID override to its new time and leaves the old slot empty', () => {
        expect(range(work, '2026-10-19')).toEqual([
            '2026-10-19 Standup (moved to afternoon) 14-14.5',
        ]);
    });

    it('moves an override to another day and shows it only there', () => {
        expect(range(work, '2026-10-26')).toEqual([]);
        expect(range(work, '2026-10-29')).toEqual([
            '2026-10-29 Standup (moved to Thursday) 16.5-17',
        ]);
    });

    it('hides a cancelled instance', () => {
        expect(range(work, '2026-10-21')).toEqual([]);
    });

    it('finds an instance moved earlier from outside the asked window', () => {
        expect(range(work, '2026-12-01')).toEqual([
            '2026-12-01 Standup (moved earlier) 12-12.5',
        ]);
        expect(range(work, '2026-12-07')).toEqual([]);
    });

    it('splits an event across midnight into the days it touches', () => {
        // 21:00-23:00 UTC = 23:00-01:00 in Kyiv (UTC+2 in November)
        expect(range(work, '2026-11-10', '2026-11-11')).toEqual([
            '2026-11-10 Late call with the US team 23-24',
            '2026-11-11 Late call with the US team 0-1',
            '2026-11-11 Standup 9.5-10',
        ]);
    });

    it('lists a multi-day all-day event on each day and not on the end date', () => {
        expect(range(work, '2026-12-23', '2026-12-28')).toEqual(
            expect.arrayContaining([
                '2026-12-24 Winter break all-day',
                '2026-12-27 Winter break all-day',
            ])
        );
        expect(range(work, '2026-12-28')).not.toContain(
            '2026-12-28 Winter break all-day'
        );
    });

    it('marks transparent events as not busy and all-day events as not busy', () => {
        const [fyi] = eventsForRange(work, '2026-11-12', '2026-11-12', TZ);
        expect(fyi.title).toBe('FYI block');
        expect(fyi.busy).toBe(false);
        const [winter] = eventsForRange(work, '2026-12-25', '2026-12-25', TZ);
        expect(winter.busy).toBe(false);
        expect(winter.all_day).toBe(true);
    });

    it('keeps wall-clock time across the Kyiv clock change on 25 October', () => {
        const before = range(work, '2026-10-21', '2026-10-28');
        expect(before).toContain('2026-10-28 Standup 9.5-10');
        expect(range(work, '2026-10-05')).toEqual([
            '2026-10-05 Standup 9.5-10',
        ]);
    });

    it('reads the same events whichever window is asked for', () => {
        const whole = range(work, '2026-10-05', '2026-12-31');
        const pieces = [
            ['2026-10-05', '2026-10-31'],
            ['2026-11-01', '2026-11-30'],
            ['2026-12-01', '2026-12-31'],
        ].flatMap(([a, b]) => range(work, a, b));
        expect(pieces).toEqual(whole);
    });
});

describe('Proton personal calendar (other zones, all-day, floating)', () => {
    const personal = fixture('proton-personal-multi-tz.ics');

    it('converts a New York series and follows both countries clock changes', () => {
        const out = range(personal, '2026-10-11', '2026-11-08').filter((l) =>
            l.includes('Family call')
        );
        expect(out).toEqual([
            // EDT -> EEST: 14:00 UTC = 17:00
            '2026-10-11 Family call 17-18',
            '2026-10-18 Family call 17-18',
            // Kyiv is already on winter time, New York still on summer time
            '2026-10-25 Family call 16-17',
            // New York is on winter time too: 15:00 UTC = 17:00
            '2026-11-01 Family call 17-18',
            '2026-11-08 Family call 17-18',
        ]);
    });

    it('honours COUNT', () => {
        const all = range(personal, '2026-10-01', '2027-03-31').filter((l) =>
            l.includes('Family call')
        );
        expect(all).toHaveLength(10);
    });

    it('reads a Windows zone name through the VTIMEZONE in the feed', () => {
        // 10:00 W. Europe Standard Time (UTC+1 in December) = 11:00 in Kyiv
        expect(range(personal, '2026-12-03')).toEqual([
            '2026-12-03 Berlin meeting 11-12',
        ]);
    });

    it('reads a floating time in the user timezone', () => {
        expect(range(personal, '2026-12-04')).toEqual([
            '2026-12-04 Floating lunch 12-13',
        ]);
    });

    it('repeats a yearly all-day event decades after its start', () => {
        expect(range(personal, '2027-03-15')).toEqual([
            '2027-03-15 Birthday all-day',
        ]);
        expect(range(personal, '2027-03-16')).toEqual([]);
    });

    it('applies EXDATE to a monthly last-Friday series', () => {
        const out = range(personal, '2026-10-01', '2027-01-31').filter((l) =>
            l.includes('Last Friday')
        );
        expect(out).toEqual([
            '2026-10-30 Last Friday drinks 18-19',
            '2026-11-27 Last Friday drinks 18-19',
            '2027-01-29 Last Friday drinks 18-19',
        ]);
    });

    it('uses the asked-for timezone for the day an event falls on', () => {
        // 21:30-22:30 UTC runs past midnight in Kyiv (23:30-00:30) but not in London
        const feed = parseCalendar(
            [
                'BEGIN:VCALENDAR',
                'VERSION:2.0',
                'BEGIN:VEVENT',
                'UID:x',
                'DTSTART:20261110T213000Z',
                'DTEND:20261110T223000Z',
                'SUMMARY:Late',
                'END:VEVENT',
                'END:VCALENDAR',
            ].join('\r\n')
        );
        expect(
            eventsForRange(
                feed,
                '2026-11-10',
                '2026-11-11',
                'Europe/London'
            ).map((e) => e.date)
        ).toEqual(['2026-11-10']);
        expect(
            eventsForRange(feed, '2026-11-10', '2026-11-11', TZ).map(
                (e) => e.date
            )
        ).toEqual(['2026-11-10', '2026-11-11']);
    });
});

describe('Importing the task feed of Tududi itself', () => {
    it('drops its events so busy time is not counted twice', () => {
        const feed = parseCalendar(
            [
                'BEGIN:VCALENDAR',
                'VERSION:2.0',
                'BEGIN:VEVENT',
                'UID:tududi-task-abc-plan-20261220@tududi',
                'DTSTART;TZID=Europe/Kyiv:20261220T100000',
                'DTEND;TZID=Europe/Kyiv:20261220T110000',
                'SUMMARY:A planned task',
                'END:VEVENT',
                'BEGIN:VEVENT',
                'UID:Tududi-Task-ABC@TUDUDI',
                'DTSTART;VALUE=DATE:20261220',
                'SUMMARY:Due: A task',
                'END:VEVENT',
                'BEGIN:VEVENT',
                'UID:real@proton',
                'DTSTART;TZID=Europe/Kyiv:20261220T120000',
                'DTEND;TZID=Europe/Kyiv:20261220T130000',
                'SUMMARY:Real meeting',
                'END:VEVENT',
                'END:VCALENDAR',
            ].join('\r\n')
        );
        expect(range(feed, '2026-12-20')).toEqual([
            '2026-12-20 Real meeting 12-13',
        ]);
    });
});
