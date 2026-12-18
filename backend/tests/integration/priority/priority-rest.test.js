'use strict';

const request = require('supertest');
const app = require('../../../app');
const { Task, Area, Project, AiAuditLog } = require('../../../models');
const { createTestUser } = require('../../helpers/testUtils');

const inDays = (days) => new Date(Date.now() + days * 86400000);

// Audit entries are written once the response has been sent, so a test that
// reads them right away can run ahead of the write.
const waitForAudit = async (where, count) => {
    for (let i = 0; i < 80; i++) {
        if ((await AiAuditLog.count({ where })) >= count) return;
        await new Promise((resolve) => setTimeout(resolve, 25));
    }
};

describe('Three-dimensional priority over REST', () => {
    let user, agent, aiToken, aiKey;

    const ai = (method, path) =>
        request(app)
            [method](`/api${path}`)
            .set('Authorization', `Bearer ${aiToken}`);

    beforeEach(async () => {
        user = await createTestUser({
            email: `prio_${Date.now()}@example.com`,
        });
        agent = request.agent(app);
        await agent
            .post('/api/login')
            .send({ email: user.email, password: 'password123' });
        const key = await agent
            .post('/api/profile/api-keys')
            .send({ name: 'assistant', ai_agent: true });
        aiToken = key.body.token;
        aiKey = key.body.apiKey;
    });

    it('creates API keys marked for an AI agent', () => {
        expect(aiToken).toMatch(/^tt_/);
        expect(aiKey.ai_agent).toBe(true);
    });

    it('stores the ratings and the derived score on create and update', async () => {
        const created = await agent.post('/api/task').send({
            name: 'Finish thesis chapter',
            importance: 5,
            urgency: 2,
            meaningfulness: 5,
            urgency_mode: 'manual',
        });
        expect(created.status).toBe(201);
        expect(created.body).toMatchObject({
            importance: 5,
            urgency: 2,
            meaningfulness: 5,
            priority_score: 85,
            urgency_effective: 2,
            priority_source: 'user',
        });

        const updated = await agent
            .patch(`/api/task/${created.body.uid}`)
            .send({ urgency: 4 });
        expect(updated.status).toBe(200);
        expect(updated.body.priority_score).toBe(95);

        const explained = await agent.get(
            `/api/task/${created.body.uid}/priority`
        );
        expect(explained.status).toBe(200);
        expect(explained.body).toMatchObject({
            score: 95,
            band: 'critical',
            quadrant: 'do_now',
        });
        expect(explained.body.explanation.length).toBeGreaterThan(0);
    });

    it('keeps the old low/medium/high priority in step with the score', async () => {
        const created = await agent.post('/api/task').send({
            name: 'Renew the passport',
            priority: 0,
            importance: 5,
            urgency: 2,
            meaningfulness: 5,
            urgency_mode: 'manual',
        });
        expect(created.status).toBe(201);
        expect(created.body.priority_score).toBe(85);
        expect(created.body.priority).toBe(2);

        const medium = await agent
            .patch(`/api/task/${created.body.uid}`)
            .send({ importance: 3, urgency: 2, meaningfulness: 2 });
        expect(medium.body.priority_score).toBe(48);
        expect(medium.body.priority).toBe(1);

        const low = await agent
            .patch(`/api/task/${created.body.uid}`)
            .send({ importance: 1, urgency: 1, meaningfulness: 1 });
        expect(low.body.priority_score).toBe(20);
        expect(low.body.priority).toBe(0);

        const unrated = await agent
            .post('/api/task')
            .send({ name: 'Call the bank', priority: 1 });
        expect(unrated.body.priority_score).toBeNull();
        expect(unrated.body.priority).toBe(1);
    });

    it('rejects values outside the scale', async () => {
        const res = await agent
            .post('/api/task')
            .send({ name: 'x y', importance: 9 });
        expect(res.status).toBe(400);
    });

    it('ranks, filters and sorts by the dimensions', async () => {
        await agent
            .post('/api/task')
            .send({ name: 'Low thing', importance: 1, meaningfulness: 1 });
        await agent
            .post('/api/task')
            .send({ name: 'Big thing', importance: 5, meaningfulness: 4 });
        await agent.post('/api/task').send({ name: 'Unrated thing' });

        const ranked = await agent.get('/api/priority/tasks');
        expect(ranked.status).toBe(200);
        expect(ranked.body.tasks.map((t) => t.name)).toEqual([
            'Big thing',
            'Low thing',
            'Unrated thing',
        ]);

        const meaningful = await agent.get(
            '/api/priority/tasks?meaningfulness_min=4'
        );
        expect(meaningful.body.tasks.map((t) => t.name)).toEqual(['Big thing']);

        const list = await agent.get(
            '/api/tasks?type=all&order_by=priority_score:desc'
        );
        expect(list.status).toBe(200);
        expect(list.body.tasks.map((t) => t.name)).toEqual([
            'Big thing',
            'Low thing',
            'Unrated thing',
        ]);

        const filtered = await agent.get(
            '/api/tasks?type=all&importance_min=3'
        );
        expect(filtered.body.tasks.map((t) => t.name)).toEqual(['Big thing']);
    });

    it('lists overdue and backlog tasks', async () => {
        const overdue = await Task.create({
            user_id: user.id,
            name: 'Late',
            due_date: inDays(-2),
            status: 0,
        });
        await Task.create({
            user_id: user.id,
            name: 'Someday maybe',
            status: 0,
        });
        await Task.create({
            user_id: user.id,
            name: 'Done late',
            due_date: inDays(-2),
            status: 2,
        });

        const late = await agent.get('/api/tasks?type=overdue');
        expect(late.body.tasks.map((t) => t.uid)).toEqual([overdue.uid]);
        const backlog = await agent.get('/api/tasks?type=backlog');
        expect(backlog.body.tasks.map((t) => t.name)).toEqual([
            'Someday maybe',
        ]);
    });

    it('changes settings and recalculates', async () => {
        const task = await agent
            .post('/api/task')
            .send({ name: 'Weighted', importance: 5, meaningfulness: 0 });
        expect(task.body.priority_score).toBe(40);

        const bad = await agent
            .put('/api/priority/settings')
            .send({ thresholds: { critical: 10 } });
        expect(bad.status).toBe(400);

        const saved = await agent
            .put('/api/priority/settings')
            .send({ weights: { urgency: 0, meaningfulness: 0 } });
        expect(saved.status).toBe(200);
        expect(saved.body.settings.weights).toEqual({
            importance: 8,
            urgency: 0,
            meaningfulness: 0,
        });
        const reloaded = await Task.findOne({ where: { uid: task.body.uid } });
        expect(reloaded.priority_score).toBe(100);

        const reset = await agent.post('/api/priority/settings/reset');
        expect(reset.body.settings.weights).toEqual({
            importance: 8,
            urgency: 5,
            meaningfulness: 7,
        });
    });

    describe('AI clients', () => {
        it('may rate and complete tasks, and every change is audited', async () => {
            const created = await ai('post', '/task').send({
                name: 'Call the bank',
                importance: 3,
                meaningfulness: 2,
            });
            expect(created.status).toBe(201);
            expect(created.body.priority_source).toBe('ai');

            const done = await ai('patch', `/task/${created.body.uid}`).send({
                status: 2,
            });
            expect(done.status).toBe(200);

            await waitForAudit({ user_id: user.id }, 2);
            const audit = await agent.get('/api/ai-audit');
            expect(audit.status).toBe(200);
            expect(
                audit.body.entries.map((e) => [e.operation, e.outcome])
            ).toEqual(
                expect.arrayContaining([
                    ['POST /task', 'ok'],
                    [`PATCH /task/${created.body.uid}`, 'ok'],
                ])
            );
        });

        it('rates an unrated task, and the old priority follows', async () => {
            const task = await Task.create({
                user_id: user.id,
                name: 'Book the dentist',
                priority: 0,
            });
            const rated = await ai('patch', `/task/${task.uid}`).send({
                importance: 5,
                meaningfulness: 5,
            });
            expect(rated.status).toBe(200);
            expect(rated.body.priority_score).toBe(75);
            expect(rated.body.priority).toBe(2);
        });

        it('cannot override what the user set, a lock or a hard deadline', async () => {
            const due = inDays(5).toISOString().slice(0, 10);
            const created = await agent.post('/api/task').send({
                name: 'Submit grant report',
                importance: 5,
                meaningfulness: 4,
                due_date: due,
                hard_deadline: true,
            });
            const uid = created.body.uid;

            const rerate = await ai('patch', `/task/${uid}`).send({
                importance: 1,
            });
            expect(rerate.status).toBe(403);
            const confirmed = await ai('patch', `/task/${uid}`).send({
                importance: 4,
                user_confirmed: true,
            });
            expect(confirmed.status).toBe(200);

            const move = await ai('patch', `/task/${uid}`).send({
                due_date: inDays(20).toISOString().slice(0, 10),
            });
            expect(move.status).toBe(403);
            const loosen = await ai('patch', `/task/${uid}`).send({
                hard_deadline: false,
            });
            expect(loosen.status).toBe(403);

            await agent
                .patch(`/api/task/${uid}`)
                .send({ priority_locked: true });
            const locked = await ai('patch', `/task/${uid}`).send({
                importance: 2,
                user_confirmed: true,
            });
            expect(locked.status).toBe(403);
            const unlock = await ai('patch', `/task/${uid}`).send({
                priority_locked: false,
            });
            expect(unlock.status).toBe(403);

            const settings = await ai('put', '/priority/settings').send({
                weights: { urgency: 9 },
            });
            expect(settings.status).toBe(403);

            const task = await Task.findOne({ where: { uid } });
            expect(task.importance).toBe(4);
            expect(task.hard_deadline).toBe(true);
            expect(task.priority_locked).toBe(true);
            await waitForAudit({ user_id: user.id, outcome: 'denied' }, 5);
            expect(
                await AiAuditLog.count({
                    where: { user_id: user.id, outcome: 'denied' },
                })
            ).toBeGreaterThanOrEqual(5);
        });

        it('gets the same rules and one audit entry through /api/v1', async () => {
            const created = await request(app)
                .post('/api/v1/task')
                .set('Authorization', `Bearer ${aiToken}`)
                .send({ name: 'Versioned call', importance: 2 });
            expect(created.status).toBe(201);
            const del = await request(app)
                .delete(`/api/v1/task/${created.body.uid}`)
                .set('Authorization', `Bearer ${aiToken}`);
            expect(del.status).toBe(403);
            await waitForAudit({ user_id: user.id }, 2);
            const entries = await AiAuditLog.findAll({
                where: { user_id: user.id },
                order: [['id', 'ASC']],
            });
            expect(entries.map((e) => `${e.operation}:${e.outcome}`)).toEqual([
                'POST /task:ok',
                `DELETE /task/${created.body.uid}:denied`,
            ]);
        });

        it('cannot delete or reach account settings', async () => {
            const task = await Task.create({
                user_id: user.id,
                name: 'Keep me',
                status: 0,
            });
            const del = await ai('delete', `/task/${task.uid}`);
            expect(del.status).toBe(403);
            expect(await Task.count({ where: { id: task.id } })).toBe(1);

            const key = await ai('post', '/profile/api-keys').send({
                name: 'escalate',
            });
            expect(key.status).toBe(403);

            await waitForAudit({ user_id: user.id, outcome: 'denied' }, 2);
            const denied = await AiAuditLog.findAll({
                where: { user_id: user.id, outcome: 'denied' },
            });
            expect(denied.map((e) => e.operation)).toEqual(
                expect.arrayContaining([
                    `DELETE /task/${task.uid}`,
                    'POST /profile/api-keys',
                ])
            );
        });

        it('runs batches through the same rules', async () => {
            const locked = await Task.create({
                user_id: user.id,
                name: 'Locked one',
                status: 0,
                importance: 5,
                priority_locked: true,
                priority_source: 'user',
            });
            const res = await ai('post', '/tasks/batch').send({
                operations: [
                    { op: 'create', name: 'Buy printer ink', importance: 2 },
                    { op: 'update', id: locked.uid, importance: 1 },
                    { op: 'complete', id: locked.uid },
                    { op: 'delete', id: locked.uid },
                ],
            });
            expect(res.status).toBe(200);
            expect(res.body.results.map((r) => r.ok)).toEqual([
                true,
                false,
                true,
                false,
            ]);
            expect(res.body.results[1].error).toMatch(/locked/);
            const after = await Task.findByPk(locked.id);
            expect(after.importance).toBe(5);
            expect(after.status).toBe(Task.STATUS.DONE);
            const denied = await AiAuditLog.findAll({
                where: { user_id: user.id, outcome: 'denied' },
            });
            expect(denied.map((e) => e.operation)).toEqual(['batch:update']);
        });

        it('cannot skip an occurrence of a recurring hard deadline but may complete it', async () => {
            const make = () =>
                Task.create({
                    user_id: user.id,
                    name: 'Monthly tax payment',
                    status: 0,
                    hard_deadline: true,
                    recurrence_type: 'monthly',
                    recurrence_interval: 1,
                    recurrence_month_day: 20,
                    due_date: inDays(3),
                });
            const task = await make();
            const skip = await ai('post', `/task/${task.uid}/skip-occurrence`);
            expect(skip.status).toBe(403);
            const before = await Task.findByPk(task.id);
            expect(before.due_date.getTime()).toBe(task.due_date.getTime());

            const done = await ai('patch', `/task/${task.uid}`).send({
                status: 2,
            });
            expect(done.status).toBe(200);

            const userSkip = await agent.post(
                `/api/task/${task.uid}/skip-occurrence`
            );
            expect(userSkip.status).toBe(200);
        });

        it('cannot delete through subtasks, schedule changes or public links', async () => {
            const parent = await Task.create({
                user_id: user.id,
                name: 'Prepare conference talk',
                status: 0,
            });
            const sub = await Task.create({
                user_id: user.id,
                name: 'Draft slides',
                status: 0,
                parent_task_id: parent.id,
            });
            const wipe = await ai('patch', `/task/${parent.uid}`).send({
                subtasks: [],
            });
            expect(wipe.status).toBe(403);
            expect(await Task.count({ where: { id: sub.id } })).toBe(1);

            const template = await Task.create({
                user_id: user.id,
                name: 'Weekly report',
                status: 0,
                recurrence_type: 'weekly',
                recurrence_interval: 1,
                due_date: inDays(2),
            });
            const instance = await Task.create({
                user_id: user.id,
                name: 'Weekly report',
                status: 0,
                recurring_parent_id: template.id,
                due_date: inDays(9),
            });
            const rename = await ai('patch', `/task/${template.uid}`).send({
                name: 'Weekly status report',
            });
            expect(rename.status).toBe(403);
            expect(await Task.count({ where: { id: instance.id } })).toBe(1);

            await template.update({ hard_deadline: true });
            await instance.update({ priority_locked: true });
            for (const body of [
                { update_parent_recurrence: true, recurrence_interval: 2 },
                {
                    update_parent_recurrence: true,
                    recurrence_interval: 3,
                    importance: 5,
                },
            ]) {
                const res = await ai('patch', `/task/${instance.uid}`).send(
                    body
                );
                expect(res.status).toBe(403);
            }
            await template.reload();
            expect(template.recurrence_interval).toBe(1);

            const share = await ai('post', '/note/anynote/public-share');
            expect(share.status).toBe(403);

            const userRename = await agent
                .patch(`/api/task/${template.uid}`)
                .send({ name: 'Weekly status report' });
            expect(userRename.status).toBe(200);
        });

        it('sets a hard deadline only when the user confirmed it', async () => {
            const plain = await ai('post', '/task').send({
                name: 'Renew passport',
                hard_deadline: true,
            });
            expect(plain.status).toBe(403);
            const confirmed = await ai('post', '/task').send({
                name: 'Renew passport',
                hard_deadline: true,
                user_confirmed: true,
            });
            expect(confirmed.status).toBe(201);
            expect(confirmed.body.hard_deadline).toBe(true);
        });

        it('keeps a confirmed change owned by the user', async () => {
            const created = await agent
                .post('/api/task')
                .send({ name: 'Plan holidays', importance: 2 });
            const confirmed = await ai(
                'patch',
                `/task/${created.body.uid}`
            ).send({ importance: 3, user_confirmed: true });
            expect(confirmed.body.priority_source).toBe('user');
            const again = await ai('patch', `/task/${created.body.uid}`).send({
                importance: 4,
            });
            expect(again.status).toBe(403);
        });
    });

    it('answers malformed numbers and dates with 400', async () => {
        for (const path of [
            '/api/tasks?min_score=abc',
            '/api/tasks?importance_min=high',
            '/api/ai-audit?since=garbage',
        ]) {
            const res = await agent.get(path);
            expect(res.status).toBe(400);
        }
    });

    describe('planning and statistics', () => {
        it('answers every review endpoint for an empty and a filled account', async () => {
            const paths = [
                '/planning/context',
                '/planning/daily-brief',
                '/planning/daily-review',
                '/planning/weekly-review',
                '/planning/backlog-review',
                '/planning/strategic-review',
                '/planning/attention',
                '/planning/duplicates',
                '/reports/life?period=day',
                '/reports/life?period=week',
                '/reports/life?period=month',
                '/reports/life?period=year',
            ];
            for (const path of paths) {
                const res = await agent.get(`/api${path}`);
                expect([path, res.status]).toEqual([path, 200]);
            }

            const area = await Area.create({
                user_id: user.id,
                name: 'Academic',
            });
            const project = await Project.create({
                user_id: user.id,
                name: 'PhD',
                area_id: area.id,
            });
            await Task.bulkCreate([
                {
                    user_id: user.id,
                    name: 'Draft chapter three',
                    project_id: project.id,
                    importance: 5,
                    meaningfulness: 5,
                    status: 0,
                },
                {
                    user_id: user.id,
                    name: 'draft chapter 3',
                    project_id: project.id,
                    status: 0,
                },
                {
                    user_id: user.id,
                    name: 'Pay rent',
                    due_date: inDays(-1),
                    importance: 4,
                    meaningfulness: 1,
                    status: 0,
                },
                {
                    user_id: user.id,
                    name: 'Reply to reviewer',
                    importance: 3,
                    meaningfulness: 3,
                    status: 2,
                    completed_at: new Date(),
                },
                { user_id: user.id, name: 'Wait for visa', status: 4 },
            ]);

            for (const path of paths) {
                const res = await agent.get(`/api${path}`);
                expect([path, res.status]).toEqual([path, 200]);
            }

            const brief = await agent.get('/api/planning/daily-brief');
            expect(brief.body.top).toHaveLength(3);
            expect(brief.body.top[0].name).toBe('Draft chapter three');
            expect(brief.body.top.map((t) => t.name)).not.toContain(
                'Wait for visa'
            );

            const duplicates = await agent.get(
                '/api/planning/duplicates?name=Draft%20chapter%203'
            );
            expect(duplicates.body.matches.length).toBeGreaterThanOrEqual(2);

            const attention = await agent.get('/api/planning/attention');
            expect(attention.body.overdue.map((t) => t.name)).toEqual([
                'Pay rent',
            ]);
            expect(attention.body.waiting.map((t) => t.name)).toEqual([
                'Wait for visa',
            ]);

            const stats = await agent.get(
                '/api/reports/life?period=week&count=4'
            );
            expect(stats.body.timeline).toHaveLength(4);
            const thisWeek = stats.body.timeline[3];
            expect(thisWeek.completed).toBe(1);
            expect(thisWeek.completed_value.score_sum).toBeGreaterThan(0);
            expect(stats.body.areas.Academic.open).toBe(2);
            expect(stats.body.priority_distribution.bands.unrated).toBe(2);

            const bad = await agent.get('/api/reports/life?period=decade');
            expect(bad.status).toBe(400);
        });
    });
});
