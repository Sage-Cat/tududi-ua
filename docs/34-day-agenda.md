# Day agenda (tasks, habits and calendar)

One read-only view of a day for **Today**, the **Plan my day** page and AI assistants: what to do (tasks), what to keep up (habits) and what is already booked (calendar events). For the parts behind it see [AnyHabit integration](32-anyhabit.md), [Calendar integration](33-calendar-integration.md), [Daily Plan](20-daily-plan.md) and [Tasks Behavior](00-tasks-behavior.md). Code: `/backend/modules/agenda/`, `/frontend/components/DailyPlan/DayAgenda.tsx`.

## Who is the source of truth

```mermaid
graph LR
    Proton["Proton Calendar<br>events (read-only ICS link)"] -->|every 20 min, snapshot kept| Tududi
    AnyHabit["AnyHabit<br>habits, marks, history"] <-->|REST, webhook, queued writes| Tududi
    Tududi["tududi<br>tasks, plan, I/U/M priority,<br>/api/agenda, MCP"] -->|ICS task feed| Proton
    Mini["mini-cat (ChatGPT)<br>or another MCP client"] -->|MCP: get_daily_agenda,<br>log_habit_progress, schedule_task| Tududi
```

- **Tasks and the day plan** belong to tududi.
- **Habits** belong to AnyHabit. tududi shows the cache it keeps and sends progress through its queue; it never invents a status. tududi's own habits (`habit_mode`) are listed next to them with `source: native`.
- **Calendar events** belong to the calendar (Proton). tududi never writes to it; the only calendar-side output is the task feed.

## What the page shows

A compact **Day overview** card on Today (open) and Plan my day (folded). The header line always carries three separate numbers: tasks, habits, events. Each section folds on its own.

| Section | Content |
|---|---|
| Overdue | Open tasks due before the day, with days late |
| Priorities | Tasks due that day, in the plan, in progress or planned, ranked by score (unrated last). Each row shows `I/U/M` and the score band |
| Deadlines, next 7 days | Open tasks due from the day to seven days later; hard deadlines are marked and keep the section open |
| Habits | AnyHabit habits due that day (the existing `TodayHabits` cards) and native habits with their status |
| Calendar | Events with their calendar, read-only; a stale calendar says since when |
| Free time | Free slots inside the day hours, after events and planned tasks |
| Overlaps | Conflicts from the calendar service |

Deadlines, days late and the seven-day horizon are counted in calendar days of the user's time zone, also across clock changes. For a day other than today, tasks in progress or marked planned are listed only if they are due or in that day's plan.

Habit status groups: **done** (AnyHabit `success`/`minimum`), **failed** (`fail`), **skipped** (`exception`), **open**, **no data**. A day AnyHabit has no record for is "no data" and never shown as a failure. Writes still waiting to reach AnyHabit never turn a status into done.

With the Calendar feature off, or no AnyHabit connection, the related sections and numbers are left out. If AnyHabit or a feed is down, the page shows the cached data with "stale since …"; if the overview itself cannot load, it is simply not shown and the rest of the page works.

The existing plan progress ("2 of 5 done") and every task counter stay tasks-only; habits and events are never added to them.

## `GET /api/agenda?date=YYYY-MM-DD`

Session or API key (also for AI keys; it is a read, so no writable prefix is needed). `date` defaults to today in the user's time zone; a malformed date is `400`. Everything is scoped to the signed-in user.

| Field | Content |
|---|---|
| `summary` | `tasks` (`today`, `overdue`, `deadlines`, `hard_deadlines`, `planned`, `planned_done`), `habits` (`total`, `done`, `failed`, `skipped`, `open`, `no_data`, `anyhabit`, `native`), `events` (`total`, `timed`, `all_day`, `conflicts`, `free_minutes`). Never added together |
| `tasks`, `overdue` | Tasks with `importance`, `urgency`, `meaningfulness`, `score`, `band`, `hard_deadline`; ordered by score, unrated last. A task is in one of the two |
| `deadlines` | Next 7 days with `days_left`; overlaps `tasks` for tasks due that day |
| `plan` | The day plan's items; a habit placed in the plan is marked `is_habit` and not counted as a task |
| `events` | `title`, times, `calendar` (name, colour), `read_only: true`, `stale`, `stale_since` |
| `free_slots`, `conflicts` | From `/api/calendar/availability` and `/conflicts`. When the calendar could not be read in full, or none is connected, `free_slots` is `null` with the reason in `free_slots_unavailable`, and the numbers in `summary.events` are `null` too (not "0 events") |
| `habits` | `source` (`anyhabit`/`native`), `status` as reported, `outcome` (the group above), `progress`, `pending_writes`, `stale`, `synced_at` |
| `sources` | `anyhabit` (`connected`, `status`: `ok`, `stale`, `error`, `unavailable`, `not_connected`, `stale_since`), `calendar` (`enabled`, `status`, per-feed freshness), `tududi` |

For a day other than AnyHabit's current one, a habit is described from the days AnyHabit reported; a day it never reported is `no_data`. Native quit habits are not listed (a record there is a slip).

`GET /api/agenda/weekly-review?days=7&date=` is the matching weekly view for habits and calendar time (below).

## MCP tools

| Tool | Purpose |
|---|---|
| `get_daily_agenda(date?)` | The payload above. Read-only; start the conversation with it |
| `get_weekly_life_review(days?)` | Habits and calendar busy hours apart from tasks |
| `get_weekly_review(days?)` | Extended: its `life` block is the same as `get_weekly_life_review`; task numbers are unchanged |
| `get_daily_brief(limit?)` | Extended: `life` holds the day's habit and event counts and points at `get_daily_agenda` |

The life review reports, per AnyHabit habit, `met_days`, `failed_days`, `exception_days`, `no_data_days` and `not_cached_days` from the days AnyHabit reported (the cache holds about 14); native habits with `done_days`, `skipped_days`, `missed_days`; and calendar `busy_hours` (timed busy events with overlaps counted once; all-day and free events excluded).

Every one of these tools says: never invent completions, commitments or events; calendar events are read-only (Proton is the source of truth); AnyHabit is the source of truth for habits.
