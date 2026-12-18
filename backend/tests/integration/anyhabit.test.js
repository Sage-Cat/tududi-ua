'use strict';

const crypto = require('crypto');
const request = require('supertest');
const app = require('../../app');
const {
    AnyHabitConnection,
    AnyHabitHabit,
    AnyHabitOutbox,
    AnyHabitWebhookEvent,
    AiAuditLog,
} = require('../../models');
const { Role } = require('../../models');
const { createTestUser } = require('../helpers/testUtils');
const { createStub } = require('../helpers/anyhabit-stub');
const secretCipher = require('../../shared/crypto/secretCipher');
const outbox = require('../../modules/anyhabit/outbox');
const anyhabitService = require('../../modules/anyhabit/service');
const { eraseUserAccount } = require('../../services/accountErasureService');

const READ = 11;
const QUIT = 12;

describe('AnyHabit integration', () => {
    let stub, user, agent, previous;

    const connect = (body = {}) =>
        agent.post('/api/anyhabit/connection').send({
            base_url: stub.url,
            token: stub.token,
            ...body,
        });

    const makeDue = () =>
        AnyHabitOutbox.update(
            { next_attempt_at: new Date(Date.now() - 1000), locked_at: null },
            { where: {} }
        );

    const sign = (secret, raw) =>
        `sha256=${crypto.createHmac('sha256', secret).update(raw).digest('hex')}`;

    async function deliver(event, data, { eventId, secret, uid } = {}) {
        const connection = await AnyHabitConnection.findOne();
        const key =
            secret ?? secretCipher.decrypt(connection.webhook_secret_encrypted);
        const raw = JSON.stringify({
            event,
            sent_at: new Date().toISOString(),
            version: '1.4.0',
            ...(eventId ? { event_id: eventId } : {}),
            data,
        });
        const req = request(app)
            .post(`/api/integrations/anyhabit/webhook/${uid ?? connection.uid}`)
            .set('Content-Type', 'application/json')
            .set('X-AnyHabit-Event', event)
            .set('X-AnyHabit-Signature', sign(key, raw));
        if (eventId) req.set('X-AnyHabit-Event-Id', eventId);
        return req.send(raw);
    }

    beforeAll(async () => {
        previous = { ...process.env };
        process.env.TUDUDI_SESSION_SECRET = 'anyhabit-test-secret';
        process.env.ANYHABIT_ALLOWED_HOSTS = '127.0.0.1';
        process.env.ANYHABIT_CALLBACK_BASE_URL = 'http://tududi:3002';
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
        user = await createTestUser({
            email: `anyhabit_${Date.now()}@example.com`,
        });
        agent = request.agent(app);
        await agent
            .post('/api/login')
            .send({ email: user.email, password: 'password123' });
    });

    describe('connection', () => {
        it('refuses an internal address that is not allow-listed', async () => {
            process.env.ANYHABIT_ALLOWED_HOSTS = '';
            try {
                const res = await connect();
                expect(res.status).toBe(400);
                expect(res.body.error).toMatch(/ANYHABIT_ALLOWED_HOSTS/);
                expect(await AnyHabitConnection.count()).toBe(0);
            } finally {
                process.env.ANYHABIT_ALLOWED_HOSTS = '127.0.0.1';
            }
        });

        it('refuses link-local addresses even when listed', async () => {
            process.env.ANYHABIT_ALLOWED_HOSTS = '169.254.169.254';
            try {
                const res = await connect({
                    base_url: 'http://169.254.169.254/latest',
                });
                expect(res.status).toBe(400);
            } finally {
                process.env.ANYHABIT_ALLOWED_HOSTS = '127.0.0.1';
            }
        });

        it('connects, keeps the secrets encrypted and mirrors the habits', async () => {
            const res = await connect();
            expect(res.status).toBe(201);
            expect(res.body.connected).toBe(true);
            expect(res.body.habits_count).toBe(2);
            expect(res.body.remote_version).toBe('1.4.0');
            expect(res.body.webhook.mode).toBe('webhook');
            expect(JSON.stringify(res.body)).not.toContain(stub.token);

            const stored = await AnyHabitConnection.findOne();
            expect(stored.token_encrypted.startsWith('enc:v1:')).toBe(true);
            expect(stored.webhook_secret_encrypted.startsWith('enc:v1:')).toBe(
                true
            );
            const hook = stub.state.webhooks[0];
            expect(hook.url).toBe(
                `http://tududi:3002/api/integrations/anyhabit/webhook/${stored.uid}`
            );
            expect(secretCipher.decrypt(stored.webhook_secret_encrypted)).toBe(
                hook.secret
            );

            const status = await agent.get('/api/anyhabit/status');
            expect(JSON.stringify(status.body)).not.toContain(stub.token);
            expect(JSON.stringify(status.body)).not.toContain(hook.secret);
            // The archived habit is cached but not listed
            expect(await AnyHabitHabit.count()).toBe(3);
        });

        it('falls back to polling when no callback address is set', async () => {
            delete process.env.ANYHABIT_CALLBACK_BASE_URL;
            try {
                const res = await connect();
                expect(res.status).toBe(201);
                expect(res.body.webhook).toMatchObject({
                    mode: 'polling',
                    registered: false,
                    reason: 'callback_not_configured',
                });
                expect(stub.state.webhooks).toHaveLength(0);
            } finally {
                process.env.ANYHABIT_CALLBACK_BASE_URL = 'http://tududi:3002';
            }
        });

        it('rejects a wrong token and saves nothing', async () => {
            const res = await connect({ token: 'ahb_wrong' });
            expect(res.status).toBe(400);
            expect(res.body.error).not.toContain('secret internal detail');
            expect(await AnyHabitConnection.count()).toBe(0);
        });

        it('disconnects, removing the remote webhook and the cache', async () => {
            await connect();
            expect(stub.state.webhooks).toHaveLength(1);
            const res = await agent.delete('/api/anyhabit/connection');
            expect(res.status).toBe(200);
            expect(stub.state.webhooks).toHaveLength(0);
            expect(await AnyHabitConnection.count()).toBe(0);
            expect(await AnyHabitHabit.count()).toBe(0);
        });

        it('refuses to disconnect while writes are waiting unless forced', async () => {
            await connect();
            stub.fail('POST /trackers', 503, 1);
            await agent.post(`/api/anyhabit/habits/${READ}/log`).send({
                amount: 5,
            });
            const refused = await agent.delete('/api/anyhabit/connection');
            expect(refused.status).toBe(409);
            const forced = await agent.delete(
                '/api/anyhabit/connection?force=true'
            );
            expect(forced.status).toBe(200);
        });

        it('requires a session', async () => {
            const res = await request(app).get('/api/anyhabit/status');
            expect(res.status).toBe(401);
        });
    });

    describe('today and progress', () => {
        beforeEach(connect);

        it('lists the active habits with status and target', async () => {
            const res = await agent.get('/api/anyhabit/habits');
            expect(res.status).toBe(200);
            expect(res.body.habits.map((h) => h.habit_id)).toEqual([
                READ,
                QUIT,
            ]);
            const read = res.body.habits[0];
            expect(read).toMatchObject({
                name: 'Read',
                unit: 'pages',
                date: '2026-12-18',
                status: 'no_data',
                can_log: true,
                due_today: true,
            });
            expect(read.progress).toMatchObject({
                recorded: 0,
                target: 20,
                unit: 'pages',
            });
            expect(read.last_days).toHaveLength(3);
            const quit = res.body.habits[1];
            expect(quit.can_log).toBe(false);
        });

        it('records several completions in a day and shows progress', async () => {
            const first = await agent
                .post(`/api/anyhabit/habits/${READ}/log`)
                .send({ amount: 8, note: 'morning' });
            expect(first.status).toBe(201);
            expect(first.body.write_status).toBe('done');
            await agent
                .post(`/api/anyhabit/habits/${READ}/log`)
                .send({ amount: 15 });

            const posts = stub.calls('POST /trackers/101/logs/');
            expect(posts).toHaveLength(2);
            expect(posts[0].body).toMatchObject({ amount: 8, note: 'morning' });
            expect(typeof posts[0].body.timestamp).toBe('string');

            const read = (await agent.get('/api/anyhabit/habits')).body
                .habits[0];
            expect(read.progress.recorded).toBe(23);
            expect(read.progress.entries).toBe(2);
            expect(read.status).toBe('success');
            expect(read.pending_writes).toEqual([]);
        });

        it('undoes the last record made here', async () => {
            await agent.post(`/api/anyhabit/habits/${READ}/log`).send({
                amount: 8,
            });
            await agent.post(`/api/anyhabit/habits/${READ}/log`).send({
                amount: 15,
            });
            const undo = await agent
                .post(`/api/anyhabit/habits/${READ}/undo`)
                .send({});
            expect(undo.status).toBe(200);
            expect(stub.logs(101).map((l) => l.amount)).toEqual([8]);

            const read = (await agent.get('/api/anyhabit/habits')).body
                .habits[0];
            expect(read.progress.recorded).toBe(8);

            await agent.post(`/api/anyhabit/habits/${READ}/undo`).send({});
            const none = await agent
                .post(`/api/anyhabit/habits/${READ}/undo`)
                .send({});
            expect(none.status).toBe(404);
            expect(stub.logs(101)).toHaveLength(0);
        });

        it('undoes a record made inside AnyHabit by its log id', async () => {
            const inside = stub.addLogInside(101, 3);
            const detail = await agent.get(`/api/anyhabit/habits/${READ}`);
            expect(detail.body.recent_logs.map((l) => l.log_id)).toContain(
                inside.id
            );
            const res = await agent
                .post(`/api/anyhabit/habits/${READ}/undo`)
                .send({ log_id: inside.id });
            expect(res.status).toBe(200);
            expect(stub.logs(101)).toHaveLength(0);
        });

        it('changes the amount of a record', async () => {
            const made = await agent
                .post(`/api/anyhabit/habits/${READ}/log`)
                .send({ amount: 4 });
            const res = await agent
                .patch(`/api/anyhabit/habits/${READ}/log`)
                .send({ log_uid: made.body.write.uid, amount: 9 });
            expect(res.status).toBe(200);
            expect(stub.logs(101)[0].amount).toBe(9);
        });

        it('does not log progress on a quit habit', async () => {
            const res = await agent
                .post(`/api/anyhabit/habits/${QUIT}/log`)
                .send({ amount: 1 });
            expect(res.status).toBe(400);
            expect(stub.calls('POST /trackers')).toHaveLength(0);
        });

        it('rejects bad amounts', async () => {
            for (const amount of [0, -2, 'abc']) {
                const res = await agent
                    .post(`/api/anyhabit/habits/${READ}/log`)
                    .send({ amount });
                expect(res.status).toBe(400);
            }
        });

        it('marks a day with a reason, and clears it', async () => {
            const noReason = await agent
                .post(`/api/anyhabit/habits/${READ}/mark`)
                .send({ status: 'exception' });
            expect(noReason.status).toBe(400);

            const res = await agent
                .post(`/api/anyhabit/habits/${READ}/mark`)
                .send({ status: 'exception', reason: 'ill' });
            expect(res.status).toBe(201);
            expect(stub.marks(READ)['2026-12-18']).toEqual({
                status: 'exception',
                reason: 'ill',
            });
            const read = (await agent.get('/api/anyhabit/habits')).body
                .habits[0];
            expect(read.status).toBe('exception');
            expect(read.reason).toBe('ill');

            await agent
                .post(`/api/anyhabit/habits/${READ}/mark`)
                .send({ status: 'clear' });
            expect(stub.marks(READ)['2026-12-18']).toBeUndefined();

            const bad = await agent
                .post(`/api/anyhabit/habits/${READ}/mark`)
                .send({ status: 'success', reason: 'x' });
            expect(bad.status).toBe(400);
        });

        it('returns days and stats from AnyHabit, falling back to the cache', async () => {
            const days = await agent.get(
                `/api/anyhabit/habits/${READ}/days?days=7`
            );
            expect(days.body.source).toBe('anyhabit');
            expect(days.body.days).toHaveLength(3);
            const stats = await agent.get(`/api/anyhabit/habits/${READ}/stats`);
            expect(stats.body.window).toEqual({
                window_days: 3,
                met_days: 2,
                missed_days: 0,
                no_data_days: 1,
            });
            expect(stats.body.streak).toBeUndefined();
            expect(stats.body.success_rate_30).toBe(0.8);

            stub.fail('GET /cultivation/habits/11/days', 503);
            const cached = await agent.get(
                `/api/anyhabit/habits/${READ}/days?days=30`
            );
            expect(cached.body.source).toBe('cache');
        });

        it('does not show archived habits', async () => {
            const res = await agent.get('/api/anyhabit/habits/13');
            expect(res.status).toBe(200);
            expect(res.body.archived).toBe(true);
            const list = await agent.get('/api/anyhabit/habits');
            expect(list.body.habits.map((h) => h.habit_id)).not.toContain(13);
            const write = await agent
                .post('/api/anyhabit/habits/13/log')
                .send({ amount: 1 });
            expect(write.status).toBe(409);
        });
    });

    describe('outbox', () => {
        beforeEach(connect);

        it('keeps a write that failed, shows it, and delivers it on retry with the same key', async () => {
            stub.fail('POST /trackers/101/logs/', 503);
            const res = await agent
                .post(`/api/anyhabit/habits/${READ}/log`)
                .send({ amount: 6 });
            expect(res.status).toBe(201);
            expect(res.body.write_status).toBe('pending');
            expect(res.body.write.attempts).toBe(1);
            expect(res.body.write.last_error).toMatch(/503/);
            expect(res.body.write.last_error).not.toContain('secret internal');

            const list = (await agent.get('/api/anyhabit/habits')).body
                .habits[0];
            expect(list.pending_writes).toHaveLength(1);
            expect(list.progress).toMatchObject({
                recorded: 0,
                pending: 6,
                total: 6,
            });
            expect(
                (await agent.get('/api/anyhabit/status')).body
            ).toMatchObject({ pending_writes: 1 });

            // Not due yet: the scheduler leaves it alone
            await outbox.processAllDue();
            expect(stub.logs(101)).toHaveLength(0);

            await makeDue();
            await outbox.processAllDue();
            expect(stub.logs(101).map((l) => l.amount)).toEqual([6]);

            const attempts = stub.calls('POST /trackers/101/logs/');
            expect(attempts).toHaveLength(2);
            const keys = attempts.map((a) => a.headers['idempotency-key']);
            expect(keys[0]).toBeTruthy();
            expect(keys[1]).toBe(keys[0]);
            expect(attempts[1].body.timestamp).toBe(attempts[0].body.timestamp);

            const row = await AnyHabitOutbox.findOne();
            expect(row.uid).toBe(keys[0]);
            expect(row.status).toBe('done');
            expect(row.attempts).toBe(2);
            expect(row.remote_log_id).toBe(stub.logs(101)[0].id);
        });

        it('does not record twice when the answer was lost', async () => {
            stub.loseAnswer('POST /trackers/101/logs/');
            const res = await agent
                .post(`/api/anyhabit/habits/${READ}/log`)
                .send({ amount: 4 });
            expect(res.body.write_status).toBe('pending');
            expect(stub.logs(101)).toHaveLength(1);

            await makeDue();
            await outbox.processAllDue();
            expect(stub.logs(101)).toHaveLength(1);
            const row = await AnyHabitOutbox.findOne();
            expect(row.status).toBe('done');
            expect(row.remote_log_id).toBe(stub.logs(101)[0].id);
        });

        it('backs off further after every failure and never gives up on outages', async () => {
            stub.fail('POST /trackers/101/logs/', 500, 3);
            await agent
                .post(`/api/anyhabit/habits/${READ}/log`)
                .send({ amount: 1 });
            const delays = [];
            for (let i = 0; i < 2; i++) {
                await makeDue();
                await outbox.processAllDue();
                const row = await AnyHabitOutbox.findOne();
                delays.push(row.next_attempt_at - Date.now());
            }
            expect(delays[1]).toBeGreaterThan(delays[0]);
            const row = await AnyHabitOutbox.findOne();
            expect(row.status).toBe('pending');
            expect(row.attempts).toBe(3);
        });

        it('marks a refused write as failed and lets the user retry or discard it', async () => {
            stub.fail('POST /trackers/101/logs/', 422);
            const res = await agent
                .post(`/api/anyhabit/habits/${READ}/log`)
                .send({ amount: 2 });
            expect(res.body.write_status).toBe('failed');
            await makeDue();
            await outbox.processAllDue();
            expect(stub.calls('POST /trackers/101/logs/')).toHaveLength(1);

            const open = await agent.get('/api/anyhabit/writes');
            expect(open.body.writes).toHaveLength(1);
            const retried = await agent.post(
                `/api/anyhabit/writes/${res.body.write.uid}/retry`
            );
            expect(retried.status).toBe(200);
            expect(retried.body.status).toBe('done');
            expect(stub.logs(101)).toHaveLength(1);

            stub.fail('POST /trackers/101/logs/', 422);
            const second = await agent
                .post(`/api/anyhabit/habits/${READ}/log`)
                .send({ amount: 2 });
            const discarded = await agent.post(
                `/api/anyhabit/writes/${second.body.write.uid}/discard`
            );
            expect(discarded.body.status).toBe('cancelled');
        });

        it('keeps writes when the token is refused and reports it on the connection', async () => {
            stub.fail('POST /trackers/101/logs/', 401);
            const res = await agent
                .post(`/api/anyhabit/habits/${READ}/log`)
                .send({ amount: 2 });
            expect(res.body.write_status).toBe('pending');
            const status = (await agent.get('/api/anyhabit/status')).body;
            expect(status.status).toBe('error');
            expect(status.last_error).toMatch(/token/);
        });

        it('cancels an undone record that was never sent', async () => {
            // The first record fails, so the second waits behind it unsent
            stub.fail('POST /trackers/101/logs/', 503);
            await agent
                .post(`/api/anyhabit/habits/${READ}/log`)
                .send({ amount: 3 });
            await agent
                .post(`/api/anyhabit/habits/${READ}/log`)
                .send({ amount: 7 });
            expect(await AnyHabitOutbox.count({ where: { attempts: 0 } })).toBe(
                1
            );
            const undo = await agent
                .post(`/api/anyhabit/habits/${READ}/undo`)
                .send({});
            expect(undo.status).toBe(200);
            expect(undo.body.write_status).toBe('cancelled');
            const rows = await AnyHabitOutbox.findAll({
                order: [['id', 'ASC']],
            });
            expect(rows.map((r) => [r.kind, r.status])).toEqual([
                ['log', 'pending'],
                ['log', 'cancelled'],
                ['undo_log', 'cancelled'],
            ]);
            await makeDue();
            await outbox.processAllDue();
            expect(stub.logs(101).map((l) => l.amount)).toEqual([3]);
        });

        it('keeps an undo behind the record it undoes', async () => {
            // The record is sent, but its answer is lost; the undo must wait
            // for the next pass and then delete exactly that record.
            stub.loseAnswer('POST /trackers/101/logs/');
            await agent
                .post(`/api/anyhabit/habits/${READ}/log`)
                .send({ amount: 7 });
            const undo = await agent
                .post(`/api/anyhabit/habits/${READ}/undo`)
                .send({});
            expect(undo.body.write_status).toBe('pending');
            expect(stub.logs(101)).toHaveLength(1);

            await makeDue();
            await outbox.processAllDue();
            expect(stub.logs(101)).toHaveLength(0);
            const rows = await AnyHabitOutbox.findAll({
                order: [['id', 'ASC']],
            });
            expect(rows.map((r) => r.status)).toEqual(['done', 'done']);
        });

        it('treats a record that is already gone as undone', async () => {
            const made = await agent
                .post(`/api/anyhabit/habits/${READ}/log`)
                .send({ amount: 3 });
            stub.state.logs[101] = [];
            const undo = await agent
                .post(`/api/anyhabit/habits/${READ}/undo`)
                .send({ log_uid: made.body.write.uid });
            expect(undo.body.write_status).toBe('done');
        });

        it('says so when the token is read-only', async () => {
            stub.state.readOnly = true;
            const res = await agent
                .post(`/api/anyhabit/habits/${READ}/log`)
                .send({ amount: 1 });
            expect(res.body.write_status).toBe('pending');
            expect(res.body.write.last_error).toMatch(/read-only/);
        });
    });

    describe('webhook receiver', () => {
        beforeEach(connect);

        it('refreshes the habit named in a signed event', async () => {
            stub.addLogInside(101, 20);
            const res = await deliver(
                'log.created',
                { tracker: { id: 101, name: 'Read' } },
                { eventId: 'evt-1' }
            );
            expect(res.status).toBe(200);
            const row = await AnyHabitHabit.findOne({
                where: { habit_id: READ },
            });
            expect(row.today.amount).toBe(20);
            expect(row.today.status).toBe('success');
            const connection = await AnyHabitConnection.findOne();
            expect(connection.last_webhook_at).not.toBeNull();
        });

        it('reads habit_id and tracker_id payloads of newer servers too', async () => {
            stub.addLogInside(101, 5);
            const res = await deliver(
                'log.updated',
                { tracker_id: 101, habit_id: READ },
                { eventId: 'evt-2' }
            );
            expect(res.status).toBe(200);
            expect(stub.calls('GET /cultivation/habits/11')).toHaveLength(1);
        });

        it('rejects a bad or missing signature and an unknown connection', async () => {
            const connection = await AnyHabitConnection.findOne();
            const raw = JSON.stringify({ event: 'log.created', data: {} });
            const url = `/api/integrations/anyhabit/webhook/${connection.uid}`;

            const wrong = await request(app)
                .post(url)
                .set('Content-Type', 'application/json')
                .set('X-AnyHabit-Signature', sign('other-secret', raw))
                .send(raw);
            expect(wrong.status).toBe(401);

            const none = await request(app)
                .post(url)
                .set('Content-Type', 'application/json')
                .send(raw);
            expect(none.status).toBe(401);

            const tampered = await deliver(
                'log.created',
                {},
                {
                    secret: 'nope',
                }
            );
            expect(tampered.status).toBe(401);

            const unknown = await deliver(
                'log.created',
                {},
                { uid: 'missing' }
            );
            // Same answer as a bad signature: ids are not revealed
            expect(unknown.status).toBe(401);
            expect(unknown.body).toEqual(wrong.body);
            expect(stub.calls('GET /cultivation/habits/')).toHaveLength(0);
            expect(await AnyHabitWebhookEvent.count()).toBe(0);
        });

        it('rejects a body changed after signing', async () => {
            const connection = await AnyHabitConnection.findOne();
            const secret = secretCipher.decrypt(
                connection.webhook_secret_encrypted
            );
            const signed = JSON.stringify({ event: 'log.created', data: {} });
            const res = await request(app)
                .post(`/api/integrations/anyhabit/webhook/${connection.uid}`)
                .set('Content-Type', 'application/json')
                .set('X-AnyHabit-Signature', sign(secret, signed))
                .send(JSON.stringify({ event: 'log.deleted', data: {} }));
            expect(res.status).toBe(401);
        });

        it('processes a redelivered event once', async () => {
            await deliver(
                'log.created',
                { tracker: { id: 101 } },
                {
                    eventId: 'evt-dup',
                }
            );
            const before = stub.calls('GET /cultivation/habits/11').length;
            const again = await deliver(
                'log.created',
                { tracker: { id: 101 } },
                { eventId: 'evt-dup' }
            );
            expect(again.status).toBe(200);
            expect(again.body.duplicate).toBe(true);
            expect(stub.calls('GET /cultivation/habits/11')).toHaveLength(
                before
            );
        });

        it('dedupes events of an older server without an id by their body', async () => {
            const connection = await AnyHabitConnection.findOne();
            const secret = secretCipher.decrypt(
                connection.webhook_secret_encrypted
            );
            const raw = JSON.stringify({
                event: 'log.created',
                sent_at: '2026-12-18T10:00:00',
                data: { tracker: { id: 101 } },
            });
            const post = () =>
                request(app)
                    .post(
                        `/api/integrations/anyhabit/webhook/${connection.uid}`
                    )
                    .set('Content-Type', 'application/json')
                    .set('X-AnyHabit-Signature', sign(secret, raw))
                    .send(raw);
            expect((await post()).body.duplicate).toBeUndefined();
            expect((await post()).body.duplicate).toBe(true);
        });

        it('forgets an event it could not apply, so the retry is processed', async () => {
            stub.fail('GET /cultivation/habits/11', 503);
            const failed = await deliver(
                'log.created',
                { tracker: { id: 101 } },
                { eventId: 'evt-retry' }
            );
            expect(failed.status).toBe(500);
            const retried = await deliver(
                'log.created',
                { tracker: { id: 101 } },
                { eventId: 'evt-retry' }
            );
            expect(retried.status).toBe(200);
            expect(retried.body.duplicate).toBeUndefined();
        });

        it('reads everything when the event names no known habit', async () => {
            stub.state.habits.push({
                id: 14,
                kind: 'build',
                name: 'Stretch',
                tracker: { id: 104, name: 'Stretch', type: 'build', unit: '' },
                stage: 'formation',
                target: 1,
                weekdays: null,
                archived: false,
            });
            const res = await deliver(
                'habit.created',
                { habit_id: 14 },
                { eventId: 'evt-new' }
            );
            expect(res.status).toBe(200);
            expect(
                await AnyHabitHabit.findOne({ where: { habit_id: 14 } })
            ).not.toBeNull();
        });

        it('drops a habit that was deleted in AnyHabit', async () => {
            const res = await deliver(
                'habit.deleted',
                { habit_id: QUIT },
                { eventId: 'evt-del' }
            );
            expect(res.status).toBe(200);
            expect(
                await AnyHabitHabit.findOne({ where: { habit_id: QUIT } })
            ).toBeNull();
        });

        it('is unavailable for a connection without a webhook', async () => {
            await AnyHabitConnection.update(
                { webhook_secret_encrypted: null },
                { where: {} }
            );
            const res = await deliver('log.created', {}, { secret: 'x' });
            expect(res.status).toBe(401);
        });
    });

    describe('reconciliation', () => {
        beforeEach(connect);

        it('catches up with changes made in AnyHabit without any webhook', async () => {
            stub.addLogInside(101, 12);
            stub.state.habits[1].archived = true;
            stub.state.habits.splice(2, 1);
            await anyhabitService.syncAll();

            const read = await AnyHabitHabit.findOne({
                where: { habit_id: READ },
            });
            expect(read.today.amount).toBe(12);
            const quit = await AnyHabitHabit.findOne({
                where: { habit_id: QUIT },
            });
            expect(quit.archived_at).not.toBeNull();
            expect(
                await AnyHabitHabit.findOne({ where: { habit_id: 13 } })
            ).toBeNull();
            const list = await agent.get('/api/anyhabit/habits');
            expect(list.body.habits.map((h) => h.habit_id)).toEqual([READ]);
            const connection = await AnyHabitConnection.findOne();
            expect(connection.status).toBe('ok');
            expect(connection.last_sync_at).not.toBeNull();
        });

        it('sends waiting writes before it reads', async () => {
            stub.fail('POST /trackers/101/logs/', 503);
            await agent
                .post(`/api/anyhabit/habits/${READ}/log`)
                .send({ amount: 9 });
            await makeDue();
            await anyhabitService.syncAll();
            const read = await AnyHabitHabit.findOne({
                where: { habit_id: READ },
            });
            expect(read.today.amount).toBe(9);
        });

        it('keeps the cache and reports the error when AnyHabit is down', async () => {
            stub.fail('GET /cultivation/habits', 503);
            const res = await agent.post('/api/anyhabit/sync');
            expect(res.status).toBe(500);
            const status = (await agent.get('/api/anyhabit/status')).body;
            expect(status.status).toBe('error');
            expect(status.last_error).toMatch(/503/);
            const list = await agent.get('/api/anyhabit/habits');
            expect(list.body.habits).toHaveLength(2);
            expect(list.body.sync_status).toBe('error');

            const ok = await agent.post('/api/anyhabit/sync');
            expect(ok.status).toBe(200);
            expect(ok.body.status.status).toBe('ok');
            expect(ok.body.status.last_error).toBeNull();
        });

        it('re-registers a webhook that was removed in AnyHabit', async () => {
            stub.state.webhooks = [];
            await anyhabitService.syncAll();
            expect(stub.state.webhooks).toHaveLength(1);
            const connection = await AnyHabitConnection.findOne();
            expect(
                secretCipher.decrypt(connection.webhook_secret_encrypted)
            ).toBe(stub.state.webhooks[0].secret);
        });
    });

    describe('AI access', () => {
        let aiToken;
        const ai = (method, path) =>
            request(app)
                [method](`/api${path}`)
                .set('Authorization', `Bearer ${aiToken}`);

        beforeEach(async () => {
            await connect();
            const key = await agent
                .post('/api/profile/api-keys')
                .send({ name: 'assistant', ai_agent: true });
            aiToken = key.body.token;
        });

        it('may read and record habits, with an audit entry', async () => {
            const list = await ai('get', '/anyhabit/habits');
            expect(list.status).toBe(200);
            const res = await ai('post', `/anyhabit/habits/${READ}/log`).send({
                amount: 2,
            });
            expect(res.status).toBe(201);
            expect(stub.logs(101)).toHaveLength(1);
            for (let i = 0; i < 80; i++) {
                if (await AiAuditLog.count()) break;
                await new Promise((r) => setTimeout(r, 25));
            }
            const audit = await AiAuditLog.findOne({
                where: { operation: `POST /anyhabit/habits/${READ}/log` },
            });
            expect(audit.outcome).toBe('ok');
            const row = await AnyHabitOutbox.findOne();
            expect(row.source).toBe('api');
        });

        it('may not change the connection or give up queued writes', async () => {
            const reconnect = await ai('post', '/anyhabit/connection').send({
                base_url: 'http://127.0.0.1:9',
                token: 'x',
            });
            expect(reconnect.status).toBe(403);
            const drop = await ai('delete', '/anyhabit/connection');
            expect(drop.status).toBe(403);
            const discard = await ai('post', '/anyhabit/writes/abc/discard');
            expect(discard.status).toBe(403);
            // Express routes are not case-sensitive, so neither is the denial
            for (const [method, path] of [
                ['post', '/anyhabit/Connection'],
                ['delete', '/anyhabit/CONNECTION'],
                ['post', '/anyhabit/Writes/abc/discard'],
                ['post', '/anyhabit/writes/ABC/Retry'],
            ]) {
                const res = await ai(method, path).send({});
                expect(res.status).toBe(403);
            }
            expect(await AnyHabitConnection.count()).toBe(1);
        });
    });

    describe('robustness', () => {
        beforeEach(connect);

        it('answers 400 to a habit id that is not a number', async () => {
            for (const path of [
                '/api/anyhabit/habits/abc',
                '/api/anyhabit/habits/1e3/stats',
                '/api/anyhabit/habits/-1/days',
            ]) {
                expect((await agent.get(path)).status).toBe(400);
            }
            const res = await agent
                .post('/api/anyhabit/habits/abc/log')
                .send({ amount: 1 });
            expect(res.status).toBe(400);
            expect(
                (await agent.post('/api/anyhabit/habits/x/undo').send({}))
                    .status
            ).toBe(400);
        });

        it('survives a webhook and a sync adding the same new habit at once', async () => {
            stub.state.habits.push({
                id: 14,
                kind: 'build',
                name: 'Stretch',
                tracker: { id: 104, name: 'Stretch', type: 'build', unit: '' },
                stage: 'formation',
                target: 1,
                weekdays: null,
                archived: false,
            });
            const results = await Promise.all([
                deliver(
                    'habit.created',
                    { habit_id: 14 },
                    { eventId: 'race-1' }
                ),
                deliver(
                    'day.marked',
                    { habit_id: 14, tracker_id: 104 },
                    {
                        eventId: 'race-2',
                    }
                ),
                anyhabitService.syncAll(),
            ]);
            expect(results[0].status).toBe(200);
            expect(results[1].status).toBe(200);
            expect(await AnyHabitHabit.count({ where: { habit_id: 14 } })).toBe(
                1
            );
        });

        it('fails an undo whose record has no known id, and shows it', async () => {
            const connection = await AnyHabitConnection.findOne();
            const row = await AnyHabitOutbox.create({
                user_id: user.id,
                connection_id: connection.id,
                habit_id: READ,
                tracker_id: 101,
                kind: 'log',
                status: 'done',
                payload: { amount: 2, note: '', date: '2026-12-18' },
                next_attempt_at: new Date(),
                completed_at: new Date(),
            });
            const res = await agent
                .post(`/api/anyhabit/habits/${READ}/undo`)
                .send({ log_uid: row.uid });
            expect(res.status).toBe(200);
            expect(res.body.write_status).toBe('failed');
            expect(res.body.write.last_error).toMatch(/did not return the id/);
            expect(stub.calls('DELETE /trackers')).toHaveLength(0);
            const list = (await agent.get('/api/anyhabit/habits')).body
                .habits[0];
            expect(list.pending_writes.map((w) => w.status)).toEqual([
                'failed',
            ]);
        });

        it('undoes the record of a given date', async () => {
            await agent
                .post(`/api/anyhabit/habits/${READ}/log`)
                .send({ amount: 4 });
            const none = await agent
                .post(`/api/anyhabit/habits/${READ}/undo`)
                .send({ date: '2026-01-01' });
            expect(none.status).toBe(404);
            const ok = await agent
                .post(`/api/anyhabit/habits/${READ}/undo`)
                .send({ date: '2026-12-18' });
            expect(ok.body.write_status).toBe('done');
            expect(stub.logs(101)).toHaveLength(0);
        });

        it('limits the webhook endpoint per address', async () => {
            const { getConfig } = require('../../config/config');
            const limits = getConfig().rateLimiting;
            const before = limits.enabled;
            process.env.ANYHABIT_WEBHOOK_RATE_LIMIT = '3';
            limits.enabled = true;
            try {
                const connection = await AnyHabitConnection.findOne();
                const statuses = [];
                for (let i = 0; i < 5; i++) {
                    const res = await request(app)
                        .post(
                            `/api/integrations/anyhabit/webhook/${connection.uid}`
                        )
                        .set('Content-Type', 'application/json')
                        .send('{}');
                    statuses.push(res.status);
                }
                expect(statuses.slice(0, 3)).toEqual([401, 401, 401]);
                expect(statuses.slice(3)).toEqual([429, 429]);
            } finally {
                limits.enabled = before;
                delete process.env.ANYHABIT_WEBHOOK_RATE_LIMIT;
            }
        });
    });

    describe('account data', () => {
        it('is removed with the account', async () => {
            const other = await createTestUser({
                email: `admin_${Date.now()}@example.com`,
            });
            for (const id of [other.id, user.id]) {
                await Role.upsert({
                    user_id: id,
                    is_admin: true,
                    role: 'admin',
                });
            }
            await connect();
            await agent
                .post(`/api/anyhabit/habits/${READ}/log`)
                .send({ amount: 1 });
            await deliver(
                'log.created',
                { tracker: { id: 101 } },
                {
                    eventId: 'evt-erase',
                }
            );
            expect(await AnyHabitWebhookEvent.count()).toBe(1);
            await eraseUserAccount(user.id);
            expect(await AnyHabitConnection.count()).toBe(0);
            expect(await AnyHabitHabit.count()).toBe(0);
            expect(await AnyHabitOutbox.count()).toBe(0);
            expect(await AnyHabitWebhookEvent.count()).toBe(0);
        });
    });
});
