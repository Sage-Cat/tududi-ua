jest.mock('../../modules/calendar-feeds/fetcher', () => {
    const actual = jest.requireActual('../../modules/calendar-feeds/fetcher');
    return { ...actual, fetchFeed: jest.fn() };
});

const fs = require('fs');
const moment = require('moment-timezone');
const path = require('path');
const request = require('supertest');
const app = require('../../app');
const {
    AnyHabitConnection,
    AnyHabitHabit,
    CalendarFeed,
    Task,
} = require('../../models');
const { createTestUser } = require('../helpers/testUtils');
const { createStub } = require('../helpers/anyhabit-stub');
const { createApiToken } = require('../../modules/users/apiTokenService');
const anyhabitService = require('../../modules/anyhabit/service');
const calendarFeedsService = require('../../modules/calendar-feeds/service');
const {
    fetchFeed,
    FeedFetchError,
} = require('../../modules/calendar-feeds/fetcher');
const { aiRestDenial } = require('../../modules/ai-audit/middleware');

const TZ = 'Europe/Kyiv';
// The day the AnyHabit stand-in reports as today
const DAY = '2026-12-18';
const FEED_URL =
    'https://calendar.proton.example/api/calendar/v1/url/abc/calendar.ics?CacheKey=k&PassphraseKey=p';
const READ = 11;
const QUIT = 12;

// 10:00-11:00 meeting, an overlapping 10:30-11:30 call, lunch, a holiday
function icsFor(date, extra = []) {
    const d = date.replace(/-/g, '');
    const event = (uid, start, end, title) => [
        'BEGIN:VEVENT',
        `UID:${uid}@test`,
        `DTSTART;TZID=${TZ}:${d}T${start}`,
        `DTEND;TZID=${TZ}:${d}T${end}`,
        `SUMMARY:${title}`,
        'END:VEVENT',
    ];
    return [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Proton AG//ProtonCalendar 1.0.0//EN',
        ...event('meeting', '100000', '110000', 'Planning meeting'),
        ...event('call', '103000', '113000', 'Vendor call'),
        ...event('lunch', '120000', '130000', 'Lunch'),
        'BEGIN:VEVENT',
        'UID:holiday@test',
        `DTSTART;VALUE=DATE:${d}`,
        'SUMMARY:Holiday',
        'END:VEVENT',
        ...extra,
        'END:VCALENDAR',
    ].join('\r\n');
}

describe('GET /api/agenda', () => {
    let stub, user, agent, previous;

    const mkTask = (attrs) =>
        Task.create({ user_id: user.id, status: 0, ...attrs });
    const agenda = (query = `date=${DAY}`) => agent.get(`/api/agenda?${query}`);
    const at = (days, time = '12:00:00') => {
        const base = new Date(`${DAY}T${time}Z`);
        base.setUTCDate(base.getUTCDate() + days);
        return base;
    };

    async function login(u) {
        const a = request.agent(app);
        await a
            .post('/api/login')
            .send({ email: u.email, password: 'password123' });
        return a;
    }

    const connectAnyHabit = () =>
        anyhabitService.connect(user.id, {
            base_url: stub.url,
            token: stub.token,
        });

    const addFeed = async () => {
        const res = await agent
            .post('/api/calendar-feeds')
            .send({ name: 'Proton work', url: FEED_URL });
        expect(res.status).toBe(201);
        return res.body.feed;
    };

    beforeAll(async () => {
        previous = { ...process.env };
        process.env.TUDUDI_SESSION_SECRET = 'agenda-test-secret';
        process.env.ANYHABIT_ALLOWED_HOSTS = '127.0.0.1';
        delete process.env.ANYHABIT_CALLBACK_BASE_URL;
        stub = await createStub().start();
    });

    afterAll(async () => {
        await stub.stop();
        for (const key of [
            'TUDUDI_SESSION_SECRET',
            'ANYHABIT_ALLOWED_HOSTS',
            'ANYHABIT_CALLBACK_BASE_URL',
        ]) {
            if (previous[key] === undefined) delete process.env[key];
            else process.env[key] = previous[key];
        }
    });

    beforeEach(async () => {
        stub.reset();
        calendarFeedsService.clearCache();
        fetchFeed.mockReset();
        fetchFeed.mockResolvedValue({ text: icsFor(DAY), notModified: false });
        user = await createTestUser({
            email: `agenda_${Date.now()}_${Math.random()}@example.com`,
            timezone: TZ,
            features: { calendar_enabled: true },
        });
        agent = await login(user);
    });

    it('needs a signed-in user and a valid date', async () => {
        const anonymous = await request(app).get('/api/agenda');
        expect(anonymous.status).toBe(401);

        const bad = await agenda('date=2026-13-45');
        expect(bad.status).toBe(400);
        const loose = await agenda('date=18.12.2026');
        expect(loose.status).toBe(400);
    });

    it('loads for a user with no calendar and no AnyHabit, and says so', async () => {
        await mkTask({ name: 'Only task', due_date: at(0) });
        const noCalendar = await createTestUser({
            email: `agenda_nocal_${Date.now()}@example.com`,
            timezone: TZ,
        });
        const other = await login(noCalendar);

        const res = await other.get(`/api/agenda?date=${DAY}`);

        expect(res.status).toBe(200);
        expect(res.body.events).toEqual([]);
        expect(res.body.free_slots).toEqual([]);
        expect(res.body.habits).toEqual([]);
        expect(res.body.sources.calendar).toMatchObject({
            enabled: false,
            status: 'disabled',
        });
        expect(res.body.sources.anyhabit).toMatchObject({
            connected: false,
            status: 'not_connected',
        });
        expect(res.body.read_only).toBe(true);
    });

    it('ranks tasks by score with unrated last, and keeps I/U/M visible', async () => {
        await mkTask({ name: 'Unrated', due_date: at(0) });
        await mkTask({
            name: 'Low',
            due_date: at(0),
            importance: 1,
            urgency: 1,
            meaningfulness: 1,
        });
        await mkTask({
            name: 'High',
            due_date: at(0),
            importance: 5,
            urgency: 4,
            meaningfulness: 5,
        });

        const res = await agenda();

        expect(res.body.tasks.map((t) => t.name)).toEqual([
            'High',
            'Low',
            'Unrated',
        ]);
        const [high, , unrated] = res.body.tasks;
        expect(high).toMatchObject({
            importance: 5,
            meaningfulness: 5,
            band: expect.any(String),
        });
        expect(high.score).toBeGreaterThan(res.body.tasks[1].score);
        expect(high.urgency).toBeGreaterThanOrEqual(4);
        expect(unrated.score).toBeNull();
    });

    it('separates overdue, deadlines and the plan, with hard deadlines marked', async () => {
        await mkTask({ name: 'Late', due_date: at(-3) });
        await mkTask({ name: 'Due today', due_date: at(0) });
        await mkTask({ name: 'Soon', due_date: at(2) });
        await mkTask({
            name: 'Contract',
            due_date: at(5),
            hard_deadline: true,
        });
        await mkTask({ name: 'Far away', due_date: at(30) });
        await mkTask({ name: 'Done already', due_date: at(0), status: 2 });
        const planned = await mkTask({ name: 'Planned, undated' });
        await agent
            .put(`/api/daily-plan/${DAY}`)
            .send({
                items: [
                    {
                        task_uid: planned.uid,
                        start_minute: 14 * 60,
                        duration_minutes: 60,
                    },
                ],
            })
            .expect(200);

        const res = await agenda();

        expect(res.body.overdue.map((t) => t.name)).toEqual(['Late']);
        expect(res.body.overdue[0].days_overdue).toBeGreaterThanOrEqual(3);
        const today = res.body.tasks.map((t) => t.name);
        expect(today).toEqual(
            expect.arrayContaining(['Due today', 'Planned, undated'])
        );
        expect(today).not.toContain('Late');
        expect(today).not.toContain('Done already');
        expect(res.body.deadlines.map((d) => d.name)).toEqual([
            'Due today',
            'Soon',
            'Contract',
        ]);
        const contract = res.body.deadlines.find((d) => d.name === 'Contract');
        expect(contract.hard_deadline).toBe(true);
        expect(contract.days_left).toBe(5);
        expect(res.body.plan.items).toEqual([
            expect.objectContaining({
                task_uid: planned.uid,
                start_minute: 840,
                is_habit: false,
            }),
        ]);
    });

    describe('days and time zones', () => {
        const kyiv = (text) => moment.tz(text, TZ).toDate();

        it('counts days late by calendar days across the October clock change', async () => {
            // Kyiv leaves summer time on 2026-10-25, a 25-hour day
            await mkTask({
                name: 'Late over the change',
                due_date: kyiv('2026-10-25 00:30'),
            });

            const res = await agenda('date=2026-10-26');

            expect(res.body.overdue).toHaveLength(1);
            expect(res.body.overdue[0].days_overdue).toBe(1);
        });

        it('counts days late across the March clock change', async () => {
            // A 23-hour day on 2026-03-29
            await mkTask({
                name: 'Late in spring',
                due_date: kyiv('2026-03-28 23:30'),
            });

            const res = await agenda('date=2026-03-30');

            expect(res.body.overdue[0].days_overdue).toBe(2);
        });

        it('keeps the whole seventh day in the deadlines around a clock change', async () => {
            await mkTask({
                name: 'Late on day seven',
                due_date: kyiv('2026-10-27 23:30'),
            });
            await mkTask({
                name: 'Day eight',
                due_date: kyiv('2026-10-28 00:30'),
            });

            const res = await agenda('date=2026-10-20');

            expect(res.body.deadlines.map((d) => d.name)).toEqual([
                'Late on day seven',
            ]);
            expect(res.body.deadlines[0].days_left).toBe(7);
        });

        it('lists work in progress only on the current day', async () => {
            await mkTask({ name: 'Underway', status: 1 });
            const today = moment.tz(TZ).format('YYYY-MM-DD');
            const other = moment.tz(TZ).add(3, 'days').format('YYYY-MM-DD');

            const now = await agenda(`date=${today}`);
            const later = await agenda(`date=${other}`);

            expect(now.body.tasks.map((t) => t.name)).toContain('Underway');
            expect(later.body.tasks.map((t) => t.name)).not.toContain(
                'Underway'
            );
        });
    });

    describe('with calendars', () => {
        it('shows events read-only with their calendar, free slots and conflicts', async () => {
            await addFeed();

            const res = await agenda();

            expect(res.status).toBe(200);
            expect(res.body.events.map((e) => e.title).sort()).toEqual([
                'Holiday',
                'Lunch',
                'Planning meeting',
                'Vendor call',
            ]);
            for (const event of res.body.events) {
                expect(event.read_only).toBe(true);
                expect(event.calendar.name).toBe('Proton work');
                expect(event.stale).toBe(false);
            }
            expect(res.body.free_slots.length).toBeGreaterThan(0);
            expect(res.body.conflicts).toEqual([
                expect.objectContaining({ kind: 'event_event' }),
            ]);
            expect(res.body.sources.calendar.status).toBe('ok');
            expect(res.body.summary.events).toMatchObject({
                total: 4,
                timed: 3,
                all_day: 1,
                conflicts: 1,
            });
        });

        it('keeps the last copy of a failing feed and marks its events stale', async () => {
            await addFeed();
            calendarFeedsService.clearCache();
            await CalendarFeed.update(
                {
                    last_fetched_at: new Date(Date.now() - 20 * 3600 * 1000),
                    last_attempt_at: new Date(Date.now() - 3600 * 1000),
                },
                { where: { user_id: user.id } }
            );
            fetchFeed.mockRejectedValue(
                new FeedFetchError('Could not reach the calendar')
            );

            const res = await agenda();

            expect(res.status).toBe(200);
            expect(res.body.events).toHaveLength(4);
            expect(res.body.events.every((e) => e.stale)).toBe(true);
            expect(res.body.events[0].stale_since).toBeTruthy();
            expect(res.body.sources.calendar.status).toBe('stale');
            expect(res.body.sources.calendar.stale[0].feed_name).toBe(
                'Proton work'
            );
        });

        it('still loads when the calendar cannot be read at all', async () => {
            await addFeed();
            calendarFeedsService.clearCache();
            await CalendarFeed.update(
                { snapshot_ics: null, last_fetched_at: null },
                { where: { user_id: user.id } }
            );
            fetchFeed.mockRejectedValue(new FeedFetchError('down'));
            await mkTask({ name: 'Still here', due_date: at(0) });

            const res = await agenda();

            expect(res.status).toBe(200);
            expect(res.body.events).toEqual([]);
            expect(res.body.sources.calendar.status).toBe('error');
            expect(res.body.tasks.map((t) => t.name)).toContain('Still here');
            // A failed read is not "no free time" and not "0 events"
            expect(res.body.free_slots).toBeNull();
            expect(res.body.free_slots_unavailable).toBe(
                'calendar_unavailable'
            );
            expect(res.body.summary.events).toEqual({
                total: null,
                timed: null,
                all_day: null,
                conflicts: null,
                free_minutes: null,
            });
        });

        it('has no free time to tell when no calendar is connected', async () => {
            const res = await agenda();

            expect(res.body.sources.calendar.status).toBe('not_connected');
            expect(res.body.events).toEqual([]);
            expect(res.body.free_slots).toBeNull();
            expect(res.body.free_slots_unavailable).toBe('no_calendar');
            expect(res.body.summary.events.total).toBeNull();
        });

        it('hides events of a calendar switched off from the calendar page', async () => {
            const feed = await addFeed();
            await agent
                .patch(`/api/calendar-feeds/${feed.uid}`)
                .send({ show_on_calendar: false })
                .expect(200);

            const res = await agenda();

            expect(res.body.events).toEqual([]);
        });
    });

    describe('with AnyHabit', () => {
        beforeEach(connectAnyHabit);

        it('reports no data as no data, never as a failure', async () => {
            const res = await agenda();

            const read = res.body.habits.find((h) => h.id === READ);
            expect(read).toMatchObject({
                source: 'anyhabit',
                status: 'no_data',
                outcome: 'no_data',
            });
            expect(res.body.summary.habits).toMatchObject({
                failed: 0,
                no_data: 2,
                anyhabit: 2,
            });
            // The archived habit is not listed
            expect(res.body.habits.map((h) => h.id)).not.toContain(13);
        });

        it('keeps done, failed and skipped apart, as AnyHabit recorded them', async () => {
            await agent
                .post(`/api/anyhabit/habits/${READ}/mark`)
                .send({ status: 'fail', reason: 'slipped' })
                .expect(201);
            let res = await agenda();
            expect(res.body.habits.find((h) => h.id === READ)).toMatchObject({
                status: 'fail',
                outcome: 'failed',
                reason: 'slipped',
            });

            await agent
                .post(`/api/anyhabit/habits/${READ}/mark`)
                .send({ status: 'exception', reason: 'ill' })
                .expect(201);
            res = await agenda();
            expect(res.body.habits.find((h) => h.id === READ)).toMatchObject({
                status: 'exception',
                outcome: 'skipped',
            });

            await agent
                .post(`/api/anyhabit/habits/${READ}/mark`)
                .send({ status: 'clear' })
                .expect(201);
            await agent
                .post(`/api/anyhabit/habits/${READ}/log`)
                .send({ amount: 20 })
                .expect(201);
            res = await agenda();
            expect(res.body.habits.find((h) => h.id === READ)).toMatchObject({
                status: 'success',
                outcome: 'done',
            });
            expect(res.body.summary.habits).toMatchObject({
                done: 1,
                failed: 0,
                skipped: 0,
            });
        });

        it('does not upgrade a status for a write that is still queued', async () => {
            stub.fail('POST /trackers', 503);
            await agent
                .post(`/api/anyhabit/habits/${READ}/log`)
                .send({ amount: 20 });

            const res = await agenda();

            const read = res.body.habits.find((h) => h.id === READ);
            expect(read.outcome).not.toBe('done');
            expect(read.pending_writes).toBe(1);
        });

        it('describes another day from the days AnyHabit reported, not from today', async () => {
            const met = await agenda('date=2026-12-17');
            expect(met.body.habits.find((h) => h.id === READ)).toMatchObject({
                status: 'minimum',
                outcome: 'done',
                date: '2026-12-17',
            });
            const old = await agenda('date=2026-12-10');
            expect(old.body.habits.find((h) => h.id === READ)).toMatchObject({
                status: 'no_data',
                outcome: 'no_data',
                progress: null,
            });
        });

        it('reports AnyHabit as unavailable, not as no habits, when reading it throws', async () => {
            const connection = require('../../modules/anyhabit/connection');
            const spy = jest
                .spyOn(connection, 'findConnection')
                .mockRejectedValue(new Error('database hiccup'));
            try {
                const res = await agenda();
                expect(res.status).toBe(200);
                expect(res.body.habits).toEqual([]);
                expect(res.body.sources.anyhabit).toMatchObject({
                    connected: null,
                    status: 'unavailable',
                });
            } finally {
                spy.mockRestore();
            }
        });

        it('survives a failure while reading the connection after the habits', async () => {
            const connection = require('../../modules/anyhabit/connection');
            const real = connection.findConnection;
            const spy = jest
                .spyOn(connection, 'findConnection')
                .mockImplementationOnce(real)
                .mockRejectedValue(new Error('gone'));
            try {
                const res = await agenda();
                expect(res.status).toBe(200);
                expect(res.body.habits.length).toBeGreaterThan(0);
                expect(res.body.sources.anyhabit.connected).toBe(true);
            } finally {
                spy.mockRestore();
            }
        });

        it('shows cached habits as stale since the last sync when AnyHabit is down', async () => {
            const old = new Date(Date.now() - 3 * 3600 * 1000);
            await AnyHabitHabit.update(
                { synced_at: old },
                { where: { user_id: user.id } }
            );
            await AnyHabitConnection.update(
                { status: 'error', last_error: 'AnyHabit is unreachable' },
                { where: { user_id: user.id } }
            );

            const res = await agenda();

            expect(res.status).toBe(200);
            expect(res.body.habits.length).toBeGreaterThan(0);
            expect(res.body.habits.every((h) => h.stale)).toBe(true);
            expect(res.body.sources.anyhabit).toMatchObject({
                connected: true,
                status: 'error',
                last_error: 'AnyHabit is unreachable',
            });
            expect(
                new Date(res.body.sources.anyhabit.stale_since).getTime()
            ).toBe(old.getTime());
        });
    });

    describe('native habits and counts', () => {
        it('lists native habits as habits, never as tasks', async () => {
            await connectAnyHabit();
            const created = await agent
                .post('/api/habits')
                .send({ name: 'Stretch' })
                .expect(201);
            const uid = created.body.habit.uid;
            await mkTask({ name: 'A task', due_date: at(0) });
            await agent
                .put(`/api/daily-plan/${DAY}`)
                .send({
                    items: [
                        {
                            task_uid: uid,
                            start_minute: null,
                            duration_minutes: 15,
                        },
                    ],
                })
                .expect(200);

            let res = await agenda();
            const native = res.body.habits.find((h) => h.source === 'native');
            expect(native).toMatchObject({ name: 'Stretch', outcome: 'open' });
            expect(res.body.tasks.map((t) => t.uid)).not.toContain(uid);
            // The habit placed in the plan is marked, and not a task
            expect(res.body.plan.items[0].is_habit).toBe(true);
            expect(res.body.summary.tasks.planned).toBe(0);

            await agent
                .post(`/api/habits/${uid}/complete`)
                .send({})
                .expect(200);
            const today = moment.tz(TZ).format('YYYY-MM-DD');
            res = await agenda(`date=${today}`);
            expect(
                res.body.habits.find((h) => h.source === 'native')
            ).toMatchObject({ name: 'Stretch', outcome: 'done' });
            expect(res.body.summary.habits).toMatchObject({
                native: 1,
                done: 1,
            });
        });

        it('keeps task, habit and event counts apart', async () => {
            await connectAnyHabit();
            await addFeed();
            await mkTask({ name: 'One', due_date: at(0) });
            await mkTask({ name: 'Two', due_date: at(0) });
            await mkTask({ name: 'Late', due_date: at(-1) });

            const { summary } = (await agenda()).body;

            expect(summary.tasks).toMatchObject({ today: 2, overdue: 1 });
            expect(summary.habits.total).toBe(2);
            expect(summary.events.total).toBe(4);
            expect(summary.tasks.today + summary.tasks.overdue).toBe(3);
            for (const key of Object.keys(summary.tasks)) {
                expect(key).not.toMatch(/habit|event/);
            }
        });
    });

    describe('isolation and AI keys', () => {
        it("never shows another user's tasks, habits or events", async () => {
            await connectAnyHabit();
            await addFeed();
            await mkTask({ name: 'Private task', due_date: at(0) });
            const other = await createTestUser({
                email: `agenda_other_${Date.now()}@example.com`,
                timezone: TZ,
                features: { calendar_enabled: true },
            });
            const otherAgent = await login(other);

            const res = await otherAgent.get(`/api/agenda?date=${DAY}`);

            expect(res.status).toBe(200);
            expect(res.body.tasks).toEqual([]);
            expect(res.body.overdue).toEqual([]);
            expect(res.body.deadlines).toEqual([]);
            expect(res.body.events).toEqual([]);
            expect(res.body.habits).toEqual([]);
            expect(res.body.sources.anyhabit.connected).toBe(false);
            expect(res.body.summary.tasks.today).toBe(0);
        });

        it('reads with an AI key without any writable prefix, and cannot write', async () => {
            expect(aiRestDenial('GET', '/agenda')).toBeNull();
            expect(aiRestDenial('GET', '/agenda/weekly-review')).toBeNull();
            expect(aiRestDenial('POST', '/agenda')).toMatch(/AI clients/);

            const { rawToken } = await createApiToken({
                userId: user.id,
                name: 'mini-cat',
                expiresAt: null,
                abilities: { actor: 'ai' },
            });
            await mkTask({ name: 'Seen by AI', due_date: at(0) });

            const read = await request(app)
                .get(`/api/agenda?date=${DAY}`)
                .set('Authorization', `Bearer ${rawToken}`);
            expect(read.status).toBe(200);
            expect(read.body.tasks.map((t) => t.name)).toContain('Seen by AI');

            const write = await request(app)
                .post('/api/agenda')
                .set('Authorization', `Bearer ${rawToken}`)
                .send({});
            expect(write.status).toBe(403);
        });
    });

    describe('GET /api/agenda/weekly-review', () => {
        const fixture = fs.readFileSync(
            path.join(__dirname, '../fixtures/calendar/proton-work-kyiv.ics'),
            'utf8'
        );

        it('counts AnyHabit days apart, merges overlapping busy time', async () => {
            await connectAnyHabit();
            fetchFeed.mockResolvedValue({ text: fixture, notModified: false });
            await addFeed();
            await agent
                .post(`/api/anyhabit/habits/${READ}/mark`)
                .send({ status: 'fail', reason: 'slip' })
                .expect(201);

            const res = await agent.get(
                `/api/agenda/weekly-review?days=7&date=${DAY}`
            );

            expect(res.status).toBe(200);
            expect(res.body.period).toMatchObject({
                from: '2026-12-12',
                to: DAY,
                days: 7,
            });
            const read = res.body.habits.anyhabit.habits.find(
                (h) => h.habit_id === READ
            );
            // 12-16 success, 12-17 minimum, 12-18 fail; older days were never reported
            expect(read).toMatchObject({
                met_days: 2,
                failed_days: 1,
                exception_days: 0,
                no_data_days: 0,
                not_cached_days: 4,
            });
            expect(res.body.habits.anyhabit.source).toBe('cache');
            // Standups on Monday 14 and Wednesday 16, 30 minutes each
            expect(res.body.calendar).toMatchObject({
                enabled: true,
                busy_minutes: 60,
                busy_hours: 1,
            });
            // Task completion is left to the task review
            expect(res.body).not.toHaveProperty('completed');
            expect(res.body).not.toHaveProperty('tasks');
        });

        it('says so when there is nothing to report instead of failing', async () => {
            const res = await agent.get(
                `/api/agenda/weekly-review?date=${DAY}`
            );
            expect(res.status).toBe(200);
            expect(res.body.habits.anyhabit).toEqual({
                connected: false,
                habits: [],
            });
            expect(res.body.calendar.busy_minutes).toBe(0);
            expect(res.body.errors).toEqual([]);
        });

        it('rejects a bad date', async () => {
            const res = await agent.get('/api/agenda/weekly-review?date=oops');
            expect(res.status).toBe(400);
        });
    });
});
