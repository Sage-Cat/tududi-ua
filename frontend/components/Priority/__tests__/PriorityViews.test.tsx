import React from 'react';
import { render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import EisenhowerMatrix from '../../Eisenhower/EisenhowerMatrix';
import LifeStatistics from '../LifeStatistics';

jest.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (_key: string, fallback: string, values?: Record<string, unknown>) =>
            String(fallback ?? _key).replace(/\{\{(\w+)\}\}/g, (_m, k) =>
                String(values?.[k] ?? '')
            ),
    }),
}));

jest.mock('../../../store/useStore', () => ({
    useStore: (selector: (state: unknown) => unknown) =>
        selector({ projectsStore: { projects: [] } }),
}));

jest.mock('../../Task/TaskItem', () => ({
    __esModule: true,
    default: ({ task }: { task: { name: string } }) => (
        <div data-testid="task-item">{task.name}</div>
    ),
}));

jest.mock('../../../utils/csrfService', () => ({
    getCsrfToken: jest.fn().mockResolvedValue('token'),
}));

const settings = {
    weights: { importance: 8, urgency: 5, meaningfulness: 7 },
    thresholds: { critical: 80, high: 60, medium: 40 },
    eisenhower: { important_min: 3, urgent_min: 3 },
    high_dimension_min: 4,
    urgency: {
        horizons_days: [1, 3, 7, 14, 30],
        focus_minutes_per_day: 240,
        hard_deadline_boost: 1,
    },
};

const stats = {
    period: 'week',
    timeline: [
        {
            label: '2026-W51',
            created: 3,
            completed: 2,
            closed_without_completion: 0,
            backlog_change: 1,
            backlog_at_end: 5,
            overdue_at_end: 1,
            routine_completions: 4,
            completed_value: {
                count: 2,
                high_importance: 1,
                high_meaningfulness: 1,
                score_sum: 140,
                estimated_minutes: 90,
                unrated: 0,
            },
        },
    ],
    totals: {
        open: 5,
        overdue: 1,
        created_in_range: 3,
        completed_in_range: {
            count: 2,
            high_importance: 1,
            high_meaningfulness: 1,
            score_sum: 140,
            estimated_minutes: 90,
            unrated: 0,
        },
    },
    areas: {},
    priority_distribution: {
        bands: { critical: 1, high: 0, medium: 2, low: 0, unrated: 2 },
        quadrants: {},
    },
    high_value_completion: {
        threshold: 4,
        high_importance: {
            completed_in_range: 1,
            open: 1,
            completion_rate: 50,
        },
        high_meaningfulness: {
            completed_in_range: 1,
            open: 3,
            completion_rate: 25,
        },
    },
    neglected: {
        days: 21,
        areas: [{ uid: 'a1', name: 'Health', open_tasks: 2 }],
        projects: [],
    },
    goals: [
        {
            uid: 'g1',
            title: 'Defend the PhD',
            status: 'active',
            tasks: 4,
            tasks_done: 1,
            percent_done: 25,
        },
    ],
};

const json = (data: unknown) =>
    Promise.resolve({ ok: true, json: () => Promise.resolve(data) });

beforeEach(() => {
    global.fetch = jest.fn((url: string) => {
        if (url.includes('priority/settings')) {
            return json({ settings, defaults: settings });
        }
        if (url.includes('reports/life')) return json(stats);
        return json({
            tasks: [
                {
                    id: 1,
                    uid: 't1',
                    name: 'Write chapter',
                    status: 0,
                    importance: 5,
                    urgency_effective: 1,
                    meaningfulness: 5,
                    priority_score: 72,
                },
                {
                    id: 2,
                    uid: 't2',
                    name: 'Pay invoice',
                    status: 0,
                    importance: 4,
                    urgency_effective: 5,
                    meaningfulness: 1,
                    priority_score: 64,
                },
                {
                    id: 3,
                    uid: 't3',
                    name: 'Old unrated',
                    status: 0,
                    priority: 0,
                    tags: [{ name: 'urgent' }],
                },
            ],
        });
    }) as unknown as typeof fetch;
});

describe('Eisenhower matrix with priority dimensions', () => {
    it('places rated tasks by importance and urgency and marks meaningfulness', async () => {
        render(<EisenhowerMatrix />);
        const write = await screen.findByText('Write chapter');
        const pay = screen.getByText('Pay invoice');
        const unrated = screen.getByText('Old unrated');

        const cellOf = (el: HTMLElement) =>
            el.closest('[class*="flex flex-col min-h-0"]') as HTMLElement;
        expect(within(cellOf(pay)).getByText('Do Now')).toBeInTheDocument();
        expect(within(cellOf(write)).getByText('Schedule')).toBeInTheDocument();
        expect(
            within(cellOf(unrated)).getByText('Delegate')
        ).toBeInTheDocument();

        const markers = screen.getAllByTestId('meaningfulness-indicator');
        expect(markers.map((m) => m.textContent).sort()).toEqual(['M1', 'M5']);
        expect(markers.find((m) => m.textContent === 'M5')?.className).toMatch(
            /bg-violet-600/
        );
    });
});

describe('Life statistics', () => {
    it('shows value next to counts, neglected areas and goals', async () => {
        render(<LifeStatistics />);
        expect(await screen.findByText('2026-W51')).toBeInTheDocument();
        expect(screen.getAllByText('140')).toHaveLength(2);
        expect(screen.getByText('50%')).toBeInTheDocument();
        expect(screen.getByText('25%')).toBeInTheDocument();
        expect(screen.getByText(/Health/)).toBeInTheDocument();
        expect(screen.getByText('Defend the PhD')).toBeInTheDocument();
    });
});
