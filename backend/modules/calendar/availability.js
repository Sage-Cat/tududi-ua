'use strict';

// Pure calendar maths: free time and overlaps on one day, on the same
// 15-minute grid as the daily planner (daily-plan/slots.js). Nothing here
// reads the database; calendar/service.js collects the inputs.

const { SLOT_MINUTES, snapUp } = require('../daily-plan/slots');

const MINUTES_PER_DAY = 24 * 60;
const DEFAULT_TASK_MINUTES = 30;

// One thing that takes up time on a day.
//   kind: 'event' (calendar feed), 'plan_item' (task placed in the day plan)
//         or 'task' (task with its own start or due time)
function busyItem({ kind, ref, title, start_minute, end_minute, ...extra }) {
    return {
        kind,
        ref,
        title,
        start_minute,
        end_minute: Math.max(end_minute, start_minute),
        ...extra,
    };
}

// Timed, busy calendar events of one day. All-day events and events marked
// as free (TRANSPARENT) do not block time.
function eventItems(events) {
    return events
        .filter(
            (e) =>
                !e.all_day &&
                e.busy &&
                e.start_minute !== null &&
                e.start_minute !== undefined
        )
        .map((e) =>
            busyItem({
                kind: 'event',
                ref: e.uid,
                title: e.title,
                start_minute: e.start_minute,
                end_minute: e.end_minute ?? e.start_minute,
                calendar: e.feed_name || null,
            })
        )
        .filter((item) => item.end_minute > item.start_minute);
}

function planItems(items) {
    return items
        .filter((i) => i.start_minute !== null && i.start_minute !== undefined)
        .map((i) =>
            busyItem({
                kind: 'plan_item',
                ref: i.task_uid,
                title: i.title,
                start_minute: i.start_minute,
                end_minute:
                    i.start_minute +
                    (i.duration_minutes ?? DEFAULT_TASK_MINUTES),
            })
        );
}

function spansOf(items) {
    return items
        .map((item) => [item.start_minute, item.end_minute])
        .sort((a, b) => a[0] - b[0]);
}

function parseTime(value) {
    if (typeof value === 'number' && Number.isInteger(value)) return value;
    const match = /^(\d{1,2}):(\d{2})$/.exec(String(value ?? ''));
    if (!match) return null;
    const minute = Number(match[1]) * 60 + Number(match[2]);
    return Number(match[2]) < 60 && minute <= MINUTES_PER_DAY ? minute : null;
}

function formatTime(minute) {
    const h = Math.floor(minute / 60);
    const m = minute % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

// Free stretches inside the user's day hours, after removing every busy span.
// `from` (minutes) hides the part of the day that is already over.
function freeSlots(items, dayHours, { from = 0, minMinutes } = {}) {
    const minLength = Math.max(minMinutes || SLOT_MINUTES, 1);
    const spans = spansOf(items);
    const gaps = [];
    let cursor = Math.max(dayHours.start, snapUp(from));
    for (const [start, end] of spans) {
        if (end <= cursor) continue;
        if (start - cursor >= minLength) {
            gaps.push({ start_minute: cursor, end_minute: start });
        }
        cursor = Math.max(cursor, end);
    }
    if (dayHours.end - cursor >= minLength) {
        gaps.push({ start_minute: cursor, end_minute: dayHours.end });
    }
    return gaps
        .filter((gap) => gap.end_minute > gap.start_minute)
        .map((gap) => ({
            ...gap,
            start: formatTime(gap.start_minute),
            end: formatTime(gap.end_minute),
            minutes: gap.end_minute - gap.start_minute,
        }));
}

function overlapOf(a, b) {
    const start = Math.max(a.start_minute, b.start_minute);
    const end = Math.min(a.end_minute, b.end_minute);
    return end > start ? { start, end } : null;
}

// What kind of clash two items make: event with event, event with a task
// (planned or timed), or task with task.
function conflictKind(a, b) {
    const events = [a, b].filter((x) => x.kind === 'event').length;
    if (events === 2) return 'event_event';
    if (events === 1) return 'event_task';
    return 'task_task';
}

const brief = (item) => ({
    kind: item.kind,
    ref: item.ref,
    title: item.title,
    start_minute: item.start_minute,
    end_minute: item.end_minute,
    start: formatTime(item.start_minute),
    end: formatTime(item.end_minute),
    ...(item.calendar ? { calendar: item.calendar } : {}),
});

// Every pair of items whose times overlap on one day. Items that only touch
// (one ends when the next starts) do not clash.
function findConflicts(date, items) {
    const sorted = [...items].sort(
        (a, b) => a.start_minute - b.start_minute || a.end_minute - b.end_minute
    );
    const found = [];
    for (let i = 0; i < sorted.length; i++) {
        for (let j = i + 1; j < sorted.length; j++) {
            if (sorted[j].start_minute >= sorted[i].end_minute) break;
            const overlap = overlapOf(sorted[i], sorted[j]);
            if (!overlap) continue;
            found.push({
                date,
                kind: conflictKind(sorted[i], sorted[j]),
                overlap_start_minute: overlap.start,
                overlap_end_minute: overlap.end,
                overlap_minutes: overlap.end - overlap.start,
                a: brief(sorted[i]),
                b: brief(sorted[j]),
            });
        }
    }
    return found;
}

// Items that a slot [start, start + duration) would run into.
function clashesWith(items, start, duration) {
    const probe = { start_minute: start, end_minute: start + duration };
    return items.filter((item) => overlapOf(item, probe));
}

module.exports = {
    MINUTES_PER_DAY,
    DEFAULT_TASK_MINUTES,
    busyItem,
    eventItems,
    planItems,
    parseTime,
    formatTime,
    freeSlots,
    findConflicts,
    clashesWith,
    brief,
};
