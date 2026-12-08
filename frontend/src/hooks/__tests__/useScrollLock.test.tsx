/**
 * The page under an open window keeps still.
 *
 * The wheel over the dimmed area beside a window scrolled the page
 * underneath. Every Modal and SlideOver now holds one shared lock on the
 * page's scroll, counted, so a window opened inside another keeps it until
 * the last one closes; the scrollbar's width is kept as padding so nothing
 * moves sideways, and the page's own inline styles come back as they were.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render } from '@testing-library/react';
import Modal from '@/components/ui/Modal';
import SlideOver, { SlideOverTitle } from '@/components/ui/SlideOver';
import { lockPageScroll, useScrollLock } from '../useScrollLock';
import toastContainerSource from '@/components/common/ToastContainer.tsx?raw';
import toastSource from '@/components/Toast.tsx?raw';

const root = document.documentElement;

/**
 * Makes the root `width` pixels narrower than the window, as a computer's
 * browser does with a scrollbar beside the page, and gives a box that
 * scrolls on this device a scrollbar `drawn` pixels wide: 0 where scrollbars
 * float over the page, as on a phone.
 */
function scrollbarOf(width: number, drawn = width) {
  Object.defineProperty(root, 'clientWidth', { configurable: true, value: window.innerWidth - width });
  const scrolls = (el: Element) => el instanceof HTMLElement && el.style.overflow === 'scroll';
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return scrolls(this) ? 100 : 0;
  });
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(function (this: Element) {
    return scrolls(this) ? 100 - drawn : 0;
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  Reflect.deleteProperty(root, 'clientWidth');
  root.style.overflow = '';
  root.style.paddingRight = '';
});

function Windows({ modal, panel }: { modal: boolean; panel: boolean }) {
  return (
    <>
      <SlideOver open={panel} onClose={() => undefined}>
        <SlideOverTitle>Token Manager</SlideOverTitle>
      </SlideOver>
      <Modal open={modal} onClose={() => undefined} title="Edit Map">
        <p>Body</p>
      </Modal>
    </>
  );
}

describe('the page under a window', () => {
  it('stops scrolling while a Modal is open, and scrolls again when it closes', () => {
    scrollbarOf(0);
    const { rerender } = render(<Windows modal={false} panel={false} />);
    expect(root.style.overflow).toBe('');

    rerender(<Windows modal panel={false} />);
    expect(root.style.overflow).toBe('hidden');

    rerender(<Windows modal={false} panel={false} />);
    expect(root.style.overflow).toBe('');
  });

  it('stops scrolling while a SlideOver is open', () => {
    scrollbarOf(0);
    const { rerender } = render(<Windows modal={false} panel />);
    expect(root.style.overflow).toBe('hidden');

    rerender(<Windows modal={false} panel={false} />);
    expect(root.style.overflow).toBe('');
  });

  it('stays still until the last of two windows closes', () => {
    scrollbarOf(0);
    const { rerender } = render(<Windows modal={false} panel />);
    rerender(<Windows modal panel />);

    rerender(<Windows modal={false} panel />);
    expect(root.style.overflow).toBe('hidden');

    rerender(<Windows modal={false} panel={false} />);
    expect(root.style.overflow).toBe('');
  });

  it('scrolls again when an open window is taken off the page', () => {
    scrollbarOf(0);
    const { unmount } = render(<Windows modal panel />);
    expect(root.style.overflow).toBe('hidden');

    unmount();
    expect(root.style.overflow).toBe('');
  });

  it('keeps the scrollbar\'s width as padding, and puts the page\'s own styles back', () => {
    scrollbarOf(15);
    root.style.overflow = 'scroll';
    root.style.paddingRight = '3px';
    const { rerender } = render(<Windows modal panel={false} />);

    expect(root.style.overflow).toBe('hidden');
    expect(root.style.paddingRight).toBe('18px');

    rerender(<Windows modal={false} panel={false} />);
    expect(root.style.overflow).toBe('scroll');
    expect(root.style.paddingRight).toBe('3px');
  });

  it('adds no padding where the scrollbar takes no room, as on a phone', () => {
    scrollbarOf(0);
    render(<Windows modal panel={false} />);

    expect(root.style.paddingRight).toBe('');
    expect(root.style.getPropertyValue('--scroll-lock-gap')).toBe('');
  });

  // A Pixel 10 showed Admin Panel > Users 433 px wide on its 360 px screen.
  // The window then reports 433 against the root's 360, and the 73 between
  // them was taken for a scrollbar and added as padding, though a phone's
  // scrollbar takes no room.
  it('adds no padding where the page is wider than the screen and the scrollbar takes no room', () => {
    scrollbarOf(73, 0);
    render(<Windows modal panel={false} />);

    expect(root.style.overflow).toBe('hidden');
    expect(root.style.paddingRight).toBe('');
    expect(root.style.getPropertyValue('--scroll-lock-gap')).toBe('');
  });

  it('adds no more padding than a scrollbar is wide', () => {
    scrollbarOf(73, 15);
    render(<Windows modal panel={false} />);

    expect(root.style.paddingRight).toBe('15px');
  });

  // Padding on the root does not reach what is fixed to the screen's right
  // edge, such as a notification, which moved by the scrollbar's width.
  it('gives what is fixed to the right edge the scrollbar\'s width, and takes it back', () => {
    scrollbarOf(15);
    const { rerender } = render(<Windows modal panel={false} />);
    expect(root.style.getPropertyValue('--scroll-lock-gap')).toBe('15px');

    rerender(<Windows modal={false} panel={false} />);
    expect(root.style.getPropertyValue('--scroll-lock-gap')).toBe('');
  });

  it('is added to the right offset of every notification', () => {
    for (const file of [toastContainerSource, toastSource]) expect(file).toContain('right-[calc(1rem_+_var(--scroll-lock-gap,0px))]');
  });
});

describe('lockPageScroll', () => {
  it('lets go once however often its release is called', () => {
    scrollbarOf(0);
    const first = lockPageScroll();
    const second = lockPageScroll();

    first();
    first();
    expect(root.style.overflow).toBe('hidden');

    second();
    expect(root.style.overflow).toBe('');
  });
});

describe('useScrollLock', () => {
  function Holder({ active }: { active: boolean }) {
    useScrollLock(active);
    return null;
  }

  it('holds the lock only while active', () => {
    scrollbarOf(0);
    const { rerender } = render(<Holder active={false} />);
    expect(root.style.overflow).toBe('');

    rerender(<Holder active />);
    expect(root.style.overflow).toBe('hidden');

    rerender(<Holder active={false} />);
    expect(root.style.overflow).toBe('');
  });
});
