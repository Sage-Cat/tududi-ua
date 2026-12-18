const availability = require('../../../modules/calendar/availability');

const ev = (title, start, end, extra = {}) => ({
    uid: title,
    title,
    all_day: false,
    busy: true,
    start_minute: start,
    end_minute: end,
    feed_name: 'Work',
    ...extra,
});
const h = (hours, minutes = 0) => hours * 60 + minutes;
const DAY = { start: h(8), end: h(18) };

describe('freeSlots', () => {
    it('returns the whole day when nothing is busy', () => {
        expect(availability.freeSlots([], DAY)).toEqual([
            expect.objectContaining({
                start: '08:00',
                end: '18:00',
                minutes: 600,
            }),
        ]);
    });

    it('cuts events, plan items and merges overlapping spans', () => {
        const items = [
            ...availability.eventItems([ev('Standup', h(9), h(9, 30))]),
            ...availability.planItems([
                {
                    task_uid: 't1',
                    title: 'Write',
                    start_minute: h(9, 15),
                    duration_minutes: 60,
                },
            ]),
            ...availability.eventItems([ev('Lunch', h(12), h(13))]),
        ];
        const free = availability.freeSlots(items, DAY);
        expect(free.map((s) => `${s.start}-${s.end}`)).toEqual([
            '08:00-09:00',
            '10:15-12:00',
            '13:00-18:00',
        ]);
    });

    it('ignores all-day and free (transparent) events', () => {
        const items = availability.eventItems([
            ev('Holiday', null, null, { all_day: true, busy: false }),
            ev('FYI', h(10), h(11), { busy: false }),
        ]);
        expect(items).toEqual([]);
    });

    it('clips events that start before or end after the day hours', () => {
        const items = availability.eventItems([
            ev('Early', h(6), h(8, 30)),
            ev('Late', h(17, 30), h(20)),
        ]);
        expect(
            availability.freeSlots(items, DAY).map((s) => `${s.start}-${s.end}`)
        ).toEqual(['08:30-17:30']);
    });

    it('starts after "from" on the 15 minute grid and honours min length', () => {
        const items = availability.eventItems([ev('Call', h(10), h(10, 20))]);
        const free = availability.freeSlots(items, DAY, {
            from: h(9, 1),
            minMinutes: 30,
        });
        // 09:01 rounds up to 09:15; 09:15-10:00 is 45 min, 10:20-18:00 is long
        expect(free.map((s) => `${s.start}-${s.end}`)).toEqual([
            '09:15-10:00',
            '10:20-18:00',
        ]);
        expect(
            availability.freeSlots(items, DAY, {
                from: h(9, 50),
                minMinutes: 30,
            })
        ).toHaveLength(1);
    });

    it('is empty when the day is full', () => {
        const items = availability.eventItems([ev('All day', h(8), h(18))]);
        expect(availability.freeSlots(items, DAY)).toEqual([]);
    });
});

describe('findConflicts', () => {
    const items = [
        ...availability.eventItems([
            ev('A', h(9), h(10)),
            ev('B', h(9, 30), h(10, 30)),
            ev('Back to back', h(10, 30), h(11)),
        ]),
        ...availability.planItems([
            {
                task_uid: 't1',
                title: 'Task 1',
                start_minute: h(10),
                duration_minutes: 60,
            },
            {
                task_uid: 't2',
                title: 'Task 2',
                start_minute: h(10, 30),
                duration_minutes: 30,
            },
        ]),
    ];

    it('reports every overlapping pair with its kind and overlap', () => {
        const found = availability.findConflicts('2026-12-18', items);
        const summary = found.map(
            (c) => `${c.kind}:${c.a.title}+${c.b.title}:${c.overlap_minutes}`
        );
        expect(summary).toEqual(
            expect.arrayContaining([
                'event_event:A+B:30',
                'event_task:B+Task 1:30',
                'event_task:Task 1+Back to back:30',
                'task_task:Task 1+Task 2:30',
            ])
        );
        expect(found.every((c) => c.date === '2026-12-18')).toBe(true);
    });

    it('does not count events that only touch', () => {
        const found = availability.findConflicts('2026-12-18', [
            ...availability.eventItems([
                ev('A', h(9), h(10)),
                ev('B', h(10), h(11)),
            ]),
        ]);
        expect(found).toEqual([]);
    });
});

describe('clashesWith and time helpers', () => {
    it('finds what a slot would run into', () => {
        const items = availability.eventItems([ev('A', h(9), h(10))]);
        expect(availability.clashesWith(items, h(9, 30), 30)).toHaveLength(1);
        expect(availability.clashesWith(items, h(10), 30)).toHaveLength(0);
    });

    it('parses and formats times', () => {
        expect(availability.parseTime('09:05')).toBe(545);
        expect(availability.parseTime('24:00')).toBe(1440);
        expect(availability.parseTime('9:75')).toBeNull();
        expect(availability.parseTime('nope')).toBeNull();
        expect(availability.formatTime(545)).toBe('09:05');
    });
});
