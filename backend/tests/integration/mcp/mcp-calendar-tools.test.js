jest.mock('../../../modules/calendar-feeds/fetcher', () => {
    const actual = jest.requireActual(
        '../../../modules/calendar-feeds/fetcher'
    );
    return { ...actual, fetchFeed: jest.fn() };
});

const request = require('supertest');
const moment = require('moment-timezone');
const app = require('../../../app');
const { Task, DailyPlan, AiAuditLog } = require('../../../models');
const { createTestUser } = require('../../helpers/testUtils');
const { createApiToken } = require('../../../modules/users/apiTokenService');
const { fetchFeed } = require('../../../modules/calendar-feeds/fetcher');
const calendarFeedsService = require('../../../modules/calendar-feeds/service');
const { registerAllTools } = require('../../../modules/mcp/toolRegistry');

const TZ = 'Europe/Kyiv';

function parseSse(text) {
    for (const line of text.split('\n')) {
        if (line.startsWith('data: ')) return JSON.parse(line.slice(6));
    }
    return null;
}

function content(response) {
    const rpc = parseSse(response.text);
    const result = rpc.result;
    let body;
    try {
        body = JSON.parse(result.content[0].text);
    } catch {
        body = { _raw: result.content[0].text };
    }
    return { body, isError: Boolean(result.isError) };
}

describe('MCP calendar tools', () => {
    let user, token, day, previousSecret;

    const call = (name, args = {}) =>
        request(app)
            .post('/api/mcp')
            .set('Authorization', `Bearer ${token}`)
            .set('Content-Type', 'application/json')
            .set('Accept', 'application/json, text/event-stream')
            .send({
                jsonrpc: '2.0',
                method: 'tools/call',
                params: { name, arguments: args },
                id: 1,
            });

    beforeAll(() => {
        previousSecret = process.env.TUDUDI_SESSION_SECRET;
        process.env.TUDUDI_SESSION_SECRET = 'mcp-calendar-test-secret';
    });
    afterAll(() => {
        if (previousSecret === undefined) {
            delete process.env.TUDUDI_SESSION_SECRET;
        } else {
            process.env.TUDUDI_SESSION_SECRET = previousSecret;
        }
    });

    beforeEach(async () => {
        calendarFeedsService.clearCache();
        day = moment.tz(TZ).add(3, 'days').format('YYYY-MM-DD');
        const d = day.replace(/-/g, '');
        fetchFeed.mockReset();
        fetchFeed.mockResolvedValue({
            text: [
                'BEGIN:VCALENDAR',
                'VERSION:2.0',
                'BEGIN:VEVENT',
                'UID:m@test',
                `DTSTART;TZID=${TZ}:${d}T100000`,
                `DTEND;TZID=${TZ}:${d}T110000`,
                'SUMMARY:Planning meeting',
                'END:VEVENT',
                'END:VCALENDAR',
            ].join('\r\n'),
            notModified: false,
        });
        user = await createTestUser({
            email: `mcp-cal-${Date.now()}@example.com`,
            timezone: TZ,
            features: { calendar_enabled: true },
        });
        ({ rawToken: token } = await createApiToken({
            userId: user.id,
            name: 'MCP calendar',
            expiresAt: null,
        }));
        await calendarFeedsService.create(user.id, {
            name: 'Proton',
            url: 'https://calendar.proton.example/x.ics',
        });
    });

    it('marks the read tools read-only and schedule_task as a write', () => {
        const tools = [];
        registerAllTools(
            {},
            {
                userId: user.id,
                user,
                actor: { kind: 'ai', channel: 'mcp' },
            },
            tools
        );
        const hint = (name) =>
            tools.find((t) => t.name === name).annotations.readOnlyHint;
        for (const name of [
            'get_calendar_status',
            'list_calendar_events',
            'get_availability',
            'find_conflicts',
        ]) {
            expect(hint(name)).toBe(true);
        }
        expect(hint('schedule_task')).toBe(false);
    });

    it('get_calendar_status reports calendars as read-only', async () => {
        const { body } = content(await call('get_calendar_status'));
        expect(body.calendar_enabled).toBe(true);
        expect(body.calendars[0]).toMatchObject({
            name: 'Proton',
            mode: 'read_only',
            status: 'ok',
        });
        expect(JSON.stringify(body)).not.toContain('x.ics');
    });

    it('list_calendar_events returns events in the range', async () => {
        const { body } = content(
            await call('list_calendar_events', { start: day, end: day })
        );
        expect(body.events.map((e) => e.title)).toEqual(['Planning meeting']);
    });

    it('get_availability and find_conflicts see the event', async () => {
        const free = content(await call('get_availability', { date: day }));
        expect(free.body.free.map((s) => `${s.start}-${s.end}`)).toEqual([
            '08:00-10:00',
            '11:00-18:00',
        ]);

        const task = await Task.create({
            user_id: user.id,
            name: 'Clash',
            status: 0,
            estimated_minutes: 60,
        });
        await call('schedule_task', {
            task_uid: task.uid,
            date: day,
            start_time: '10:30',
            force: true,
        });
        const conflicts = content(
            await call('find_conflicts', { start: day, end: day })
        );
        expect(conflicts.body.count).toBe(1);
        expect(conflicts.body.conflicts[0].kind).toBe('event_task');
    });

    it('schedule_task refuses a clash with the conflicts in the answer, and audits writes', async () => {
        const task = await Task.create({
            user_id: user.id,
            name: 'Deep work',
            status: 0,
            estimated_minutes: 60,
        });

        const refused = content(
            await call('schedule_task', {
                task_uid: task.uid,
                date: day,
                start_time: '10:30',
            })
        );
        expect(refused.isError).toBe(true);
        expect(refused.body.conflicts[0].title).toBe('Planning meeting');
        expect(await DailyPlan.count()).toBe(0);

        const ok = content(
            await call('schedule_task', {
                task_uid: task.uid,
                date: day,
                start_time: '08:00',
            })
        );
        expect(ok.isError).toBe(false);
        expect(ok.body).toMatchObject({ start: '08:00', end: '09:00' });

        const audited = await AiAuditLog.findAll({
            where: { operation: 'schedule_task' },
        });
        expect(audited.map((row) => row.outcome).sort()).toEqual([
            'error',
            'ok',
        ]);
    });
});
