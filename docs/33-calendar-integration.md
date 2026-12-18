# Calendar Integration

How Tududi reads your calendars, finds free time and conflicts, puts tasks on a slot, and publishes your tasks as a calendar. For technical details see `/backend/modules/calendar-feeds/` and `/backend/modules/calendar/`. The daily planner itself is described in [Daily Plan](20-daily-plan.md).

All of this needs **Profile → Features → Calendar** to be on. The task feed (below) works without it.

---

## Read-only versus two-way

Every calendar source is a _provider_ with `capabilities: { read, write }`.

| Provider | Read | Write | Status                                                                              |
| -------- | ---- | ----- | ----------------------------------------------------------------------------------- |
| `ics`    | yes  | no    | Calendars added by their ICS link (Proton, Google, Apple...). **Read-only.**        |
| `caldav` | no   | no    | Placeholder for future two-way sync. Not implemented; reports `implemented: false`. |

Tududi never creates, moves or deletes an event in your calendars. `GET /api/calendar/status` lists the providers with `mode: read_only`, `two_way` or `unavailable`, and the UI labels each connected calendar "read-only".

---

## Connecting Proton Calendar

Proton has no CalDAV and only offers read-only share links.

1. In Proton Calendar open **Settings → All settings → Calendars**.
2. Select the calendar.
3. Under **Share with anyone** choose **Create link**.
4. Choose **Full view** (event details are visible; "Limited view" shows only busy blocks).
5. **Copy link**.
6. In Tududi open **Profile → Calendar feeds**, paste the address, name it and press **Connect**.

Notes:

- Proton refreshes the shared link on its own schedule, up to about 8 hours late. A new event can take that long to appear.
- A known Proton problem: subscribers sometimes stop receiving updates until the link is deleted and created again. If a calendar looks frozen, create a new link and paste it with the edit (pencil) option.
- Anyone with the link can read the calendar, so Tududi stores it encrypted and never returns it from the API.

---

## Resilient feeds

- Each feed's last good copy is stored in the database. If the source is down, events stay visible and the feed shows the error and when it was last fetched and last changed.
- A background job refreshes every feed every 20 minutes (one process at a time, via a job lock). Requests are conditional (`ETag` / `Last-Modified`) where the source supports it, and a changed `DTSTAMP` alone does not count as a change.
- A manual refresh is `POST /api/calendar-feeds/:uid/refresh`, or the refresh button in the feed list.
- Feed fields: `last_fetched_at` (last success), `last_attempt_at`, `last_changed_at`, `last_error`, `status` (`ok`, `error`, `stale` after 12 hours without a success, `pending`).
- Event responses carry `stale: [...]` for feeds shown from an older copy, and `errors` only for feeds with no copy at all.
- Private and link-local addresses stay blocked (see `CALDAV_ALLOW_PRIVATE_HOSTS`).

Recurring events are expanded for the asked-for days in your timezone: RRULE, RDATE, EXDATE, moved or cancelled instances (`RECURRENCE-ID`), `VTIMEZONE` zones, floating times, all-day and multi-day events. Events that are free (`TRANSP:TRANSPARENT`) and all-day events never block time.

---

## Availability, conflicts and scheduling

What counts as taking time on a day:

- busy, timed calendar events;
- tasks placed at a time in the day plan;
- tasks with their own start time (from the start to the due time on the same day, otherwise the estimate or 30 minutes).

A task that only has a due _time_ is a deadline and blocks nothing.

| Endpoint                                  | What it does                                                                                                        |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `GET /api/calendar/status`                | Providers, calendars with freshness, day hours, whether the Calendar feature is on.                                 |
| `GET /api/calendar/events?start=&end=`    | Events for up to 62 days.                                                                                           |
| `GET /api/calendar/availability?date=`    | Free slots inside your day hours (`min_minutes`, `from=HH:MM` optional; past time is skipped today).                |
| `GET /api/calendar/conflicts?start=&end=` | Overlaps: `event_event`, `event_task`, `task_task`. Touching ends are not conflicts.                                |
| `POST /api/calendar/schedule`             | Put a task on a day plan at `start_time` (`HH:MM`) or `start_minute`, optional `duration_minutes`, `date`, `force`. |

`schedule` reuses the daily plan's checks. It answers `409` with the `conflicts` it ran into when the slot overlaps a calendar event or a timed task, unless `force: true`. Two plan slots never overlap, even with `force`.

When the Calendar feature is off the endpoints answer with `calendar_enabled: false` and no events, so the result is honest about what it could see.

The planner and the Calendar day view show a small "N overlaps on this day" note that expands to the pairs.

### MCP tools

`get_calendar_status`, `list_calendar_events`, `get_availability`, `find_conflicts` (read) and `schedule_task` (write; changes only the day plan, audited like other AI writes). Only `/calendar/schedule` is writable for AI clients over REST.

---

## Task feed (Tududi tasks in other calendars)

**Profile → Calendar feeds → Tududi tasks in other calendars → Create the address** gives an address like `https://<your-server>/ics/tasks/<token>.ics`.

- **Read-only for the subscriber.** Tasks are created and changed in Tududi only. Proton refreshes a subscription every 4-16 hours.
- The token is 32 random bytes (43 characters). Only its SHA-256 hash is stored, so the address is shown once. **Replace the address** makes a new token and the old one stops working at once; **Turn off** deletes it. An unknown or revoked token gets a plain `404`.
- By default the feed holds only task names, dates and times, hard-deadline markers and a link back to the task. No notes, tags or project names. **Include the project name** is a separate switch, off by default; **Also show task start dates** is another.
- Events: planned slots (timed), due dates (all-day, `Due:`), hard deadlines (`Deadline:`, `PRIORITY:1`, `X-TUDUDI-HARD-DEADLINE:TRUE`), optional start dates. UIDs are stable: `tududi-task-<uid>@tududi` (due date), `tududi-task-<uid>-plan-<YYYYMMDD>@tududi` (planned slot), `tududi-task-<uid>-start@tududi`. Window: 14 days back, 120 ahead, with a `VTIMEZONE` for your zone.
- Events imported from your calendar feeds are never included, and if you import Tududi's own feed back as a calendar, events with `tududi-task-…@tududi` UIDs are dropped, so nothing is counted twice or loops.
- Headers: `Content-Type: text/calendar; charset=utf-8`, `Cache-Control: private, max-age=900`, `ETag` (conditional requests get `304`), `X-Robots-Tag: noindex`. The token is replaced by `[redacted]` in request logs. Requests are rate limited per token (30 a minute, keyed on the token's hash), with one shared bucket for all unknown or malformed addresses, so guessing never uses up a real subscriber's budget and a shared proxy address cannot lock subscribers out. Any error answers a plain `404` or `429`.

### Reachability

Set `TUDUDI_ICS_PUBLIC_BASE_URL` (an `http(s)` origin with no path, for example `https://host.example.ts.net:10000`) to make the address shown in Profile use the public host instead of the one you are browsing from. Invalid values are ignored.

The path `/ics/tasks/<token>.ics` is outside `/api` and needs no sign-in, because calendar apps cannot log in. Tududi does not publish it. It works for devices that can reach your server. If Proton (whose servers fetch the link) must read it, the server operator has to expose exactly that path, for example through a filtering reverse proxy that passes only `^/ics/tasks/[A-Za-z0-9_-]{43,}\.ics$` and answers `404` to everything else, keeping sign-in, the API and MCP private. Without that, the feed works only inside your private network (for example a tailnet).
