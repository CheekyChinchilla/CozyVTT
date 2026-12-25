/** The picture chosen in Create Map and Edit Map, from the pick to its size. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { FakeImage, pictures } from '@/test/recordingCanvas';
import { useMapPicture } from '../useMapPicture';

beforeEach(() => {
  pictures.length = 0;
  vi.stubGlobal('Image', FakeImage);
});
afterEach(() => vi.unstubAllGlobals());

const open = (url: string | null, picks = 0) =>
  renderHook((props: { url: string | null; picks: number }) => useMapPicture(props.url, props.picks), { initialProps: { url, picks } });

describe('the picture chosen for a map', () => {
  it('is none before one is picked, and asks for nothing', () => {
    expect(open(null).result.current).toEqual({ state: 'none' });
    expect(pictures).toEqual([]);
  });

  it('is loading, and then ready with its own size', () => {
    const { result, rerender } = open('/a.png');
    expect(result.current).toEqual({ state: 'loading' });
    pictures[0].naturalWidth = 1464;
    pictures[0].naturalHeight = 845;
    pictures[0].load();
    expect(result.current).toEqual({ state: 'ready', image: pictures[0], width: 1464, height: 845 });
    const first = result.current;
    rerender({ url: '/a.png', picks: 0 });
    expect(result.current).toBe(first);
    expect(pictures).toHaveLength(1);
  });

  it('says when it did not load, or loaded with no size, and tries again once it is picked again', () => {
    const { result, rerender } = open('/a.png');
    pictures[0].fail();
    expect(result.current).toEqual({ state: 'failed' });
    rerender({ url: '/a.png', picks: 1 });
    expect(result.current).toEqual({ state: 'loading' });
    pictures[1].naturalWidth = 0;
    pictures[1].load();
    expect(result.current).toEqual({ state: 'failed' });
  });

  it('passes over the answer of a picture no longer chosen', () => {
    const { result, rerender } = open('/a.png');
    rerender({ url: '/b.png', picks: 1 });
    pictures[0].load();
    expect(result.current).toEqual({ state: 'loading' });
    pictures[1].load();
    expect(result.current).toMatchObject({ state: 'ready', image: pictures[1] });
  });
});
