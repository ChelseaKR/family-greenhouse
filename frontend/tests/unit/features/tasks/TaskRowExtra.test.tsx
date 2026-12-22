import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { HandRaisedIcon } from '@heroicons/react/24/outline';
import { TaskRow } from '@/features/tasks/TaskRow';
import type { WhoText } from '@/features/plants/plantCareText';
import type { ChecklistItem } from '@/features/tasks/checklistModel';

/**
 * The swipe actions are drawn behind the row and stretch to the edges of the
 * box they are placed in. A note under the row has no background of its own,
 * so it has to be outside that box, or the actions show through around it.
 */
describe('a note under a task row', () => {
  it('is outside the box the swipe actions fill', () => {
    render(
      <MemoryRouter>
        <ul>
          <TaskRow
            item={
              {
                task: { id: 't1', plantId: 'p1' },
                plantName: 'Pothos',
                days: 0,
              } as unknown as ChecklistItem
            }
            status="Fertilize"
            room={null}
            who={{ text: '', aria: 'Up for grabs', open: true, you: false } satisfies WhoText}
            pending={false}
            doneLabel="Done"
            undoLabel="Undo"
            onCheck={vi.fn()}
            onMenu={vi.fn()}
            menuLabel="Actions"
            registerCheck={vi.fn()}
            extra={<p>Robin asked the family</p>}
            doneText="Fertilize"
            swipeActions={[
              { id: 'snooze', label: 'Snooze', Icon: HandRaisedIcon, tone: 'bg-x', run: vi.fn() },
            ]}
          />
        </ul>
      </MemoryRouter>
    );
    const layer = screen.getByText('Snooze').closest('.absolute');
    const box = layer?.closest('.relative');
    expect(box).toBeInstanceOf(HTMLElement);
    expect(box).toHaveClass('overflow-hidden');
    expect(box).not.toContainElement(screen.getByText('Robin asked the family'));
    expect(box).toContainElement(screen.getByRole('button', { name: 'Actions' }));
  });
});
