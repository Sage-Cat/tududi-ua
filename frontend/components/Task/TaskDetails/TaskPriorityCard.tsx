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
import PrioritySliders from '../../Priority/PrioritySliders';

interface TaskPriorityCardProps {
    task: Task;
    onChange: (patch: Partial<Task>) => Promise<void> | void;
}

// Importance, urgency and meaningfulness on 1-5 sliders, the overrides, and
// why the score is what it is.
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
                <PrioritySliders
                    values={task}
                    urgencyEffective={task.urgency_effective}
                    onCommit={(patch) => onChange(patch as Partial<Task>)}
                />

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
