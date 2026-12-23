import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AssistantText } from '@/features/chat/AssistantText';

const ANSWER = `Check a few signs together.

**Soil moisture test**
Push a finger into the soil.

- Leaves look **limp**

- The pot feels light
  when you lift it

1. Water slowly.
2. Empty the saucer.`;

describe('AssistantText', () => {
  it('shows bold and lists as such, with no asterisks left', () => {
    const { container } = render(<AssistantText text={ANSWER} />);
    expect(screen.getByText('Soil moisture test').tagName).toBe('STRONG');
    const [bullets, steps] = screen.getAllByRole('list');
    expect(bullets.tagName).toBe('UL');
    // A blank line between two items does not start a second list.
    expect(within(bullets).getAllByRole('listitem')).toHaveLength(2);
    expect(within(bullets).getAllByRole('listitem')[1]).toHaveTextContent(
      'The pot feels light when you lift it'
    );
    expect(steps.tagName).toBe('OL');
    expect(within(steps).getAllByRole('listitem')).toHaveLength(2);
    expect(container).not.toHaveTextContent('*');
  });

  it('keeps the numbers of a list that something interrupts', () => {
    render(<AssistantText text={'1. Water.\n\nWait a day.\n\n2. Check again.'} />);
    expect(screen.getAllByRole('list')[1]).toHaveAttribute('start', '2');
  });

  it('shows a heading line as bold text, without its marks', () => {
    render(<AssistantText text={'## Watering\nOnce a week.'} />);
    expect(screen.getByText('Watering').tagName).toBe('STRONG');
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
  });

  it('never turns HTML or links in an answer into markup', () => {
    const { container } = render(
      <AssistantText text={'<img src=x onerror=alert(1)> **<b>hi</b>** [a](javascript:alert(1))'} />
    );
    expect(container.querySelector('img, b, a, script')).toBeNull();
    expect(container).toHaveTextContent(
      '<img src=x onerror=alert(1)> <b>hi</b> [a](javascript:alert(1))'
    );
  });

  it('leaves ordinary asterisks and unmatched marks in a finished answer alone', () => {
    const { container } = render(<AssistantText text={'A 3 * 4 pot ** and *Ficus*'} />);
    expect(container).toHaveTextContent('A 3 * 4 pot ** and *Ficus*');
    expect(container.querySelector('strong')).toBeNull();
  });

  it('never shows a half-finished marker while the answer streams in', () => {
    const { container, rerender } = render(<AssistantText text="" streaming />);
    let longest = 0;
    for (let end = 1; end <= ANSWER.length; end += 1) {
      rerender(<AssistantText text={ANSWER.slice(0, end)} streaming />);
      const shown = container.textContent ?? '';
      expect(shown).not.toContain('*');
      expect(shown).not.toMatch(/(^|\n)\s*(-|\d\.?)\s*$/);
      // Text already on screen does not go away again.
      expect(shown.length).toBeGreaterThanOrEqual(longest);
      longest = shown.length;
    }
  });

  it('shows words as bold from their first letter while the end mark is still to come', () => {
    render(<AssistantText text="**Soil moist" streaming />);
    expect(screen.getByText('Soil moist').tagName).toBe('STRONG');
  });
});
