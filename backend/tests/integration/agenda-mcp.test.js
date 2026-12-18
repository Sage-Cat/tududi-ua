jest.mock('../../modules/calendar-feeds/fetcher', () => {
    const actual = jest.requireActual('../../modules/calendar-feeds/fetcher');
    return { ...actual, fetchFeed: jest.fn() };
});

const request = require('supertest');
const app = require('../../app');
const { Task, AiAuditLog } = require('../../models');
const { createTestUser } = require('../helpers/testUtils');
const { createStub } = require('../helpers/anyhabit-stub');
const { createApiToken } = require('../../modules/users/apiTokenService');
const anyhabitService = require('../../modules/anyhabit/service');
const calendarFeedsService = require('../../modules/calendar-feeds/service');
const { fetchFeed } = require('../../modules/calendar-feeds/fetcher');
const calendarFeeds = require('../../modules/calendar-feeds');

const TZ = 'Europe/Kyiv';
const DAY = '2026-12-18';
const FEED_URL =
    'https://calendar.proton.example/api/calendar/v1/url/abc/calendar.ics?CacheKey=k&PassphraseKey=p';

const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Proton AG//ProtonCalendar 1.0.0//EN',
    'BEGIN:VEVENT',
    'UID:meeting@test',
    `DTSTART;TZID=${TZ}:20261218T100000`,
    `DTEND;TZID=${TZ}:20261218T110000`,
    'SUMMARY:Planning meeting',
    'END:VEVENT',
    'END:VCALENDAR',
].join('\r\n');

function parseSse(text) {
    for (const line of text.split('\n')) {
        if (line.startsWith('data: ')) return JSON.parse(line.slice(6));
    }
    throw new Error(`Unexpected MCP response: ${text.slice(0, 200)}`);
}

describe('Agenda tools over MCP', () => {
    let stub, user, token, previous;

    const rpc = (method, params, bearer = token) =>
        request(app)
            .post('/api/mcp')
            .set('Authorization', `Bearer ${bearer}`)
            .set('Content-Type', 'application/json')
            .set('Accept', 'application/json, text/event-stream')
            .send({ jsonrpc: '2.0', method, params, id: 1 })
            .then((res) => parseSse(res.text));

    const call = async (name, args = {}, bearer = token) => {
        const { result } = await rpc(
            'tools/call',
            { name, arguments: args },
            bearer
        );
        const text = result.content[0].text;
        return {
            isError: result.isError === true,
            text,
            data: result.isError ? null : JSON.parse(text),
        };
    };

    const makeUser = async (email) => {
        const created = await createTestUser({
            email,
            timezone: TZ,
            features: { calendar_enabled: true },
        });
        const { rawToken } = await createApiToken({
            userId: created.id,
            name: 'mini-cat',
            expiresAt: null,
            abilities: { actor: 'ai' },
        });
        return { created, rawToken };
    };

    beforeAll(async () => {
        previous = { ...process.env };
        process.env.TUDUDI_SESSION_SECRET = 'agenda-mcp-secret';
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
        fetchFeed.mockResolvedValue({ text: ics, notModified: false });
        const made = await makeUser(`agenda_mcp_${Date.now()}@example.com`);
        user = made.created;
        token = made.rawToken;
        await anyhabitService.connect(user.id, {
            base_url: stub.url,
            token: stub.token,
        });
        await calendarFeeds.calendarFeedsService.create(user.id, {
            name: 'Proton work',
            url: FEED_URL,
        });
    });

    it('lists the agenda tools as read-only with the rules in their descriptions', async () => {
        const { result } = await rpc('tools/list', {});
        const byName = Object.fromEntries(result.tools.map((t) => [t.name, t]));
        for (const name of [
            'get_daily_agenda',
            'get_weekly_life_review',
            'get_weekly_review',
            'get_daily_brief',
        ]) {
            expect(byName[name]).toBeDefined();
            expect(byName[name].annotations.readOnlyHint).toBe(true);
            expect(byName[name].description).toMatch(
                /Never invent completions, commitments or events/
            );
            expect(byName[name].description).toMatch(/Proton/);
            expect(byName[name].description).toMatch(/AnyHabit is the source/);
        }
    });

    it('returns the day with tasks, habits and events apart, and audits nothing', async () => {
        await Task.create({
            user_id: user.id,
            name: 'Write report',
            status: 0,
            due_date: new Date(`${DAY}T12:00:00Z`),
            importance: 4,
            urgency: 3,
            meaningfulness: 4,
        });

        const res = await call('get_daily_agenda', { date: DAY });

        expect(res.isError).toBe(false);
        expect(res.data.tasks.map((t) => t.name)).toEqual(['Write report']);
        expect(res.data.tasks[0]).toMatchObject({
            importance: 4,
            meaningfulness: 4,
        });
        expect(res.data.events.map((e) => e.title)).toEqual([
            'Planning meeting',
        ]);
        expect(res.data.events[0]).toMatchObject({
            read_only: true,
            calendar: { name: 'Proton work' },
        });
        expect(res.data.habits.map((h) => h.source)).toEqual([
            'anyhabit',
            'anyhabit',
        ]);
        expect(res.data.summary.tasks.today).toBe(1);
        expect(res.data.summary.habits.total).toBe(2);
        expect(res.data.summary.events.total).toBe(1);
        expect(res.data.habits.every((h) => h.outcome === 'no_data')).toBe(
            true
        );
        expect(await AiAuditLog.count({ where: { user_id: user.id } })).toBe(0);
    });

    it('rejects a malformed date', async () => {
        const res = await call('get_daily_agenda', { date: 'tomorrow' });
        expect(res.isError).toBe(true);
    });

    it('does not show another user the data', async () => {
        const other = await makeUser(`agenda_mcp_o_${Date.now()}@example.com`);
        const res = await call(
            'get_daily_agenda',
            { date: DAY },
            other.rawToken
        );
        expect(res.data.events).toEqual([]);
        expect(res.data.habits).toEqual([]);
        expect(res.data.sources.anyhabit.connected).toBe(false);
    });

    it('adds habits and events to the daily brief without mixing them into tasks', async () => {
        const res = await call('get_daily_brief', {});
        expect(res.data.life.habits).toBeDefined();
        expect(res.data.life.events).toBeDefined();
        expect(res.data.life.see).toMatch(/get_daily_agenda/);
        // The task counters of the brief are unchanged
        expect(Object.keys(res.data.counts).sort()).toEqual(
            [
                'actionable',
                'blocked',
                'due_today',
                'open',
                'overdue',
                'unrated',
                'waiting',
            ].sort()
        );
    });

    it('extends the weekly review with habits and busy hours, apart from tasks', async () => {
        const review = await call('get_weekly_review', { days: 7 });
        expect(review.data.completed).toBeDefined();
        expect(review.data.life.habits.anyhabit.connected).toBe(true);
        expect(review.data.life.calendar.enabled).toBe(true);
        expect(review.data.life.habits.anyhabit.habits[0]).toEqual(
            expect.objectContaining({
                met_days: expect.any(Number),
                failed_days: expect.any(Number),
                exception_days: expect.any(Number),
                no_data_days: expect.any(Number),
            })
        );

        const life = await call('get_weekly_life_review', { days: 7 });
        expect(life.data.habits.anyhabit.habits).toHaveLength(2);
        expect(life.data).not.toHaveProperty('completed');
    });

    it('still answers the weekly review for 90 days, past the calendar range limit', async () => {
        const review = await call('get_weekly_review', { days: 90 });
        expect(review.isError).toBe(false);
        expect(review.data.life.period.days).toBe(90);
        expect(review.data.life.calendar.enabled).toBe(true);
        expect(review.data.life.errors).toEqual([]);
    });
});
