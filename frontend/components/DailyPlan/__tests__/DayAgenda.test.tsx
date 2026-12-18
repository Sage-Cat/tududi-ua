import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import DayAgenda from '../DayAgenda';
import { Agenda, fetchAgenda } from '../../../utils/agendaService';

jest.mock('react-i18next', () => {
    const t = (
        _key: string,
        fallback: string | Record<string, unknown>,
        values?: Record<string, unknown>
    ) => {
        const options = typeof fallback === 'object' ? fallback : values;
        const text = typeof fallback === 'string' ? fallback : _key;
        return text.replace(/{{(\w+)}}/g, (_m, name) =>
            String(options?.[name] ?? '')
        );
    };
    return { useTranslation: () => ({ t, i18n: { language: 'en' } }) };
});

jest.mock('react-router-dom', () => ({
    Link: ({ children, to, ...rest }: any) => (
        <a href={to} {...rest}>
            {children}
        </a>
    ),
}));

jest.mock('../../../utils/agendaService');
jest.mock('../../AnyHabit/TodayHabits', () => ({
    __esModule: true,
    default: () => <div data-testid="today-habits-mounted" />,
}));

const mocked = fetchAgenda as jest.MockedFunction<typeof fetchAgenda>;

const task = (over: Record<string, unknown> = {}) => ({
    uid: 't1',
    name: 'Write report',
    status: 'not_started',
    due_date: '2026-12-18',
    hard_deadline: false,
    importance: 4,
    urgency: 3,
    meaningfulness: 5,
    score: 78.4,
    band: 'high',
    is_critical: false,
    ...over,
});

const agenda = (over: Partial<Agenda> = {}): Agenda =>
    ({
        date: '2026-12-18',
        summary: {
            tasks: { today: 1, overdue: 1, deadlines: 1, hard_deadlines: 1 },
            habits: {
                total: 3,
                done: 1,
                failed: 0,
                skipped: 0,
                open: 1,
                no_data: 1,
            },
            events: { total: 1, timed: 1, conflicts: 1, free_minutes: 120 },
        },
        tasks: [task()],
        overdue: [task({ uid: 't2', name: 'Late one', days_overdue: 2 })],
        deadlines: [
            task({
                uid: 't3',
                name: 'Contract',
                hard_deadline: true,
                due_date: '2026-12-22T00:00:00.000Z',
            }),
        ],
        events: [
            {
                uid: 'e1',
                title: 'Planning meeting',
                date: '2026-12-18',
                all_day: false,
                start_minute: 600,
                end_minute: 660,
                read_only: true,
                calendar: { uid: 'c1', name: 'Proton work', color: null },
                stale: false,
                stale_since: null,
            },
        ],
        free_slots: [{ start: '11:00', end: '13:00', minutes: 120 }],
        conflicts: [
            {
                kind: 'event_event',
                overlap_minutes: 30,
                a: { title: 'Planning meeting', start: '10:00', end: '11:00' },
                b: { title: 'Vendor call', start: '10:30', end: '11:30' },
            },
        ],
        habits: [
            {
                source: 'native',
                id: 'h1',
                name: 'Stretch',
                kind: 'build',
                unit: '',
                date: '2026-12-18',
                status: 'done',
                outcome: 'done',
                reason: '',
                progress: null,
                pending_writes: 0,
                synced_at: null,
                stale: false,
            },
            {
                source: 'anyhabit',
                id: 11,
                name: 'Read',
                kind: 'build',
                unit: 'pages',
                date: '2026-12-18',
                status: 'no_data',
                outcome: 'no_data',
                reason: '',
                progress: null,
                pending_writes: 0,
                synced_at: null,
                stale: false,
            },
        ],
        sources: {
            anyhabit: { connected: true, status: 'ok' },
            calendar: { enabled: true, status: 'ok', stale: [] },
        },
        ...over,
    }) as unknown as Agenda;

describe('DayAgenda', () => {
    beforeEach(() => mocked.mockReset());

    it('keeps tasks, habits and events as three separate numbers', async () => {
        mocked.mockResolvedValue(agenda());
        render(<DayAgenda date="2026-12-18" />);

        expect(await screen.findByTestId('day-agenda')).toBeInTheDocument();
        expect(screen.getByTestId('agenda-summary-tasks')).toHaveTextContent(
            'Tasks: 1 today, 1 overdue'
        );
        expect(screen.getByTestId('agenda-summary-habits')).toHaveTextContent(
            'Habits: 1 of 3 done'
        );
        expect(screen.getByTestId('agenda-summary-events')).toHaveTextContent(
            'Events: 1'
        );
    });

    it('shows the I/U/M and score of a task, and marks hard deadlines', async () => {
        mocked.mockResolvedValue(agenda());
        render(<DayAgenda date="2026-12-18" />);

        const rows = await screen.findAllByTestId('agenda-task');
        const report = rows.find((r) =>
            r.textContent?.includes('Write report')
        );
        expect(report).toHaveTextContent('I4 U3 M5');
        expect(report).toHaveTextContent('78');
        expect(screen.getByText('Late one')).toBeInTheDocument();
        expect(screen.getByTestId('agenda-hard-deadline')).toBeInTheDocument();
    });

    it('lists events as read-only with their calendar, free slots and overlaps', async () => {
        mocked.mockResolvedValue(agenda());
        render(<DayAgenda date="2026-12-18" />);

        const event = await screen.findByTestId('agenda-event');
        expect(event).toHaveTextContent('Planning meeting');
        expect(event).toHaveAttribute(
            'title',
            expect.stringMatching(/Read-only/)
        );
        expect(screen.getByTestId('calendar-badge')).toHaveTextContent(
            'Proton work'
        );
        expect(screen.getByTestId('agenda-conflict')).toHaveTextContent(
            'Planning meeting / Vendor call'
        );
        // Free time is folded away until opened
        expect(screen.queryByTestId('agenda-free-slot')).toBeNull();
        fireEvent.click(screen.getByText('Free time'));
        expect(screen.getByTestId('agenda-free-slot')).toHaveTextContent(
            '11:00-13:00'
        );
    });

    it('mounts AnyHabit habits through TodayHabits and shows native ones apart', async () => {
        mocked.mockResolvedValue(agenda());
        render(<DayAgenda date="2026-12-18" />);

        expect(
            await screen.findByTestId('today-habits-mounted')
        ).toBeInTheDocument();
        const native = screen.getAllByTestId('agenda-native-habit');
        expect(native).toHaveLength(1);
        expect(native[0]).toHaveTextContent('Stretch');
        expect(native[0]).toHaveTextContent('Done');
    });

    it('shows a native habit without data as no data, not as a failure', async () => {
        const base = agenda();
        mocked.mockResolvedValue({
            ...base,
            habits: [
                { ...base.habits[0], outcome: 'no_data', status: 'no_data' },
            ],
        });
        render(<DayAgenda date="2026-12-18" />);

        const row = await screen.findByTestId('agenda-native-habit');
        expect(row).toHaveTextContent('No data');
        expect(row).not.toHaveTextContent(/fail/i);
    });

    it('says when AnyHabit or a calendar is stale, and since when', async () => {
        const base = agenda();
        mocked.mockResolvedValue({
            ...base,
            sources: {
                anyhabit: {
                    connected: true,
                    status: 'error',
                    stale_since: '2026-12-18T08:00:00.000Z',
                },
                calendar: {
                    enabled: true,
                    status: 'stale',
                    stale: [
                        {
                            feed_name: 'Proton work',
                            last_fetched_at: '2026-12-17T08:00:00.000Z',
                        },
                    ],
                },
            },
            events: [
                {
                    ...base.events[0],
                    stale: true,
                    stale_since: '2026-12-17T08:00:00.000Z',
                },
            ],
        });
        render(<DayAgenda date="2026-12-18" />);

        expect(
            await screen.findByTestId('agenda-habits-stale')
        ).toHaveTextContent(/AnyHabit data is stale since/);
        expect(screen.getByTestId('agenda-calendar-stale')).toHaveTextContent(
            /Proton work/
        );
        expect(screen.getByTestId('agenda-event')).toHaveTextContent(
            /stale since/
        );
    });

    it('drops the habit and calendar sections when neither is connected', async () => {
        const base = agenda();
        mocked.mockResolvedValue({
            ...base,
            habits: [],
            events: [],
            free_slots: [],
            conflicts: [],
            summary: {
                ...base.summary,
                habits: { ...base.summary.habits, total: 0, done: 0 },
            },
            sources: {
                anyhabit: { connected: false, status: 'not_connected' },
                calendar: { enabled: false, status: 'disabled', stale: [] },
            },
        });
        render(<DayAgenda date="2026-12-18" />);

        await screen.findByTestId('day-agenda');
        expect(screen.queryByTestId('agenda-habits')).toBeNull();
        expect(screen.queryByTestId('agenda-events')).toBeNull();
        expect(screen.queryByTestId('agenda-summary-habits')).toBeNull();
        expect(screen.queryByTestId('agenda-summary-events')).toBeNull();
        expect(screen.queryByTestId('today-habits-mounted')).toBeNull();
    });

    it('says so, with a retry, when the overview cannot be loaded', async () => {
        mocked.mockRejectedValueOnce(new Error('down'));
        mocked.mockResolvedValue(agenda());
        render(<DayAgenda date="2026-12-18" />);

        expect(await screen.findByTestId('day-agenda-error')).toHaveTextContent(
            'Could not load the day overview'
        );
        fireEvent.click(screen.getByText('Retry'));
        expect(await screen.findByTestId('day-agenda')).toBeInTheDocument();
        expect(mocked).toHaveBeenCalledTimes(2);
    });

    it('holds its place while loading', () => {
        mocked.mockReturnValue(new Promise(() => {}));
        render(<DayAgenda date="2026-12-18" />);

        expect(screen.getByTestId('day-agenda-loading')).toHaveAttribute(
            'aria-live',
            'polite'
        );
    });

    it('reads again when the refresh key changes', async () => {
        mocked.mockResolvedValue(agenda());
        const { rerender } = render(
            <DayAgenda date="2026-12-18" refreshKey={1} />
        );
        await screen.findByTestId('day-agenda');
        rerender(<DayAgenda date="2026-12-18" refreshKey={2} />);
        await waitFor(() => expect(mocked).toHaveBeenCalledTimes(2));
        // What was shown stays while it reads
        expect(screen.getByTestId('day-agenda')).toBeInTheDocument();
    });

    it('shows the habits section with a hint when AnyHabit cannot be read', async () => {
        const base = agenda();
        mocked.mockResolvedValue({
            ...base,
            habits: [],
            summary: {
                ...base.summary,
                habits: { ...base.summary.habits, total: 0, done: 0 },
            },
            sources: {
                anyhabit: { connected: null, status: 'unavailable' },
                calendar: base.sources.calendar,
            },
        });
        render(<DayAgenda date="2026-12-18" />);

        expect(await screen.findByTestId('agenda-habits')).toBeInTheDocument();
        expect(screen.getByTestId('agenda-habits-stale')).toHaveTextContent(
            /could not be read/
        );
        expect(screen.queryByTestId('today-habits-mounted')).toBeNull();
    });

    it('does not turn a failed calendar read into zero events or free time', async () => {
        const base = agenda();
        mocked.mockResolvedValue({
            ...base,
            events: [],
            free_slots: null,
            free_slots_unavailable: 'calendar_unavailable',
            conflicts: [],
            summary: {
                ...base.summary,
                events: {
                    total: null,
                    timed: null,
                    conflicts: null,
                    free_minutes: null,
                },
            },
            sources: {
                anyhabit: base.sources.anyhabit,
                calendar: { enabled: true, status: 'error', stale: [] },
            },
        });
        render(<DayAgenda date="2026-12-18" />);

        expect(
            await screen.findByTestId('agenda-calendar-stale')
        ).toHaveTextContent(/could not be read/);
        expect(screen.queryByTestId('agenda-summary-events')).toBeNull();
        expect(screen.queryByText('No events for this day')).toBeNull();
        expect(
            screen.getByTestId('agenda-free-unavailable')
        ).toBeInTheDocument();
        expect(screen.queryByTestId('agenda-free-slot')).toBeNull();
    });

    it('leaves the calendar out when no calendar is connected', async () => {
        const base = agenda();
        mocked.mockResolvedValue({
            ...base,
            events: [],
            free_slots: null,
            free_slots_unavailable: 'no_calendar',
            conflicts: [],
            summary: {
                ...base.summary,
                events: {
                    total: null,
                    timed: null,
                    conflicts: null,
                    free_minutes: null,
                },
            },
            sources: {
                anyhabit: base.sources.anyhabit,
                calendar: { enabled: true, status: 'not_connected', stale: [] },
            },
        });
        render(<DayAgenda date="2026-12-18" />);

        await screen.findByTestId('day-agenda');
        expect(screen.queryByTestId('agenda-events')).toBeNull();
        expect(screen.queryByTestId('agenda-free-unavailable')).toBeNull();
        expect(screen.queryByTestId('agenda-summary-events')).toBeNull();
    });

    it('wires the toggles to the panels they open', async () => {
        mocked.mockResolvedValue(agenda());
        render(<DayAgenda date="2026-12-18" />);

        const toggle = (await screen.findByText('Priorities')).closest(
            'button'
        ) as HTMLElement;
        expect(toggle).toHaveAttribute('aria-expanded', 'true');
        const panel = toggle.getAttribute('aria-controls') as string;
        expect(document.getElementById(panel)).not.toBeNull();
    });

    it('folds away from the summary line and per section', async () => {
        mocked.mockResolvedValue(agenda());
        render(<DayAgenda date="2026-12-18" defaultOpen={false} />);

        await screen.findByTestId('day-agenda');
        expect(screen.queryByTestId('agenda-tasks')).toBeNull();
        fireEvent.click(screen.getByText('Day overview'));
        expect(screen.getByTestId('agenda-tasks')).toBeInTheDocument();
        expect(screen.getByText('Write report')).toBeInTheDocument();
        fireEvent.click(screen.getByText('Priorities'));
        expect(screen.queryByText('Write report')).toBeNull();
    });
});
