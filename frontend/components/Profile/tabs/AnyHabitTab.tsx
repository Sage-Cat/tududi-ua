import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowPathIcon, FireIcon } from '@heroicons/react/24/outline';
import { useToast } from '../../Shared/ToastContext';
import {
    AnyHabitStatus,
    connectAnyHabit,
    disconnectAnyHabit,
    fetchAnyHabitStatus,
    syncAnyHabit,
} from '../../../utils/anyhabitService';
import { getIntlLocale } from '../../../utils/dateUtils';

interface AnyHabitTabProps {
    isActive: boolean;
}

const AnyHabitTab: React.FC<AnyHabitTabProps> = ({ isActive }) => {
    const { t } = useTranslation();
    const { showSuccessToast, showErrorToast } = useToast();
    const [status, setStatus] = useState<AnyHabitStatus | null>(null);
    const [baseUrl, setBaseUrl] = useState('');
    const [browserUrl, setBrowserUrl] = useState('');
    const [token, setToken] = useState('');
    const [busy, setBusy] = useState(false);

    const load = async () => {
        try {
            const next = await fetchAnyHabitStatus();
            setStatus(next);
            setBaseUrl((current) => current || next.defaults.base_url || '');
            setBrowserUrl(
                (current) => current || next.defaults.browser_url || ''
            );
        } catch {
            showErrorToast(
                t('anyhabit.loadError', 'Could not load the AnyHabit status')
            );
        }
    };

    useEffect(() => {
        if (isActive) load();
    }, [isActive]);

    if (!isActive) return null;

    const formatTime = (value?: string | null) =>
        value
            ? new Date(value).toLocaleString(getIntlLocale())
            : t('anyhabit.never', 'never');

    const connect = async (event: React.FormEvent) => {
        event.preventDefault();
        setBusy(true);
        try {
            const next = await connectAnyHabit({
                base_url: baseUrl.trim(),
                token: token.trim(),
                browser_url: browserUrl.trim() || undefined,
            });
            setStatus(next);
            // The token is never shown again
            setToken('');
            showSuccessToast(t('anyhabit.connected', 'AnyHabit is connected'));
        } catch (error) {
            showErrorToast(
                error instanceof Error
                    ? error.message
                    : t('anyhabit.connectError', 'Could not connect')
            );
        } finally {
            setBusy(false);
        }
    };

    const syncNow = async () => {
        setBusy(true);
        try {
            const result = await syncAnyHabit();
            setStatus(result.status);
            showSuccessToast(t('anyhabit.synced', 'Synced with AnyHabit'));
        } catch (error) {
            showErrorToast(
                error instanceof Error
                    ? error.message
                    : t('anyhabit.syncError', 'Could not sync')
            );
            await load();
        } finally {
            setBusy(false);
        }
    };

    const disconnect = async () => {
        if (
            !window.confirm(
                t(
                    'anyhabit.disconnectConfirm',
                    'Disconnect AnyHabit? Your habits stay in AnyHabit; tududi forgets the connection.'
                )
            )
        ) {
            return;
        }
        setBusy(true);
        try {
            await disconnectAnyHabit();
            await load();
            showSuccessToast(
                t('anyhabit.disconnected', 'AnyHabit is disconnected')
            );
        } catch (error) {
            showErrorToast(
                error instanceof Error
                    ? error.message
                    : t('anyhabit.disconnectError', 'Could not disconnect')
            );
        } finally {
            setBusy(false);
        }
    };

    const inputClass =
        'w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100';

    return (
        <div>
            <h3 className="mb-6 flex items-center text-xl font-semibold text-gray-900 dark:text-white">
                <FireIcon className="mr-3 h-6 w-6 text-orange-500" />
                AnyHabit
            </h3>
            <p className="mb-6 text-sm text-gray-600 dark:text-gray-300">
                {t(
                    'anyhabit.description',
                    'Show your AnyHabit habits on the Habits page and record progress from tududi. AnyHabit stays the place where habits and their history live; tududi keeps only a copy.'
                )}
            </p>

            {!status ? (
                <p className="text-sm text-gray-500">
                    {t('common.loading', 'Loading...')}
                </p>
            ) : status.connected ? (
                <div className="space-y-4" data-testid="anyhabit-connected">
                    <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
                        <div>
                            <dt className="text-gray-500">
                                {t('anyhabit.server', 'Server')}
                            </dt>
                            <dd className="break-all text-gray-900 dark:text-gray-100">
                                {status.base_url}
                                {status.remote_version
                                    ? ` (${status.remote_version})`
                                    : ''}
                            </dd>
                        </div>
                        <div>
                            <dt className="text-gray-500">
                                {t('anyhabit.lastSync', 'Last sync')}
                            </dt>
                            <dd className="text-gray-900 dark:text-gray-100">
                                {formatTime(status.last_sync_at)}
                            </dd>
                        </div>
                        <div>
                            <dt className="text-gray-500">
                                {t('anyhabit.updates', 'Updates')}
                            </dt>
                            <dd className="text-gray-900 dark:text-gray-100">
                                {status.webhook?.mode === 'webhook'
                                    ? t(
                                          'anyhabit.viaWebhook',
                                          'Instantly (webhook) and a check every 5 minutes'
                                      )
                                    : status.webhook?.reason ===
                                        'registration_failed'
                                      ? t(
                                            'anyhabit.pollingFailed',
                                            'Every 5 minutes (the webhook could not be set up)'
                                        )
                                      : t(
                                            'anyhabit.pollingOnly',
                                            'Every 5 minutes (no callback address is configured on the server)'
                                        )}
                            </dd>
                        </div>
                        <div>
                            <dt className="text-gray-500">
                                {t('anyhabit.habitsCount', 'Active habits')}
                            </dt>
                            <dd className="text-gray-900 dark:text-gray-100">
                                {status.habits_count ?? 0}
                            </dd>
                        </div>
                    </dl>

                    {(status.pending_writes ?? 0) > 0 && (
                        <p className="text-sm text-amber-700 dark:text-amber-300">
                            {t(
                                'anyhabit.waitingCount',
                                '{{count}} changes waiting to sync',
                                { count: status.pending_writes }
                            )}
                        </p>
                    )}
                    {(status.failed_writes ?? 0) > 0 && (
                        <p className="text-sm text-red-700 dark:text-red-300">
                            {t(
                                'anyhabit.failedCount',
                                '{{count}} changes were refused by AnyHabit (see the Habits page)',
                                { count: status.failed_writes }
                            )}
                        </p>
                    )}
                    {status.status === 'error' && status.last_error && (
                        <p
                            role="alert"
                            className="rounded-md bg-red-50 p-3 text-sm text-red-800 dark:bg-red-900/30 dark:text-red-200"
                        >
                            {t('anyhabit.lastError', 'Last error')}:{' '}
                            {status.last_error}
                        </p>
                    )}

                    <div className="flex gap-3">
                        <button
                            type="button"
                            onClick={syncNow}
                            disabled={busy}
                            className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                        >
                            <ArrowPathIcon className="h-4 w-4" />
                            {t('anyhabit.syncNow', 'Sync now')}
                        </button>
                        <button
                            type="button"
                            onClick={disconnect}
                            disabled={busy}
                            className="rounded-md border border-red-300 px-3 py-2 text-sm text-red-700 hover:bg-red-50 disabled:opacity-50 dark:border-red-700 dark:text-red-300 dark:hover:bg-red-900/20"
                        >
                            {t('anyhabit.disconnect', 'Disconnect')}
                        </button>
                    </div>
                </div>
            ) : (
                <form
                    onSubmit={connect}
                    className="max-w-xl space-y-4"
                    data-testid="anyhabit-form"
                >
                    <div>
                        <label
                            htmlFor="anyhabit-url"
                            className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300"
                        >
                            {t('anyhabit.baseUrl', 'AnyHabit address')}
                        </label>
                        <input
                            id="anyhabit-url"
                            className={inputClass}
                            value={baseUrl}
                            onChange={(e) => setBaseUrl(e.target.value)}
                            placeholder="https://anyhabit.example.com"
                            autoComplete="off"
                        />
                        <p className="mt-1 text-xs text-gray-500">
                            {t(
                                'anyhabit.baseUrlHint',
                                'The address the tududi server uses to reach AnyHabit (an internal address works if the administrator allowed it).'
                            )}
                        </p>
                    </div>
                    <div>
                        <label
                            htmlFor="anyhabit-token"
                            className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300"
                        >
                            {t('anyhabit.token', 'Access token')}
                        </label>
                        <input
                            id="anyhabit-token"
                            type="password"
                            className={inputClass}
                            value={token}
                            onChange={(e) => setToken(e.target.value)}
                            placeholder="ahb_..."
                            autoComplete="off"
                        />
                        <p className="mt-1 text-xs text-gray-500">
                            {t(
                                'anyhabit.tokenHint',
                                'Create a read and write token in AnyHabit (Developer). It is stored encrypted and never shown again.'
                            )}
                        </p>
                    </div>
                    <div>
                        <label
                            htmlFor="anyhabit-browser-url"
                            className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300"
                        >
                            {t(
                                'anyhabit.browserUrl',
                                'Address in your browser (optional)'
                            )}
                        </label>
                        <input
                            id="anyhabit-browser-url"
                            className={inputClass}
                            value={browserUrl}
                            onChange={(e) => setBrowserUrl(e.target.value)}
                            placeholder="https://anyhabit.example.com"
                            autoComplete="off"
                        />
                        <p className="mt-1 text-xs text-gray-500">
                            {t(
                                'anyhabit.browserUrlHint',
                                'Used for the "Create a habit in AnyHabit" link.'
                            )}
                        </p>
                    </div>
                    <button
                        type="submit"
                        disabled={busy || !baseUrl.trim() || !token.trim()}
                        className="rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                    >
                        {t('anyhabit.connect', 'Connect')}
                    </button>
                </form>
            )}
        </div>
    );
};

export default AnyHabitTab;
