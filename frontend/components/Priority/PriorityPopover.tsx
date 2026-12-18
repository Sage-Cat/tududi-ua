import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import PrioritySliders, {
    PriorityPatch,
    PriorityValues,
} from './PrioritySliders';

interface PriorityPopoverProps {
    values: PriorityValues;
    urgencyEffective?: number | null;
    score?: number | null;
    onCommit: (patch: PriorityPatch) => void;
    renderTrigger: (opts: {
        isOpen: boolean;
        onClick: () => void;
    }) => React.ReactNode;
}

const WIDTH = 280;
const HEIGHT = 300;

// The priority sliders in a small floating panel, for places with no room
// for them inline. Each released slider saves straight away.
const PriorityPopover: React.FC<PriorityPopoverProps> = ({
    values,
    urgencyEffective,
    score,
    onCommit,
    renderTrigger,
}) => {
    const [isOpen, setIsOpen] = useState(false);
    const [position, setPosition] = useState({ top: 0, left: 0 });
    const anchorRef = useRef<HTMLDivElement>(null);
    const panelRef = useRef<HTMLDivElement>(null);

    const toggle = () => {
        if (!isOpen && anchorRef.current) {
            const rect = anchorRef.current.getBoundingClientRect();
            const spaceBelow = window.innerHeight - rect.bottom;
            const openUpward = spaceBelow < HEIGHT && rect.top > spaceBelow;
            setPosition({
                top: openUpward
                    ? Math.max(8, rect.top - HEIGHT - 8)
                    : rect.bottom + 8,
                left: Math.max(
                    8,
                    Math.min(rect.left, window.innerWidth - WIDTH - 8)
                ),
            });
        }
        setIsOpen((open) => !open);
    };

    useEffect(() => {
        if (!isOpen) return;
        const onMouseDown = (event: MouseEvent) => {
            const target = event.target as Node;
            if (
                !anchorRef.current?.contains(target) &&
                !panelRef.current?.contains(target)
            ) {
                setIsOpen(false);
            }
        };
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') setIsOpen(false);
        };
        document.addEventListener('mousedown', onMouseDown);
        document.addEventListener('keydown', onKeyDown);
        return () => {
            document.removeEventListener('mousedown', onMouseDown);
            document.removeEventListener('keydown', onKeyDown);
        };
    }, [isOpen]);

    return (
        <div
            ref={anchorRef}
            className="relative inline-block"
            data-testid="priority-popover"
            data-state={isOpen ? 'open' : 'closed'}
        >
            {renderTrigger({ isOpen, onClick: toggle })}
            {isOpen &&
                createPortal(
                    <div
                        ref={panelRef}
                        role="dialog"
                        data-portal-menu
                        className="fixed z-[10050] rounded-lg border border-gray-200 dark:border-gray-600 bg-white dark:bg-gray-800 shadow-lg p-3"
                        style={{
                            top: `${position.top}px`,
                            left: `${position.left}px`,
                            width: `${WIDTH}px`,
                        }}
                        onClick={(e) => e.stopPropagation()}
                    >
                        <PrioritySliders
                            values={values}
                            urgencyEffective={urgencyEffective}
                            score={score}
                            showScore
                            onCommit={onCommit}
                        />
                    </div>,
                    document.body
                )}
        </div>
    );
};

export default PriorityPopover;
