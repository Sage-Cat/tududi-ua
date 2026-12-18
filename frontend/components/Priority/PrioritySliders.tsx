import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { XMarkIcon } from '@heroicons/react/24/outline';
import PriorityScoreBadge from './PriorityScoreBadge';

export type PriorityDimension = 'importance' | 'urgency' | 'meaningfulness';

export interface PriorityValues {
    importance?: number | null;
    urgency?: number | null;
    meaningfulness?: number | null;
    urgency_mode?: 'auto' | 'manual';
}

export interface PriorityPatch {
    importance?: number | null;
    urgency?: number | null;
    meaningfulness?: number | null;
    urgency_mode?: 'auto' | 'manual';
}

interface PrioritySlidersProps {
    values: PriorityValues;
    // The urgency the server counts; in auto mode the due date can raise it.
    urgencyEffective?: number | null;
    score?: number | null;
    showScore?: boolean;
    onCommit: (patch: PriorityPatch) => void;
}

const MIN = 1;
const MAX = 5;
const TICKS = [1, 2, 3, 4, 5];

// Keys that move a range input; Tab and the like must not save anything.
const COMMIT_KEYS = new Set([
    'ArrowLeft',
    'ArrowRight',
    'ArrowUp',
    'ArrowDown',
    'Home',
    'End',
    'PageUp',
    'PageDown',
]);

interface SliderRowProps {
    dimension: PriorityDimension;
    label: string;
    hint: string;
    value: number | null;
    notRated: string;
    clearLabel: string;
    extra?: React.ReactNode;
    footer?: React.ReactNode;
    onCommit: (patch: PriorityPatch) => void;
}

// One dimension. The slider only shows a draft while it moves; the value is
// saved when it is released, so a drag is one change, not one per step. An
// unrated dimension stays unrated until the slider is used.
const SliderRow: React.FC<SliderRowProps> = ({
    dimension,
    label,
    hint,
    value,
    notRated,
    clearLabel,
    extra,
    footer,
    onCommit,
}) => {
    const [draft, setDraft] = useState<number | null>(null);
    const lastSent = useRef<number | null | undefined>(undefined);

    useEffect(() => {
        setDraft(null);
        lastSent.current = undefined;
    }, [value]);

    const commit = (next: number) => {
        if (!Number.isInteger(next) || next < MIN || next > MAX) return;
        if (next === value || next === lastSent.current) return;
        lastSent.current = next;
        onCommit({ [dimension]: next } as PriorityPatch);
    };

    const rated = value !== null;
    const shown = draft ?? value;
    // A stored 0 sits at the left end but is still shown as 0.
    const position = draft ?? (rated ? Math.max(MIN, value as number) : MIN);
    const valueText = shown === null ? notRated : String(shown);
    const inputId = `priority-${dimension}`;

    return (
        <div data-testid={`priority-row-${dimension}`}>
            <div className="flex items-baseline justify-between gap-2 text-xs text-gray-600 dark:text-gray-400 mb-1">
                <label htmlFor={inputId} title={hint}>
                    {label}
                </label>
                <div className="flex items-center gap-2">
                    {extra}
                    <span
                        className={`tabular-nums ${shown === null ? 'italic text-gray-400 dark:text-gray-500' : 'font-semibold text-gray-800 dark:text-gray-100'}`}
                        data-testid={`priority-value-${dimension}`}
                    >
                        {valueText}
                    </span>
                    {rated && (
                        <button
                            type="button"
                            onClick={() => onCommit({ [dimension]: null })}
                            className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
                            title={clearLabel}
                            aria-label={`${clearLabel}: ${label}`}
                            data-testid={`priority-clear-${dimension}`}
                        >
                            <XMarkIcon className="h-3.5 w-3.5" />
                        </button>
                    )}
                </div>
            </div>
            <input
                id={inputId}
                type="range"
                min={MIN}
                max={MAX}
                step={1}
                value={position}
                aria-valuetext={valueText}
                title={hint}
                data-testid={`priority-slider-${dimension}`}
                onChange={(e) => setDraft(Number(e.target.value))}
                onPointerUp={(e) => commit(Number(e.currentTarget.value))}
                // A release outside the slider can miss pointer-up; keep the
                // moved value. An untouched slider has no draft to save.
                onBlur={() => {
                    if (draft !== null) commit(draft);
                }}
                onKeyUp={(e) => {
                    if (COMMIT_KEYS.has(e.key))
                        commit(Number(e.currentTarget.value));
                }}
                className={`w-full accent-blue-600 cursor-pointer ${shown === null ? 'opacity-40' : ''}`}
            />
            <div
                className="flex justify-between px-1 text-[10px] text-gray-400 dark:text-gray-500 select-none"
                aria-hidden="true"
            >
                {TICKS.map((tick) => (
                    <span key={tick}>{tick}</span>
                ))}
            </div>
            {footer}
        </div>
    );
};

// Importance, urgency and meaningfulness on 1-5 sliders: the one way a
// task's priority is set in the interface.
const PrioritySliders: React.FC<PrioritySlidersProps> = ({
    values,
    urgencyEffective,
    score,
    showScore = false,
    onCommit,
}) => {
    const { t } = useTranslation();
    const notRated = t('priority.notRated', 'not rated');
    const clearLabel = t('priority.clear', 'Clear');
    const urgency = values.urgency ?? null;
    const manual = values.urgency_mode === 'manual';
    const fromDeadline =
        !manual &&
        urgencyEffective !== null &&
        urgencyEffective !== undefined &&
        urgencyEffective !== urgency;

    return (
        <div className="space-y-3" data-testid="priority-sliders">
            {showScore && (
                <div className="flex items-center justify-between text-xs text-gray-600 dark:text-gray-400">
                    <span>{t('priority.scoreLabel', 'Score')}</span>
                    {score !== null && score !== undefined ? (
                        <PriorityScoreBadge
                            score={score}
                            importance={values.importance}
                            urgency={urgencyEffective ?? urgency}
                            meaningfulness={values.meaningfulness}
                            size="md"
                        />
                    ) : (
                        <span className="italic text-gray-400 dark:text-gray-500">
                            {notRated}
                        </span>
                    )}
                </div>
            )}
            <SliderRow
                dimension="importance"
                label={t('priority.importance', 'Importance')}
                hint={t(
                    'priority.importanceHint',
                    'Consequences of doing or neglecting it'
                )}
                value={values.importance ?? null}
                notRated={notRated}
                clearLabel={clearLabel}
                onCommit={onCommit}
            />
            <SliderRow
                dimension="urgency"
                label={t('priority.urgency', 'Urgency')}
                hint={t('priority.urgencyHint', 'How time-sensitive it is')}
                value={urgency}
                notRated={notRated}
                clearLabel={clearLabel}
                onCommit={onCommit}
                extra={
                    <button
                        type="button"
                        className="text-[11px] underline decoration-dotted"
                        data-testid="priority-urgency-mode"
                        onClick={() =>
                            onCommit({
                                urgency_mode: manual ? 'auto' : 'manual',
                            })
                        }
                        title={t(
                            'priority.urgencyModeHint',
                            'Auto: the due date and estimate can raise urgency. Manual: only your value counts.'
                        )}
                    >
                        {manual
                            ? t('priority.manual', 'manual')
                            : t('priority.auto', 'auto')}
                    </button>
                }
                footer={
                    fromDeadline ? (
                        <p className="mt-1 text-[11px] text-gray-500 dark:text-gray-400">
                            {t(
                                'priority.urgencyFromDeadline',
                                'Counted as {{value}} from the due date',
                                { value: urgencyEffective }
                            )}
                        </p>
                    ) : null
                }
            />
            <SliderRow
                dimension="meaningfulness"
                label={t('priority.meaningfulness', 'Meaningfulness')}
                hint={t(
                    'priority.meaningfulnessHint',
                    'Contribution to long-term goals and values'
                )}
                value={values.meaningfulness ?? null}
                notRated={notRated}
                clearLabel={clearLabel}
                onCommit={onCommit}
            />
        </div>
    );
};

export default PrioritySliders;
