/**
 * A refusal at the top of a list is seen by whoever pressed a button far down
 * it. One in the Map Library was 1,500 pixels above a phone's screen, and the
 * press looked as if it had done nothing.
 */
import { afterEach, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import ErrorLine from '../ErrorLine';

const HEIGHT = { list: 400, message: 40 };

/** Draws the message `at` px from the top of its box, which is 100 px down the window. */
function refused(at: number, inList: boolean) {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const list = this.closest('[data-testid="list"]');
    if (this.matches('[role="alert"]')) return new DOMRect(0, (list ? 100 - list.scrollTop : 0) + at, 300, HEIGHT.message);
    return new DOMRect(0, 100, 300, HEIGHT.list);
  });
  vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(3000);
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(HEIGHT.list);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(HEIGHT.list);
  const page = vi.spyOn(window, 'scrollBy').mockReturnValue(undefined);
  const list = (error: string | null) => (
    <div data-testid="list" style={inList ? { overflowY: 'auto' } : undefined}>{error && <ErrorLine className="text-sm">{error}</ErrorLine>}</div>
  );
  const { rerender } = render(list(null));
  const box = screen.getByTestId('list');
  if (inList) box.scrollTop = 1500;
  rerender(list('The map could not be deleted.'));
  expect(screen.getByRole('alert')).toHaveTextContent('The map could not be deleted.');
  return { box, page };
}

afterEach(() => vi.restoreAllMocks());

it('is scrolled to in the list it is in', () => {
  const { box, page } = refused(10, true);
  expect(box.scrollTop).toBeLessThanOrEqual(10);
  expect(page).not.toHaveBeenCalled();
});

it('is scrolled to on the page', () => {
  expect(refused(-1600, false).page).toHaveBeenCalledWith(0, -1500 - window.innerHeight / 2);
});

it('moves nothing where it can be seen', () => {
  const { box, page } = refused(1700, true);
  expect(box.scrollTop).toBe(1500);
  expect(page).not.toHaveBeenCalled();
});
