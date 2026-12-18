jest.mock('../../modules/calendar-feeds/fetcher', () => {
    const actual = jest.requireActual('../../modules/calendar-feeds/fetcher');
    return { ...actual, fetchFeed: jest.fn() };
});

jest.mock('../../modules/calendar-feeds/icsEvents', () => {
    const actual = jest.requireActual('../../modules/calendar-feeds/icsEvents');
    return { ...actual, eventsForRange: jest.fn() };
});

const request = require('supertest');
const moment = require('moment-timezone');
const app = require('../../app');
const { CalendarFeed } = require('../../models');
const { createTestUser } = require('../helpers/testUtils');
const {
    fetchFeed,
    FeedFetchError,
} = require('../../modules/calendar-feeds/fetcher');
const calendarFeedsService = require('../../modules/calendar-feeds/service');
const { eventsForRange } = require('../../modules/calendar-feeds/icsEvents');

const SECRET_URL =
    'https://calendar.google.com/calendar/ical/me%40example.com/private-abc123/basic.ics';

function icsFor(date) {
    const compact = date.replace(/-/g, '');
    return [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//test//EN',
        'BEGIN:VEVENT',
        'UID:dentist@test',
        `DTSTART;TZID=Europe/Athens:${compact}T160000`,
        `DTEND;TZID=Europe/Athens:${compact}T170000`,
        'SUMMARY:Dentist',
        'END:VEVENT',
        'END:VCALENDAR',
    ].join('\r\n');
}

describe('Calendar feed routes', () => {
    let agent, today, previousSecret;

    beforeAll(() => {
        previousSecret = process.env.TUDUDI_SESSION_SECRET;
        process.env.TUDUDI_SESSION_SECRET = 'calendar-feed-test-secret';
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
        fetchFeed.mockReset();
        today = moment.tz('Europe/Athens').format('YYYY-MM-DD');
        fetchFeed.mockResolvedValue({
            text: icsFor(today),
            notModified: false,
        });
        eventsForRange.mockImplementation(
            jest.requireActual('../../modules/calendar-feeds/icsEvents')
                .eventsForRange
        );

        await createTestUser({
            email: 'feeds@example.com',
            timezone: 'Europe/Athens',
        });
        agent = request.agent(app);
        await agent.post('/api/login').send({
            email: 'feeds@example.com',
            password: 'password123',
        });
    });

    it('adds a feed without ever returning the secret address', async () => {
        const res = await agent
            .post('/api/calendar-feeds')
            .send({ name: 'Google', url: SECRET_URL, color: '#2563eb' });

        expect(res.status).toBe(201);
        expect(res.body.feed.url_host).toBe('calendar.google.com');
        expect(JSON.stringify(res.body)).not.toContain('private-abc123');

        const stored = await CalendarFeed.findOne();
        expect(stored.url_encrypted.startsWith('enc:v1:')).toBe(true);

        const list = await agent.get('/api/calendar-feeds');
        expect(JSON.stringify(list.body)).not.toContain('private-abc123');
    });

    it('accepts webcal links as https', async () => {
        const res = await agent.post('/api/calendar-feeds').send({
            name: 'Apple',
            url: SECRET_URL.replace('https://', 'webcal://'),
        });

        expect(res.status).toBe(201);
        expect(fetchFeed).toHaveBeenCalledWith(SECRET_URL);
    });

    it('refuses a feed that cannot be read and saves nothing', async () => {
        fetchFeed.mockRejectedValue(
            new FeedFetchError(
                'That address points to a private or unsupported host'
            )
        );

        const res = await agent
            .post('/api/calendar-feeds')
            .send({ name: 'Local', url: 'http://127.0.0.1/cal.ics' });

        expect(res.status).toBe(400);
        expect(res.body.error || res.body.message).toMatch(/private/);
        expect(await CalendarFeed.count()).toBe(0);
    });

    it("returns the day's events in the user's timezone", async () => {
        await agent
            .post('/api/calendar-feeds')
            .send({ name: 'Google', url: SECRET_URL });

        const res = await agent.get(`/api/calendar-feeds/events?date=${today}`);

        expect(res.status).toBe(200);
        expect(res.body.errors).toEqual([]);
        expect(res.body.events).toHaveLength(1);
        expect(res.body.events[0]).toMatchObject({
            title: 'Dentist',
            start_minute: 16 * 60,
            end_minute: 17 * 60,
            feed_name: 'Google',
        });
    });

    it('shows feeds on the Calendar page by default and lets a feed be hidden', async () => {
        const created = await agent
            .post('/api/calendar-feeds')
            .send({ name: 'Google', url: SECRET_URL });
        expect(created.body.feed.show_on_calendar).toBe(true);

        const hidden = await agent
            .patch(`/api/calendar-feeds/${created.body.feed.uid}`)
            .send({ show_on_calendar: false });
        expect(hidden.status).toBe(200);
        expect(hidden.body.feed.show_on_calendar).toBe(false);

        const list = await agent.get('/api/calendar-feeds');
        expect(list.body.feeds[0].show_on_calendar).toBe(false);

        const bad = await agent
            .patch(`/api/calendar-feeds/${created.body.feed.uid}`)
            .send({ show_on_calendar: 'no' });
        expect(bad.status).toBe(400);
    });

    it('leaves a hidden feed out of the day events used by the planner', async () => {
        const created = await agent
            .post('/api/calendar-feeds')
            .send({ name: 'Google', url: SECRET_URL });
        await agent
            .patch(`/api/calendar-feeds/${created.body.feed.uid}`)
            .send({ show_on_calendar: false });

        const res = await agent.get(`/api/calendar-feeds/events?date=${today}`);

        expect(res.status).toBe(200);
        expect(res.body.events).toHaveLength(0);
    });

    it('returns the events for a date range, tagged with their day', async () => {
        await agent
            .post('/api/calendar-feeds')
            .send({ name: 'Google', url: SECRET_URL });
        const start = moment(today).subtract(3, 'days').format('YYYY-MM-DD');
        const end = moment(today).add(3, 'days').format('YYYY-MM-DD');

        const res = await agent.get(
            `/api/calendar-feeds/events?start=${start}&end=${end}`
        );

        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ start, end, errors: [] });
        expect(res.body.events).toHaveLength(1);
        expect(res.body.events[0]).toMatchObject({
            date: today,
            title: 'Dentist',
            feed_name: 'Google',
        });
    });

    it('rejects a range that is reversed, malformed or too long', async () => {
        const get = (query) => agent.get(`/api/calendar-feeds/events?${query}`);

        expect((await get('start=2026-09-10&end=2026-09-01')).status).toBe(400);
        expect((await get('start=2026-09-10')).status).toBe(400);
        expect((await get('start=nope&end=2026-09-01')).status).toBe(400);
        expect((await get('start=2026-01-01&end=2026-12-31')).status).toBe(400);
    });

    it('refetches a cached feed only when asked to refresh', async () => {
        await agent
            .post('/api/calendar-feeds')
            .send({ name: 'Google', url: SECRET_URL });
        fetchFeed.mockClear();
        const url = `/api/calendar-feeds/events?date=${today}`;

        await agent.get(url);
        await agent.get(`${url}&refresh=1`);
        expect(fetchFeed).not.toHaveBeenCalled();

        const realNow = Date.now();
        const nowSpy = jest
            .spyOn(Date, 'now')
            .mockReturnValue(realNow + 60 * 1000);
        try {
            await agent.get(url);
            expect(fetchFeed).not.toHaveBeenCalled();
            const res = await agent.get(`${url}&refresh=1`);
            expect(res.status).toBe(200);
            expect(fetchFeed).toHaveBeenCalledTimes(1);
        } finally {
            nowSpy.mockRestore();
        }
    });

    it('expands a range once until the feed is fetched again', async () => {
        await agent
            .post('/api/calendar-feeds')
            .send({ name: 'Google', url: SECRET_URL });
        const url = `/api/calendar-feeds/events?start=${today}&end=${today}`;

        const first = await agent.get(url);
        const second = await agent.get(url);
        expect(second.body.events).toEqual(first.body.events);
        expect(second.body.events).toHaveLength(1);
        expect(eventsForRange).toHaveBeenCalledTimes(1);

        const tomorrow = moment(today).add(1, 'day').format('YYYY-MM-DD');
        await agent.get(
            `/api/calendar-feeds/events?start=${today}&end=${tomorrow}`
        );
        expect(eventsForRange).toHaveBeenCalledTimes(2);

        const realNow = Date.now();
        const nowSpy = jest
            .spyOn(Date, 'now')
            .mockReturnValue(realNow + 60 * 1000);
        try {
            // Same calendar again: nothing to expand a second time
            await agent.get(`${url}&refresh=1`);
            expect(fetchFeed).toHaveBeenCalledTimes(2);
            expect(eventsForRange).toHaveBeenCalledTimes(2);

            // The calendar changed: expand again
            fetchFeed.mockResolvedValue({
                text: icsFor(today).replace('Dentist', 'Dentist moved'),
                notModified: false,
            });
            nowSpy.mockReturnValue(realNow + 5 * 60 * 1000);
            const changed = await agent.get(`${url}&refresh=1`);
            expect(changed.body.events[0].title).toBe('Dentist moved');
            expect(eventsForRange).toHaveBeenCalledTimes(3);
        } finally {
            nowSpy.mockRestore();
        }
    });

    it('keeps showing the last good copy of a feed that stopped working', async () => {
        await agent
            .post('/api/calendar-feeds')
            .send({ name: 'Google', url: SECRET_URL });
        // A new process, long after the last fetch
        calendarFeedsService.clearCache();
        await CalendarFeed.update(
            { last_attempt_at: new Date(Date.now() - 60 * 60 * 1000) },
            { where: {} }
        );
        fetchFeed.mockRejectedValue(
            new FeedFetchError('Could not reach the calendar')
        );

        const res = await agent.get(`/api/calendar-feeds/events?date=${today}`);

        expect(res.status).toBe(200);
        expect(res.body.events).toHaveLength(1);
        expect(res.body.errors).toEqual([]);
        expect(res.body.stale).toHaveLength(1);
        expect(res.body.stale[0]).toMatchObject({
            status: 'error',
            message: 'Could not reach the calendar',
        });
        const stored = await CalendarFeed.findOne();
        expect(stored.last_error).toBe('Could not reach the calendar');
        expect(stored.snapshot_ics).toContain('Dentist');

        const list = await agent.get('/api/calendar-feeds');
        expect(list.body.feeds[0]).toMatchObject({
            status: 'error',
            has_snapshot: true,
            mode: 'read_only',
            provider: 'ics',
        });
        expect(JSON.stringify(list.body)).not.toContain('BEGIN:VCALENDAR');
    });

    it('reports an error for a feed that never had a good copy', async () => {
        const created = await CalendarFeed.create({
            user_id: (await require('../../models').User.findOne()).id,
            name: 'Broken',
            url_encrypted: require('../../shared/crypto/secretCipher').encrypt(
                SECRET_URL
            ),
            url_host: 'calendar.google.com',
        });
        fetchFeed.mockRejectedValue(
            new FeedFetchError('Could not reach the calendar')
        );

        const res = await agent.get(`/api/calendar-feeds/events?date=${today}`);

        expect(res.status).toBe(200);
        expect(res.body.events).toEqual([]);
        expect(res.body.errors).toEqual([
            { feed_uid: created.uid, message: 'Could not reach the calendar' },
        ]);
    });

    it('asks the source only for what changed and notes when it did', async () => {
        await agent
            .post('/api/calendar-feeds')
            .send({ name: 'Proton', url: SECRET_URL });
        fetchFeed.mockResolvedValueOnce({
            text: icsFor(today),
            etag: '"v1"',
            lastModified: 'Mon, 01 Jan 2026 00:00:00 GMT',
            notModified: false,
        });
        const feed = await CalendarFeed.findOne();
        await CalendarFeed.update(
            { last_attempt_at: new Date(Date.now() - 3600 * 1000) },
            { where: { id: feed.id } }
        );
        await agent.get(`/api/calendar-feeds/events?date=${today}`);
        const afterChange = await CalendarFeed.findOne();
        expect(afterChange.etag).toBe('"v1"');

        // Same body with a fresh DTSTAMP is not a change
        const changedAt = afterChange.last_changed_at.getTime();
        fetchFeed.mockResolvedValueOnce({
            text: icsFor(today).replace(
                'BEGIN:VEVENT',
                'BEGIN:VEVENT\r\nDTSTAMP:20261218T000000Z'
            ),
            etag: '"v2"',
            notModified: false,
        });
        await CalendarFeed.update(
            { last_attempt_at: new Date(Date.now() - 3600 * 1000) },
            { where: { id: feed.id } }
        );
        const refreshed = await agent.post(
            `/api/calendar-feeds/${feed.uid}/refresh`
        );
        expect(refreshed.status).toBe(200);
        const again = await CalendarFeed.findOne();
        expect(again.last_changed_at.getTime()).toBe(changedAt);
        expect(again.etag).toBe('"v2"');

        // The next request is conditional on what is held
        fetchFeed.mockResolvedValueOnce({ text: null, notModified: true });
        await CalendarFeed.update(
            { last_attempt_at: new Date(Date.now() - 3600 * 1000) },
            { where: { id: feed.id } }
        );
        await agent.post(`/api/calendar-feeds/${feed.uid}/refresh`);
        expect(fetchFeed).toHaveBeenLastCalledWith(SECRET_URL, {
            etag: '"v2"',
            lastModified: 'Mon, 01 Jan 2026 00:00:00 GMT',
        });
        expect((await CalendarFeed.findOne()).last_error).toBeNull();
    });

    it('answers a refresh pressed twice in a row with the current state', async () => {
        const created = await agent
            .post('/api/calendar-feeds')
            .send({ name: 'Proton', url: SECRET_URL });
        fetchFeed.mockClear();

        const res = await agent.post(
            `/api/calendar-feeds/${created.body.feed.uid}/refresh`
        );

        expect(res.status).toBe(200);
        expect(res.body.feed.status).toBe('ok');
        expect(fetchFeed).not.toHaveBeenCalled();
    });

    it('background refresh skips hidden feeds and users with the Calendar feature off', async () => {
        const { User } = require('../../models');
        const other = await createTestUser({
            email: 'feeds-off@example.com',
            features: { calendar_enabled: false },
        });
        await User.update(
            { features: { calendar_enabled: true } },
            { where: { email: 'feeds@example.com' } }
        );
        const enc = require('../../shared/crypto/secretCipher').encrypt(
            SECRET_URL
        );
        const mine = await User.findOne({
            where: { email: 'feeds@example.com' },
        });
        const mk = (userId, extra = {}) =>
            CalendarFeed.create({
                user_id: userId,
                name: 'F',
                url_encrypted: enc,
                url_host: 'calendar.google.com',
                ...extra,
            });
        await mk(mine.id);
        await mk(mine.id, { show_on_calendar: false });
        await mk(other.id);
        fetchFeed.mockClear();

        const out = await calendarFeedsService.refreshAll();

        expect(out.refreshed).toBe(1);
        expect(fetchFeed).toHaveBeenCalledTimes(1);
    });

    it('keeps refreshing the other feeds when one cannot record its error', async () => {
        const { User } = require('../../models');
        await User.update(
            { features: { calendar_enabled: true } },
            { where: { email: 'feeds@example.com' } }
        );
        const mine = await User.findOne({
            where: { email: 'feeds@example.com' },
        });
        const enc = require('../../shared/crypto/secretCipher').encrypt(
            SECRET_URL
        );
        for (const name of ['A', 'B', 'C']) {
            await CalendarFeed.create({
                user_id: mine.id,
                name,
                url_encrypted: enc,
                url_host: 'calendar.google.com',
            });
        }
        fetchFeed.mockReset();
        fetchFeed.mockRejectedValue(new FeedFetchError('down'));
        jest.spyOn(CalendarFeed.prototype, 'update').mockRejectedValueOnce(
            new Error('database hiccup')
        );

        await calendarFeedsService.refreshAll({ concurrency: 1 });

        expect(fetchFeed).toHaveBeenCalledTimes(3);
    });

    it('refreshes every feed in the background and records failures', async () => {
        await agent
            .post('/api/calendar-feeds')
            .send({ name: 'One', url: SECRET_URL });
        await require('../../models').User.update(
            { features: { calendar_enabled: true } },
            { where: { email: 'feeds@example.com' } }
        );
        fetchFeed.mockRejectedValue(
            new FeedFetchError('The calendar answered with HTTP 503')
        );

        const out = await calendarFeedsService.refreshAll();

        expect(out.refreshed).toBe(1);
        const feed = await CalendarFeed.findOne();
        expect(feed.last_error).toBe('The calendar answered with HTTP 503');
        expect(feed.snapshot_ics).toContain('Dentist');
        expect(calendarFeedsService.feedStatus(feed)).toBe('error');
    });

    it('does not let another user remove a feed', async () => {
        const created = await agent
            .post('/api/calendar-feeds')
            .send({ name: 'Google', url: SECRET_URL });

        await createTestUser({ email: 'feeds-other@example.com' });
        const other = request.agent(app);
        await other.post('/api/login').send({
            email: 'feeds-other@example.com',
            password: 'password123',
        });

        const res = await other.delete(
            `/api/calendar-feeds/${created.body.feed.uid}`
        );

        expect(res.status).toBe(404);
        expect(await CalendarFeed.count()).toBe(1);
    });
});
