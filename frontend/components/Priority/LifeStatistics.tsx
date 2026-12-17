import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    LifeStatistics as Stats,
    getLifeStatistics,
} from '../../utils/priorityService';

const PERIODS = ['day', 'week', 'month', 'year'] as const;
const COUNTS: Record<string, number> = { day: 14, week: 8, month: 12, year: 3 };

const heading =
    'text-xs font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500 mb-3';
const card = 'bg-white dark:bg-gray-900 rounded-lg shadow p-4';

const rate = (value: number | null) => (value === null ? '–' : `${value}%`);

// Completions next to what they were worth: how many were important or
// meaningful and the score they carried, plus backlog growth and balance.
const LifeStatistics: React.FC = () => {
    const { t } = useTranslation();
    const [period, setPeriod] = useState<(typeof PERIODS)[number]>('week');
    const [stats, setStats] = useState<Stats | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;
        setError(null);
        getLifeStatistics(period, COUNTS[period])
            .then((data) => !cancelled && setStats(data))
            .catch((e) => !cancelled && setError((e as Error).message));
        return () => {
            cancelled = true;
        };
    }, [period]);

    const periodLabel: Record<string, string> = {
        day: t('lifeStats.day', 'Days'),
        week: t('lifeStats.week', 'Weeks'),
        month: t('lifeStats.month', 'Months'),
        year: t('lifeStats.year', 'Years'),
    };

    return (
        <div data-testid="life-statistics">
            <div className="flex items-center justify-between mb-3">
                <h3 className={heading.replace(' mb-3', '')}>
                    {t('lifeStats.title', 'Life statistics')}
                </h3>
                <div className="flex gap-1" role="tablist">
                    {PERIODS.map((p) => (
                        <button
                            key={p}
                            type="button"
                            role="tab"
                            aria-selected={period === p}
                            onClick={() => setPeriod(p)}
                            className={`px-2 py-0.5 rounded text-xs ${
                                period === p
                                    ? 'bg-blue-600 text-white'
                                    : 'text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800'
                            }`}
                        >
                            {periodLabel[p]}
                        </button>
                    ))}
                </div>
            </div>

            {error && <p className="text-sm text-red-600">{error}</p>}
            {stats && (
                <div className="space-y-4">
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                        {[
                            {
                                label: t('lifeStats.completed', 'Completed'),
                                value: stats.totals.completed_in_range.count,
                            },
                            {
                                label: t(
                                    'lifeStats.valueCompleted',
                                    'Score completed'
                                ),
                                value: stats.totals.completed_in_range
                                    .score_sum,
                            },
                            {
                                label: t(
                                    'lifeStats.highImportanceRate',
                                    'High-importance done'
                                ),
                                value: rate(
                                    stats.high_value_completion.high_importance
                                        .completion_rate
                                ),
                            },
                            {
                                label: t(
                                    'lifeStats.highMeaningfulnessRate',
                                    'High-meaningfulness done'
                                ),
                                value: rate(
                                    stats.high_value_completion
                                        .high_meaningfulness.completion_rate
                                ),
                            },
                        ].map((tile) => (
                            <div key={tile.label} className={card}>
                                <div className="text-2xl font-light tabular-nums">
                                    {tile.value}
                                </div>
                                <div className="text-xs text-gray-500 dark:text-gray-400">
                                    {tile.label}
                                </div>
                            </div>
                        ))}
                    </div>

                    <div className={`${card} overflow-x-auto`}>
                        <table className="w-full text-xs tabular-nums">
                            <thead className="text-gray-500 dark:text-gray-400">
                                <tr>
                                    <th className="text-left font-medium py-1">
                                        {periodLabel[period]}
                                    </th>
                                    <th className="text-right font-medium">
                                        {t('lifeStats.created', 'Created')}
                                    </th>
                                    <th className="text-right font-medium">
                                        {t('lifeStats.completed', 'Completed')}
                                    </th>
                                    <th className="text-right font-medium">
                                        {t('lifeStats.highI', 'High I')}
                                    </th>
                                    <th className="text-right font-medium">
                                        {t('lifeStats.highM', 'High M')}
                                    </th>
                                    <th className="text-right font-medium">
                                        {t('lifeStats.score', 'Score')}
                                    </th>
                                    <th className="text-right font-medium">
                                        {t('lifeStats.routine', 'Routine')}
                                    </th>
                                    <th className="text-right font-medium">
                                        {t('lifeStats.backlog', 'Backlog')}
                                    </th>
                                    <th className="text-right font-medium">
                                        {t('lifeStats.overdue', 'Overdue')}
                                    </th>
                                </tr>
                            </thead>
                            <tbody>
                                {[...stats.timeline].reverse().map((row) => (
                                    <tr
                                        key={row.label}
                                        className="border-t border-gray-100 dark:border-gray-800"
                                    >
                                        <td className="py-1">{row.label}</td>
                                        <td className="text-right">
                                            {row.created}
                                        </td>
                                        <td className="text-right">
                                            {row.completed}
                                        </td>
                                        <td className="text-right">
                                            {
                                                row.completed_value
                                                    .high_importance
                                            }
                                        </td>
                                        <td className="text-right">
                                            {
                                                row.completed_value
                                                    .high_meaningfulness
                                            }
                                        </td>
                                        <td className="text-right">
                                            {row.completed_value.score_sum}
                                        </td>
                                        <td className="text-right">
                                            {row.routine_completions}
                                        </td>
                                        <td className="text-right">
                                            {row.backlog_at_end}
                                            <span
                                                className={
                                                    row.backlog_change > 0
                                                        ? 'text-orange-500 ml-1'
                                                        : 'text-gray-400 ml-1'
                                                }
                                            >
                                                {row.backlog_change > 0
                                                    ? '+'
                                                    : ''}
                                                {row.backlog_change}
                                            </span>
                                        </td>
                                        <td className="text-right">
                                            {row.overdue_at_end}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className={card}>
                            <h4 className="text-sm font-medium mb-2">
                                {t(
                                    'lifeStats.distribution',
                                    'Open tasks by priority'
                                )}
                            </h4>
                            <ul className="text-xs space-y-1">
                                {Object.entries(
                                    stats.priority_distribution.bands
                                ).map(([band, count]) => (
                                    <li
                                        key={band}
                                        className="flex justify-between"
                                    >
                                        <span>
                                            {t(`priority.band.${band}`, band)}
                                        </span>
                                        <span className="tabular-nums">
                                            {count}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        </div>
                        <div className={card}>
                            <h4 className="text-sm font-medium mb-2">
                                {t(
                                    'lifeStats.neglected',
                                    'Open work untouched for {{days}} days',
                                    {
                                        days: stats.neglected.days,
                                    }
                                )}
                            </h4>
                            {stats.neglected.areas.length +
                                stats.neglected.projects.length ===
                            0 ? (
                                <p className="text-xs text-gray-500">
                                    {t(
                                        'lifeStats.nothingNeglected',
                                        'Nothing neglected.'
                                    )}
                                </p>
                            ) : (
                                <ul className="text-xs space-y-1">
                                    {stats.neglected.areas.map((a) => (
                                        <li key={a.uid}>
                                            {a.name} · {a.open_tasks}
                                        </li>
                                    ))}
                                    {stats.neglected.projects.map((p) => (
                                        <li key={p.uid}>
                                            {p.area ? `${p.area} / ` : ''}
                                            {p.name} · {p.open_tasks}
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </div>
                    </div>

                    {stats.goals.length > 0 && (
                        <div className={card}>
                            <h4 className="text-sm font-medium mb-2">
                                {t('lifeStats.goals', 'Goal progress')}
                            </h4>
                            <ul className="text-xs space-y-1">
                                {stats.goals.map((g) => (
                                    <li
                                        key={g.uid}
                                        className="flex justify-between gap-2"
                                    >
                                        <span className="truncate">
                                            {g.title}
                                        </span>
                                        <span className="tabular-nums whitespace-nowrap">
                                            {g.tasks_done}/{g.tasks}
                                            {g.percent_done !== null &&
                                                ` · ${g.percent_done}%`}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
};

export default LifeStatistics;
