import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ExclamationTriangleIcon } from '@heroicons/react/24/outline';
import {
    CalendarConflict,
    fetchCalendarConflicts,
} from '../../utils/calendarService';

interface CalendarConflictsProps {
    date: string;
    // Change to look again, e.g. after the plan was edited.
    refreshKey?: unknown;
}

// A small note under a day's header when two things on it overlap: event
// with event, event with a planned or timed task, or task with task. It shows
// nothing when the day is clear or the request fails.
const CalendarConflicts: React.FC<CalendarConflictsProps> = ({
    date,
    refreshKey,
}) => {
    const { t } = useTranslation();
    const [conflicts, setConflicts] = useState<CalendarConflict[]>([]);
    const [open, setOpen] = useState(false);

    useEffect(() => {
        if (!date) return;
        let cancelled = false;
        fetchCalendarConflicts(date)
            .then((res) => {
                if (!cancelled) setConflicts(res.conflicts);
            })
            .catch(() => {
                if (!cancelled) setConflicts([]);
            });
        return () => {
            cancelled = true;
        };
    }, [date, refreshKey]);

    if (conflicts.length === 0) return null;

    return (
        <div
            className="rounded-md border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-200"
            data-testid="calendar-conflicts"
        >
            <button
                type="button"
                onClick={() => setOpen((value) => !value)}
                aria-expanded={open}
                className="flex w-full items-center gap-1.5 text-left"
            >
                <ExclamationTriangleIcon
                    className="h-4 w-4 shrink-0"
                    aria-hidden="true"
                />
                <span>
                    {t('calendar.conflicts.summary', {
                        count: conflicts.length,
                        defaultValue_one: '{{count}} overlap on this day',
                        defaultValue_other: '{{count}} overlaps on this day',
                    })}
                </span>
            </button>
            {open && (
                <ul className="mt-1.5 space-y-0.5">
                    {conflicts.map((conflict) => (
                        <li
                            key={`${conflict.a.ref}-${conflict.b.ref}-${conflict.overlap_start_minute}`}
                        >
                            {conflict.a.title} ({conflict.a.start}–
                            {conflict.a.end}) · {conflict.b.title} (
                            {conflict.b.start}–{conflict.b.end})
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
};

export default CalendarConflicts;
