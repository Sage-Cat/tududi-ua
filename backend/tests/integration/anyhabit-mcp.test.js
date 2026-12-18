'use strict';

const request = require('supertest');
const app = require('../../app');
const { AiAuditLog, AnyHabitOutbox } = require('../../models');
const { createTestUser } = require('../helpers/testUtils');
const { createStub } = require('../helpers/anyhabit-stub');
const { createApiToken } = require('../../modules/users/apiTokenService');
const anyhabitService = require('../../modules/anyhabit/service');

function parseSse(text) {
    for (const line of text.split('\n')) {
        if (line.startsWith('data: ')) return JSON.parse(line.slice(6));
    }
    throw new Error(`Unexpected MCP response: ${text.slice(0, 200)}`);
}

describe('AnyHabit tools over MCP', () => {
    let stub, user, token, previous;

    const rpc = (method, params) =>
        request(app)
            .post('/api/mcp')
            .set('Authorization', `Bearer ${token}`)
            .set('Content-Type', 'application/json')
            .set('Accept', 'application/json, text/event-stream')
            .send({ jsonrpc: '2.0', method, params, id: 1 })
            .then((res) => parseSse(res.text));

    const call = async (name, args = {}) => {
        const { result } = await rpc('tools/call', { name, arguments: args });
        const text = result.content[0].text;
        return {
            isError: result.isError === true,
            text,
            data: result.isError ? null : JSON.parse(text),
        };
    };

    beforeAll(async () => {
        previous = { ...process.env };
        process.env.TUDUDI_SESSION_SECRET = 'anyhabit-mcp-secret';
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
        user = await createTestUser({
            email: `mcp_anyhabit_${Date.now()}@example.com`,
        });
        token = (
            await createApiToken({
                userId: user.id,
                name: 'mini assistant',
                expiresAt: null,
            })
        ).rawToken;
        await anyhabitService.connect(user.id, {
            base_url: stub.url,
            token: stub.token,
        });
    });

    it('lists the tools, reads as read-only and keeps the native names', async () => {
        const { result } = await rpc('tools/list', {});
        const names = result.tools.map((t) => t.name);
        for (const name of [
            'list_habits_today',
            'get_anyhabit_habit',
            'get_anyhabit_habit_stats',
            'log_habit_progress',
            'undo_habit_progress',
            'mark_habit_day',
            'get_habit_sync_status',
        ]) {
            expect(names).toContain(name);
        }
        // No delete-named tool for AI, and the native tools stay the native ones
        expect(names.filter((n) => /^(delete|remove)_/.test(n))).toEqual([]);
        expect(names.filter((n) => n === 'get_habit')).toHaveLength(1);
        const byName = Object.fromEntries(result.tools.map((t) => [t.name, t]));
        expect(byName.list_habits_today.annotations.readOnlyHint).toBe(true);
        expect(byName.get_habit_sync_status.annotations.readOnlyHint).toBe(
            true
        );
        expect(byName.log_habit_progress.annotations.readOnlyHint).toBe(false);
        expect(byName.undo_habit_progress.annotations.readOnlyHint).toBe(false);
    });

    it('reports what AnyHabit recorded, and no_data as no data', async () => {
        const res = await call('list_habits_today', { due_only: true });
        expect(res.data.connected).toBe(true);
        const read = res.data.habits.find((h) => h.habit_id === 11);
        expect(read.status).toBe('no_data');
        expect(read.progress.recorded).toBe(0);
        const stats = await call('get_anyhabit_habit_stats', { id: 11 });
        expect(stats.data.window.met_days).toBe(2);
        expect(stats.data.source).toBe('anyhabit');
        const one = await call('get_anyhabit_habit', { id: 11 });
        expect(one.data.name).toBe('Read');
    });

    it('logs and undoes progress and audits both', async () => {
        const logged = await call('log_habit_progress', {
            id: 11,
            amount: 12,
            note: 'on the train',
        });
        expect(logged.data.confirmed_by_anyhabit).toBe(true);
        expect(logged.data.habit.progress.recorded).toBe(12);
        expect(stub.logs(101)).toHaveLength(1);
        expect((await AnyHabitOutbox.findOne()).source).toBe('mcp');

        const undone = await call('undo_habit_progress', {
            id: 11,
            date: '2026-12-18',
        });
        expect(undone.data.confirmed_by_anyhabit).toBe(true);
        expect(stub.logs(101)).toHaveLength(0);

        const audit = await AiAuditLog.findAll({ order: [['id', 'ASC']] });
        expect(
            audit.map((a) => [a.operation, a.outcome, a.target_uid])
        ).toEqual([
            ['log_habit_progress', 'ok', '11'],
            ['undo_habit_progress', 'ok', '11'],
        ]);
    });

    it('does not claim an unconfirmed write as recorded', async () => {
        stub.fail('POST /trackers/101/logs/', 503);
        const logged = await call('log_habit_progress', { id: 11, amount: 3 });
        expect(logged.data.confirmed_by_anyhabit).toBe(false);
        expect(logged.data.write_status).toBe('pending');
        expect(logged.data.note).toMatch(/Not confirmed/);
        const status = await call('get_habit_sync_status');
        expect(status.data.pending_writes).toBe(1);
        expect(status.data.webhook.mode).toBe('polling');
        expect(JSON.stringify(status.data)).not.toContain(stub.token);
        expect(JSON.stringify(status.data)).not.toContain(stub.url);
    });

    it('marks a day and demands a reason', async () => {
        const bad = await call('mark_habit_day', {
            id: 11,
            status: 'exception',
        });
        expect(bad.isError).toBe(true);
        const ok = await call('mark_habit_day', {
            id: 11,
            status: 'exception',
            reason: 'travel',
        });
        expect(ok.data.confirmed_by_anyhabit).toBe(true);
        expect(stub.marks(11)['2026-12-18'].reason).toBe('travel');
    });

    it('requires an amount and never defaults it', async () => {
        const res = await call('log_habit_progress', { id: 11 });
        expect(res.isError).toBe(true);
        expect(res.text).toMatch(/amount/);
        expect(stub.logs(101)).toHaveLength(0);
        expect(await AnyHabitOutbox.count()).toBe(0);
        const { result } = await rpc('tools/list', {});
        const tool = result.tools.find((t) => t.name === 'log_habit_progress');
        expect(tool.inputSchema.required).toEqual(['id', 'amount']);
    });

    it('says what an undo undoes: a log id or a date', async () => {
        const logged = await call('log_habit_progress', { id: 11, amount: 5 });
        expect(logged.data.confirmed_by_anyhabit).toBe(true);
        const bare = await call('undo_habit_progress', { id: 11 });
        expect(bare.isError).toBe(true);
        expect(bare.text).toMatch(/log_id, or date/);
        expect(stub.logs(101)).toHaveLength(1);

        const byId = await call('undo_habit_progress', {
            id: 11,
            log_id: stub.logs(101)[0].id,
        });
        expect(byId.data.confirmed_by_anyhabit).toBe(true);
        expect(stub.logs(101)).toHaveLength(0);
    });

    it('refuses to log on a quit habit', async () => {
        const res = await call('log_habit_progress', { id: 12, amount: 1 });
        expect(res.isError).toBe(true);
        expect(res.text).toMatch(/quit habit/);
        const audit = await AiAuditLog.findOne();
        expect(audit.outcome).toBe('error');
    });
});
