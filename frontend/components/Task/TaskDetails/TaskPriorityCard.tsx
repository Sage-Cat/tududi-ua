import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    LockClosedIcon,
    LockOpenIcon,
    QuestionMarkCircleIcon,
} from '@heroicons/react/24/outline';
import { Task } from '../../../entities/Task';
import {
    explainTaskPriority,
    PriorityExplanation,
} from '../../../utils/priorityService';
import PriorityScoreBadge from '../../Priority/PriorityScoreBadge';

interface TaskPriorityCardProps {
    task: Task;
    onChange: (patch: Partial<Task>) => Promise<void> | void;
}

type Dimension = 'importance' | 'urgency' | 'meaningfulness';

const LEVELS = [0, 1, 2, 3, 4, 5];

// Importance, urgency and meaningfulness (0-5), the overrides, and why the
// score is what it is. Clicking the selected value again clears it.
const TaskPriorityCard: React.FC<TaskPriorityCardProps> = ({
    task,
    onChange,
}) => {
    const { t } = useTranslation();
    const [why, setWhy] = useState<PriorityExplanation | null>(null);
    const [showWhy, setShowWhy] = useState(false);
    const [override, setOverride] = useState<string>(
        task.priority_override?.toString() ?? ''
    );

    useEffect(() => {
        setOverride(task.priority_override?.toString() ?? '');
    }, [task.priority_override]);

    useEffect(() => {
        if (!showWhy || !task.uid) return;
        let cancelled = false;
        explainTaskPriority(task.uid)
            .then((data) => !cancelled && setWhy(data))
            .catch(() => !cancelled && setWhy(null));
        return () => {
            cancelled = true;
        };
    }, [
        showWhy,
        task.uid,
        task.priority_score,
        task.importance,
        task.urgency,
        task.meaningfulness,
    ]);

    const rows: Array<{ key: Dimension; label: string; hint: string }> = [
        {
            key: 'importance',
            label: t('priority.importance', 'Importance'),
            hint: t(
                'priority.importanceHint',
                'Consequences of doing or neglecting it'
            ),
        },
        {
            key: 'urgency',
            label: t('priority.urgency', 'Urgency'),
            hint: t('priority.urgencyHint', 'How time-sensitive it is'),
        },
        {
            key: 'meaningfulness',
            label: t('priority.meaningfulness', 'Meaningfulness'),
            hint: t(
                'priority.meaningfulnessHint',
                'Contribution to long-term goals and values'
            ),
        },
    ];

    const autoUrgency =
        task.urgency_mode !== 'manual' &&
        task.urgency_effective !== null &&
        task.urgency_effective !== undefined &&
        task.urgency_effective !== task.urgency;

    const saveOverride = () => {
        const trimmed = override.trim();
        const value = trimmed === '' ? null : Number(trimmed);
        if (
            value !== null &&
            (!Number.isInteger(value) || value < 0 || value > 100)
        ) {
            setOverride(task.priority_override?.toString() ?? '');
            return;
        }
        if (value !== (task.priority_override ?? null)) {
            onChange({ priority_override: value });
        }
    };

    return (
        <div>
            <div className="flex items-center justify-between mb-2">
                <h4 className="text-sm font-semibold text-gray-700 dark:text-gray-300">
                    {t('priority.title', 'Priority')}
                </h4>
                <div className="flex items-center gap-2">
                    <PriorityScoreBadge
                        score={task.priority_score}
                        importance={task.importance}
                        urgency={task.urgency_effective}
                        meaningfulness={task.meaningfulness}
                        size="md"
                    />
                    <button
                        type="button"
                        onClick={() =>
                            onChange({ priority_locked: !task.priority_locked })
                        }
                        className={`p-1 rounded ${task.priority_locked ? 'text-blue-600 dark:text-blue-400' : 'text-gray-400 hover:text-gray-600 dark:hover:text-gray-300'}`}
                        title={
                            task.priority_locked
                                ? t(
                                      'priority.unlock',
                                      'Locked: AI cannot change it. Click to unlock.'
                                  )
                                : t(
                                      'priority.lock',
                                      'Lock the priority so AI cannot change it'
                                  )
                        }
                        aria-pressed={!!task.priority_locked}
                        data-testid="priority-lock"
                    >
                        {task.priority_locked ? (
                            <LockClosedIcon className="h-4 w-4" />
                        ) : (
                            <LockOpenIcon className="h-4 w-4" />
                        )}
                    </button>
                </div>
            </div>
            <div className="rounded-lg shadow-sm bg-white dark:bg-gray-900 border-2 border-gray-50 dark:border-gray-800 hover:border-gray-200 dark:hover:border-gray-700 p-4 transition-colors space-y-3">
                {rows.map((row) => {
                    const value = task[row.key] ?? null;
                    return (
                        <div key={row.key}>
                            <div
                                className="flex items-baseline justify-between text-xs text-gray-600 dark:text-gray-400 mb-1"
                                title={row.hint}
                            >
                                <span>{row.label}</span>
                                {row.key === 'urgency' && (
                                    <button
                                        type="button"
                                        className="text-[11px] underline decoration-dotted"
                                        onClick={() =>
                                            onChange({
                                                urgency_mode:
                                                    task.urgency_mode ===
                                                    'manual'
                                                        ? 'auto'
                                                        : 'manual',
                                            })
                                        }
                                        title={t(
                                            'priority.urgencyModeHint',
                                            'Auto: the due date and estimate can raise urgency. Manual: only your value counts.'
                                        )}
                                    >
                                        {task.urgency_mode === 'manual'
                                            ? t('priority.manual', 'manual')
                                            : t('priority.auto', 'auto')}
                                    </button>
                                )}
                            </div>
                            <div
                                className="flex gap-1"
                                role="radiogroup"
                                aria-label={row.label}
                            >
                                {LEVELS.map((level) => (
                                    <button
                                        key={level}
                                        type="button"
                                        role="radio"
                                        aria-checked={value === level}
                                        onClick={() =>
                                            onChange({
                                                [row.key]:
                                                    value === level
                                                        ? null
                                                        : level,
                                            } as Partial<Task>)
                                        }
                                        className={`flex-1 h-7 rounded text-xs font-medium border transition-colors ${
                                            value === level
                                                ? 'bg-blue-600 border-blue-600 text-white'
                                                : 'border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800'
                                        }`}
                                    >
                                        {level}
                                    </button>
                                ))}
                            </div>
                            {row.key === 'urgency' && autoUrgency && (
                                <p className="mt-1 text-[11px] text-gray-500 dark:text-gray-400">
                                    {t(
                                        'priority.urgencyFromDeadline',
                                        'Counted as {{value}} from the due date',
                                        { value: task.urgency_effective }
                                    )}
                                </p>
                            )}
                        </div>
                    );
                })}

                <div className="pt-2 border-t border-gray-100 dark:border-gray-800 space-y-2 text-xs text-gray-700 dark:text-gray-300">
                    <label className="flex items-center gap-2">
                        <input
                            type="checkbox"
                            checked={!!task.hard_deadline}
                            onChange={(e) =>
                                onChange({ hard_deadline: e.target.checked })
                            }
                        />
                        {t(
                            'priority.hardDeadline',
                            'Hard deadline (AI cannot move it)'
                        )}
                    </label>
                    <label className="flex items-center gap-2">
                        <input
                            type="checkbox"
                            checked={!!task.is_critical}
                            onChange={(e) =>
                                onChange({ is_critical: e.target.checked })
                            }
                        />
                        {t('priority.critical', 'Critical (score 100)')}
                    </label>
                    <label className="flex items-center gap-2">
                        <span>{t('priority.override', 'Score override')}</span>
                        <input
                            type="number"
                            min={0}
                            max={100}
                            value={override}
                            placeholder="–"
                            onChange={(e) => setOverride(e.target.value)}
                            onBlur={saveOverride}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') saveOverride();
                            }}
                            className="w-16 rounded border border-gray-200 dark:border-gray-700 bg-transparent px-1 py-0.5"
                        />
                    </label>
                </div>

                <div className="flex items-center justify-between text-[11px] text-gray-500 dark:text-gray-400">
                    <span>
                        {task.priority_source === 'ai'
                            ? t('priority.sourceAi', 'Rated by AI')
                            : task.priority_source === 'user'
                              ? t('priority.sourceUser', 'Rated by you')
                              : t('priority.unrated', 'Not rated yet')}
                    </span>
                    <button
                        type="button"
                        className="inline-flex items-center gap-1 hover:text-gray-700 dark:hover:text-gray-200"
                        onClick={() => setShowWhy((v) => !v)}
                    >
                        <QuestionMarkCircleIcon className="h-3.5 w-3.5" />
                        {t('priority.why', 'Why this score?')}
                    </button>
                </div>
                {showWhy && why && (
                    <ul className="list-disc pl-4 text-[11px] text-gray-600 dark:text-gray-400 space-y-0.5">
                        {why.explanation.map((line) => (
                            <li key={line}>{line}</li>
                        ))}
                    </ul>
                )}
            </div>
        </div>
    );
};

export default TaskPriorityCard;
