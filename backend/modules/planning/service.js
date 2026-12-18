'use strict';

const moment = require('moment-timezone');
const { InboxItem } = require('../../models');
const {
    buildSnapshot,
    presentTask,
    compareByPriority,
    isOpen,
    STATUS_NAMES,
} = require('./snapshot');
const duplicates = require('./duplicates');
const { getBlockedCountMap } = require('../tasks/relations/service');
const { Task } = require('../../models');

// Read-only planning and review data for the person and for AI assistants.
// Nothing here writes: every proposal is left for the user (or an AI client
// acting on the user's word) to apply.

const ACTIONABLE = new Set([
    Task.STATUS.NOT_STARTED,
    Task.STATUS.IN_PROGRESS,
    Task.STATUS.PLANNED,
]);
const NEGLECT_DAYS = 21;
const STALE_DAYS = 60;

const toMs = (d) => (d ? new Date(d).getTime() : null);
const daysBetween = (from, to) =>
    Math.floor((toMs(to) - toMs(from)) / 86400000);

function dayBounds(snapshot, date) {
    const day = date
        ? moment.tz(date, 'YYYY-MM-DD', snapshot.timezone)
        : moment.tz(snapshot.now, snapshot.timezone);
    return {
        date: day.format('YYYY-MM-DD'),
        start: day.clone().startOf('day').toDate(),
        end: day.clone().endOf('day').toDate(),
    };
}

const isOverdue = (task, now) =>
    isOpen(task) && task.due_date && toMs(task.due_date) < toMs(now);

const isDeferred = (task, now) =>
    task.defer_until && toMs(task.defer_until) > toMs(now);

async function blockedIds(tasks) {
    const map = await getBlockedCountMap(tasks.map((t) => t.id));
    return new Set(
        Object.keys(map)
            .filter((id) => map[id] > 0)
            .map(Number)
    );
}

function countBy(items, key) {
    const out = {};
    for (const item of items) {
        const k = key(item);
        out[k] = (out[k] || 0) + 1;
    }
    return out;
}

// Areas and projects with open work but no completion or edit for `days`.
// Empty ones are only counted: an empty area is not a reason to add work.
function neglected(snapshot, days = NEGLECT_DAYS) {
    const since = toMs(snapshot.now) - days * 86400000;
    const activity = (tasks) =>
        tasks.reduce(
            (latest, t) =>
                Math.max(
                    latest,
                    toMs(t.completed_at) || 0,
                    toMs(t.updated_at) || 0
                ),
            0
        );

    const areas = snapshot.areas.map((area) => {
        const tasks = snapshot.tasks.filter(
            (t) => t.effective_area_id === area.id
        );
        const open = tasks.filter(isOpen);
        const last = activity(tasks);
        return {
            uid: area.uid,
            name: area.name,
            open_tasks: open.length,
            last_activity: last ? new Date(last).toISOString() : null,
            neglected: open.length > 0 && last < since,
        };
    });

    const projects = snapshot.projects
        .filter((p) => !['done', 'cancelled'].includes(p.status))
        .map((project) => {
            const tasks = snapshot.tasks.filter(
                (t) => t.project_id === project.id
            );
            const open = tasks.filter(isOpen);
            const last = Math.max(
                activity(tasks),
                toMs(project.updated_at) || 0
            );
            const area = snapshot.areasById.get(project.area_id);
            return {
                uid: project.uid,
                name: project.name,
                area: area ? area.name : null,
                status: project.status,
                open_tasks: open.length,
                last_activity: last ? new Date(last).toISOString() : null,
                neglected: open.length > 0 && last < since,
            };
        });

    const pick = (items) =>
        items
            .filter((i) => i.neglected)
            .map(({ neglected: _n, ...rest }) => rest);
    return {
        days,
        areas: pick(areas),
        projects: pick(projects),
        without_open_tasks: {
            areas: areas.filter((a) => a.open_tasks === 0).length,
            projects: projects.filter((p) => p.open_tasks === 0).length,
        },
    };
}

// Overdue, blocked, waiting, neglected, close hard deadlines, critical.
async function attention(user, options = {}) {
    const snapshot = await buildSnapshot(user, options);
    const open = snapshot.tasks.filter(isOpen);
    const blocked = await blockedIds(open);
    const present = (t) => presentTask(t, snapshot);
    const soon = toMs(snapshot.now) + 14 * 86400000;

    return {
        generated_at: snapshot.now.toISOString(),
        overdue: open
            .filter((t) => isOverdue(t, snapshot.now))
            .sort(compareByPriority)
            .map((t) => ({
                ...present(t),
                days_overdue: daysBetween(t.due_date, snapshot.now),
            })),
        blocked: open
            .filter((t) => blocked.has(t.id))
            .sort(compareByPriority)
            .map(present),
        waiting: open
            .filter((t) => t.status === Task.STATUS.WAITING)
            .sort((a, b) => toMs(a.updated_at) - toMs(b.updated_at))
            .map((t) => ({
                ...present(t),
                days_waiting: daysBetween(t.updated_at, snapshot.now),
            })),
        hard_deadlines_next_14_days: open
            .filter(
                (t) =>
                    t.hard_deadline &&
                    t.due_date &&
                    toMs(t.due_date) <= soon &&
                    toMs(t.due_date) >= toMs(snapshot.now)
            )
            .sort((a, b) => toMs(a.due_date) - toMs(b.due_date))
            .map(present),
        critical: open.filter((t) => t.is_critical).map(present),
        neglected: neglected(snapshot, options.neglectDays),
    };
}

// The three most important things to do now, with reasons.
async function dailyBrief(user, { limit = 3, ...options } = {}) {
    const snapshot = await buildSnapshot(user, options);
    const open = snapshot.tasks.filter(isOpen);
    const blocked = await blockedIds(open);
    const candidates = open
        .filter(
            (t) =>
                ACTIONABLE.has(t.status) &&
                !t.parent_task_id &&
                !isDeferred(t, snapshot.now) &&
                !blocked.has(t.id)
        )
        .sort(compareByPriority);
    const top = candidates.slice(0, Math.min(Math.max(limit, 1), 10));
    const { end } = dayBounds(snapshot);
    const unrated = open.filter((t) => !t.prio.rated).length;

    const notes = [];
    if (unrated)
        notes.push(
            `${unrated} open task(s) have no importance/meaningfulness rating; ranking falls back to the legacy priority for them.`
        );
    const hardToday = open.filter(
        (t) => t.hard_deadline && t.due_date && toMs(t.due_date) <= toMs(end)
    );
    if (hardToday.length)
        notes.push(
            `${hardToday.length} hard deadline(s) due by the end of today.`
        );

    return {
        date: dayBounds(snapshot).date,
        top: top.map((t) => presentTask(t, snapshot, { explain: true })),
        also_consider: candidates
            .slice(top.length, top.length + 5)
            .map((t) => presentTask(t, snapshot)),
        counts: {
            open: open.length,
            actionable: candidates.length,
            overdue: open.filter((t) => isOverdue(t, snapshot.now)).length,
            due_today: open.filter(
                (t) => t.due_date && toMs(t.due_date) <= toMs(end)
            ).length,
            blocked: blocked.size,
            waiting: open.filter((t) => t.status === Task.STATUS.WAITING)
                .length,
            unrated,
        },
        notes,
    };
}

// What got done on a day and what is left, with neutral suggestions.
async function dailyReview(user, { date, ...options } = {}) {
    const snapshot = await buildSnapshot(user, options);
    const day = dayBounds(snapshot, date);
    const inDay = (d) =>
        d && toMs(d) >= toMs(day.start) && toMs(d) <= toMs(day.end);

    let planned = [];
    try {
        const dailyPlanService = require('../daily-plan/service');
        const plan = await dailyPlanService.getPlan(user, day.date);
        planned = (plan.plan?.items || [])
            .filter((i) => !i.occurrence_done)
            .map((i) => i.task_uid);
    } catch {
        planned = [];
    }
    const plannedSet = new Set(planned);

    const completed = snapshot.tasks.filter(
        (t) => t.status === Task.STATUS.DONE && inDay(t.completed_at)
    );
    const created = snapshot.tasks.filter((t) => inDay(t.created_at));
    const unfinished = snapshot.tasks
        .filter(
            (t) =>
                isOpen(t) &&
                !t.parent_task_id &&
                ((t.due_date && toMs(t.due_date) <= toMs(day.end)) ||
                    t.status === Task.STATUS.IN_PROGRESS ||
                    plannedSet.has(t.uid))
        )
        .sort(compareByPriority);

    const focusMinutes = snapshot.settings.urgency.focus_minutes_per_day;
    const suggestions = unfinished.map((t) => {
        const hints = [];
        if (t.hard_deadline)
            hints.push(
                'hard deadline: keep the date; reduce scope or get help instead of moving it'
            );
        else if (
            isOverdue(t, snapshot.now) &&
            daysBetween(t.due_date, snapshot.now) > 7
        )
            hints.push(
                'overdue for over a week: ask whether it still matters, then re-plan or cancel'
            );
        else if (t.due_date)
            hints.push('carry over: pick a new realistic date with the user');
        if (t.estimated_minutes && t.estimated_minutes > focusMinutes)
            hints.push('estimate exceeds a day of focus: split into subtasks');
        if (!t.prio.rated)
            hints.push('unrated: ask for importance and meaningfulness');
        if (t.status === Task.STATUS.WAITING)
            hints.push('waiting: follow up with whoever it depends on');
        return {
            ...presentTask(t, snapshot),
            planned_today: plannedSet.has(t.uid),
            hints,
        };
    });

    return {
        date: day.date,
        completed: completed.map((t) => presentTask(t, snapshot)),
        created: created.length,
        completed_value: summarizeValue(completed, snapshot),
        unfinished: suggestions,
    };
}

// Completion counted by more than its number: how much of it was important
// or meaningful, and the score it carried.
function summarizeValue(tasks, snapshot) {
    const high = snapshot.settings.high_dimension_min;
    return {
        count: tasks.length,
        high_importance: tasks.filter((t) => (t.importance ?? -1) >= high)
            .length,
        high_meaningfulness: tasks.filter(
            (t) => (t.meaningfulness ?? -1) >= high
        ).length,
        score_sum: tasks.reduce((sum, t) => sum + (t.prio.score || 0), 0),
        estimated_minutes: tasks.reduce(
            (sum, t) => sum + (t.estimated_minutes || 0),
            0
        ),
        unrated: tasks.filter((t) => !t.prio.rated).length,
    };
}

function goalProgress(snapshot, since = null) {
    return snapshot.goals.map((goal) => {
        const tasks = snapshot.tasks.filter(
            (t) => t.effective_goal_id === goal.id
        );
        const projects = snapshot.projects.filter((p) => p.goal_id === goal.id);
        const done = tasks.filter((t) => t.status === Task.STATUS.DONE);
        const area = snapshot.areasById.get(goal.area_id);
        return {
            uid: goal.uid,
            title: goal.title,
            status: goal.status,
            horizon: goal.horizon,
            target_date: goal.target_date,
            area: area ? area.name : null,
            projects: projects.length,
            projects_done: projects.filter((p) => p.status === 'done').length,
            tasks: tasks.length,
            tasks_done: done.length,
            percent_done: tasks.length
                ? Math.round((100 * done.length) / tasks.length)
                : null,
            done_in_period: since
                ? done.filter((t) => toMs(t.completed_at) >= since).length
                : undefined,
            last_activity:
                tasks.reduce(
                    (m, t) => Math.max(m, toMs(t.updated_at) || 0),
                    0
                ) || null,
        };
    });
}

async function weeklyReview(user, { days = 7, ...options } = {}) {
    const snapshot = await buildSnapshot(user, options);
    const since = toMs(snapshot.now) - days * 86400000;
    const open = snapshot.tasks.filter(isOpen);
    const completed = snapshot.tasks.filter(
        (t) => t.status === Task.STATUS.DONE && toMs(t.completed_at) >= since
    );
    const created = snapshot.tasks.filter((t) => toMs(t.created_at) >= since);
    const inboxCount = await InboxItem.count({
        where: { user_id: user.id, status: 'added' },
    });
    const nextWeek = toMs(snapshot.now) + 7 * 86400000;

    const areaName = (id) => snapshot.areasById.get(id)?.name || 'No area';
    return {
        period: {
            days,
            from: new Date(since).toISOString(),
            to: snapshot.now.toISOString(),
        },
        completed: summarizeValue(completed, snapshot),
        created: created.length,
        backlog_change: created.length - completed.length,
        completed_by_area: countBy(completed, (t) =>
            areaName(t.effective_area_id)
        ),
        open_by_area: countBy(open, (t) => areaName(t.effective_area_id)),
        top_completed: completed
            .sort(compareByPriority)
            .slice(0, 10)
            .map((t) => presentTask(t, snapshot)),
        overdue: open.filter((t) => isOverdue(t, snapshot.now)).length,
        inbox_unprocessed: inboxCount,
        waiting: open.filter((t) => t.status === Task.STATUS.WAITING).length,
        unrated_open: open.filter((t) => !t.prio.rated).length,
        neglected: neglected(snapshot, options.neglectDays),
        due_next_7_days: open
            .filter(
                (t) =>
                    t.due_date &&
                    toMs(t.due_date) >= toMs(snapshot.now) &&
                    toMs(t.due_date) <= nextWeek
            )
            .sort((a, b) => toMs(a.due_date) - toMs(b.due_date))
            .map((t) => presentTask(t, snapshot)),
        goals: goalProgress(snapshot, since),
    };
}

// Candidates for clean-up; nothing is changed or judged final.
async function backlogReview(user, { threshold = 0.6, ...options } = {}) {
    const snapshot = await buildSnapshot(user, options);
    const open = snapshot.tasks.filter(
        (t) => isOpen(t) && !t.recurring_parent_id
    );
    const now = toMs(snapshot.now);
    const present = (t) => presentTask(t, snapshot);

    const poorlyDefined = open
        .map((t) => {
            const issues = [];
            const wordCount = String(t.name || '')
                .trim()
                .split(/\s+/)
                .filter(Boolean).length;
            if (wordCount < 2) issues.push('name is a single word');
            if (!t.project_id && !t.effective_area_id)
                issues.push('no project or area');
            if (!t.prio.rated)
                issues.push('no importance/meaningfulness rating');
            if (/\?\s*$/.test(t.name || ''))
                issues.push('phrased as a question, not an action');
            return { task: t, issues };
        })
        .filter((x) => x.issues.length >= 2)
        .map((x) => ({ ...present(x.task), issues: x.issues }));

    return {
        open_tasks: open.length,
        duplicates: duplicates.findPairs(open, { threshold }).map((p) => ({
            similarity: Math.round(p.similarity * 100) / 100,
            a: present(p.a),
            b: present(p.b),
        })),
        stale: open
            .filter(
                (t) =>
                    !t.due_date &&
                    now - toMs(t.updated_at) > STALE_DAYS * 86400000
            )
            .map((t) => ({
                ...present(t),
                days_untouched: daysBetween(t.updated_at, snapshot.now),
            })),
        long_overdue: open
            .filter((t) => t.due_date && now - toMs(t.due_date) > 30 * 86400000)
            .map((t) => ({
                ...present(t),
                days_overdue: daysBetween(t.due_date, snapshot.now),
            })),
        poorly_defined: poorlyDefined,
        unrated: open.filter((t) => !t.prio.rated).length,
    };
}

// Does current work serve long-term goals?
async function strategicReview(user, { days = 30, ...options } = {}) {
    const snapshot = await buildSnapshot(user, options);
    const since = toMs(snapshot.now) - days * 86400000;
    const high = snapshot.settings.high_dimension_min;
    const completed = snapshot.tasks.filter(
        (t) => t.status === Task.STATUS.DONE && toMs(t.completed_at) >= since
    );
    const open = snapshot.tasks.filter(isOpen);
    const strategic = (t) =>
        !!t.effective_goal_id || (t.meaningfulness ?? -1) >= high;
    const minutes = (tasks) =>
        tasks.reduce((s, t) => s + (t.estimated_minutes || 0), 0);

    const completedStrategic = completed.filter(strategic);
    const goals = goalProgress(snapshot, since);
    return {
        period: {
            days,
            from: new Date(since).toISOString(),
            to: snapshot.now.toISOString(),
        },
        completed: completed.length,
        completed_strategic: completedStrategic.length,
        strategic_share: completed.length
            ? Math.round((100 * completedStrategic.length) / completed.length)
            : null,
        estimated_minutes: {
            strategic: minutes(completedStrategic),
            other: minutes(completed) - minutes(completedStrategic),
        },
        goals,
        active_goals_without_progress: goals.filter(
            (g) => g.status === 'active' && !g.done_in_period
        ),
        open_high_meaningfulness_without_goal: open
            .filter(
                (t) => (t.meaningfulness ?? -1) >= high && !t.effective_goal_id
            )
            .sort(compareByPriority)
            .slice(0, 20)
            .map((t) => presentTask(t, snapshot)),
        low_value_completed: completed
            .filter((t) => !strategic(t) && (t.importance ?? 0) <= 1)
            .slice(0, 20)
            .map((t) => presentTask(t, snapshot)),
    };
}

async function findDuplicates(
    user,
    { name, threshold, limit, ...options } = {}
) {
    const snapshot = await buildSnapshot(user, options);
    const open = snapshot.tasks.filter(isOpen);
    if (name) {
        return {
            name,
            matches: duplicates
                .matchName(name, open, {
                    threshold: threshold ?? 0.55,
                    limit: limit ?? 10,
                })
                .map((m) => ({
                    similarity: Math.round(m.similarity * 100) / 100,
                    ...presentTask(m.task, snapshot),
                })),
        };
    }
    return {
        pairs: duplicates
            .findPairs(open, {
                threshold: threshold ?? 0.6,
                limit: limit ?? 50,
            })
            .map((p) => ({
                similarity: Math.round(p.similarity * 100) / 100,
                a: presentTask(p.a, snapshot),
                b: presentTask(p.b, snapshot),
            })),
    };
}

// What an assistant needs to know before it starts: the structure, the
// rules, today's date and the size of things.
async function planningContext(user, options = {}) {
    const snapshot = await buildSnapshot(user, options);
    const open = snapshot.tasks.filter(isOpen);
    const inboxCount = await InboxItem.count({
        where: { user_id: user.id, status: 'added' },
    });
    const openByProject = countBy(open, (t) => t.project_id || 0);
    return {
        now: snapshot.now.toISOString(),
        today: dayBounds(snapshot).date,
        timezone: snapshot.timezone,
        areas: snapshot.areas.map((a) => ({
            uid: a.uid,
            name: a.name,
            description: a.description || null,
            projects: snapshot.projects
                .filter((p) => p.area_id === a.id)
                .map((p) => ({
                    uid: p.uid,
                    name: p.name,
                    status: p.status,
                    open_tasks: openByProject[p.id] || 0,
                })),
        })),
        projects_without_area: snapshot.projects
            .filter((p) => !p.area_id)
            .map((p) => ({ uid: p.uid, name: p.name, status: p.status })),
        goals: snapshot.goals.map((g) => ({
            uid: g.uid,
            title: g.title,
            status: g.status,
            horizon: g.horizon,
            target_date: g.target_date,
            area: snapshot.areasById.get(g.area_id)?.name || null,
        })),
        priority_settings: snapshot.settings,
        counts: {
            open: open.length,
            overdue: open.filter((t) => isOverdue(t, snapshot.now)).length,
            waiting: open.filter((t) => t.status === Task.STATUS.WAITING)
                .length,
            unrated: open.filter((t) => !t.prio.rated).length,
            inbox_unprocessed: inboxCount,
        },
        statuses: Object.values(STATUS_NAMES),
        ai_rules: [
            'Never delete anything; cancel or archive only when the user asks.',
            'Never invent tasks, deadlines or commitments; capture only what the user said.',
            'Do not change the due date or schedule of a task with hard_deadline; set hard_deadline only when the user says so, with user_confirmed=true.',
            'Do not change priority fields of a task with priority_locked.',
            'Priority values with priority_source "user" change only with user_confirmed=true after the user agreed.',
            'Check find_duplicate_tasks before creating a task.',
        ],
    };
}

module.exports = {
    attention,
    dailyBrief,
    dailyReview,
    weeklyReview,
    backlogReview,
    strategicReview,
    findDuplicates,
    planningContext,
    neglected,
    goalProgress,
    summarizeValue,
    isOverdue,
    isDeferred,
};
