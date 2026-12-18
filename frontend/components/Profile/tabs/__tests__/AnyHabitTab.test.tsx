import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import AnyHabitTab from '../AnyHabitTab';
import * as service from '../../../../utils/anyhabitService';

jest.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (key: string, fallback?: any, options?: any) =>
            (typeof fallback === 'string' ? fallback : key).replace(
                /\{\{(\w+)\}\}/g,
                (_: string, name: string) => String(options?.[name] ?? '')
            ),
    }),
}));

jest.mock('../../../../utils/dateUtils', () => ({
    getIntlLocale: () => 'en-US',
}));

const toast = { showSuccessToast: jest.fn(), showErrorToast: jest.fn() };
jest.mock('../../../Shared/ToastContext', () => ({
    useToast: () => toast,
}));

jest.mock('../../../../utils/anyhabitService');
const mocked = service as jest.Mocked<typeof service>;

const defaults = {
    base_url: 'http://anyhabit-backend:8000',
    browser_url: null,
    webhook_available: true,
};

describe('AnyHabitTab', () => {
    beforeEach(() => {
        jest.resetAllMocks();
        window.confirm = jest.fn(() => true);
    });

    it('connects with the address and token, then never shows the token', async () => {
        mocked.fetchAnyHabitStatus.mockResolvedValue({
            connected: false,
            defaults,
        });
        mocked.connectAnyHabit.mockResolvedValue({
            connected: true,
            base_url: 'http://anyhabit-backend:8000',
            status: 'ok',
            webhook: {
                mode: 'webhook',
                registered: true,
                reason: null,
                last_event_at: null,
            },
            habits_count: 4,
            last_sync_at: '2026-12-18T10:00:00Z',
            defaults,
        });
        render(<AnyHabitTab isActive />);
        const url = await screen.findByLabelText('AnyHabit address');
        expect(url).toHaveValue('http://anyhabit-backend:8000');
        fireEvent.change(screen.getByLabelText('Access token'), {
            target: { value: 'ahb_secret' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
        await waitFor(() =>
            expect(mocked.connectAnyHabit).toHaveBeenCalledWith({
                base_url: 'http://anyhabit-backend:8000',
                token: 'ahb_secret',
                browser_url: undefined,
            })
        );
        expect(
            await screen.findByTestId('anyhabit-connected')
        ).toBeInTheDocument();
        expect(document.body.textContent).not.toContain('ahb_secret');
        expect(screen.getByText(/Instantly \(webhook\)/)).toBeInTheDocument();
    });

    it('shows the error and keeps the form when connecting fails', async () => {
        mocked.fetchAnyHabitStatus.mockResolvedValue({
            connected: false,
            defaults,
        });
        mocked.connectAnyHabit.mockRejectedValue(
            new Error('AnyHabit rejected the token')
        );
        render(<AnyHabitTab isActive />);
        await screen.findByLabelText('Access token');
        fireEvent.change(screen.getByLabelText('Access token'), {
            target: { value: 'bad' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
        await waitFor(() =>
            expect(toast.showErrorToast).toHaveBeenCalledWith(
                'AnyHabit rejected the token'
            )
        );
        expect(screen.getByTestId('anyhabit-form')).toBeInTheDocument();
    });

    it('shows status, errors and pending changes, and syncs and disconnects', async () => {
        const connected = {
            connected: true,
            base_url: 'http://anyhabit-backend:8000',
            status: 'error' as const,
            last_error: 'AnyHabit is not reachable',
            webhook: {
                mode: 'polling' as const,
                registered: false,
                reason: 'callback_not_configured',
                last_event_at: null,
            },
            pending_writes: 2,
            failed_writes: 1,
            habits_count: 3,
            last_sync_at: null,
            defaults,
        };
        mocked.fetchAnyHabitStatus.mockResolvedValue(connected);
        mocked.syncAnyHabit.mockResolvedValue({
            status: { ...connected, status: 'ok', last_error: null },
        });
        mocked.disconnectAnyHabit.mockResolvedValue({ connected: false });
        render(<AnyHabitTab isActive />);
        expect(await screen.findByRole('alert')).toHaveTextContent(
            'AnyHabit is not reachable'
        );
        expect(screen.getByText(/2 changes waiting/)).toBeInTheDocument();
        expect(screen.getByText(/1 changes were refused/)).toBeInTheDocument();
        expect(screen.getByText(/no callback address/)).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: /Sync now/ }));
        await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());

        fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
        await waitFor(() =>
            expect(mocked.disconnectAnyHabit).toHaveBeenCalled()
        );
    });
});
