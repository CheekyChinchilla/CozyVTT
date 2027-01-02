import { expect, vi, type Mock } from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';

const picture = (name: string) => ({ id: name, name, type: 'TOKEN', scope: 'USER', tags: [] });
const pages = (name: string, page: number, totalPages: number) => ({ assets: [picture(name)], pagination: { page, limit: 50, total: totalPages * 50, totalPages } });

interface Asked { search?: string; page?: number }

/**
 * Searches a window's token pictures, asks for more of what was found, and
 * empties the box again, with the answer to an older search coming last.
 * `open` draws the window and shows its pictures.
 */
export async function searchThePictures(listAssets: Mock, open: () => void) {
  let answerSlowly: (() => void) | undefined;
  listAssets.mockImplementation(({ search, page = 1 }: Asked) => {
    if (search === 'gob') return new Promise((resolve) => { answerSlowly = () => resolve(pages('Gobbler', 1, 1)); });
    return Promise.resolve(search === 'ogre' ? pages(`Ogre ${page}`, page, 2) : pages('Everything', page, 1));
  });
  open();
  await screen.findByAltText('Everything');
  const box = screen.getByRole('searchbox', { name: 'Search token pictures' });
  act(() => { box.focus(); });

  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    const search = async (text: string) => {
      fireEvent.change(box, { target: { value: text } });
      await act(async () => { await vi.advanceTimersByTimeAsync(350); });
    };
    await search('gob');
    await search('ogre');
    expect(await screen.findByAltText('Ogre 1')).toBeInTheDocument();
    await act(async () => { answerSlowly?.(); await Promise.resolve(); });
    expect(answerSlowly).toBeDefined();
    expect(screen.queryByAltText('Gobbler')).toBeNull();
    expect(screen.queryByAltText('Everything')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByAltText('Ogre 2')).toBeInTheDocument();
    expect(listAssets).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'ogre', page: 2 }));

    act(() => { box.focus(); });
    await search('');
    await waitFor(() => expect(screen.queryByAltText('Ogre 1')).toBeNull());
    expect(screen.getByAltText('Everything')).toBeInTheDocument();
    expect(listAssets.mock.lastCall?.[0]).not.toHaveProperty('search');
    expect(box).toHaveFocus();
  } finally {
    vi.useRealTimers();
  }
}
