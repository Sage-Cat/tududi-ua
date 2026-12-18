import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import AnyHabitCard from '../AnyHabitCard';
import TodayHabits from '../TodayHabits';
import AnyHabitSection from '../AnyHabitSection';
import * as service from '../../../utils/anyhabitService';
import { AnyHabit } from '../../../utils/anyhabitService';

jest.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (key: string, fallback?: any, options?: any) => {
            const text = typeof fallback === 'string' ? fallback : key;
            return text.replace(/\{\{(\w+)\}\}/g, (_: string, name: string) =>
                String(options?.[name] ?? '')
            );
        },
    }),
}));

jest.mock('../../../utils/anyhabitService');

const mocked = service as jest.Mocked<typeof service>;

const habit = (over: Partial<AnyHabit> = {}): AnyHabit => ({
    habit_id: 11,
    name: 'Read',
    kind: 'build',
    unit: 'pages',
    color: null,
    stage: 'formation',
    stage_label: 'Formation',
    paused: false,
    due_today: true,
    date: '2026-12-18',
    status: 'no_data',
    reason: '',
    requirement: '>= 20 pages',
    minimum: null,
    progress: {
        recorded: 0,
        pending: 0,
        total: 0,
        target: 20,
        unit: 'pages',
        ratio: 0,
        entries: 0,
    },
    can_log: true,
    can_undo: false,
    can_mark: true,
    window: { window_days: 14, met_days: 3, missed_days: 1, no_data_days: 5 },
    success_rate_30: 0.8,
    last_days: [
        {
            date: '2026-12-17',
            status: 'success',
            amount: 20,
            marked: false,
            reason: '',
        },
        {
            date: '2026-12-18',
            status: 'no_data',
            amount: null,
            marked: false,
            reason: '',
        },
    ],
    pending_writes: [],
    synced_at: new Date().toISOString(),
    stale: false,
    ...over,
});

const noop = () => undefined;

const renderCard = (over: Partial<AnyHabit> = {}, props: any = {}) => {
    const handlers = {
        onLog: jest.fn(),
        onUndo: jest.fn(),
        onMark: jest.fn(),
        onRetryWrite: jest.fn(),
        onDiscardWrite: jest.fn(),
    };
    render(<AnyHabitCard habit={habit(over)} {...handlers} {...props} />);
    return handlers;
};

describe('AnyHabitCard', () => {
    it('shows the status, progress against the target and the streak', () => {
        renderCard({
            status: 'open',
            progress: {
                recorded: 8,
                pending: 0,
                total: 8,
                target: 20,
                unit: 'pages',
                ratio: 0.4,
                entries: 2,
            },
        });
        expect(screen.getByTestId('anyhabit-status')).toHaveTextContent('Open');
        expect(screen.getByTestId('anyhabit-progress')).toHaveTextContent(
            '8 / 20 pages'
        );
        expect(screen.getByTestId('anyhabit-progress')).toHaveTextContent(
            '2 records'
        );
        expect(screen.getByTestId('anyhabit-window')).toHaveTextContent(
            '3 of the last 14 days met'
        );
    });

    it.each([
        ['success', 'Done'],
        ['minimum', 'Minimum'],
        ['fail', 'Slip'],
        ['exception', 'Skipped'],
        ['no_data', 'No data'],
        ['open', 'Open'],
    ])('names the %s status', (status, label) => {
        renderCard({ status: status as any });
        expect(screen.getByTestId('anyhabit-status')).toHaveTextContent(label);
    });

    it('adds the typed amount, so a day can have several completions', () => {
        const { onLog } = renderCard();
        const input = screen.getByLabelText('Amount (pages)');
        fireEvent.change(input, { target: { value: '7,5' } });
        fireEvent.click(screen.getByRole('button', { name: /Add/ }));
        expect(onLog).toHaveBeenCalledWith(expect.anything(), 7.5);
        fireEvent.change(input, { target: { value: '0' } });
        expect(screen.getByRole('button', { name: /Add/ })).toBeDisabled();
    });

    it('checks in a habit without a quantity with one button', () => {
        const { onLog } = renderCard({ kind: 'boolean', unit: '' });
        expect(screen.queryByLabelText(/Amount/)).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: /Done/ }));
        expect(onLog).toHaveBeenCalledWith(expect.anything());
    });

    it('offers undo only when there is something to undo', () => {
        const { onUndo } = renderCard({ can_undo: true });
        fireEvent.click(screen.getByRole('button', { name: /Undo last/ }));
        expect(onUndo).toHaveBeenCalled();
    });

    it('does not offer undo or logging where they are not possible', () => {
        renderCard({ kind: 'quit', can_log: false, unit: '' });
        expect(screen.queryByRole('button', { name: /Undo last/ })).toBeNull();
        expect(screen.queryByRole('button', { name: /^Done$/ })).toBeNull();
        expect(screen.queryByRole('button', { name: /Add/ })).toBeNull();
        // but the day can still be marked
        expect(screen.getByText('Skip day')).toBeInTheDocument();
    });

    it('needs a reason to skip a day', () => {
        const { onMark } = renderCard();
        fireEvent.click(screen.getByText('Skip day'));
        const confirm = screen.getByRole('button', { name: 'Skip day' });
        expect(confirm).toBeDisabled();
        fireEvent.change(screen.getByLabelText('Reason'), {
            target: { value: 'ill' },
        });
        fireEvent.click(confirm);
        expect(onMark).toHaveBeenCalledWith(
            expect.anything(),
            'exception',
            'ill'
        );
    });

    it('marks a slip with a reason and removes a mark without one', () => {
        const slip = renderCard();
        fireEvent.click(screen.getByText('Mark a slip'));
        fireEvent.change(screen.getByLabelText('Reason'), {
            target: { value: 'cake' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Mark a slip' }));
        expect(slip.onMark).toHaveBeenCalledWith(
            expect.anything(),
            'fail',
            'cake'
        );
    });

    it('removes a mark with no reason', () => {
        document.body.innerHTML = '';
        const { onMark } = renderCard({ status: 'exception', reason: 'ill' });
        fireEvent.click(screen.getByText('Remove mark'));
        fireEvent.click(screen.getByRole('button', { name: 'Remove mark' }));
        expect(onMark).toHaveBeenCalledWith(expect.anything(), 'clear', '');
    });

    it('says a change is waiting and lets a refused one be retried or dropped', () => {
        const write = {
            uid: 'w1',
            kind: 'log' as const,
            status: 'failed' as const,
            attempts: 1,
            last_error: 'AnyHabit answered HTTP 422',
            amount: 3,
            mark_status: null,
        };
        const waiting = { ...write, uid: 'w2', status: 'pending' as const };
        const { onRetryWrite, onDiscardWrite } = renderCard({
            pending_writes: [write, waiting],
        });
        expect(screen.getByTestId('anyhabit-pending')).toHaveTextContent(
            'Waiting to sync'
        );
        expect(screen.getByTestId('anyhabit-refused')).toHaveTextContent(
            'HTTP 422'
        );
        fireEvent.click(screen.getByText('Try again'));
        expect(onRetryWrite).toHaveBeenCalledWith(write);
        fireEvent.click(screen.getByText('Discard'));
        expect(onDiscardWrite).toHaveBeenCalledWith(write);
    });

    it('does not show a pending indicator when nothing waits', () => {
        renderCard();
        expect(screen.queryByTestId('anyhabit-pending')).toBeNull();
    });

    it('shows another day from its history and turns the controls off', () => {
        renderCard({}, { date: '2026-12-17' });
        expect(screen.getByTestId('anyhabit-status')).toHaveTextContent('Done');
        expect(screen.queryByRole('button', { name: /Add/ })).toBeNull();
        expect(screen.queryByText('Skip day')).toBeNull();
    });
});

describe('TodayHabits', () => {
    beforeEach(() => {
        jest.resetAllMocks();
    });

    const load = (habits: AnyHabit[], connected = true) =>
        mocked.fetchAnyHabits.mockResolvedValue({
            connected,
            habits,
            sync_status: 'ok',
        });

    it('renders nothing while AnyHabit is not connected', async () => {
        load([], false);
        const { container } = render(<TodayHabits />);
        await waitFor(() => expect(mocked.fetchAnyHabits).toHaveBeenCalled());
        expect(container).toBeEmptyDOMElement();
    });

    it('lists only the habits due today', async () => {
        load([
            habit(),
            habit({ habit_id: 12, name: 'Swim', due_today: false }),
        ]);
        render(<TodayHabits />);
        expect(await screen.findByText('Read')).toBeInTheDocument();
        expect(screen.queryByText('Swim')).toBeNull();
    });

    it('records progress through the API and reloads', async () => {
        load([habit()]);
        mocked.logAnyHabitProgress.mockResolvedValue({} as any);
        render(<TodayHabits compact={false} />);
        await screen.findByText('Read');
        fireEvent.change(screen.getByLabelText('Amount (pages)'), {
            target: { value: '12' },
        });
        fireEvent.click(screen.getByRole('button', { name: /Add/ }));
        await waitFor(() =>
            expect(mocked.logAnyHabitProgress).toHaveBeenCalledWith(11, {
                amount: 12,
            })
        );
        await waitFor(() =>
            expect(mocked.fetchAnyHabits.mock.calls.length).toBeGreaterThan(1)
        );
    });

    it('undoes and marks through the API', async () => {
        load([habit({ can_undo: true })]);
        mocked.undoAnyHabitProgress.mockResolvedValue({} as any);
        mocked.markAnyHabitDay.mockResolvedValue({} as any);
        render(<TodayHabits />);
        await screen.findByText('Read');
        fireEvent.click(screen.getByRole('button', { name: /Undo last/ }));
        await waitFor(() =>
            expect(mocked.undoAnyHabitProgress).toHaveBeenCalledWith(11)
        );
        fireEvent.click(screen.getByText('Skip day'));
        fireEvent.change(screen.getByLabelText('Reason'), {
            target: { value: 'trip' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Skip day' }));
        await waitFor(() =>
            expect(mocked.markAnyHabitDay).toHaveBeenCalledWith(11, {
                status: 'exception',
                reason: 'trip',
            })
        );
    });

    it('shows the error when a write is refused, without losing the list', async () => {
        load([habit()]);
        mocked.logAnyHabitProgress.mockRejectedValue(new Error('Nope'));
        render(<TodayHabits />);
        await screen.findByText('Read');
        fireEvent.click(screen.getByRole('button', { name: /Add/ }));
        expect(await screen.findByRole('alert')).toHaveTextContent('Nope');
        expect(screen.getByText('Read')).toBeInTheDocument();
    });

    it('says when the last data is shown because AnyHabit is down', async () => {
        mocked.fetchAnyHabits.mockResolvedValue({
            connected: true,
            habits: [habit()],
            sync_status: 'error',
        });
        render(<TodayHabits />);
        expect(
            await screen.findByText(/could not be reached/)
        ).toBeInTheDocument();
    });
});

describe('AnyHabitSection', () => {
    beforeEach(() => {
        jest.resetAllMocks();
    });

    it('shows the waiting count, the rest folded away, and the link', async () => {
        mocked.fetchAnyHabits.mockResolvedValue({
            connected: true,
            sync_status: 'ok',
            habits: [
                habit({
                    pending_writes: [
                        {
                            uid: 'w',
                            kind: 'log',
                            status: 'pending',
                            attempts: 1,
                            last_error: null,
                            amount: 1,
                            mark_status: null,
                        },
                    ],
                }),
                habit({ habit_id: 12, name: 'Swim', due_today: false }),
            ],
        });
        render(
            <AnyHabitSection
                status={{
                    connected: true,
                    browser_url: 'https://anyhabit.example',
                    defaults: {
                        base_url: null,
                        browser_url: null,
                        webhook_available: false,
                    },
                }}
            />
        );
        expect(await screen.findByText('Read')).toBeInTheDocument();
        expect(screen.getByTestId('anyhabit-waiting')).toHaveTextContent(
            '1 changes waiting'
        );
        expect(screen.queryByText('Swim')).toBeNull();
        fireEvent.click(screen.getByText(/Not expected today \(1\)/));
        expect(screen.getByText('Swim')).toBeInTheDocument();
        expect(
            screen.getByRole('link', { name: /Open AnyHabit/ })
        ).toHaveAttribute('href', 'https://anyhabit.example');
        fireEvent.click(screen.getByText('Sync now'));
        await waitFor(() => expect(mocked.syncAnyHabit).toHaveBeenCalled());
    });
});

export {};
void noop;
