'use strict';

const http = require('http');
const {
    AnyHabitClient,
    AnyHabitError,
    assertAllowedBaseUrl,
} = require('../../../modules/anyhabit/client');
const {
    normalize,
    windowSummary,
} = require('../../../modules/anyhabit/mirror');
const { backoffFor } = require('../../../modules/anyhabit/outbox');
const { signatureMatches } = require('../../../modules/anyhabit/webhooks');
const crypto = require('crypto');

describe('AnyHabit client', () => {
    let server, url, hits;

    beforeAll(async () => {
        hits = [];
        server = http.createServer((req, res) => {
            hits.push(req.url);
            if (req.url === '/redirect') {
                res.writeHead(302, { Location: '/target' });
                return res.end();
            }
            if (req.url === '/leaky') {
                res.writeHead(500, { 'Content-Type': 'application/json' });
                return res.end(JSON.stringify({ detail: 'internal secret' }));
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(
                JSON.stringify({ ok: true, auth: req.headers.authorization })
            );
        });
        await new Promise((r) => server.listen(0, '127.0.0.1', r));
        url = `http://127.0.0.1:${server.address().port}`;
        process.env.ANYHABIT_ALLOWED_HOSTS = '127.0.0.1';
    });

    afterAll(async () => {
        delete process.env.ANYHABIT_ALLOWED_HOSTS;
        await new Promise((r) => server.close(r));
    });

    it('sends the token as a bearer header', async () => {
        const client = new AnyHabitClient({
            baseUrl: `${url}/`,
            token: 'ahb_x',
        });
        const { data } = await client.get('/ok');
        expect(data.auth).toBe('Bearer ahb_x');
    });

    it('does not follow redirects', async () => {
        const client = new AnyHabitClient({ baseUrl: url, token: 't' });
        hits.length = 0;
        await expect(client.get('/redirect')).rejects.toMatchObject({
            status: 302,
        });
        expect(hits).toEqual(['/redirect']);
    });

    it('never repeats what the server answered', async () => {
        const client = new AnyHabitClient({ baseUrl: url, token: 't' });
        const error = await client.get('/leaky').catch((e) => e);
        expect(error).toBeInstanceOf(AnyHabitError);
        expect(error.message).toBe('AnyHabit answered HTTP 500');
        expect(error.retryable).toBe(true);
    });

    it('reports an unreachable server as a network error that can be retried', async () => {
        const client = new AnyHabitClient({
            baseUrl: 'http://127.0.0.1:9',
            token: 't',
        });
        const error = await client.get('/x').catch((e) => e);
        expect(error.kind).toBe('network');
        expect(error.retryable).toBe(true);
    });

    describe('addresses at request time', () => {
        it('refuses a host that resolves to a private address unless it is listed', async () => {
            process.env.ANYHABIT_ALLOWED_HOSTS = '';
            const port = new URL(url).port;
            try {
                // "localhost" looks public to a name check but resolves to loopback
                const client = new AnyHabitClient({
                    baseUrl: `http://localhost:${port}`,
                    token: 't',
                });
                hits.length = 0;
                await expect(client.get('/ok')).rejects.toMatchObject({
                    kind: 'network',
                });
                expect(hits).toEqual([]);

                process.env.ANYHABIT_ALLOWED_HOSTS = `localhost:${port}`;
                const { data } = await client.get('/ok');
                expect(data.ok).toBe(true);
            } finally {
                process.env.ANYHABIT_ALLOWED_HOSTS = '127.0.0.1';
            }
        });

        it.each([
            'http://127.0.0.1:1',
            'http://10.1.2.3',
            'http://100.64.0.1',
            'http://0.0.0.0',
            'http://[::1]:1',
            'http://[::]:1',
            'http://[fd00::1]',
            'http://[::ffff:127.0.0.1]:1',
            'http://[::ffff:10.0.0.1]',
            'http://[fe80::1]',
        ])('refuses the literal %s when it is not listed', async (base) => {
            process.env.ANYHABIT_ALLOWED_HOSTS = '';
            try {
                const client = new AnyHabitClient({
                    baseUrl: base,
                    token: 't',
                });
                const error = await client.get('/ok').catch((e) => e);
                expect(error).toBeInstanceOf(AnyHabitError);
                expect(error.retryable).toBe(false);
                expect(error.message).toBe('That address is not reachable');
            } finally {
                process.env.ANYHABIT_ALLOWED_HOSTS = '127.0.0.1';
            }
        });

        it('never reaches a link-local literal, even when listed', async () => {
            process.env.ANYHABIT_ALLOWED_HOSTS = '169.254.169.254,[fe80::1]';
            try {
                for (const base of [
                    'http://169.254.169.254',
                    'http://[fe80::1]',
                ]) {
                    const client = new AnyHabitClient({
                        baseUrl: base,
                        token: 't',
                    });
                    await expect(client.get('/')).rejects.toThrow(
                        'That address is not reachable'
                    );
                }
            } finally {
                process.env.ANYHABIT_ALLOWED_HOSTS = '127.0.0.1';
            }
        });
    });

    describe('address rules', () => {
        it('accepts a listed internal host and strips path noise', async () => {
            expect(await assertAllowedBaseUrl(`${url}/api/?a=1#x`)).toBe(
                `${url}/api`
            );
        });

        it('accepts a host:port entry', async () => {
            process.env.ANYHABIT_ALLOWED_HOSTS = 'anyhabit-backend:8000';
            try {
                await expect(
                    assertAllowedBaseUrl('http://anyhabit-backend:8000')
                ).resolves.toBe('http://anyhabit-backend:8000');
                await expect(
                    assertAllowedBaseUrl('http://anyhabit-backend:9000')
                ).rejects.toThrow();
            } finally {
                process.env.ANYHABIT_ALLOWED_HOSTS = '127.0.0.1';
            }
        });

        it('uses ANYHABIT_BASE_URL as an allowed host', async () => {
            process.env.ANYHABIT_ALLOWED_HOSTS = '';
            process.env.ANYHABIT_BASE_URL = url;
            try {
                await expect(assertAllowedBaseUrl(url)).resolves.toBe(url);
            } finally {
                delete process.env.ANYHABIT_BASE_URL;
                process.env.ANYHABIT_ALLOWED_HOSTS = '127.0.0.1';
            }
        });

        it.each([
            'ftp://example.com',
            'not a url',
            'http://user:pw@127.0.0.1',
            'http://169.254.169.254',
            'http://[fe80::1]',
        ])('refuses %s', async (value) => {
            await expect(assertAllowedBaseUrl(value)).rejects.toThrow();
        });

        it('refuses an internal host that is not listed', async () => {
            process.env.ANYHABIT_ALLOWED_HOSTS = '';
            try {
                await expect(
                    assertAllowedBaseUrl('http://10.0.0.5:8000')
                ).rejects.toThrow(/ANYHABIT_ALLOWED_HOSTS/);
                await expect(
                    assertAllowedBaseUrl('http://localhost:8000')
                ).rejects.toThrow(/ANYHABIT_ALLOWED_HOSTS/);
            } finally {
                process.env.ANYHABIT_ALLOWED_HOSTS = '127.0.0.1';
            }
        });
    });
});

describe('AnyHabit mirror helpers', () => {
    const compact = {
        id: 5,
        kind: 'build',
        name: 'Read',
        tracker: { id: 50, unit: 'pages', color: '#fff' },
        stage: 'formation',
        paused: false,
        weekdays: [1, 3, 5],
        level: { min_amount: 20 },
        success_rate_30: 0.5,
        today: {
            date: '2026-12-18',
            requirement: '>= 20 pages',
            pending: true,
            pending_for: '2026-12-18',
            day: null,
        },
        days: [],
    };

    it('treats a missing day as no data and keeps the day AnyHabit named', () => {
        const n = normalize(compact);
        expect(n.today_date).toBe('2026-12-18');
        expect(n.today.status).toBe('no_data');
        expect(n.today.amount).toBeNull();
        expect(n.target_amount).toBe(20);
        expect(n.schedule_weekdays).toEqual([1, 3, 5]);
    });

    it('reads the full analysis shape and a habit without a tracker', () => {
        const n = normalize({
            id: 6,
            kind: 'boolean',
            name: 'Meditate',
            tracker: null,
            archived: true,
            passport: { weekdays: [], level: { done_by: '10:00' } },
            rates: { 30: { success_rate: 0.9 } },
            today: {
                date: '2026-12-18',
                day: { status: 'success', amount: 1 },
            },
            days: [],
        });
        expect(n.tracker_id).toBeNull();
        expect(n.archived).toBe(true);
        expect(n.target_amount).toBeNull();
        expect(n.schedule_weekdays).toBeNull();
        expect(n.stats.success_rate_30).toBe(0.9);
        expect(n.today.status).toBe('success');
    });

    it('counts met days over a window and treats no data as neutral', () => {
        const day = (date, status) => ({ date, status });
        expect(
            windowSummary([
                day('2026-12-14', 'fail'),
                day('2026-12-15', 'no_data'),
                day('2026-12-16', 'exception'),
                day('2026-12-17', 'minimum'),
                day('2026-12-18', 'success'),
            ])
        ).toEqual({
            window_days: 5,
            met_days: 2,
            missed_days: 1,
            no_data_days: 1,
        });
        expect(windowSummary([])).toMatchObject({ met_days: 0 });
        expect(windowSummary(undefined)).toMatchObject({ window_days: 0 });
    });
});

describe('AnyHabit outbox backoff and signatures', () => {
    it('grows and then stays at its cap', () => {
        const delays = [1, 2, 3, 4, 5, 6, 7, 20].map(backoffFor);
        expect(delays[0]).toBe(10000);
        for (let i = 1; i < 6; i++)
            expect(delays[i]).toBeGreaterThan(delays[i - 1]);
        expect(delays[7]).toBe(delays[5]);
    });

    it('checks the HMAC in constant time and the header format', () => {
        const body = Buffer.from('{"a":1}');
        const good = crypto
            .createHmac('sha256', 's')
            .update(body)
            .digest('hex');
        expect(signatureMatches('s', body, `sha256=${good}`)).toBe(true);
        expect(signatureMatches('s', body, good)).toBe(false);
        expect(signatureMatches('s', body, 'sha256=abc')).toBe(false);
        expect(signatureMatches('other', body, `sha256=${good}`)).toBe(false);
        expect(signatureMatches(null, body, `sha256=${good}`)).toBe(false);
    });
});
