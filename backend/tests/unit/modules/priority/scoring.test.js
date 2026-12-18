'use strict';

const {
    DEFAULT_SETTINGS,
    normalizeSettings,
    effectiveSettings,
    computeAutoUrgency,
    computePriority,
    legacyPriorityFor,
} = require('../../../../modules/priority/core/scoring');

const NOW = new Date('2026-06-01T09:00:00Z');
const inDays = (days) => new Date(NOW.getTime() + days * 86400000);
const settings = effectiveSettings(null);

describe('three-dimensional priority score', () => {
    it('equals 8I + 5U + 7M with the default weights', () => {
        for (const [i, u, m] of [
            [5, 5, 5],
            [0, 0, 0],
            [3, 2, 4],
            [1, 5, 0],
        ]) {
            const result = computePriority(
                {
                    importance: i,
                    urgency: u,
                    meaningfulness: m,
                    urgency_mode: 'manual',
                },
                settings,
                NOW
            );
            expect(result.score).toBe(8 * i + 5 * u + 7 * m);
        }
    });

    it('normalises other weights to 0-100', () => {
        const custom = normalizeSettings({
            weights: { importance: 1, urgency: 1, meaningfulness: 2 },
        });
        const result = computePriority(
            {
                importance: 5,
                urgency: 5,
                meaningfulness: 5,
                urgency_mode: 'manual',
            },
            custom,
            NOW
        );
        expect(result.score).toBe(100);
        const half = computePriority(
            {
                importance: 0,
                urgency: 0,
                meaningfulness: 5,
                urgency_mode: 'manual',
            },
            custom,
            NOW
        );
        expect(half.score).toBe(50);
    });

    it('leaves a task without importance and meaningfulness unrated', () => {
        const result = computePriority(
            { urgency: 5, priority: 2 },
            settings,
            NOW
        );
        expect(result.rated).toBe(false);
        expect(result.score).toBeNull();
        expect(result.band).toBe('unrated');
    });

    it('lets critical beat an override and an override beat the computation', () => {
        const base = {
            importance: 1,
            meaningfulness: 1,
            urgency_mode: 'manual',
        };
        expect(
            computePriority({ ...base, priority_override: 70 }, settings, NOW)
        ).toMatchObject({
            score: 70,
            source: 'override',
            computed_score: 15,
        });
        expect(
            computePriority(
                { ...base, priority_override: 70, is_critical: true },
                settings,
                NOW
            )
        ).toMatchObject({ score: 100, source: 'critical', band: 'critical' });
    });

    it('assigns bands from the thresholds', () => {
        const band = (i, u, m) =>
            computePriority(
                {
                    importance: i,
                    urgency: u,
                    meaningfulness: m,
                    urgency_mode: 'manual',
                },
                settings,
                NOW
            ).band;
        expect(band(5, 5, 5)).toBe('critical');
        expect(band(4, 3, 4)).toBe('high'); // 32 + 15 + 28 = 75
        expect(band(3, 1, 3)).toBe('medium'); // 24 + 5 + 21 = 50
        expect(band(1, 1, 1)).toBe('low');
    });

    it('explains the score', () => {
        const result = computePriority(
            { importance: 4, meaningfulness: 2, due_date: inDays(2) },
            settings,
            NOW
        );
        expect(result.explanation.join(' ')).toMatch(
            /Score \d+ = \(8×I4 \+ 5×U4 \+ 7×M2\)/
        );
    });
});

describe('automatic urgency', () => {
    it('follows the slack before the due date', () => {
        const u = (days, extra = {}) =>
            computeAutoUrgency(
                { due_date: inDays(days), ...extra },
                settings,
                NOW
            ).value;
        expect(u(-1)).toBe(5);
        expect(u(0.5)).toBe(5);
        expect(u(2)).toBe(4);
        expect(u(5)).toBe(3);
        expect(u(10)).toBe(2);
        expect(u(20)).toBe(1);
        expect(u(60)).toBe(0);
    });

    it('counts the estimate as days of work', () => {
        // 10 days left, 3 days of work (720 min / 240) -> slack 7 -> 3
        expect(
            computeAutoUrgency(
                { due_date: inDays(10), estimated_minutes: 720 },
                settings,
                NOW
            ).value
        ).toBe(3);
    });

    it('raises a hard deadline inside the horizon', () => {
        expect(
            computeAutoUrgency(
                { due_date: inDays(10), hard_deadline: true },
                settings,
                NOW
            ).value
        ).toBe(3);
        expect(
            computeAutoUrgency(
                { due_date: inDays(60), hard_deadline: true },
                settings,
                NOW
            ).value
        ).toBe(0);
    });

    it('takes the higher of the manual and the deadline urgency in auto mode', () => {
        const auto = computePriority(
            { importance: 3, urgency: 1, due_date: inDays(0.5) },
            settings,
            NOW
        );
        expect(auto.urgency_effective).toBe(5);
        const manual = computePriority(
            {
                importance: 3,
                urgency: 1,
                urgency_mode: 'manual',
                due_date: inDays(0.5),
            },
            settings,
            NOW
        );
        expect(manual.urgency_effective).toBe(1);
    });
});

describe('Eisenhower quadrant', () => {
    it('uses the dimensions of rated tasks', () => {
        const q = (task) => computePriority(task, settings, NOW).quadrant;
        expect(q({ importance: 4, urgency: 4, urgency_mode: 'manual' })).toBe(
            'do_now'
        );
        expect(q({ importance: 4, urgency: 1, urgency_mode: 'manual' })).toBe(
            'schedule'
        );
        expect(q({ importance: 1, urgency: 4, urgency_mode: 'manual' })).toBe(
            'delegate'
        );
        expect(q({ importance: 1, urgency: 1, urgency_mode: 'manual' })).toBe(
            'eliminate'
        );
    });

    it('keeps the legacy rules for unrated tasks', () => {
        const q = (task) => computePriority(task, settings, NOW).quadrant;
        expect(q({ priority: 2, Tags: [{ name: 'urgent' }] })).toBe('do_now');
        expect(q({ priority: 1 })).toBe('schedule');
        expect(q({ priority: 0, Tags: [{ name: 'Urgent' }] })).toBe('delegate');
        expect(q({ priority: 0 })).toBe('eliminate');
    });
});

describe('priority settings', () => {
    it('defaults to 8/5/7', () => {
        expect(effectiveSettings(null).weights).toEqual({
            importance: 8,
            urgency: 5,
            meaningfulness: 7,
        });
        expect(DEFAULT_SETTINGS.thresholds.critical).toBe(80);
    });

    it('merges a partial change over the current settings', () => {
        const next = normalizeSettings({ weights: { urgency: 10 } });
        expect(next.weights).toEqual({
            importance: 8,
            urgency: 10,
            meaningfulness: 7,
        });
        expect(next.urgency.horizons_days).toEqual([1, 3, 7, 14, 30]);
    });

    it('rejects broken settings with the reasons', () => {
        expect(() =>
            normalizeSettings({ thresholds: { critical: 30 } })
        ).toThrow(/critical >= high >= medium/);
        expect(() =>
            normalizeSettings({
                weights: { importance: 0, urgency: 0, meaningfulness: 0 },
            })
        ).toThrow(/at least one weight/);
        expect(() =>
            normalizeSettings({ urgency: { horizons_days: [3, 2, 1, 4, 5] } })
        ).toThrow(/increasing/);
        let error;
        try {
            normalizeSettings({ weights: { importance: -1 } });
        } catch (caught) {
            error = caught;
        }
        expect(error.statusCode).toBe(400);
        expect(error.details).toContain(
            'weights.importance must be a number from 0 to 100'
        );
    });

    it('falls back to the defaults for a broken stored value', () => {
        expect(
            effectiveSettings({ weights: { importance: 'x' } }).weights
                .importance
        ).toBe(8);
    });
});

describe('old low/medium/high priority from the score', () => {
    it('follows the score bands', () => {
        expect(legacyPriorityFor(100, settings)).toBe(2);
        expect(legacyPriorityFor(80, settings)).toBe(2);
        expect(legacyPriorityFor(60, settings)).toBe(2);
        expect(legacyPriorityFor(59, settings)).toBe(1);
        expect(legacyPriorityFor(40, settings)).toBe(1);
        expect(legacyPriorityFor(39, settings)).toBe(0);
        expect(legacyPriorityFor(0, settings)).toBe(0);
    });

    it('leaves unrated tasks alone', () => {
        expect(legacyPriorityFor(null, settings)).toBeNull();
        expect(legacyPriorityFor(undefined, settings)).toBeNull();
    });

    it('uses the thresholds the user set', () => {
        const custom = effectiveSettings({
            thresholds: { critical: 90, high: 70, medium: 50 },
        });
        expect(legacyPriorityFor(65, custom)).toBe(1);
        expect(legacyPriorityFor(45, custom)).toBe(0);
    });
});
