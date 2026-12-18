# AnyHabit integration

tududi can show the habits you keep in [AnyHabit](https://github.com/Sage-Cat/AnyHabit) and record progress in them. AnyHabit stays the source of truth for habits, schedules, completions, streaks and statistics. tududi keeps a cache and a queue of changes to send; it never turns AnyHabit habits into tasks, and it leaves tududi's own habits (`habit_mode`) alone.

## Setup

1. In AnyHabit, create an access token with read and write scope (Developer).
2. In tududi open **Profile → AnyHabit**, enter the address the *tududi server* uses to reach AnyHabit and the token. Optionally add the address your browser uses; it feeds the "Create a habit in AnyHabit" link.
3. tududi checks `GET /health` and an authenticated read before saving anything, stores the token encrypted (it is never shown again), reads the habits and, if a callback address is configured, registers a webhook at AnyHabit.

Server settings:

| Variable | Purpose |
|---|---|
| `ANYHABIT_ALLOWED_HOSTS` | Comma list of hosts (`anyhabit-backend:8000`) the server may reach even though they are internal. Public hosts need no entry; link-local and metadata addresses are always refused. |
| `ANYHABIT_BASE_URL` | Optional default address for the form; its host is allowed automatically. |
| `ANYHABIT_BROWSER_URL` | Optional default for the browser address. |
| `ANYHABIT_WEBHOOK_RATE_LIMIT` | Webhook requests per minute per address (default 300). |
| `ANYHABIT_CALLBACK_BASE_URL` | Address at which AnyHabit can reach tududi, for example `http://tududi:3002`. Without it no webhook is registered and tududi polls every 5 minutes; the profile page says so. |

With both apps in Docker on a shared network the values might be `ANYHABIT_ALLOWED_HOSTS=anyhabit-backend:8000`, `ANYHABIT_BASE_URL=http://anyhabit-backend:8000`, `ANYHABIT_CALLBACK_BASE_URL=http://tududi:3002` and `ANYHABIT_BROWSER_URL=https://anyhabit.example.com`. A host that is not listed must resolve to public addresses every time a connection opens (this also stops DNS rebinding); a listed host may be internal; link-local addresses are never reachable. `CALDAV_ALLOW_PRIVATE_HOSTS` is not involved and should stay off. Requests never follow redirects, and error messages never repeat what the other server answered.

## What you see

- **Habits page.** With AnyHabit connected the page lists its active habits: today's status (done, minimum, slip, skipped, open, no data), progress against the target in the habit's unit, the 30-day rate AnyHabit reports, how many of the last 14 days were met, and those days as a strip. Habits not expected today are folded away; archived habits are hidden. Your own habits stay below if you have any. New habits are created in AnyHabit (a link appears when the browser address is set).
- **Actions.** Add an amount (as many times a day as you like), undo the last record, skip a day or mark a slip with a reason, remove a mark. A habit of the *quit* kind cannot be logged from here, because a record there means a relapse; it can only be marked. Habits without a tracker (sleep) can only be marked.
- **Waiting changes.** Every change is stored first and then sent. If AnyHabit is unreachable the card shows "Waiting to sync" and the amount counts as pending until it is confirmed. A change AnyHabit refuses is shown with the reason and can be retried or discarded.
- **`TodayHabits`.** `frontend/components/AnyHabit/TodayHabits.tsx` is a self-contained list (props: `date`, `dueOnly`, `compact`) for other pages. It renders nothing until AnyHabit is connected.

## How it behaves

- **Days.** The day is the one AnyHabit reports (its time zone and day start). Every habit carries `date` (the day its numbers describe) and `synced_at`; a habit not refreshed for 15 minutes is marked stale.
- **Writes.** Each write gets a UUID that is sent as `Idempotency-Key` on every attempt, with the time of the record fixed when it was queued, so a retry after a lost answer does not record twice. Failures that can pass (network, 5xx, 429) are retried after 10 s, 1 min, 5 min, 30 min, 2 h, then every 6 h, without limit. A refused token keeps the writes and shows an error on the connection. Other 4xx answers mark the write failed. Writes of one habit are sent in order; undoing a record that never left tududi simply withdraws it; deleting a record that is already gone counts as done.
- **Older AnyHabit.** Servers without idempotency support ignore the key. A retry after a lost answer could then record twice; use a current AnyHabit.
- **Incoming changes.** AnyHabit calls `POST /api/integrations/anyhabit/webhook/<connection id>`; tududi limits requests per address, verifies the HMAC-SHA256 of the raw body (an unknown connection id and a bad signature both get the same 401) with the secret AnyHabit generated, drops events it has seen (by `event_id`, or by a hash of the body on older servers), answers, and re-reads the named habit. Unknown or new habits trigger a full read. An event that could not be applied is forgotten, so AnyHabit's retry works.
- **Reconciliation.** Every 5 minutes (one process at a time) tududi sends waiting writes, reads all habits, drops those deleted in AnyHabit and re-creates a missing webhook. **Sync now** does the same on demand.
- **Disconnect.** Removes the webhook at AnyHabit (if it can) and forgets the token, the cache and the queue. It refuses while changes are still waiting unless forced.
- Backups and account export do not include the connection; reconnect after restoring. Deleting the account deletes all of it.

## REST

All under `/api/anyhabit`, session or API key. An AI key may read and record progress but may not touch the connection or the waiting-writes list.

| Method and path | Purpose |
|---|---|
| `GET /status` | Connection, last sync, errors, webhook or polling, counts |
| `POST /connection` `{base_url, token, browser_url?}` | Connect |
| `DELETE /connection[?force=true]` | Disconnect |
| `POST /sync` | Send waiting writes and read everything |
| `GET /habits[?due=true]` | Habits with today's state, progress, pending writes |
| `GET /habits/:id` | One habit, with the latest records made by you (log ids) |
| `GET /habits/:id/stats`, `/days?start=&end=&days=` | Statistics and days from AnyHabit (the cache when it is down, and it says so) |
| `POST /habits/:id/log` `{amount?, note?, timestamp?}` | Record progress |
| `PATCH /habits/:id/log` `{log_uid or log_id, amount}` | Change a record |
| `POST /habits/:id/undo` `{log_uid? or log_id? or date?}` | Undo a given record, or the latest made here on a day (today if none is given) |
| `POST /habits/:id/mark` `{status: exception|fail|clear, reason, date?}` | Skip, slip, or remove a mark |
| `GET /writes`, `POST /writes/:uid/retry`, `POST /writes/:uid/discard` | The queue |

## MCP tools

`list_habits_today`, `get_anyhabit_habit`, `get_anyhabit_habit_stats`, `log_habit_progress`, `undo_habit_progress`, `mark_habit_day`, `get_habit_sync_status`. The two `get_` tools carry the prefix because `get_habit` and `get_habit_stats` belong to tududi's own habits. The habit argument is `id`. `log_habit_progress` requires `amount` and never assumes one; `undo_habit_progress` requires `log_id` or the `date` of the record. An undo of a record whose AnyHabit id was never returned is marked failed with a reason (it shows on the card) instead of being dropped; remove that record in AnyHabit. Tools report only what AnyHabit recorded; a write that is not confirmed says so (`confirmed_by_anyhabit: false`) and must not be reported as done. A day without a record is `no_data`, not a failure. Writes are audited like other AI changes.

## Limits

- Reads and writes need AnyHabit to be reachable from the tududi server, and AnyHabit's webhooks need to reach tududi; with only one direction the other is covered by the 5-minute check.
- **No streak.** AnyHabit's API returns no streak for a habit, so tududi does not show one. Cards show how many of the last 14 cached days were met (`success` or `minimum`), and the statistics call counts met, missed and no-data days over 60 live days. A day with no data, an open day, a day off or one without a criterion is neutral, never a failure. AnyHabit's own screens hold the real streaks and history.
- Only `exception`, `fail` and `clear` marks and plain amounts are written. Relapses, passports, stages and levels are changed in AnyHabit.
- One connection per user.
