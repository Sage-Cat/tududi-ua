import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import TaskPriorityCard from '../TaskPriorityCard';
import PriorityScoreBadge from '../../../Priority/PriorityScoreBadge';
import { Task } from '../../../../entities/Task';

jest.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (_key: string, fallback: string, values?: Record<string, unknown>) =>
            fallback.replace(/\{\{(\w+)\}\}/g, (_m, k) =>
                String(values?.[k] ?? '')
            ),
    }),
}));

jest.mock('../../../../utils/priorityService', () => ({
    explainTaskPriority: jest.fn().mockResolvedValue({
        explanation: ['Score 85 = (8×I5 + 5×U2 + 7×M5) normalised to 0-100.'],
    }),
}));

const task = (extra: Partial<Task> = {}) =>
    ({
        uid: 'task-1',
        name: 'Finish chapter',
        status: 0,
        completed_at: null,
        importance: 5,
        urgency: 2,
        urgency_effective: 2,
        meaningfulness: 5,
        urgency_mode: 'auto',
        priority_score: 85,
        priority_locked: false,
        priority_source: 'user',
        ...extra,
    }) as Task;

describe('TaskPriorityCard', () => {
    it('shows the score and the slider values', () => {
        render(<TaskPriorityCard task={task()} onChange={jest.fn()} />);
        expect(screen.getByTestId('priority-score-badge')).toHaveTextContent(
            '85'
        );
        expect(screen.getByLabelText('Importance')).toHaveValue('5');
        expect(screen.getByTestId('priority-value-urgency')).toHaveTextContent(
            '2'
        );
        expect(screen.getByText('Rated by you')).toBeInTheDocument();
    });

    it('saves a released slider and clears a dimension', () => {
        const onChange = jest.fn();
        render(<TaskPriorityCard task={task()} onChange={onChange} />);
        const meaningfulness = screen.getByLabelText('Meaningfulness');
        fireEvent.change(meaningfulness, { target: { value: '3' } });
        expect(onChange).not.toHaveBeenCalled();
        fireEvent.pointerUp(meaningfulness);
        expect(onChange).toHaveBeenLastCalledWith({ meaningfulness: 3 });

        fireEvent.click(screen.getByTestId('priority-clear-importance'));
        expect(onChange).toHaveBeenLastCalledWith({ importance: null });
    });

    it('locks the priority and marks hard deadlines', () => {
        const onChange = jest.fn();
        render(<TaskPriorityCard task={task()} onChange={onChange} />);
        fireEvent.click(screen.getByTestId('priority-lock'));
        expect(onChange).toHaveBeenLastCalledWith({ priority_locked: true });
        fireEvent.click(screen.getByLabelText(/Hard deadline/));
        expect(onChange).toHaveBeenLastCalledWith({ hard_deadline: true });
    });

    it('explains the score on request', async () => {
        render(<TaskPriorityCard task={task()} onChange={jest.fn()} />);
        fireEvent.click(screen.getByText('Why this score?'));
        expect(await screen.findByText(/8×I5/)).toBeInTheDocument();
    });

    it('says when urgency comes from the due date', () => {
        render(
            <TaskPriorityCard
                task={task({ urgency: 1, urgency_effective: 4 })}
                onChange={jest.fn()}
            />
        );
        expect(
            screen.getByText('Counted as 4 from the due date')
        ).toBeInTheDocument();
    });
});

describe('PriorityScoreBadge', () => {
    it('renders nothing for an unrated task', () => {
        const { container } = render(<PriorityScoreBadge score={null} />);
        expect(container).toBeEmptyDOMElement();
    });

    it('colours the score by band', () => {
        render(<PriorityScoreBadge score={90} importance={5} />);
        expect(screen.getByTestId('priority-score-badge').className).toMatch(
            /red/
        );
    });
});
