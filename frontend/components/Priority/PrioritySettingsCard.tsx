import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScaleIcon } from '@heroicons/react/24/outline';
import { useToast } from '../Shared/ToastContext';
import { FORM } from '../../constants/formClasses';
import {
    PrioritySettings,
    getPrioritySettings,
    resetPrioritySettings,
    savePrioritySettings,
} from '../../utils/priorityService';

// Weights, score bands and urgency rules of the three-dimensional priority.
const PrioritySettingsCard: React.FC = () => {
    const { t } = useTranslation();
    const { showSuccessToast, showErrorToast } = useToast();
    const [settings, setSettings] = useState<PrioritySettings | null>(null);
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        getPrioritySettings()
            .then((data) => setSettings(data.settings))
            .catch((error) => showErrorToast(error.message));
    }, []);

    if (!settings) return null;

    const setPart = <K extends keyof PrioritySettings>(
        key: K,
        value: PrioritySettings[K]
    ) => setSettings({ ...settings, [key]: value });

    const numberField = (
        label: string,
        value: number,
        onChange: (value: number) => void,
        props: { min: number; max: number; step?: number }
    ) => (
        <label className="flex flex-col gap-1 text-xs text-gray-600 dark:text-gray-400">
            {label}
            <input
                type="number"
                className={`${FORM.input} w-24`}
                value={value}
                min={props.min}
                max={props.max}
                step={props.step ?? 1}
                onChange={(e) => onChange(Number(e.target.value))}
            />
        </label>
    );

    const save = async () => {
        setSaving(true);
        try {
            const result = await savePrioritySettings(settings);
            setSettings(result.settings);
            showSuccessToast(
                t('priority.settingsSaved', 'Priority settings saved')
            );
        } catch (error) {
            showErrorToast((error as Error).message);
        } finally {
            setSaving(false);
        }
    };

    const reset = async () => {
        try {
            const result = await resetPrioritySettings();
            setSettings(result.settings);
        } catch (error) {
            showErrorToast((error as Error).message);
        }
    };

    const { weights, thresholds, eisenhower, urgency } = settings;
    const formula = `${weights.importance}×I + ${weights.urgency}×U + ${weights.meaningfulness}×M`;

    return (
        <section
            className="mb-6 rounded-xl bg-gray-50 p-5 dark:bg-gray-800/60"
            data-testid="priority-settings"
        >
            <div className="mb-4 flex items-start gap-3">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-100 text-blue-600 dark:bg-blue-900/40 dark:text-blue-300">
                    <ScaleIcon className="h-4 w-4" />
                </span>
                <div>
                    <h4 className="text-sm font-semibold text-gray-900 dark:text-white">
                        {t('priority.settingsTitle', 'Priority score')}
                    </h4>
                    <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                        {t(
                            'priority.settingsDescription',
                            'Score = ({{formula}}) scaled to 0-100. Importance, urgency and meaningfulness are rated 0-5.',
                            { formula }
                        )}
                    </p>
                </div>
            </div>

            <div className="space-y-4">
                <div className="flex flex-wrap gap-4">
                    {numberField(
                        t('priority.weightImportance', 'Importance weight'),
                        weights.importance,
                        (v) =>
                            setPart('weights', { ...weights, importance: v }),
                        { min: 0, max: 100 }
                    )}
                    {numberField(
                        t('priority.weightUrgency', 'Urgency weight'),
                        weights.urgency,
                        (v) => setPart('weights', { ...weights, urgency: v }),
                        { min: 0, max: 100 }
                    )}
                    {numberField(
                        t(
                            'priority.weightMeaningfulness',
                            'Meaningfulness weight'
                        ),
                        weights.meaningfulness,
                        (v) =>
                            setPart('weights', {
                                ...weights,
                                meaningfulness: v,
                            }),
                        { min: 0, max: 100 }
                    )}
                </div>
                <div className="flex flex-wrap gap-4">
                    {numberField(
                        t('priority.thresholdCritical', 'Critical from'),
                        thresholds.critical,
                        (v) =>
                            setPart('thresholds', {
                                ...thresholds,
                                critical: v,
                            }),
                        { min: 0, max: 100 }
                    )}
                    {numberField(
                        t('priority.thresholdHigh', 'High from'),
                        thresholds.high,
                        (v) =>
                            setPart('thresholds', { ...thresholds, high: v }),
                        { min: 0, max: 100 }
                    )}
                    {numberField(
                        t('priority.thresholdMedium', 'Medium from'),
                        thresholds.medium,
                        (v) =>
                            setPart('thresholds', { ...thresholds, medium: v }),
                        { min: 0, max: 100 }
                    )}
                </div>
                <div className="flex flex-wrap gap-4">
                    {numberField(
                        t('priority.importantMin', 'Matrix: important from'),
                        eisenhower.important_min,
                        (v) =>
                            setPart('eisenhower', {
                                ...eisenhower,
                                important_min: v,
                            }),
                        { min: 1, max: 5 }
                    )}
                    {numberField(
                        t('priority.urgentMin', 'Matrix: urgent from'),
                        eisenhower.urgent_min,
                        (v) =>
                            setPart('eisenhower', {
                                ...eisenhower,
                                urgent_min: v,
                            }),
                        { min: 1, max: 5 }
                    )}
                    {numberField(
                        t('priority.focusMinutes', 'Focus minutes a day'),
                        urgency.focus_minutes_per_day,
                        (v) =>
                            setPart('urgency', {
                                ...urgency,
                                focus_minutes_per_day: v,
                            }),
                        { min: 15, max: 1440, step: 15 }
                    )}
                </div>
                <label className="flex flex-col gap-1 text-xs text-gray-600 dark:text-gray-400">
                    {t(
                        'priority.horizons',
                        'Urgency 5,4,3,2,1 when the slack before the due date is at most (days)'
                    )}
                    <input
                        type="text"
                        className={`${FORM.input} w-56`}
                        defaultValue={urgency.horizons_days.join(', ')}
                        onBlur={(e) =>
                            setPart('urgency', {
                                ...urgency,
                                horizons_days: e.target.value
                                    .split(',')
                                    .map((v) => Number(v.trim())),
                            })
                        }
                    />
                </label>
                <div className="flex gap-2">
                    <button
                        type="button"
                        onClick={save}
                        disabled={saving}
                        className="rounded-lg bg-blue-600 px-3 py-1.5 text-sm text-white hover:bg-blue-700 disabled:opacity-50"
                    >
                        {t('common.save', 'Save')}
                    </button>
                    <button
                        type="button"
                        onClick={reset}
                        className="rounded-lg px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-200 dark:text-gray-300 dark:hover:bg-gray-700"
                    >
                        {t('priority.resetDefaults', 'Reset to 8 / 5 / 7')}
                    </button>
                </div>
            </div>
        </section>
    );
};

export default PrioritySettingsCard;
