import React from 'react';
import { useTranslation } from 'react-i18next';

// Score bands use the default thresholds; the server's band is authoritative
// where it is available.
export const bandOf = (score: number | null | undefined) => {
    if (score === null || score === undefined) return 'unrated';
    if (score >= 80) return 'critical';
    if (score >= 60) return 'high';
    if (score >= 40) return 'medium';
    return 'low';
};

// The three-step level a score stands for, where a colour or weight has only
// three steps; an unrated task has none.
export const levelOfScore = (
    score: number | null | undefined
): 'low' | 'medium' | 'high' | null => {
    const band = bandOf(score);
    if (band === 'unrated') return null;
    return band === 'critical' ? 'high' : band;
};

export const BAND_CLASSES: Record<string, string> = {
    critical:
        'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300 border-red-200 dark:border-red-800',
    high: 'bg-orange-100 text-orange-700 dark:bg-orange-900/40 dark:text-orange-300 border-orange-200 dark:border-orange-800',
    medium: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/40 dark:text-yellow-300 border-yellow-200 dark:border-yellow-800',
    low: 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300 border-gray-200 dark:border-gray-700',
    unrated:
        'bg-transparent text-gray-400 dark:text-gray-500 border-dashed border-gray-300 dark:border-gray-600',
};

interface PriorityScoreBadgeProps {
    score?: number | null;
    importance?: number | null;
    urgency?: number | null;
    meaningfulness?: number | null;
    band?: string;
    size?: 'sm' | 'md';
}

const dim = (v: number | null | undefined) =>
    v === null || v === undefined ? '–' : String(v);

const PriorityScoreBadge: React.FC<PriorityScoreBadgeProps> = ({
    score,
    importance,
    urgency,
    meaningfulness,
    band,
    size = 'sm',
}) => {
    const { t } = useTranslation();
    if (score === null || score === undefined) return null;
    const resolvedBand = band || bandOf(score);
    const title = t(
        'priority.badgeTitle',
        'Priority {{score}} · importance {{i}}, urgency {{u}}, meaningfulness {{m}}',
        {
            score,
            i: dim(importance),
            u: dim(urgency),
            m: dim(meaningfulness),
        }
    );
    return (
        <span
            title={title}
            aria-label={title}
            data-testid="priority-score-badge"
            className={`inline-flex items-center justify-center rounded border font-semibold tabular-nums ${
                size === 'sm'
                    ? 'text-[10px] leading-4 px-1 min-w-[1.5rem]'
                    : 'text-sm px-2 py-0.5 min-w-[2.25rem]'
            } ${BAND_CLASSES[resolvedBand]}`}
        >
            {score}
        </span>
    );
};

export default PriorityScoreBadge;
