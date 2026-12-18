import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import PrioritySliders from '../PrioritySliders';
import PriorityPopover from '../PriorityPopover';

jest.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (_key: string, fallback: string, values?: Record<string, unknown>) =>
            fallback.replace(/\{\{(\w+)\}\}/g, (_m, k) =>
                String(values?.[k] ?? '')
            ),
    }),
}));

const unrated = {
    importance: null,
    urgency: null,
    meaningfulness: null,
    urgency_mode: 'auto' as const,
};

describe('PrioritySliders', () => {
    it('shows unrated dimensions as not rated and saves nothing on its own', () => {
        const onCommit = jest.fn();
        render(<PrioritySliders values={unrated} onCommit={onCommit} />);
        for (const dimension of ['importance', 'urgency', 'meaningfulness']) {
            expect(
                screen.getByTestId(`priority-value-${dimension}`)
            ).toHaveTextContent('not rated');
            expect(
                screen.queryByTestId(`priority-clear-${dimension}`)
            ).not.toBeInTheDocument();
        }
        const importance = screen.getByLabelText('Importance');
        importance.focus();
        fireEvent.keyUp(importance, { key: 'Tab' });
        fireEvent.blur(importance);
        expect(onCommit).not.toHaveBeenCalled();
    });

    it('saves once when the slider is released, not on every step', () => {
        const onCommit = jest.fn();
        render(
            <PrioritySliders
                values={{ ...unrated, importance: 2 }}
                onCommit={onCommit}
            />
        );
        const importance = screen.getByLabelText('Importance');
        fireEvent.change(importance, { target: { value: '3' } });
        fireEvent.change(importance, { target: { value: '4' } });
        expect(onCommit).not.toHaveBeenCalled();
        expect(
            screen.getByTestId('priority-value-importance')
        ).toHaveTextContent('4');
        fireEvent.pointerUp(importance);
        fireEvent.pointerUp(importance);
        expect(onCommit).toHaveBeenCalledTimes(1);
        expect(onCommit).toHaveBeenCalledWith({ importance: 4 });
    });

    it('rates an unrated dimension when its slider is clicked', () => {
        const onCommit = jest.fn();
        render(<PrioritySliders values={unrated} onCommit={onCommit} />);
        fireEvent.pointerUp(screen.getByLabelText('Meaningfulness'));
        expect(onCommit).toHaveBeenCalledWith({ meaningfulness: 1 });
    });

    it('saves keyboard moves on key release', () => {
        const onCommit = jest.fn();
        render(
            <PrioritySliders
                values={{ ...unrated, urgency: 3 }}
                onCommit={onCommit}
            />
        );
        const urgency = screen.getByLabelText('Urgency');
        fireEvent.change(urgency, { target: { value: '4' } });
        fireEvent.keyUp(urgency, { key: 'ArrowRight' });
        expect(onCommit).toHaveBeenCalledWith({ urgency: 4 });
    });

    it('shows a stored 0 as 0 without changing it', () => {
        const onCommit = jest.fn();
        render(
            <PrioritySliders
                values={{ ...unrated, urgency: 0 }}
                onCommit={onCommit}
            />
        );
        expect(screen.getByTestId('priority-value-urgency')).toHaveTextContent(
            '0'
        );
        expect(screen.getByLabelText('Urgency')).toHaveValue('1');
        expect(onCommit).not.toHaveBeenCalled();
    });

    it('clears a dimension and switches the urgency mode', () => {
        const onCommit = jest.fn();
        render(
            <PrioritySliders
                values={{ ...unrated, urgency: 3, urgency_mode: 'auto' }}
                urgencyEffective={5}
                onCommit={onCommit}
            />
        );
        expect(
            screen.getByText('Counted as 5 from the due date')
        ).toBeInTheDocument();
        fireEvent.click(screen.getByTestId('priority-clear-urgency'));
        expect(onCommit).toHaveBeenLastCalledWith({ urgency: null });
        fireEvent.click(screen.getByTestId('priority-urgency-mode'));
        expect(onCommit).toHaveBeenLastCalledWith({ urgency_mode: 'manual' });
    });

    it('shows the score or that the task is not rated', () => {
        const { rerender } = render(
            <PrioritySliders
                values={{ importance: 5, urgency: 2, meaningfulness: 5 }}
                score={85}
                showScore
                onCommit={jest.fn()}
            />
        );
        expect(screen.getByTestId('priority-score-badge')).toHaveTextContent(
            '85'
        );
        rerender(
            <PrioritySliders
                values={unrated}
                score={null}
                showScore
                onCommit={jest.fn()}
            />
        );
        expect(
            screen.queryByTestId('priority-score-badge')
        ).not.toBeInTheDocument();
    });
});

describe('PriorityPopover', () => {
    it('opens the sliders from its trigger and saves through them', () => {
        const onCommit = jest.fn();
        render(
            <PriorityPopover
                values={unrated}
                onCommit={onCommit}
                renderTrigger={({ onClick }) => (
                    <button type="button" onClick={onClick}>
                        Rate
                    </button>
                )}
            />
        );
        expect(screen.queryByLabelText('Importance')).not.toBeInTheDocument();
        fireEvent.click(screen.getByText('Rate'));
        const importance = screen.getByLabelText('Importance');
        fireEvent.change(importance, { target: { value: '4' } });
        fireEvent.pointerUp(importance);
        expect(onCommit).toHaveBeenCalledWith({ importance: 4 });
        fireEvent.keyDown(document, { key: 'Escape' });
        expect(screen.queryByLabelText('Importance')).not.toBeInTheDocument();
    });
});
