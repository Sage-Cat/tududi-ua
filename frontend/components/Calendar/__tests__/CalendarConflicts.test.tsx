import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import CalendarConflicts from '../CalendarConflicts';
import { fetchCalendarConflicts } from '../../../utils/calendarService';

jest.mock('../../../utils/calendarService', () => ({
    fetchCalendarConflicts: jest.fn(),
}));

const side = (title: string, start: string, end: string) => ({
    kind: 'event' as const,
    ref: title,
    title,
    start,
    end,
    start_minute: 0,
    end_minute: 0,
});

describe('CalendarConflicts', () => {
    beforeEach(() => jest.resetAllMocks());

    it('shows nothing when the day is clear', async () => {
        (fetchCalendarConflicts as jest.Mock).mockResolvedValue({
            conflicts: [],
        });
        render(<CalendarConflicts date="2026-12-18" />);
        await waitFor(() => expect(fetchCalendarConflicts).toHaveBeenCalled());
        expect(screen.queryByTestId('calendar-conflicts')).toBeNull();
    });

    it('shows nothing when the request fails', async () => {
        (fetchCalendarConflicts as jest.Mock).mockRejectedValue(new Error('x'));
        render(<CalendarConflicts date="2026-12-18" />);
        await waitFor(() => expect(fetchCalendarConflicts).toHaveBeenCalled());
        expect(screen.queryByTestId('calendar-conflicts')).toBeNull();
    });

    it('counts overlaps and lists them on demand', async () => {
        (fetchCalendarConflicts as jest.Mock).mockResolvedValue({
            conflicts: [
                {
                    date: '2026-12-18',
                    kind: 'event_task',
                    overlap_start_minute: 630,
                    overlap_end_minute: 660,
                    overlap_minutes: 30,
                    a: side('Planning', '10:00', '11:00'),
                    b: side('Write', '10:30', '11:30'),
                },
            ],
        });
        render(<CalendarConflicts date="2026-12-18" />);
        const note = await screen.findByTestId('calendar-conflicts');
        expect(note).toHaveTextContent('calendar.conflicts.summary');
        expect(screen.queryByText(/Planning \(10:00/)).toBeNull();
        fireEvent.click(screen.getByRole('button'));
        expect(screen.getByText(/Planning \(10:00/)).toBeInTheDocument();
    });
});
