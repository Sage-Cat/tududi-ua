'use strict';

// Three-dimensional priority: Importance (I), Urgency (U) and
// Meaningfulness (M), each 0-5. The score is the weighted sum normalised to
// 0-100, so the default weights 8/5/7 give exactly 8I + 5U + 7M.
//
// Everything here is pure: callers pass the task, the user's settings and
// the current time, and get back the numbers together with the reasons.

const DIMENSION_MAX = 5;

const DEFAULT_SETTINGS = Object.freeze({
    weights: Object.freeze({ importance: 8, urgency: 5, meaningfulness: 7 }),
    // Score bands: critical >= critical, high >= high, medium >= medium.
    thresholds: Object.freeze({ critical: 80, high: 60, medium: 40 }),
    // Eisenhower axes: a task is important when I >= important_min and
    // urgent when the effective U >= urgent_min.
    eisenhower: Object.freeze({ important_min: 3, urgent_min: 3 }),
    // "High" importance and meaningfulness for analytics and the indicator.
    high_dimension_min: 4,
    urgency: Object.freeze({
        // Slack (days left minus the days the estimate needs) at or under
        // horizons_days[0] gives urgency 5, [1] gives 4 ... [4] gives 1.
        horizons_days: Object.freeze([1, 3, 7, 14, 30]),
        // Focused minutes a day available for one task, to turn
        // estimated_minutes into days of work.
        focus_minutes_per_day: 240,
        // Extra urgency for a hard deadline inside the horizon.
        hard_deadline_boost: 1,
    }),
});

const URGENCY_MODES = ['auto', 'manual'];
const BANDS = ['critical', 'high', 'medium', 'low'];

function isDimension(value) {
    return Number.isInteger(value) && value >= 0 && value <= DIMENSION_MAX;
}

function clampDimension(value) {
    return Math.max(0, Math.min(DIMENSION_MAX, Math.round(value)));
}

function asNumber(value, fallback) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
}

// Validates a settings object (or a partial patch merged over the current
// settings) and returns a complete one. Throws with a readable message.
function normalizeSettings(raw, base = DEFAULT_SETTINGS) {
    const input = raw && typeof raw === 'object' ? raw : {};
    const errors = [];

    const weights = { ...base.weights, ...(input.weights || {}) };
    for (const key of Object.keys(DEFAULT_SETTINGS.weights)) {
        weights[key] = asNumber(weights[key], NaN);
        if (!(weights[key] >= 0 && weights[key] <= 100)) {
            errors.push(`weights.${key} must be a number from 0 to 100`);
        }
    }
    for (const key of Object.keys(weights)) {
        if (!(key in DEFAULT_SETTINGS.weights)) delete weights[key];
    }
    const weightSum =
        weights.importance + weights.urgency + weights.meaningfulness;
    if (!(weightSum > 0)) errors.push('at least one weight must be above 0');

    const thresholds = { ...base.thresholds, ...(input.thresholds || {}) };
    for (const key of ['critical', 'high', 'medium']) {
        thresholds[key] = asNumber(thresholds[key], NaN);
        if (!(thresholds[key] >= 0 && thresholds[key] <= 100)) {
            errors.push(`thresholds.${key} must be from 0 to 100`);
        }
    }
    if (!(
        thresholds.critical >= thresholds.high &&
        thresholds.high >= thresholds.medium
    )) {
        errors.push('thresholds must satisfy critical >= high >= medium');
    }

    const eisenhower = { ...base.eisenhower, ...(input.eisenhower || {}) };
    for (const key of ['important_min', 'urgent_min']) {
        eisenhower[key] = asNumber(eisenhower[key], NaN);
        if (!isDimension(eisenhower[key]) || eisenhower[key] < 1) {
            errors.push(`eisenhower.${key} must be an integer from 1 to 5`);
        }
    }

    const highDimensionMin = asNumber(
        input.high_dimension_min ?? base.high_dimension_min,
        NaN
    );
    if (!isDimension(highDimensionMin) || highDimensionMin < 1) {
        errors.push('high_dimension_min must be an integer from 1 to 5');
    }

    const urgencyInput = input.urgency || {};
    const urgency = { ...base.urgency, ...urgencyInput };
    urgency.horizons_days = Array.isArray(urgency.horizons_days)
        ? urgency.horizons_days.map((d) => asNumber(d, NaN))
        : [];
    if (
        urgency.horizons_days.length !== DIMENSION_MAX ||
        urgency.horizons_days.some((d) => !(d > 0 && d <= 3650)) ||
        urgency.horizons_days.some((d, i, all) => i > 0 && !(d > all[i - 1]))
    ) {
        errors.push(
            'urgency.horizons_days must be 5 increasing day counts above 0'
        );
    }
    urgency.focus_minutes_per_day = asNumber(
        urgency.focus_minutes_per_day,
        NaN
    );
    if (!(
        urgency.focus_minutes_per_day >= 15 &&
        urgency.focus_minutes_per_day <= 1440
    )) {
        errors.push('urgency.focus_minutes_per_day must be from 15 to 1440');
    }
    urgency.hard_deadline_boost = asNumber(urgency.hard_deadline_boost, NaN);
    if (!isDimension(urgency.hard_deadline_boost)) {
        errors.push('urgency.hard_deadline_boost must be an integer 0-5');
    }

    if (errors.length) {
        const error = new Error(
            `Invalid priority settings: ${errors.join('; ')}`
        );
        error.statusCode = 400;
        error.details = errors;
        throw error;
    }

    return {
        weights,
        thresholds,
        eisenhower,
        high_dimension_min: highDimensionMin,
        urgency: {
            horizons_days: urgency.horizons_days,
            focus_minutes_per_day: urgency.focus_minutes_per_day,
            hard_deadline_boost: urgency.hard_deadline_boost,
        },
    };
}

// Settings stored on the user, falling back to the defaults for anything
// missing or broken (a bad stored value never blocks reading tasks).
function effectiveSettings(stored) {
    if (!stored) return normalizeSettings({});
    try {
        return normalizeSettings(stored);
    } catch {
        return normalizeSettings({});
    }
}

const toTime = (value) => {
    if (!value) return null;
    const t = value instanceof Date ? value.getTime() : Date.parse(value);
    return Number.isFinite(t) ? t : null;
};

// Urgency derived from the due date and the estimate. Returns
// { value, reason } or { value: null } for a task without a due date.
function computeAutoUrgency(task, settings, now = new Date()) {
    const due = toTime(task.due_date);
    if (due === null) return { value: null, reason: 'no due date' };

    const { horizons_days, focus_minutes_per_day, hard_deadline_boost } =
        settings.urgency;
    const daysLeft = (due - toTime(now)) / 86400000;
    const neededDays = task.estimated_minutes
        ? task.estimated_minutes / focus_minutes_per_day
        : 0;
    const slack = daysLeft - neededDays;

    let value;
    let reason;
    if (daysLeft <= 0) {
        value = DIMENSION_MAX;
        reason = 'overdue';
    } else {
        const index = horizons_days.findIndex((h) => slack <= h);
        value = index === -1 ? 0 : DIMENSION_MAX - index;
        const left = `${daysLeft.toFixed(1)} day(s) left`;
        reason = neededDays
            ? `${left}, ${neededDays.toFixed(1)} day(s) of estimated work, slack ${slack.toFixed(1)}`
            : left;
    }

    if (task.hard_deadline && value > 0 && hard_deadline_boost > 0) {
        const boosted = clampDimension(value + hard_deadline_boost);
        if (boosted !== value) {
            reason += `; hard deadline +${boosted - value}`;
            value = boosted;
        }
    }

    return { value, reason };
}

function bandFor(score, settings) {
    if (score === null || score === undefined) return 'unrated';
    const { critical, high, medium } = settings.thresholds;
    if (score >= critical) return 'critical';
    if (score >= high) return 'high';
    if (score >= medium) return 'medium';
    return 'low';
}

// The old low/medium/high priority (0/1/2) that matches a score, so the
// lists, sorts and clients that still read it agree with the rating. An
// unrated task (no score) keeps whatever it had.
const LEGACY_PRIORITY = { critical: 2, high: 2, medium: 1, low: 0 };

function legacyPriorityFor(score, settings) {
    const band = bandFor(score, settings);
    return band === 'unrated' ? null : LEGACY_PRIORITY[band];
}

const hasUrgentTag = (task) =>
    (task.Tags || task.tags || []).some(
        (tag) => String(tag.name || '').toLowerCase() === 'urgent'
    );

// The quadrant keeps the original matrix rules for tasks that have no
// rating yet: important means priority >= medium, urgent means the
// "urgent" tag.
function eisenhowerQuadrant(task, urgencyEffective, settings) {
    const important =
        task.importance !== null && task.importance !== undefined
            ? task.importance >= settings.eisenhower.important_min
            : (task.priority || 0) >= 1;
    const urgent =
        hasUrgentTag(task) ||
        (urgencyEffective !== null &&
            urgencyEffective >= settings.eisenhower.urgent_min);
    if (important && urgent) return 'do_now';
    if (important) return 'schedule';
    if (urgent) return 'delegate';
    return 'eliminate';
}

// Full priority picture for one task.
function computePriority(task, settings, now = new Date()) {
    const s = settings || effectiveSettings(null);
    const explanation = [];
    const importance = isDimension(task.importance) ? task.importance : null;
    const meaningfulness = isDimension(task.meaningfulness)
        ? task.meaningfulness
        : null;
    const urgencyManual = isDimension(task.urgency) ? task.urgency : null;
    const mode = URGENCY_MODES.includes(task.urgency_mode)
        ? task.urgency_mode
        : 'auto';

    const auto = computeAutoUrgency(task, s, now);
    let urgencyEffective;
    if (mode === 'manual') {
        urgencyEffective = urgencyManual;
        explanation.push(
            urgencyManual === null
                ? 'Urgency is manual but not set (counted as 0).'
                : `Urgency ${urgencyManual} set manually (deadline ignored).`
        );
    } else if (auto.value === null && urgencyManual === null) {
        urgencyEffective = null;
        explanation.push(
            'No urgency: no due date and none set (counted as 0).'
        );
    } else {
        urgencyEffective = Math.max(auto.value ?? 0, urgencyManual ?? 0);
        const parts = [];
        if (auto.value !== null)
            parts.push(`deadline gives ${auto.value} (${auto.reason})`);
        if (urgencyManual !== null) parts.push(`set to ${urgencyManual}`);
        explanation.push(
            `Urgency ${urgencyEffective}: ${parts.join(', ')}; the higher counts.`
        );
    }

    const rated = importance !== null || meaningfulness !== null;
    const { weights } = s;
    const weightSum =
        weights.importance + weights.urgency + weights.meaningfulness;
    let computedScore = null;
    if (rated) {
        const raw =
            weights.importance * (importance ?? 0) +
            weights.urgency * (urgencyEffective ?? 0) +
            weights.meaningfulness * (meaningfulness ?? 0);
        computedScore = Math.round((100 * raw) / (DIMENSION_MAX * weightSum));
        const missing = [];
        if (importance === null) missing.push('importance');
        if (meaningfulness === null) missing.push('meaningfulness');
        explanation.push(
            `Score ${computedScore} = (${weights.importance}×I${importance ?? 0} + ${weights.urgency}×U${urgencyEffective ?? 0} + ${weights.meaningfulness}×M${meaningfulness ?? 0}) normalised to 0-100` +
                (missing.length
                    ? `; ${missing.join(' and ')} not rated (0).`
                    : '.')
        );
    } else {
        explanation.push(
            'Not rated: set importance and meaningfulness to get a score.'
        );
    }

    let score = computedScore;
    let source = rated ? 'computed' : 'unrated';
    const override = Number.isInteger(task.priority_override)
        ? task.priority_override
        : null;
    if (task.is_critical) {
        score = 100;
        source = 'critical';
        explanation.push('Marked critical: score fixed at 100.');
    } else if (override !== null) {
        score = override;
        source = 'override';
        explanation.push(
            `Manual override: score ${override}` +
                (computedScore !== null ? ` instead of ${computedScore}.` : '.')
        );
    }
    if (task.hard_deadline) {
        explanation.push(
            'Hard deadline: the due date cannot be changed by AI.'
        );
    }
    if (task.priority_locked) {
        explanation.push('Priority locked: AI cannot change it.');
    }

    const band = bandFor(score, s);
    const high = s.high_dimension_min;
    return {
        importance,
        urgency: urgencyManual,
        urgency_auto: auto.value,
        urgency_effective: urgencyEffective,
        urgency_mode: mode,
        meaningfulness,
        score,
        computed_score: computedScore,
        band,
        source,
        rated,
        high_importance: importance !== null && importance >= high,
        high_meaningfulness: meaningfulness !== null && meaningfulness >= high,
        quadrant: eisenhowerQuadrant(task, urgencyEffective, s),
        explanation,
    };
}

module.exports = {
    DIMENSION_MAX,
    DEFAULT_SETTINGS,
    URGENCY_MODES,
    BANDS,
    isDimension,
    normalizeSettings,
    effectiveSettings,
    computeAutoUrgency,
    computePriority,
    bandFor,
    legacyPriorityFor,
    eisenhowerQuadrant,
};
