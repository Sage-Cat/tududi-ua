import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useToast } from '../Shared/ToastContext';
import {
    TaskFeedSettings as Settings,
    fetchTaskFeed,
    revokeTaskFeed,
    rotateTaskFeed,
    updateTaskFeed,
} from '../../utils/calendarService';
import { getIntlLocale } from '../../utils/dateUtils';

// The Tududi task feed: an ICS address that other calendar apps (Proton,
// Apple, Thunderbird...) subscribe to, to see planned tasks and due dates.
// Read-only for them: tasks are created and changed in Tududi. The token is
// shown once, when the address is created or replaced.
const TaskFeedSettings: React.FC = () => {
    const { t } = useTranslation();
    const { showSuccessToast, showErrorToast } = useToast();
    const [settings, setSettings] = useState<Settings | null>(null);
    const [address, setAddress] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        fetchTaskFeed()
            .then(setSettings)
            .catch(() => undefined);
    }, []);

    const fail = () =>
        showErrorToast(
            t('profile.taskFeed.error', 'Could not change the task feed')
        );

    const handleCreate = async () => {
        setBusy(true);
        try {
            const created = await rotateTaskFeed();
            setSettings(created);
            setAddress(created.url);
        } catch {
            fail();
        } finally {
            setBusy(false);
        }
    };

    const handleRevoke = async () => {
        setBusy(true);
        try {
            await revokeTaskFeed();
            setSettings(
                (current) =>
                    current && {
                        ...current,
                        enabled: false,
                        token_hint: null,
                    }
            );
            setAddress(null);
        } catch {
            fail();
        } finally {
            setBusy(false);
        }
    };

    const handleOption = async (
        key: 'include_start_dates' | 'include_details',
        value: boolean
    ) => {
        try {
            setSettings(await updateTaskFeed({ [key]: value }));
        } catch {
            fail();
        }
    };

    const copy = async () => {
        if (!address) return;
        try {
            await navigator.clipboard.writeText(address);
            showSuccessToast(t('profile.taskFeed.copied', 'Address copied'));
        } catch {
            fail();
        }
    };

    if (!settings) return null;

    return (
        <section
            className="mt-8 space-y-4 rounded-lg border border-gray-200 p-5 dark:border-gray-700"
            data-testid="task-feed-settings"
        >
            <h4 className="text-base font-medium text-gray-900 dark:text-white">
                {t('profile.taskFeed.title', 'Tududi tasks in other calendars')}
            </h4>
            <p className="text-sm text-gray-600 dark:text-gray-300">
                {t(
                    'profile.taskFeed.description',
                    'A read-only calendar address with your planned tasks and due dates. Add it to Proton Calendar or any app that can subscribe to a link. Tasks are created in Tududi only; Proton refreshes the link every 4–16 hours. Calendars you connected above are never included.'
                )}
            </p>

            {settings.enabled ? (
                <>
                    {address ? (
                        <div className="space-y-2">
                            <p className="text-xs text-amber-700 dark:text-amber-400">
                                {t(
                                    'profile.taskFeed.shownOnce',
                                    'Copy the address now: it is not shown again. Anyone who has it can read your task names and dates.'
                                )}
                            </p>
                            <div className="flex gap-2">
                                <input
                                    readOnly
                                    value={address}
                                    onFocus={(e) => e.target.select()}
                                    aria-label={t(
                                        'profile.taskFeed.address',
                                        'Task feed address'
                                    )}
                                    className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 font-mono text-xs text-gray-900 dark:border-gray-600 dark:bg-gray-800 dark:text-white"
                                />
                                <button
                                    type="button"
                                    onClick={() => void copy()}
                                    className="rounded-md bg-blue-600 px-3 text-sm font-medium text-white hover:bg-blue-500"
                                >
                                    {t('profile.taskFeed.copy', 'Copy')}
                                </button>
                            </div>
                        </div>
                    ) : (
                        <p className="text-sm text-gray-600 dark:text-gray-300">
                            {t(
                                'profile.taskFeed.active',
                                'The feed is on (address ends in …{{hint}}).',
                                { hint: settings.token_hint }
                            )}{' '}
                            {settings.last_used_at
                                ? t(
                                      'profile.taskFeed.lastUsed',
                                      'Last read {{time}}.',
                                      {
                                          time: new Date(
                                              settings.last_used_at
                                          ).toLocaleString(getIntlLocale()),
                                      }
                                  )
                                : t(
                                      'profile.taskFeed.neverUsed',
                                      'Not read yet.'
                                  )}
                        </p>
                    )}

                    <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
                        <input
                            type="checkbox"
                            checked={settings.include_start_dates}
                            onChange={(e) =>
                                void handleOption(
                                    'include_start_dates',
                                    e.target.checked
                                )
                            }
                        />
                        {t(
                            'profile.taskFeed.startDates',
                            'Also show task start dates'
                        )}
                    </label>
                    <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
                        <input
                            type="checkbox"
                            checked={settings.include_details}
                            onChange={(e) =>
                                void handleOption(
                                    'include_details',
                                    e.target.checked
                                )
                            }
                        />
                        {t(
                            'profile.taskFeed.details',
                            'Include the project name (otherwise only task names, dates and a link)'
                        )}
                    </label>

                    <div className="flex gap-2">
                        <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleCreate()}
                            className="rounded-md border border-gray-300 px-3 py-2 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700"
                        >
                            {t(
                                'profile.taskFeed.rotate',
                                'Replace the address'
                            )}
                        </button>
                        <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleRevoke()}
                            className="rounded-md px-3 py-2 text-sm text-red-600 hover:bg-red-50 disabled:opacity-50 dark:hover:bg-gray-700"
                        >
                            {t('profile.taskFeed.revoke', 'Turn off')}
                        </button>
                    </div>
                </>
            ) : (
                <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleCreate()}
                    className="inline-flex min-h-[40px] items-center rounded-md bg-blue-600 px-4 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-50"
                >
                    {t('profile.taskFeed.create', 'Create the address')}
                </button>
            )}
        </section>
    );
};

export default TaskFeedSettings;
