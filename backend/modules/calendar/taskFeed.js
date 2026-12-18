'use strict';

// The Tududi task feed: an ICS address a calendar app can subscribe to, to
// see planned tasks and due dates next to its other events. The address
// holds a secret token (only its hash is stored) and is meant for devices on
// the same private network as the server; nothing here publishes it.
//
// Events written:
//   planned slot  tududi-task-<task uid>-plan-<YYYYMMDD>@tududi   timed
//   due date      tududi-task-<task uid>@tududi                   all day
//   start date    tududi-task-<task uid>-start@tududi             optional
// Events imported from calendar feeds are never written, so a calendar that
// also subscribes to those feeds cannot loop them back.

const crypto = require('crypto');
const moment = require('moment-timezone');
const { Op } = require('sequelize');
const {
    CalendarTaskFeed,
    DailyPlan,
    DailyPlanItem,
    Project,
    Task,
    User,
} = require('../../models');
const permissionsService = require('../../services/permissionsService');
const { renderCalendar } = require('./icsRender');
const { getSafeTimezone } = require('../../utils/timezone-utils');
const { ValidationError, NotFoundError } = require('../../shared/errors');

const { getConfig } = require('../../config/config');

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const PAST_DAYS = 14;
const FUTURE_DAYS = 120;
const TOUCH_EVERY_MS = 10 * 60 * 1000;
const CLOSED = [Task.STATUS.DONE, Task.STATUS.ARCHIVED, Task.STATUS.CANCELLED];

const WORDS = {
    en: {
        due: 'Due',
        deadline: 'Deadline',
        start: 'Start',
        name: 'Tududi tasks',
    },
    ua: {
        due: 'Термін',
        deadline: 'Дедлайн',
        start: 'Початок',
        name: 'Задачі Tududi',
    },
};

const taskLink = (uid) =>
    `${String(getConfig().frontendUrl).replace(/\/+$/, '')}/task/${uid}`;

const hashToken = (token) =>
    crypto.createHash('sha256').update(token).digest('hex');

function describeFeed(row) {
    if (!row) {
        return {
            enabled: false,
            token_hint: null,
            include_start_dates: false,
            include_details: false,
            created_at: null,
            last_used_at: null,
            path_template: '/ics/tasks/<token>.ics',
        };
    }
    return {
        enabled: true,
        token_hint: row.token_hint,
        include_start_dates: row.include_start_dates,
        include_details: row.include_details,
        created_at: row.created_at,
        last_used_at: row.last_used_at,
        path_template: '/ics/tasks/<token>.ics',
    };
}

async function getSettings(userId) {
    return describeFeed(
        await CalendarTaskFeed.findOne({ where: { user_id: userId } })
    );
}

// Creates the address, or replaces it (the old one stops working at once).
// The token is returned here and nowhere else.
async function rotate(userId) {
    const token = crypto.randomBytes(32).toString('base64url');
    const values = {
        token_hash: hashToken(token),
        token_hint: token.slice(-4),
        last_used_at: null,
    };
    const existing = await CalendarTaskFeed.findOne({
        where: { user_id: userId },
    });
    const row = existing
        ? await existing.update(values)
        : await CalendarTaskFeed.create({ user_id: userId, ...values });
    return {
        ...describeFeed(row),
        token,
        path: `/ics/tasks/${token}.ics`,
    };
}

async function revoke(userId) {
    await CalendarTaskFeed.destroy({ where: { user_id: userId } });
}

async function updateSettings(userId, body = {}) {
    const row = await CalendarTaskFeed.findOne({ where: { user_id: userId } });
    if (!row) throw new NotFoundError('The task feed is not set up yet');
    const changes = {};
    for (const key of ['include_start_dates', 'include_details']) {
        if (body[key] === undefined) continue;
        if (typeof body[key] !== 'boolean') {
            throw new ValidationError(`${key} must be true or false`);
        }
        changes[key] = body[key];
    }
    if (Object.keys(changes).length === 0) {
        throw new ValidationError(
            'Send include_start_dates or include_details'
        );
    }
    await row.update(changes);
    return describeFeed(row);
}

async function findByToken(token) {
    if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) return null;
    return CalendarTaskFeed.findOne({
        where: { token_hash: hashToken(token) },
    });
}

function wordsFor(user) {
    return WORDS[user.language] || WORDS.en;
}

async function loadPlanned(user, timezone, from, to, details) {
    const plans = await DailyPlan.findAll({
        where: {
            user_id: user.id,
            plan_date: {
                [Op.between]: [
                    from.format('YYYY-MM-DD'),
                    to.format('YYYY-MM-DD'),
                ],
            },
        },
        include: [{ model: DailyPlanItem, as: 'Items' }],
    });
    const ids = [
        ...new Set(
            plans.flatMap((p) =>
                p.Items.filter((i) => i.start_minute !== null).map(
                    (i) => i.task_id
                )
            )
        ),
    ];
    if (ids.length === 0) return [];
    const visibleWhere = await permissionsService.ownershipOrPermissionWhere(
        'task',
        user.id
    );
    const tasks = await Task.findAll({
        where: {
            [Op.and]: [
                visibleWhere,
                { id: { [Op.in]: ids }, status: { [Op.notIn]: CLOSED } },
            ],
        },
        attributes: ['id', 'uid', 'name', 'updated_at'],
        include: details ? [{ model: Project, attributes: ['name'] }] : [],
    });
    const byId = new Map(tasks.map((t) => [t.id, t]));
    const events = [];
    for (const plan of plans) {
        for (const item of plan.Items) {
            const task = byId.get(item.task_id);
            if (!task || item.start_minute === null) continue;
            // Minutes after midnight, not elapsed time: on a clock-change day
            // 10:00 must stay 10:00.
            const wall = moment.tz(
                `${plan.plan_date} 00:00`,
                'YYYY-MM-DD HH:mm',
                timezone
            );
            wall.hours(Math.floor(item.start_minute / 60)).minutes(
                item.start_minute % 60
            );
            const end = wall.clone().add(item.duration_minutes, 'minutes');
            events.push({
                uid: `tududi-task-${task.uid}-plan-${plan.plan_date.replace(/-/g, '')}@tududi`,
                summary: task.name,
                url: taskLink(task.uid),
                description: details ? task.Project?.name : undefined,
                start: wall,
                end,
                stamp: plan.updated_at || task.updated_at,
                modified: plan.updated_at || task.updated_at,
                categories: ['Tududi'],
                sortKey: wall.valueOf(),
            });
        }
    }
    return events;
}

async function loadDated(
    user,
    timezone,
    from,
    to,
    includeStarts,
    words,
    details
) {
    const first = from.clone().startOf('day').toDate();
    const last = to.clone().endOf('day').toDate();
    const or = [{ due_date: { [Op.between]: [first, last] } }];
    if (includeStarts) or.push({ start_date: { [Op.between]: [first, last] } });
    const tasks = await Task.findAll({
        where: {
            user_id: user.id,
            status: { [Op.notIn]: CLOSED },
            [Op.or]: or,
        },
        attributes: [
            'uid',
            'name',
            'due_date',
            'due_has_time',
            'hard_deadline',
            'start_date',
            'start_has_time',
            'estimated_minutes',
            'updated_at',
        ],
        include: details ? [{ model: Project, attributes: ['name'] }] : [],
    });

    const events = [];
    const fromDay = from.format('YYYY-MM-DD');
    const toDay = to.format('YYYY-MM-DD');
    for (const task of tasks) {
        if (task.due_date) {
            const due = moment.tz(task.due_date, timezone);
            const date = due.format('YYYY-MM-DD');
            if (date >= fromDay && date <= toDay) {
                const hard = task.hard_deadline === true;
                events.push({
                    uid: `tududi-task-${task.uid}@tududi`,
                    summary: `${hard ? words.deadline : words.due}${
                        task.due_has_time ? ` ${due.format('HH:mm')}` : ''
                    }: ${task.name}`,
                    url: taskLink(task.uid),
                    description: details ? task.Project?.name : undefined,
                    allDay: true,
                    date,
                    transparent: true,
                    categories: hard ? ['Tududi', 'Deadline'] : ['Tududi'],
                    priority: hard ? 1 : undefined,
                    extra: hard ? ['X-TUDUDI-HARD-DEADLINE:TRUE'] : [],
                    stamp: task.updated_at,
                    modified: task.updated_at,
                    sortKey: moment.tz(date, timezone).valueOf(),
                });
            }
        }
        if (includeStarts && task.start_date) {
            const start = moment.tz(task.start_date, timezone);
            const date = start.format('YYYY-MM-DD');
            if (date >= fromDay && date <= toDay) {
                events.push({
                    uid: `tududi-task-${task.uid}-start@tududi`,
                    summary: `${words.start}: ${task.name}`,
                    url: taskLink(task.uid),
                    allDay: true,
                    date,
                    transparent: true,
                    categories: ['Tududi'],
                    stamp: task.updated_at,
                    modified: task.updated_at,
                    sortKey: moment.tz(date, timezone).valueOf(),
                });
            }
        }
    }
    return events;
}

// The feed's text for a user, and a validator for conditional requests.
async function renderFor(userId, { now = moment() } = {}) {
    const [user, row] = await Promise.all([
        User.findByPk(userId, { attributes: ['id', 'timezone', 'language'] }),
        CalendarTaskFeed.findOne({ where: { user_id: userId } }),
    ]);
    const timezone = getSafeTimezone(user.timezone);
    const words = wordsFor(user);
    const today = moment.tz(now, timezone).startOf('day');
    const from = today.clone().subtract(PAST_DAYS, 'days');
    const to = today.clone().add(FUTURE_DAYS, 'days');

    const events = [
        ...(await loadPlanned(
            user,
            timezone,
            from,
            to,
            row?.include_details === true
        )),
        ...(await loadDated(
            user,
            timezone,
            from,
            to,
            row?.include_start_dates === true,
            words,
            row?.include_details === true
        )),
    ].sort((a, b) => a.sortKey - b.sortKey || (a.uid < b.uid ? -1 : 1));

    const body = renderCalendar({
        name: words.name,
        timezone,
        from: from.toDate(),
        to: to.toDate(),
        events,
    });
    const etag = `"${crypto.createHash('sha256').update(body).digest('hex').slice(0, 32)}"`;
    return { body, etag, count: events.length };
}

async function touch(row) {
    const last = row.last_used_at ? new Date(row.last_used_at).getTime() : 0;
    if (Date.now() - last > TOUCH_EVERY_MS) {
        await row.update({ last_used_at: new Date() }, { silent: true });
    }
}

module.exports = {
    TOKEN_PATTERN,
    hashToken,
    getSettings,
    rotate,
    revoke,
    updateSettings,
    findByToken,
    renderFor,
    touch,
};
