jest.mock('../../modules/calendar-feeds/fetcher', () => {
    const actual = jest.requireActual('../../modules/calendar-feeds/fetcher');
    return { ...actual, fetchFeed: jest.fn() };
});

const request = require('supertest');
const ICAL = require('ical.js');
const moment = require('moment-timezone');
const app = require('../../app');
const { CalendarTaskFeed, Task } = require('../../models');
const { createTestUser } = require('../helpers/testUtils');
const { fetchFeed } = require('../../modules/calendar-feeds/fetcher');
const { stripQuery } = require('../../services/logService');

const TZ = 'Europe/Kyiv';

describe('Task ICS feed', () => {
    let agent, user, day, due, previousSecret;

    const mkTask = (attrs) =>
        Task.create({ user_id: user.id, status: 0, ...attrs });
    const events = (text) => {
        const root = new ICAL.Component(ICAL.parse(text));
        return root.getAllSubcomponents('vevent').map((v) => ({
            uid: v.getFirstPropertyValue('uid'),
            summary: v.getFirstPropertyValue('summary'),
            start: v.getFirstProperty('dtstart'),
            transp: v.getFirstPropertyValue('transp'),
            categories: v.getFirstPropertyValue('categories'),
            hard: v.getFirstPropertyValue('x-tududi-hard-deadline'),
        }));
    };

    beforeAll(() => {
        previousSecret = process.env.TUDUDI_SESSION_SECRET;
        process.env.TUDUDI_SESSION_SECRET = 'task-feed-test-secret';
    });
    afterAll(() => {
        if (previousSecret === undefined) {
            delete process.env.TUDUDI_SESSION_SECRET;
        } else {
            process.env.TUDUDI_SESSION_SECRET = previousSecret;
        }
    });

    beforeEach(async () => {
        fetchFeed.mockReset();
        day = moment.tz(TZ).add(2, 'days').format('YYYY-MM-DD');
        due = moment.tz(TZ).add(5, 'days').format('YYYY-MM-DD');
        user = await createTestUser({
            email: 'task-feed@example.com',
            timezone: TZ,
            features: { calendar_enabled: true },
        });
        agent = request.agent(app);
        await agent
            .post('/api/login')
            .send({ email: 'task-feed@example.com', password: 'password123' });
    });

    async function enable() {
        const res = await agent.post('/api/calendar/task-feed');
        expect(res.status).toBe(201);
        return res.body;
    }

    it('creates an address, stores only its hash and shows the token once', async () => {
        const created = await enable();

        expect(created.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(created.path).toBe(`/ics/tasks/${created.token}.ics`);
        expect(created.url).toContain(created.path);
        const row = await CalendarTaskFeed.findOne();
        expect(row.token_hash).toMatch(/^[0-9a-f]{64}$/);
        expect(JSON.stringify(row.toJSON())).not.toContain(created.token);

        const settings = await agent.get('/api/calendar/task-feed');
        expect(settings.body).toMatchObject({
            enabled: true,
            token_hint: created.token.slice(-4),
            include_start_dates: false,
        });
        expect(JSON.stringify(settings.body)).not.toContain(created.token);
    });

    it('serves planned slots, due dates and deadlines without signing in', async () => {
        const planned = await mkTask({
            name: 'Write, review; send',
            estimated_minutes: 45,
        });
        await agent
            .put(`/api/daily-plan/${day}`)
            .send({
                items: [
                    {
                        task_uid: planned.uid,
                        start_minute: 9 * 60 + 30,
                        duration_minutes: 45,
                    },
                ],
            })
            .expect(200);
        const soft = await mkTask({
            name: 'Pay invoice',
            due_date: moment.tz(`${due} 23:59:59`, TZ).toDate(),
        });
        const hard = await mkTask({
            name: 'File report',
            hard_deadline: true,
            due_date: moment.tz(`${due} 14:00`, TZ).toDate(),
            due_has_time: true,
        });
        const done = await mkTask({
            name: 'Already done',
            status: 2,
            due_date: moment.tz(`${due} 23:59:59`, TZ).toDate(),
        });
        const created = await enable();

        const res = await request(app).get(created.path);

        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toMatch(
            /^text\/calendar; charset=utf-8/
        );
        expect(res.headers['cache-control']).toBe('private, max-age=900');
        expect(res.headers.etag).toBeTruthy();
        expect(res.headers['x-robots-tag']).toMatch(/noindex/);
        expect(res.text).toContain('BEGIN:VTIMEZONE');
        expect(res.text).toContain(`TZID:${TZ}`);

        const list = events(res.text);
        const byUid = Object.fromEntries(list.map((e) => [e.uid, e]));
        const planUid = `tududi-task-${planned.uid}-plan-${day.replace(/-/g, '')}@tududi`;
        expect(byUid[planUid].summary).toBe('Write, review; send');
        expect(byUid[planUid].start.toICALString()).toBe(
            `DTSTART;TZID=${TZ}:${day.replace(/-/g, '')}T093000`
        );
        expect(byUid[planUid].transp).toBe('OPAQUE');

        expect(byUid[`tududi-task-${soft.uid}@tududi`]).toMatchObject({
            summary: 'Due: Pay invoice',
            transp: 'TRANSPARENT',
        });
        expect(
            byUid[`tududi-task-${soft.uid}@tududi`].start.toICALString()
        ).toBe(`DTSTART;VALUE=DATE:${due.replace(/-/g, '')}`);
        expect(byUid[`tududi-task-${hard.uid}@tududi`]).toMatchObject({
            summary: 'Deadline 14:00: File report',
            hard: 'TRUE',
        });
        expect(byUid[`tududi-task-${done.uid}@tududi`]).toBeUndefined();
        expect(list.some((e) => e.uid.endsWith('-start@tududi'))).toBe(false);
    });

    it('shows only names, times and a link by default; details are opt-in', async () => {
        const { Project } = require('../../models');
        const project = await Project.create({
            user_id: user.id,
            name: 'Secret project',
        });
        const task = await mkTask({
            name: 'Visible name',
            project_id: project.id,
            note: 'private note text',
            due_date: moment.tz(`${due} 23:59:59`, TZ).toDate(),
        });
        const created = await enable();

        const plain = (await request(app).get(created.path)).text.replace(
            /\r\n /g,
            ''
        );
        expect(plain).toContain('Visible name');
        expect(plain).toMatch(
            new RegExp(`URL:https?://[^\\r]*/task/${task.uid}`)
        );
        expect(plain).not.toContain('Secret project');
        expect(plain).not.toContain('private note text');
        expect(plain).not.toContain('DESCRIPTION');

        await agent
            .patch('/api/calendar/task-feed')
            .send({ include_details: true })
            .expect(200);
        const rich = (await request(app).get(created.path)).text;
        expect(rich).toContain('DESCRIPTION:Secret project');
        expect(rich).not.toContain('private note text');
    });

    it('adds start dates only when asked and writes Ukrainian labels for ua users', async () => {
        const task = await mkTask({
            name: 'Підготувати звіт',
            start_date: moment.tz(`${day} 00:00`, TZ).toDate(),
            due_date: moment.tz(`${due} 23:59:59`, TZ).toDate(),
        });
        const created = await enable();
        let list = events((await request(app).get(created.path)).text);
        expect(list.map((e) => e.uid)).toEqual([
            `tududi-task-${task.uid}@tududi`,
        ]);

        await agent
            .patch('/api/calendar/task-feed')
            .send({ include_start_dates: true })
            .expect(200);
        await user.update({ language: 'ua' });

        const res = await request(app).get(created.path);
        list = events(res.text);
        expect(list.map((e) => e.uid).sort()).toEqual(
            [
                `tududi-task-${task.uid}-start@tududi`,
                `tududi-task-${task.uid}@tududi`,
            ].sort()
        );
        expect(list.map((e) => e.summary)).toEqual(
            expect.arrayContaining([
                'Початок: Підготувати звіт',
                'Термін: Підготувати звіт',
            ])
        );
        for (const line of res.text.split('\r\n')) {
            expect(Buffer.byteLength(line, 'utf8')).toBeLessThanOrEqual(75);
        }
    });

    it('never writes events imported from calendar feeds', async () => {
        fetchFeed.mockResolvedValue({
            text: [
                'BEGIN:VCALENDAR',
                'VERSION:2.0',
                'BEGIN:VEVENT',
                'UID:imported@proton',
                `DTSTART;TZID=${TZ}:${due.replace(/-/g, '')}T100000`,
                `DTEND;TZID=${TZ}:${due.replace(/-/g, '')}T110000`,
                'SUMMARY:Imported meeting',
                'END:VEVENT',
                'END:VCALENDAR',
            ].join('\r\n'),
            notModified: false,
        });
        await agent
            .post('/api/calendar-feeds')
            .send({
                name: 'Proton',
                url: 'https://calendar.proton.example/x.ics',
            })
            .expect(201);
        await mkTask({
            name: 'A task',
            due_date: moment.tz(`${due} 23:59:59`, TZ).toDate(),
        });
        const created = await enable();

        const res = await request(app).get(created.path);

        expect(res.text).not.toContain('Imported meeting');
        expect(res.text).not.toContain('imported@proton');
        expect(
            events(res.text).every((e) => e.uid.startsWith('tududi-task-'))
        ).toBe(true);
    });

    it('answers a conditional request with 304 until something changes', async () => {
        const task = await mkTask({
            name: 'One',
            due_date: moment.tz(`${due} 23:59:59`, TZ).toDate(),
        });
        const created = await enable();
        const first = await request(app).get(created.path);

        const same = await request(app)
            .get(created.path)
            .set('If-None-Match', first.headers.etag);
        expect(same.status).toBe(304);

        await task.update({ name: 'One renamed' });
        const changed = await request(app)
            .get(created.path)
            .set('If-None-Match', first.headers.etag);
        expect(changed.status).toBe(200);
        expect(changed.text).toContain('One renamed');
    });

    it('stops serving the old address after a rotation and after revoking', async () => {
        const first = await enable();
        expect((await request(app).get(first.path)).status).toBe(200);

        const second = await enable();
        expect(second.token).not.toBe(first.token);
        expect((await request(app).get(first.path)).status).toBe(404);
        expect((await request(app).get(second.path)).status).toBe(200);
        expect(await CalendarTaskFeed.count()).toBe(1);

        await agent.delete('/api/calendar/task-feed').expect(204);
        expect((await request(app).get(second.path)).status).toBe(404);
        expect((await agent.get('/api/calendar/task-feed')).body.enabled).toBe(
            false
        );
    });

    it('answers 404 for guessed or malformed addresses', async () => {
        await enable();
        for (const path of [
            `/ics/tasks/${'a'.repeat(43)}.ics`,
            '/ics/tasks/short.ics',
            `/ics/tasks/${'a'.repeat(43)}`,
            '/ics/tasks/..%2F..%2Fetc.ics',
        ]) {
            const res = await request(app).get(path);
            expect(res.status).toBe(404);
            expect(res.headers['cache-control']).toBe('no-store');
        }
    });

    it('keeps the token out of request logs', () => {
        const token = 'a'.repeat(43);
        expect(stripQuery(`/ics/tasks/${token}.ics`)).toBe(
            '/ics/tasks/[redacted]'
        );
        expect(stripQuery('/api/calendar/status?x=1')).toBe(
            '/api/calendar/status'
        );
    });

    it("does not let one user read or change another's address", async () => {
        const created = await enable();
        await createTestUser({ email: 'task-feed-b@example.com' });
        const other = request.agent(app);
        await other.post('/api/login').send({
            email: 'task-feed-b@example.com',
            password: 'password123',
        });

        const settings = await other.get('/api/calendar/task-feed');
        expect(settings.body.enabled).toBe(false);
        expect(
            (
                await other
                    .patch('/api/calendar/task-feed')
                    .send({ include_start_dates: true })
            ).status
        ).toBe(404);
        expect((await request(app).get(created.path)).status).toBe(200);
    });

    it('writes CATEGORIES as a list, not one escaped value', async () => {
        await mkTask({
            name: 'Hard one',
            hard_deadline: true,
            due_date: moment.tz(`${due} 23:59:59`, TZ).toDate(),
        });
        const created = await enable();
        const text = (await request(app).get(created.path)).text;
        expect(text).toContain('CATEGORIES:Tududi,Deadline');
        expect(text).not.toContain('Tududi\\,Deadline');
    });

    describe('public address', () => {
        const saved = process.env.TUDUDI_ICS_PUBLIC_BASE_URL;
        afterEach(() => {
            if (saved === undefined)
                delete process.env.TUDUDI_ICS_PUBLIC_BASE_URL;
            else process.env.TUDUDI_ICS_PUBLIC_BASE_URL = saved;
        });

        it('uses TUDUDI_ICS_PUBLIC_BASE_URL when it is a plain origin', async () => {
            process.env.TUDUDI_ICS_PUBLIC_BASE_URL =
                'https://host.example.ts.net:10000/';
            const created = await enable();
            expect(created.url).toBe(
                `https://host.example.ts.net:10000${created.path}`
            );
        });

        it('ignores a value with a path or another scheme', async () => {
            for (const bad of [
                'https://host.example/prefix',
                'ftp://x.example',
                'nonsense',
            ]) {
                process.env.TUDUDI_ICS_PUBLIC_BASE_URL = bad;
                const created = await enable();
                expect(created.url).not.toContain('host.example/prefix');
                expect(created.url).toMatch(
                    /^http:\/\/127\.0\.0\.1|^http:\/\/localhost|^http:\/\//
                );
                expect(created.url.endsWith(created.path)).toBe(true);
            }
        });
    });

    describe('rate limit', () => {
        const limiter = require('../../modules/calendar/feedLimiter');
        beforeEach(() => limiter.reset());

        it('limits a valid token without touching other tokens or the unknown bucket', async () => {
            const created = await enable();
            let last;
            for (let i = 0; i <= limiter.VALID_LIMIT; i++) {
                last = await request(app).get(created.path);
            }
            expect(last.status).toBe(429);
            expect(last.text).toBe('Too many requests');
            // Unknown addresses use another bucket
            expect(
                (await request(app).get(`/ics/tasks/${'b'.repeat(43)}.ics`))
                    .status
            ).toBe(404);
        });

        it('lets guessing run out of its own budget without locking out a real token', async () => {
            const created = await enable();
            let last;
            for (let i = 0; i <= limiter.UNKNOWN_LIMIT; i++) {
                last = await request(app).get(
                    `/ics/tasks/${'c'.repeat(43)}.ics`
                );
            }
            expect(last.status).toBe(429);
            expect((await request(app).get(created.path)).status).toBe(200);
        });

        it('asks subscribers to retry, in plain text, when the server fails', async () => {
            const created = await enable();
            const spy = jest
                .spyOn(require('../../modules/calendar/taskFeed'), 'renderFor')
                .mockRejectedValue(new Error('SELECT secret FROM internals'));
            const res = await request(app).get(created.path);
            spy.mockRestore();
            expect(res.status).toBe(503);
            expect(res.headers['retry-after']).toBe('300');
            expect(res.text).toBe('Service unavailable');
        });
    });
});
