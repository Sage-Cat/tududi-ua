jest.mock('../../modules/calendar-feeds/fetcher', () => {
    const actual = jest.requireActual('../../modules/calendar-feeds/fetcher');
    return { ...actual, fetchFeed: jest.fn() };
});

const request = require('supertest');
const moment = require('moment-timezone');
const app = require('../../app');
const {
    CalendarFeed,
    CalendarTaskFeed,
    DailyPlan,
    Task,
    User,
} = require('../../models');
const { createTestUser } = require('../helpers/testUtils');
const { fetchFeed } = require('../../modules/calendar-feeds/fetcher');
const calendarFeedsService = require('../../modules/calendar-feeds/service');
const { aiRestDenial } = require('../../modules/ai-audit/middleware');

const TZ = 'Europe/Kyiv';
const URL_OF_FEED =
    'https://calendar.proton.example/api/calendar/v1/url/abc/calendar.ics?CacheKey=k&PassphraseKey=p';

// A tomorrow with a 10:00-11:00 meeting and a 12:00-13:00 lunch (Kyiv).
function icsFor(date) {
    const d = date.replace(/-/g, '');
    return [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Proton AG//ProtonCalendar 1.0.0//EN',
        'BEGIN:VEVENT',
        'UID:meeting@test',
        `DTSTART;TZID=${TZ}:${d}T100000`,
        `DTEND;TZID=${TZ}:${d}T110000`,
        'SUMMARY:Planning meeting',
        'END:VEVENT',
        'BEGIN:VEVENT',
        'UID:lunch@test',
        `DTSTART;TZID=${TZ}:${d}T120000`,
        `DTEND;TZID=${TZ}:${d}T130000`,
        'SUMMARY:Lunch',
        'END:VEVENT',
        'BEGIN:VEVENT',
        'UID:holiday@test',
        `DTSTART;VALUE=DATE:${d}`,
        'SUMMARY:Holiday',
        'END:VEVENT',
        'END:VCALENDAR',
    ].join('\r\n');
}

describe('Calendar availability, conflicts and scheduling', () => {
    let agent, user, day, previousSecret;

    const mkTask = (attrs) =>
        Task.create({ user_id: user.id, status: 0, ...attrs });

    beforeAll(() => {
        previousSecret = process.env.TUDUDI_SESSION_SECRET;
        process.env.TUDUDI_SESSION_SECRET = 'calendar-api-test-secret';
    });
    afterAll(() => {
        if (previousSecret === undefined) {
            delete process.env.TUDUDI_SESSION_SECRET;
        } else {
            process.env.TUDUDI_SESSION_SECRET = previousSecret;
        }
    });

    async function addFeed() {
        const res = await agent
            .post('/api/calendar-feeds')
            .send({ name: 'Proton work', url: URL_OF_FEED });
        expect(res.status).toBe(201);
        return res.body.feed;
    }

    beforeEach(async () => {
        calendarFeedsService.clearCache();
        fetchFeed.mockReset();
        day = moment.tz(TZ).add(3, 'days').format('YYYY-MM-DD');
        fetchFeed.mockResolvedValue({ text: icsFor(day), notModified: false });

        user = await createTestUser({
            email: 'cal-api@example.com',
            timezone: TZ,
            features: { calendar_enabled: true },
        });
        agent = request.agent(app);
        await agent
            .post('/api/login')
            .send({ email: 'cal-api@example.com', password: 'password123' });
    });

    it('reports free slots around events and plan items', async () => {
        await addFeed();
        const task = await mkTask({
            name: 'Write report',
            estimated_minutes: 60,
        });
        await agent
            .put(`/api/daily-plan/${day}`)
            .send({
                items: [
                    {
                        task_uid: task.uid,
                        start_minute: 14 * 60,
                        duration_minutes: 60,
                    },
                ],
            })
            .expect(200);

        const res = await agent.get(`/api/calendar/availability?date=${day}`);

        expect(res.status).toBe(200);
        expect(res.body.calendar_enabled).toBe(true);
        expect(res.body.day_hours).toMatchObject({ start: 480, end: 1080 });
        expect(res.body.free.map((s) => `${s.start}-${s.end}`)).toEqual([
            '08:00-10:00',
            '11:00-12:00',
            '13:00-14:00',
            '15:00-18:00',
        ]);
        expect(res.body.busy.map((b) => `${b.kind}:${b.title}`)).toEqual([
            'event:Planning meeting',
            'event:Lunch',
            'plan_item:Write report',
        ]);
        // The all-day holiday blocks nothing
        expect(res.body.busy.some((b) => b.title === 'Holiday')).toBe(false);
    });

    it('answers with no events, and says so, while the Calendar feature is off', async () => {
        await addFeed();
        await User.update(
            { features: { calendar_enabled: false } },
            { where: { id: user.id } }
        );

        const res = await agent.get(`/api/calendar/availability?date=${day}`);

        expect(res.status).toBe(200);
        expect(res.body.calendar_enabled).toBe(false);
        expect(res.body.busy).toEqual([]);
        expect(res.body.free).toEqual([
            expect.objectContaining({ start: '08:00', end: '18:00' }),
        ]);
    });

    it('lists events with the stale copies noted', async () => {
        await addFeed();
        await CalendarFeed.update(
            { last_error: 'Could not reach the calendar' },
            { where: {} }
        );
        const res = await agent.get(
            `/api/calendar/events?start=${day}&end=${day}`
        );
        expect(res.status).toBe(200);
        expect(res.body.events.map((e) => e.title).sort()).toEqual([
            'Holiday',
            'Lunch',
            'Planning meeting',
        ]);
        expect(res.body.calendar_stale[0]).toMatchObject({ status: 'error' });
        expect(
            (await agent.get('/api/calendar/events?start=x&end=y')).status
        ).toBe(400);
    });

    it('finds event/event, event/task and task/task overlaps', async () => {
        await addFeed();
        fetchFeed.mockResolvedValue({
            text: icsFor(day).replace(
                'END:VCALENDAR',
                [
                    'BEGIN:VEVENT',
                    'UID:overlap@test',
                    `DTSTART;TZID=${TZ}:${day.replace(/-/g, '')}T103000`,
                    `DTEND;TZID=${TZ}:${day.replace(/-/g, '')}T113000`,
                    'SUMMARY:Overlapping call',
                    'END:VEVENT',
                    'END:VCALENDAR',
                ].join('\r\n')
            ),
            notModified: false,
        });
        await CalendarFeed.update(
            {
                last_attempt_at: null,
                last_fetched_at: null,
                content_hash: null,
            },
            { where: {} }
        );
        calendarFeedsService.clearCache();

        const a = await mkTask({ name: 'Task A', estimated_minutes: 60 });
        const b = await mkTask({ name: 'Task B', estimated_minutes: 60 });
        await agent
            .put(`/api/daily-plan/${day}`)
            .send({
                items: [
                    {
                        task_uid: a.uid,
                        start_minute: 10 * 60 + 45,
                        duration_minutes: 60,
                    },
                    {
                        task_uid: b.uid,
                        start_minute: 17 * 60,
                        duration_minutes: 30,
                    },
                ],
            })
            .expect(200);
        // A timed task that sits on Task B's slot
        await mkTask({
            name: 'Timed task',
            start_date: moment.tz(`${day} 17:15`, TZ).toDate(),
            start_has_time: true,
            estimated_minutes: 30,
        });

        const res = await agent.get(
            `/api/calendar/conflicts?start=${day}&end=${day}`
        );

        expect(res.status).toBe(200);
        const kinds = res.body.conflicts.map(
            (c) => `${c.kind}:${c.a.title}+${c.b.title}`
        );
        expect(kinds).toEqual(
            expect.arrayContaining([
                'event_event:Planning meeting+Overlapping call',
                'event_task:Planning meeting+Task A',
                'event_task:Overlapping call+Task A',
                'task_task:Task B+Timed task',
            ])
        );
        expect(res.body.count).toBe(res.body.conflicts.length);
        expect(
            (await agent.get(`/api/calendar/conflicts?start=${day}`)).status
        ).toBe(400);
    });

    describe('schedule', () => {
        it('puts a task in a free slot through the day plan', async () => {
            await addFeed();
            const task = await mkTask({
                name: 'Deep work',
                estimated_minutes: 90,
            });

            const res = await agent
                .post('/api/calendar/schedule')
                .send({ task_uid: task.uid, date: day, start_time: '08:30' });

            expect(res.status).toBe(201);
            expect(res.body).toMatchObject({
                date: day,
                start_minute: 510,
                duration_minutes: 90,
                start: '08:30',
                end: '10:00',
                forced: false,
            });
            const plan = await agent.get(`/api/daily-plan?date=${day}`);
            expect(plan.body.plan.items[0]).toMatchObject({
                task_uid: task.uid,
                start_minute: 510,
            });
        });

        it('refuses a slot on a calendar event and lists the conflict', async () => {
            await addFeed();
            const task = await mkTask({
                name: 'Deep work',
                estimated_minutes: 60,
            });

            const res = await agent.post('/api/calendar/schedule').send({
                task_uid: task.uid,
                date: day,
                start_minute: 10 * 60 + 30,
            });

            expect(res.status).toBe(409);
            expect(res.body.conflicts).toEqual([
                expect.objectContaining({
                    kind: 'event',
                    title: 'Planning meeting',
                }),
            ]);
            expect(await DailyPlan.count()).toBe(0);
        });

        it('schedules over an event only when forced', async () => {
            await addFeed();
            const task = await mkTask({
                name: 'Deep work',
                estimated_minutes: 60,
            });

            const res = await agent.post('/api/calendar/schedule').send({
                task_uid: task.uid,
                date: day,
                start_minute: 10 * 60 + 30,
                force: true,
            });

            expect(res.status).toBe(201);
            expect(res.body.forced).toBe(true);
            expect(res.body.conflicts).toHaveLength(1);
        });

        it('never overlaps two plan slots, even when forced', async () => {
            const a = await mkTask({ name: 'A', estimated_minutes: 60 });
            const b = await mkTask({ name: 'B', estimated_minutes: 60 });
            await agent
                .post('/api/calendar/schedule')
                .send({ task_uid: a.uid, date: day, start_time: '09:00' })
                .expect(201);

            const res = await agent.post('/api/calendar/schedule').send({
                task_uid: b.uid,
                date: day,
                start_time: '09:30',
                force: true,
            });

            expect(res.status).toBe(409);
            expect(res.body.conflicts[0]).toMatchObject({
                kind: 'plan_item',
                title: 'A',
            });
        });

        it('moves a task that is already planned and ignores its own old slot', async () => {
            const a = await mkTask({ name: 'A', estimated_minutes: 60 });
            await agent
                .post('/api/calendar/schedule')
                .send({ task_uid: a.uid, date: day, start_time: '09:00' })
                .expect(201);

            const res = await agent
                .post('/api/calendar/schedule')
                .send({ task_uid: a.uid, date: day, start_time: '09:30' });

            expect(res.status).toBe(201);
            const plan = await agent.get(`/api/daily-plan?date=${day}`);
            expect(plan.body.plan.items).toHaveLength(1);
            expect(plan.body.plan.items[0].start_minute).toBe(570);
        });

        it('validates its input and the task owner', async () => {
            const post = (body) =>
                agent.post('/api/calendar/schedule').send(body);
            expect((await post({})).status).toBe(400);
            const task = await mkTask({ name: 'A' });
            expect((await post({ task_uid: task.uid, date: day })).status).toBe(
                400
            );
            expect(
                (
                    await post({
                        task_uid: task.uid,
                        date: day,
                        start_time: '25:00',
                    })
                ).status
            ).toBe(400);
            expect(
                (
                    await post({
                        task_uid: 'missing',
                        date: day,
                        start_time: '09:00',
                    })
                ).status
            ).toBe(404);

            const other = await createTestUser({
                email: 'cal-other@example.com',
            });
            const foreign = await Task.create({
                user_id: other.id,
                name: 'Not mine',
                status: 0,
            });
            expect(
                (
                    await post({
                        task_uid: foreign.uid,
                        date: day,
                        start_time: '09:00',
                    })
                ).status
            ).toBe(404);
        });
    });

    it('labels calendars read-only and the CalDAV stub as not implemented', async () => {
        await addFeed();
        const res = await agent.get('/api/calendar/status');
        expect(res.status).toBe(200);
        expect(res.body.providers).toEqual([
            expect.objectContaining({
                id: 'ics',
                mode: 'read_only',
                capabilities: { read: true, write: false },
                implemented: true,
            }),
            expect.objectContaining({
                id: 'caldav',
                mode: 'unavailable',
                implemented: false,
                capabilities: { read: false, write: false },
            }),
        ]);
        expect(res.body.calendars[0]).toMatchObject({
            mode: 'read_only',
            status: 'ok',
        });
        expect(JSON.stringify(res.body)).not.toContain('PassphraseKey');
    });

    it('lets AI clients schedule, but not touch the task feed address', () => {
        expect(aiRestDenial('POST', '/calendar/schedule')).toBeNull();
        expect(aiRestDenial('POST', '/calendar/task-feed')).toMatch(
            /AI clients/
        );
        expect(aiRestDenial('DELETE', '/calendar/task-feed')).toMatch(
            /AI clients/
        );
        expect(aiRestDenial('GET', '/calendar/task-feed')).toBeNull();
        expect(aiRestDenial('POST', '/calendar-feeds')).toMatch(/AI clients/);
    });

    it('requires sign-in', async () => {
        const anon = request(app);
        expect((await anon.get('/api/calendar/availability')).status).toBe(401);
        expect(
            (await anon.post('/api/calendar/schedule').send({})).status
        ).toBe(401);
    });

    it("keeps one user's plan out of another's availability", async () => {
        const task = await mkTask({
            name: 'Private plan',
            estimated_minutes: 60,
        });
        await agent
            .post('/api/calendar/schedule')
            .send({ task_uid: task.uid, date: day, start_time: '09:00' })
            .expect(201);

        await createTestUser({ email: 'cal-b@example.com', timezone: TZ });
        const other = request.agent(app);
        await other
            .post('/api/login')
            .send({ email: 'cal-b@example.com', password: 'password123' });
        const res = await other.get(`/api/calendar/availability?date=${day}`);
        expect(res.body.busy).toEqual([]);
    });
});
