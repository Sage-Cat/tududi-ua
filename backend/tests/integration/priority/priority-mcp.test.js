'use strict';

const request = require('supertest');
const app = require('../../../app');
const { Task, AiAuditLog } = require('../../../models');
const { createTestUser } = require('../../helpers/testUtils');
const { createApiToken } = require('../../../modules/users/apiTokenService');

function parseSse(text) {
    for (const line of text.split('\n')) {
        if (line.startsWith('data: ')) return JSON.parse(line.slice(6));
    }
    throw new Error(`Unexpected MCP response: ${text.slice(0, 200)}`);
}

describe('Priority and planning over MCP', () => {
    let user, token;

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

    beforeEach(async () => {
        delete process.env.TUDUDI_AI_ALLOW_DELETE;
        user = await createTestUser({
            email: `mcp_prio_${Date.now()}@example.com`,
        });
        token = (
            await createApiToken({
                userId: user.id,
                name: 'mini assistant',
                expiresAt: null,
            })
        ).rawToken;
    });

    afterEach(() => {
        delete process.env.TUDUDI_AI_ALLOW_DELETE;
    });

    it('hides delete tools from AI clients and marks read-only tools', async () => {
        const { result } = await rpc('tools/list', {});
        const byName = Object.fromEntries(result.tools.map((t) => [t.name, t]));
        expect(
            Object.keys(byName).filter((n) => /^(delete|remove)_/.test(n))
        ).toEqual([]);
        expect(byName.get_daily_brief.annotations.readOnlyHint).toBe(true);
        expect(byName.list_tasks.annotations.readOnlyHint).toBe(true);
        expect(byName.create_task.annotations.readOnlyHint).toBe(false);
        expect(
            byName.create_task.inputSchema.properties.meaningfulness
        ).toBeDefined();
        expect(
            byName.create_task.inputSchema.properties.priority_locked
        ).toBeUndefined();

        process.env.TUDUDI_AI_ALLOW_DELETE = 'true';
        const allowed = await rpc('tools/list', {});
        const deleteTask = allowed.result.tools.find(
            (t) => t.name === 'delete_task'
        );
        expect(deleteTask.annotations.destructiveHint).toBe(true);
    });

    it('creates and rates tasks and audits each write', async () => {
        const created = await call('create_task', {
            name: 'Prepare lecture 5',
            importance: 4,
            meaningfulness: 3,
            urgency: 2,
        });
        expect(created.isError).toBe(false);
        expect(created.data.task).toMatchObject({
            priority_score: 63,
            priority_source: 'ai',
        });

        const listed = await call('list_prioritized_tasks', {
            importance_min: 4,
        });
        expect(listed.data.tasks.map((t) => t.name)).toEqual([
            'Prepare lecture 5',
        ]);

        const entries = await AiAuditLog.findAll({
            where: { user_id: user.id },
        });
        expect(
            entries.map((e) => [
                e.operation,
                e.outcome,
                e.channel,
                e.credential_type,
            ])
        ).toEqual([['create_task', 'ok', 'mcp', 'api_token']]);
        expect(entries[0].client_name).toBe('mini assistant');
    });

    it("keeps the user's ratings, locks and hard deadlines", async () => {
        const task = await Task.create({
            user_id: user.id,
            name: 'Tax declaration',
            status: 0,
            importance: 5,
            meaningfulness: 2,
            priority_source: 'user',
            hard_deadline: true,
            due_date: new Date(Date.now() + 10 * 86400000),
        });

        const rerate = await call('set_task_priority', {
            id: task.uid,
            importance: 2,
        });
        expect(rerate.isError).toBe(true);
        expect(rerate.text).toMatch(/user_confirmed/);

        const ok = await call('set_task_priority', {
            id: task.uid,
            importance: 4,
            user_confirmed: true,
        });
        expect(ok.isError).toBe(false);
        expect(ok.data.priority.importance).toBe(4);

        const skip = await call('skip_task_occurrence', { id: task.uid });
        expect(skip.isError).toBe(true);

        const move = await call('update_task', {
            id: task.uid,
            due_date: '2030-01-01',
        });
        expect(move.isError).toBe(true);

        await task.update({ priority_locked: true });
        const locked = await call('update_task', {
            id: task.uid,
            meaningfulness: 5,
            user_confirmed: true,
        });
        expect(locked.isError).toBe(true);

        const settings = await call('update_priority_settings', {
            weights: { urgency: 1 },
            user_confirmed: false,
        });
        expect(settings.isError).toBe(true);

        await task.reload();
        expect(task).toMatchObject({
            importance: 4,
            meaningfulness: 2,
            hard_deadline: true,
        });
        const outcomes = (
            await AiAuditLog.findAll({
                where: { user_id: user.id },
                order: [['id', 'ASC']],
            })
        ).map((e) => `${e.operation}:${e.outcome}`);
        expect(outcomes).toEqual([
            'set_task_priority:denied',
            'set_task_priority:ok',
            'skip_task_occurrence:denied',
            'update_task:denied',
            'update_task:denied',
            'update_priority_settings:denied',
        ]);
    });

    it('serves the planning tools', async () => {
        await call('batch_tasks', {
            operations: [
                {
                    op: 'create',
                    name: 'Renew passport',
                    importance: 4,
                    meaningfulness: 2,
                },
                {
                    op: 'create',
                    name: 'Book flights',
                    importance: 3,
                    meaningfulness: 3,
                },
            ],
        });
        for (const name of [
            'get_planning_context',
            'get_priority_settings',
            'get_daily_brief',
            'get_daily_review',
            'get_weekly_review',
            'get_backlog_review',
            'get_strategic_review',
            'get_attention_list',
            'get_life_statistics',
            'list_ai_audit_log',
        ]) {
            const result = await call(name);
            expect([name, result.isError]).toEqual([name, false]);
        }
        const dup = await call('find_duplicate_tasks', {
            name: 'renew my passport',
        });
        expect(dup.data.matches.map((m) => m.name)).toEqual(['Renew passport']);
        const brief = await call('get_daily_brief', { limit: 1 });
        expect(brief.data.top.map((t) => t.name)).toEqual(['Renew passport']);
        expect(brief.data.top[0].explanation.length).toBeGreaterThan(0);
    });
});
