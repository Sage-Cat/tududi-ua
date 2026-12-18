'use strict';

const {
    resolvePriorityChange,
    PriorityPolicyError,
    PriorityInputError,
} = require('../../../../modules/priority/service');

const AI = { kind: 'ai', channel: 'mcp' };
const USER = { kind: 'user', channel: 'web' };
const NOW = new Date('2026-06-01T09:00:00Z');

const task = (extra = {}) => ({
    priority: 1,
    importance: null,
    urgency: null,
    meaningfulness: null,
    urgency_mode: 'auto',
    priority_override: null,
    is_critical: false,
    hard_deadline: false,
    priority_locked: false,
    priority_source: null,
    due_date: new Date('2026-06-10T20:59:59Z'),
    ...extra,
});

const resolve = (args) => resolvePriorityChange({ now: NOW, ...args });

describe('priority changes by the user', () => {
    it("stores the ratings and marks them as the user's", () => {
        const attrs = resolve({
            actor: USER,
            task: task(),
            body: { importance: 4, meaningfulness: '3' },
        });
        expect(attrs).toEqual({
            importance: 4,
            meaningfulness: 3,
            priority_source: 'user',
            priority_updated_at: NOW,
        });
    });

    it('may lock, override and move hard deadlines', () => {
        const attrs = resolve({
            actor: USER,
            task: task({ hard_deadline: true, priority_locked: true }),
            body: {
                priority_locked: false,
                is_critical: true,
                hard_deadline: false,
            },
            nextAttrs: { due_date: new Date('2026-07-01T00:00:00Z') },
        });
        expect(attrs).toMatchObject({
            priority_locked: false,
            is_critical: true,
            hard_deadline: false,
        });
    });

    it('ignores fields that did not change', () => {
        expect(
            resolve({
                actor: USER,
                task: task({ importance: 2 }),
                body: { importance: 2 },
            })
        ).toEqual({});
    });

    it('rejects values outside the scale', () => {
        expect(() =>
            resolve({ actor: USER, task: task(), body: { importance: 6 } })
        ).toThrow(PriorityInputError);
        expect(() =>
            resolve({
                actor: USER,
                task: task(),
                body: { urgency_mode: 'later' },
            })
        ).toThrow(PriorityInputError);
        expect(() =>
            resolve({
                actor: USER,
                task: task(),
                body: { priority_override: 101 },
            })
        ).toThrow(PriorityInputError);
    });
});

describe('priority changes by an AI client', () => {
    it('may rate a task nobody rated and is recorded as the source', () => {
        const attrs = resolve({
            actor: AI,
            task: task(),
            body: { importance: 3, urgency: 2, meaningfulness: 4 },
        });
        expect(attrs).toMatchObject({
            importance: 3,
            urgency: 2,
            meaningfulness: 4,
            priority_source: 'ai',
        });
    });

    it('may revise its own ratings', () => {
        const attrs = resolve({
            actor: AI,
            task: task({ importance: 2, priority_source: 'ai' }),
            body: { importance: 3 },
        });
        expect(attrs.importance).toBe(3);
    });

    it("cannot replace the user's ratings without confirmation", () => {
        const userRated = task({ importance: 4, priority_source: 'user' });
        expect(() =>
            resolve({ actor: AI, task: userRated, body: { importance: 1 } })
        ).toThrow(PriorityPolicyError);
        expect(
            resolve({
                actor: AI,
                task: userRated,
                body: { importance: 1 },
                userConfirmed: true,
            })
        ).toMatchObject({ importance: 1, priority_source: 'user' });
    });

    it('cannot touch a locked priority even with confirmation', () => {
        const locked = task({
            priority_locked: true,
            importance: 4,
            priority_source: 'user',
        });
        for (const body of [
            { importance: 1 },
            { is_critical: true },
            { hard_deadline: true },
        ]) {
            expect(() =>
                resolve({ actor: AI, task: locked, body, userConfirmed: true })
            ).toThrow(PriorityPolicyError);
        }
        expect(() =>
            resolve({
                actor: AI,
                task: locked,
                body: {},
                nextAttrs: { priority: 2 },
                userConfirmed: true,
            })
        ).toThrow(/locked/);
    });

    it('cannot lock or unlock', () => {
        expect(() =>
            resolve({
                actor: AI,
                task: task(),
                body: { priority_locked: true },
            })
        ).toThrow(/Only the user/);
    });

    it('sets overrides only with confirmation', () => {
        expect(() =>
            resolve({ actor: AI, task: task(), body: { is_critical: true } })
        ).toThrow(/user_confirmed/);
        expect(() =>
            resolve({ actor: AI, task: null, body: { priority_override: 90 } })
        ).toThrow(PriorityPolicyError);
        expect(
            resolve({
                actor: AI,
                task: task(),
                body: { is_critical: true },
                userConfirmed: true,
            })
        ).toMatchObject({
            is_critical: true,
        });
    });

    it("sets a hard deadline only with the user's confirmation", () => {
        expect(() =>
            resolve({ actor: AI, task: null, body: { hard_deadline: true } })
        ).toThrow(/user_confirmed/);
        expect(
            resolve({
                actor: AI,
                task: task(),
                body: { hard_deadline: true },
                userConfirmed: true,
            })
        ).toMatchObject({ hard_deadline: true });
    });

    it('cannot move or remove a hard deadline', () => {
        const hard = task({ hard_deadline: true });
        expect(() =>
            resolve({
                actor: AI,
                task: hard,
                body: {},
                nextAttrs: { due_date: new Date('2026-06-20T20:59:59Z') },
            })
        ).toThrow(/hard deadline/);
        expect(() =>
            resolve({ actor: AI, task: hard, body: { hard_deadline: false } })
        ).toThrow(/hard deadline/);
        // the same instant in another form is no change
        expect(() =>
            resolve({
                actor: AI,
                task: hard,
                body: {},
                nextAttrs: { due_date: '2026-06-10T20:59:59.000Z' },
            })
        ).not.toThrow();
    });
});
