'use strict';

// A small stand-in for AnyHabit's HTTP API on a loopback port, with the
// parts the integration touches: habits, logs, marks, webhooks, the
// Idempotency-Key behaviour, and switches to make it fail.

const http = require('http');
const crypto = require('crypto');

const TODAY = '2026-12-18';

function dayFor(habit, logs, marks) {
    const sum = logs.reduce((s, l) => s + l.amount, 0);
    const mark = marks[TODAY];
    let status = 'no_data';
    if (mark) status = mark.status;
    else if (logs.length) {
        status = habit.target && sum < habit.target ? 'open' : 'success';
    }
    return {
        date: TODAY,
        status,
        amount: logs.length ? sum : null,
        events: logs.length,
        marked: !!mark,
        reason: mark ? mark.reason : '',
        detail: '',
    };
}

function initialHabits() {
    return [
        {
            id: 11,
            kind: 'build',
            name: 'Read',
            tracker: { id: 101, name: 'Read', type: 'build', unit: 'pages' },
            stage: 'formation',
            target: 20,
            weekdays: null,
            archived: false,
        },
        {
            id: 12,
            kind: 'quit',
            name: 'No sugar',
            tracker: { id: 102, name: 'No sugar', type: 'quit', unit: '' },
            stage: 'stabilization',
            target: null,
            weekdays: null,
            archived: false,
        },
        {
            id: 13,
            kind: 'build',
            name: 'Old habit',
            tracker: { id: 103, name: 'Old', type: 'build', unit: 'x' },
            stage: 'integrated',
            target: 1,
            weekdays: null,
            archived: true,
        },
    ];
}

function createStub({ token = 'ahb_test_token' } = {}) {
    const state = {
        version: '1.4.0',
        habits: initialHabits(),
        logs: {}, // tracker id -> [{id, amount, note, timestamp, key}]
        marks: {}, // habit id -> { date: {status, reason} }
        webhooks: [],
        keys: new Map(), // idempotency key -> response
        requests: [],
        failures: [], // [{ match: 'POST /trackers', status: 503 | 'drop' }]
        dropAfterApply: [], // [{ match }] apply the request, lose the answer
        nextId: 500,
        readOnly: false,
    };

    const logsOf = (tid) => (state.logs[tid] ||= []);
    const marksOf = (hid) => (state.marks[hid] ||= {});

    function item(habit, { compact = true } = {}) {
        const logs = habit.tracker ? logsOf(habit.tracker.id) : [];
        const day =
            habit.kind === 'quit'
                ? null
                : dayFor(habit, logs, marksOf(habit.id));
        const days = [
            {
                date: '2026-12-16',
                status: 'success',
                amount: 20,
                marked: false,
            },
            { date: '2026-12-17', status: 'minimum', amount: 5, marked: false },
            day || { date: TODAY, status: 'open', amount: null, marked: false },
        ];
        const out = {
            id: habit.id,
            kind: habit.kind,
            tracker: habit.tracker,
            name: habit.name,
            stage: habit.stage,
            stage_label: habit.stage,
            paused: false,
            today: {
                date: TODAY,
                requirement: habit.target ? `>= ${habit.target}` : 'do it',
                minimum: null,
                degraded: false,
                day,
                pending: !!habit.target && !logs.length,
                pending_for: TODAY,
            },
            days,
            rank_level: 0,
            integration: null,
            readiness: null,
            recovery: { current_deviation: null },
        };
        if (compact) {
            out.success_rate_30 = 0.8;
            out.weekdays = habit.weekdays;
            out.level = habit.target ? { min_amount: habit.target } : {};
        } else {
            out.archived = habit.archived;
            out.passport = {
                weekdays: habit.weekdays,
                level: habit.target ? { min_amount: habit.target } : {},
            };
            out.rates = { 30: { success_rate: 0.8 } };
        }
        return out;
    }

    function consumeFailure(key) {
        const index = state.failures.findIndex((f) => key.startsWith(f.match));
        if (index === -1) return null;
        return state.failures.splice(index, 1)[0];
    }

    function handle(req, res, body) {
        const url = new URL(req.url, 'http://stub');
        const key = `${req.method} ${url.pathname}`;
        state.requests.push({
            method: req.method,
            path: url.pathname,
            query: Object.fromEntries(url.searchParams),
            headers: req.headers,
            body,
        });
        const send = (status, data) => {
            res.writeHead(status, { 'Content-Type': 'application/json' });
            res.end(data === undefined ? '' : JSON.stringify(data));
        };

        if (url.pathname === '/health') {
            return send(200, { name: 'AnyHabit', version: state.version });
        }
        if (req.headers.authorization !== `Bearer ${token}`) {
            return send(401, { detail: 'secret internal detail' });
        }
        const failure = consumeFailure(key);
        if (failure) {
            if (failure.status === 'drop') return req.socket.destroy();
            return send(failure.status, { detail: 'secret internal detail' });
        }
        const writing = req.method !== 'GET';
        if (
            writing &&
            state.readOnly &&
            !url.pathname.startsWith('/developer')
        ) {
            return send(403, { detail: 'Токен лише для читання' });
        }
        const dropIndex = state.dropAfterApply.findIndex((d) =>
            key.startsWith(d.match)
        );
        const lose = dropIndex !== -1;
        if (lose) state.dropAfterApply.splice(dropIndex, 1);
        const reply = lose ? () => req.socket.destroy() : send;

        let m;
        if (key === 'GET /cultivation/habits') {
            const all = url.searchParams.get('include_archived') === 'true';
            return send(
                200,
                state.habits
                    .filter((h) => all || !h.archived)
                    .map((h) => item(h))
            );
        }
        if ((m = /^GET \/cultivation\/habits\/(\d+)$/.exec(key))) {
            const habit = state.habits.find((h) => h.id === Number(m[1]));
            return habit
                ? send(200, item(habit, { compact: false }))
                : send(404, { detail: 'nope' });
        }
        if ((m = /^GET \/cultivation\/habits\/(\d+)\/days$/.exec(key))) {
            const habit = state.habits.find((h) => h.id === Number(m[1]));
            return send(200, item(habit).days);
        }
        if ((m = /^POST \/trackers\/(\d+)\/logs\/$/.exec(key))) {
            const idem = req.headers['idempotency-key'];
            if (idem && state.keys.has(idem)) {
                return reply(200, state.keys.get(idem));
            }
            const log = {
                id: state.nextId++,
                tracker_id: Number(m[1]),
                amount: body.amount,
                note: body.note || '',
                timestamp: body.timestamp,
            };
            logsOf(Number(m[1])).push(log);
            if (idem) state.keys.set(idem, log);
            return reply(201, log);
        }
        if ((m = /^GET \/trackers\/(\d+)\/logs\/$/.exec(key))) {
            return send(200, [...logsOf(Number(m[1]))].reverse());
        }
        if ((m = /^(DELETE|PATCH) \/trackers\/(\d+)\/logs\/(\d+)$/.exec(key))) {
            const list = logsOf(Number(m[2]));
            const index = list.findIndex((l) => l.id === Number(m[3]));
            if (index === -1) return send(404, { detail: 'nope' });
            if (m[1] === 'DELETE') list.splice(index, 1);
            else list[index].amount = body.amount;
            return reply(200, { message: 'ok' });
        }
        if ((m = /^POST \/cultivation\/habits\/(\d+)\/marks$/.exec(key))) {
            const idem = req.headers['idempotency-key'];
            if (idem && state.keys.has(idem)) return reply(200, {});
            if (body.status !== 'clear' && !String(body.reason || '').trim()) {
                return send(422, { detail: 'reason' });
            }
            const marks = marksOf(Number(m[1]));
            if (body.status === 'clear') delete marks[body.date];
            else
                marks[body.date] = { status: body.status, reason: body.reason };
            if (idem) state.keys.set(idem, {});
            return reply(201, { date: body.date, status: body.status });
        }
        if (key === 'GET /developer/webhooks') return send(200, state.webhooks);
        if (key === 'POST /developer/webhooks') {
            const hook = {
                id: state.nextId++,
                name: body.name,
                url: body.url,
                events: body.events,
                is_active: true,
                secret: crypto.randomBytes(12).toString('base64url'),
            };
            state.webhooks.push(hook);
            return send(201, hook);
        }
        if ((m = /^DELETE \/developer\/webhooks\/(\d+)$/.exec(key))) {
            state.webhooks = state.webhooks.filter(
                (h) => h.id !== Number(m[1])
            );
            return send(200, { message: 'ok' });
        }
        return send(404, { detail: 'unknown' });
    }

    const server = http.createServer((req, res) => {
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
            let body = {};
            try {
                body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : {};
            } catch {
                body = {};
            }
            handle(req, res, body);
        });
    });

    return {
        state,
        token,
        TODAY,
        async start() {
            await new Promise((resolve) =>
                server.listen(0, '127.0.0.1', resolve)
            );
            this.url = `http://127.0.0.1:${server.address().port}`;
            this.host = `127.0.0.1:${server.address().port}`;
            return this;
        },
        stop: () => new Promise((resolve) => server.close(resolve)),
        calls: (prefix) =>
            state.requests.filter((r) =>
                `${r.method} ${r.path}`.startsWith(prefix)
            ),
        reset() {
            state.requests.length = 0;
            state.failures.length = 0;
            state.dropAfterApply.length = 0;
            state.keys.clear();
            state.logs = {};
            state.marks = {};
            state.webhooks = [];
            state.readOnly = false;
            state.habits = initialHabits();
        },
        fail(match, status = 503, times = 1) {
            for (let i = 0; i < times; i++)
                state.failures.push({ match, status });
        },
        loseAnswer(match) {
            state.dropAfterApply.push({ match });
        },
        logs: (trackerId) => logsOf(trackerId),
        marks: (habitId) => marksOf(habitId),
        // A change made inside AnyHabit itself
        addLogInside(trackerId, amount) {
            const log = {
                id: state.nextId++,
                tracker_id: trackerId,
                amount,
                note: '',
                timestamp: new Date().toISOString(),
            };
            logsOf(trackerId).push(log);
            return log;
        },
    };
}

module.exports = { createStub, TODAY };
