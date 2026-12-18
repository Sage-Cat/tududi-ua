import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
    ChevronDownIcon,
    ChevronRightIcon,
    ExclamationTriangleIcon,
} from '@heroicons/react/24/outline';
import {
    Agenda,
    AgendaHabit,
    AgendaTask,
    HabitOutcome,
    fetchAgenda,
} from '../../utils/agendaService';
import TodayHabits from '../AnyHabit/TodayHabits';
import CalendarBadge from './CalendarBadge';
import { formatDuration, formatMinute } from './planUtils';

interface DayAgendaProps {
    // The day to show, YYYY-MM-DD (default: today)
    date?: string;
    // Whether the sections start open; the summary line is always shown
    defaultOpen?: boolean;
    // Change it to read the overview again (a task was completed or edited)
    refreshKey?: unknown;
    className?: string;
}

const BAND_STYLES: Record<string, string> = {
    critical: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200',
    high: 'bg-orange-100 text-orange-800 dark:bg-orange-900/40 dark:text-orange-200',
    medium: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200',
    low: 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200',
};

const OUTCOME_STYLES: Record<
    HabitOutcome,
    { key: string; text: string; badge: string }
> = {
    done: {
        key: 'agenda.habit.done',
        text: 'Done',
        badge: 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-200',
    },
    failed: {
        key: 'agenda.habit.failed',
        text: 'Failed',
        badge: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200',
    },
    skipped: {
        key: 'agenda.habit.skipped',
        text: 'Skipped',
        badge: 'bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-200',
    },
    open: {
        key: 'agenda.habit.open',
        text: 'Open',
        badge: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200',
    },
    // Never styled as a failure
    no_data: {
        key: 'agenda.habit.noData',
        text: 'No data',
        badge: 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300',
    },
    off: {
        key: 'agenda.habit.off',
        text: 'Day off',
        badge: 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300',
    },
};

const timeOf = (iso: string | null | undefined): string => {
    if (!iso) return '';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
    });
};

interface SectionProps {
    id: string;
    title: string;
    count?: number;
    defaultOpen?: boolean;
    children: React.ReactNode;
}

const Section: React.FC<SectionProps> = ({
    id,
    title,
    count,
    defaultOpen = true,
    children,
}) => {
    const [open, setOpen] = useState(defaultOpen);
    const Chevron = open ? ChevronDownIcon : ChevronRightIcon;
    const panelId = `agenda-panel-${id}`;
    return (
        <section data-testid={`agenda-${id}`} className="py-1.5">
            <button
                type="button"
                onClick={() => setOpen((v) => !v)}
                aria-expanded={open}
                aria-controls={open ? panelId : undefined}
                className="flex w-full items-center gap-1.5 text-left text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400"
            >
                <Chevron className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{title}</span>
                {count !== undefined && (
                    <span className="font-normal normal-case">({count})</span>
                )}
            </button>
            {open && (
                <div id={panelId} className="mt-1.5 pl-5">
                    {children}
                </div>
            )}
        </section>
    );
};

const TaskLine: React.FC<{ task: AgendaTask; extra?: React.ReactNode }> = ({
    task,
    extra,
}) => {
    const { t } = useTranslation();
    const rated = task.score !== null && task.score !== undefined;
    return (
        <li
            className="flex items-center gap-2 py-0.5 text-sm"
            data-testid="agenda-task"
        >
            <Link
                to={`/task/${task.uid}`}
                className="min-w-0 flex-1 truncate hover:underline"
            >
                {task.name}
            </Link>
            {extra}
            {task.hard_deadline && (
                <span
                    className="rounded bg-red-50 px-1.5 text-[11px] font-medium text-red-700 dark:bg-red-900/30 dark:text-red-300"
                    data-testid="agenda-hard-deadline"
                >
                    {t('agenda.hardDeadline', 'Hard deadline')}
                </span>
            )}
            <span
                className="shrink-0 text-[11px] text-gray-500 dark:text-gray-400"
                data-testid="agenda-ium"
                title={t(
                    'agenda.iumHint',
                    'Importance, urgency, meaningfulness (0-5)'
                )}
            >
                {rated
                    ? `I${task.importance ?? '-'} U${task.urgency ?? '-'} M${task.meaningfulness ?? '-'}`
                    : t('agenda.unrated', 'unrated')}
            </span>
            {rated && (
                <span
                    className={`shrink-0 rounded px-1.5 text-[11px] font-medium ${BAND_STYLES[task.band ?? 'low'] ?? BAND_STYLES.low}`}
                    data-testid="agenda-score"
                >
                    {Math.round(task.score as number)}
                </span>
            )}
        </li>
    );
};

const NativeHabitLine: React.FC<{ habit: AgendaHabit }> = ({ habit }) => {
    const { t } = useTranslation();
    const style = OUTCOME_STYLES[habit.outcome] ?? OUTCOME_STYLES.no_data;
    return (
        <li
            className="flex items-center gap-2 py-0.5 text-sm"
            data-testid="agenda-native-habit"
        >
            <span className="min-w-0 flex-1 truncate">{habit.name}</span>
            <span
                className={`shrink-0 rounded px-1.5 text-[11px] font-medium ${style.badge}`}
            >
                {t(style.key, style.text)}
            </span>
        </li>
    );
};

const DayAgenda: React.FC<DayAgendaProps> = ({
    date,
    defaultOpen = true,
    refreshKey,
    className = '',
}) => {
    const { t } = useTranslation();
    const [agenda, setAgenda] = useState<Agenda | null>(null);
    const [failed, setFailed] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const [open, setOpen] = useState(defaultOpen);

    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                const data = await fetchAgenda(date);
                if (cancelled) return;
                setAgenda(data ?? null);
                setFailed(!data);
            } catch {
                // The overview is an extra; the page works without it. Data
                // already shown stays until a read succeeds.
                if (!cancelled) setFailed(true);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [date, refreshKey, attempt]);

    if (!agenda && !failed) {
        // Keeps the place so the page does not jump when the overview arrives
        return (
            <div
                className={`min-h-[3.25rem] rounded-lg border border-gray-200 dark:border-gray-700 ${className}`}
                data-testid="day-agenda-loading"
                aria-live="polite"
                aria-busy="true"
            />
        );
    }

    if (!agenda) {
        return (
            <div
                className={`flex items-center gap-3 rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-600 dark:border-gray-700 dark:text-gray-300 ${className}`}
                data-testid="day-agenda-error"
                aria-live="polite"
            >
                <span>
                    {t('agenda.loadError', 'Could not load the day overview')}
                </span>
                <button
                    type="button"
                    onClick={() => {
                        setFailed(false);
                        setAttempt((n) => n + 1);
                    }}
                    className="rounded px-2 py-0.5 text-blue-600 hover:underline dark:text-blue-400"
                >
                    {t('agenda.retry', 'Retry')}
                </button>
            </div>
        );
    }

    const { summary, sources } = agenda;
    const native = agenda.habits.filter((h) => h.source === 'native');
    const anyhabitOn = sources.anyhabit.connected === true;
    const anyhabitHint =
        sources.anyhabit.status === 'error' ||
        sources.anyhabit.status === 'stale' ||
        sources.anyhabit.status === 'unavailable'
            ? sources.anyhabit.stale_since
                ? t(
                      'agenda.habitsStale',
                      'AnyHabit data is stale since {{time}}.',
                      { time: timeOf(sources.anyhabit.stale_since) }
                  )
                : t(
                      'agenda.habitsUnavailable',
                      'AnyHabit could not be read right now.'
                  )
            : null;
    const calendarOn = sources.calendar.enabled;
    const calendarStatus = sources.calendar.status;
    // With no feed there is nothing to list; with a failed read the page says
    // so instead of showing "0 events"
    const calendarShown = calendarOn && calendarStatus !== 'not_connected';
    const calendarReadable =
        calendarStatus === 'ok' || calendarStatus === 'stale';
    const calendarHint = sources.calendar.stale.length
        ? t('agenda.calendarStale', 'Stale calendars: {{names}}.', {
              names: sources.calendar.stale
                  .map(
                      (c) =>
                          `${c.feed_name} (${t(
                              'agenda.since',
                              'since {{time}}',
                              { time: timeOf(c.last_fetched_at) }
                          )})`
                  )
                  .join(', '),
          })
        : sources.calendar.status === 'error'
          ? t(
                'agenda.calendarUnavailable',
                'The calendar could not be read right now.'
            )
          : null;

    const habitsTotal = summary.habits.total;

    return (
        <div
            className={`rounded-lg border border-gray-200 bg-white px-3 py-2 dark:border-gray-700 dark:bg-gray-800 ${className}`}
            data-testid="day-agenda"
            aria-live="polite"
        >
            <button
                type="button"
                onClick={() => setOpen((v) => !v)}
                aria-expanded={open}
                aria-controls={open ? 'agenda-panel-body' : undefined}
                className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 text-left text-sm"
            >
                <span className="font-medium">
                    {t('agenda.title', 'Day overview')}
                </span>
                {/* Three separate numbers: tasks, habits, events */}
                <span data-testid="agenda-summary-tasks">
                    {t(
                        'agenda.summaryTasks',
                        'Tasks: {{today}} today, {{overdue}} overdue',
                        {
                            today: summary.tasks.today,
                            overdue: summary.tasks.overdue,
                        }
                    )}
                </span>
                {(anyhabitOn || habitsTotal > 0) && (
                    <span data-testid="agenda-summary-habits">
                        {t(
                            'agenda.summaryHabits',
                            'Habits: {{done}} of {{total}} done',
                            {
                                done: summary.habits.done,
                                total: habitsTotal,
                            }
                        )}
                    </span>
                )}
                {calendarShown && summary.events.total !== null && (
                    <span data-testid="agenda-summary-events">
                        {t('agenda.summaryEvents', 'Events: {{count}}', {
                            count: summary.events.total,
                        })}
                    </span>
                )}
                {open ? (
                    <ChevronDownIcon className="ml-auto h-4 w-4" />
                ) : (
                    <ChevronRightIcon className="ml-auto h-4 w-4" />
                )}
            </button>

            {open && (
                <div
                    id="agenda-panel-body"
                    className="mt-1 divide-y divide-gray-100 dark:divide-gray-700"
                >
                    {agenda.overdue.length > 0 && (
                        <Section
                            id="overdue"
                            title={t('agenda.overdue', 'Overdue')}
                            count={agenda.overdue.length}
                        >
                            <ul>
                                {agenda.overdue.map((task) => (
                                    <TaskLine
                                        key={task.uid}
                                        task={task}
                                        extra={
                                            <span className="shrink-0 text-[11px] text-red-600 dark:text-red-400">
                                                {t(
                                                    'agenda.daysOverdue',
                                                    '{{count}} d late',
                                                    {
                                                        count: task.days_overdue,
                                                    }
                                                )}
                                            </span>
                                        }
                                    />
                                ))}
                            </ul>
                        </Section>
                    )}

                    {agenda.tasks.length > 0 && (
                        <Section
                            id="tasks"
                            title={t('agenda.priorities', 'Priorities')}
                            count={agenda.tasks.length}
                        >
                            <ul>
                                {agenda.tasks.map((task) => (
                                    <TaskLine key={task.uid} task={task} />
                                ))}
                            </ul>
                        </Section>
                    )}

                    {agenda.deadlines.length > 0 && (
                        <Section
                            id="deadlines"
                            title={t(
                                'agenda.deadlines',
                                'Deadlines, next 7 days'
                            )}
                            count={agenda.deadlines.length}
                            // Hard deadlines are never folded away
                            defaultOpen={agenda.deadlines.some(
                                (task) => task.hard_deadline
                            )}
                        >
                            <ul>
                                {agenda.deadlines.map((task) => (
                                    <TaskLine
                                        key={task.uid}
                                        task={task}
                                        extra={
                                            <span className="shrink-0 text-[11px] text-gray-500 dark:text-gray-400">
                                                {task.due_date?.slice(0, 10)}
                                            </span>
                                        }
                                    />
                                ))}
                            </ul>
                        </Section>
                    )}

                    {(anyhabitOn || native.length > 0 || anyhabitHint) && (
                        <Section
                            id="habits"
                            title={t('agenda.habits', 'Habits')}
                            count={habitsTotal}
                        >
                            {anyhabitHint && (
                                <p
                                    className="mb-1 text-xs text-amber-700 dark:text-amber-300"
                                    data-testid="agenda-habits-stale"
                                >
                                    {anyhabitHint}
                                </p>
                            )}
                            {anyhabitOn && (
                                <TodayHabits date={agenda.date} compact />
                            )}
                            {native.length > 0 && (
                                <ul className="mt-1">
                                    {native.map((habit) => (
                                        <NativeHabitLine
                                            key={`native-${habit.id}`}
                                            habit={habit}
                                        />
                                    ))}
                                </ul>
                            )}
                        </Section>
                    )}

                    {calendarShown && (
                        <Section
                            id="events"
                            title={t('agenda.events', 'Calendar')}
                            count={agenda.events.length}
                        >
                            {calendarHint && (
                                <p
                                    className="mb-1 text-xs text-amber-700 dark:text-amber-300"
                                    data-testid="agenda-calendar-stale"
                                >
                                    {calendarHint}
                                </p>
                            )}
                            {!calendarReadable ? null : agenda.events.length ===
                              0 ? (
                                <p className="text-sm text-gray-500 dark:text-gray-400">
                                    {t(
                                        'agenda.noEvents',
                                        'No events for this day'
                                    )}
                                </p>
                            ) : (
                                <ul>
                                    {agenda.events.map((event) => (
                                        <li
                                            key={`${event.calendar.uid}-${event.uid}`}
                                            className="flex items-center gap-2 py-0.5 text-sm"
                                            data-testid="agenda-event"
                                            title={t(
                                                'agenda.readOnly',
                                                'Read-only: change it in your calendar'
                                            )}
                                        >
                                            <span className="w-24 shrink-0 text-xs text-gray-500 dark:text-gray-400">
                                                {event.all_day
                                                    ? t(
                                                          'agenda.allDay',
                                                          'All day'
                                                      )
                                                    : `${formatMinute(event.start_minute ?? 0)}-${formatMinute(event.end_minute ?? 0)}`}
                                            </span>
                                            <span className="min-w-0 flex-1 truncate">
                                                {event.title}
                                            </span>
                                            {event.stale && (
                                                <span className="shrink-0 text-[11px] text-amber-700 dark:text-amber-300">
                                                    {t(
                                                        'agenda.staleSince',
                                                        'stale since {{time}}',
                                                        {
                                                            time: timeOf(
                                                                event.stale_since
                                                            ),
                                                        }
                                                    )}
                                                </span>
                                            )}
                                            <CalendarBadge
                                                name={event.calendar.name}
                                                color={event.calendar.color}
                                            />
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </Section>
                    )}

                    {calendarShown && agenda.free_slots === null && (
                        <p
                            className="py-1.5 text-xs text-gray-500 dark:text-gray-400"
                            data-testid="agenda-free-unavailable"
                        >
                            {t(
                                'agenda.freeUnavailable',
                                'Free time is not shown because the calendar could not be read.'
                            )}
                        </p>
                    )}

                    {calendarShown && (agenda.free_slots?.length ?? 0) > 0 && (
                        <Section
                            id="free"
                            title={t('agenda.freeSlots', 'Free time')}
                            count={agenda.free_slots?.length}
                            defaultOpen={false}
                        >
                            <ul className="flex flex-wrap gap-1.5">
                                {(agenda.free_slots ?? []).map((slot) => (
                                    <li
                                        key={slot.start}
                                        className="rounded bg-gray-100 px-2 py-0.5 text-xs dark:bg-gray-700"
                                        data-testid="agenda-free-slot"
                                    >
                                        {slot.start}-{slot.end} (
                                        {formatDuration(slot.minutes)})
                                    </li>
                                ))}
                            </ul>
                        </Section>
                    )}

                    {agenda.conflicts.length > 0 && (
                        <Section
                            id="conflicts"
                            title={t('agenda.conflicts', 'Overlaps')}
                            count={agenda.conflicts.length}
                        >
                            <ul>
                                {agenda.conflicts.map((conflict, index) => (
                                    <li
                                        key={index}
                                        className="flex items-center gap-1.5 py-0.5 text-sm text-amber-900 dark:text-amber-200"
                                        data-testid="agenda-conflict"
                                    >
                                        <ExclamationTriangleIcon
                                            className="h-4 w-4 shrink-0"
                                            aria-hidden="true"
                                        />
                                        <span className="truncate">
                                            {conflict.a.title} /{' '}
                                            {conflict.b.title} (
                                            {formatDuration(
                                                conflict.overlap_minutes
                                            )}
                                            )
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        </Section>
                    )}
                </div>
            )}
        </div>
    );
};

export default DayAgenda;
