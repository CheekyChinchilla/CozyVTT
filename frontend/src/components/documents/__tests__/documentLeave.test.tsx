/**
 * Leaving the page with a document half written. Closing the window asked
 * before the text was lost; the browser's Back and a reload did not.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { waitForDialogFocus } from '@/test/dialogFocus';
import { goBack, historySettles, onAPageWithOneBefore, reloadAsks } from '@/test/leavingAPage';
import DocumentReader from '../DocumentReader';
import NewDocumentDialog from '../NewDocumentDialog';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1', platformRole: 'USER', globalAssetManager: false } }) }));
const api = vi.hoisted(() => ({
  getDocumentUrl: (id: string) => `/api/assets/documents/${id}`,
  updateDocumentContent: vi.fn(),
  createDocument: vi.fn(),
}));
vi.mock('@/services/api', () => ({ api, default: api }));

const onClose = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('fetch', vi.fn(async () => new Response('Old text', { status: 200 })));
  onAPageWithOneBefore('/documents');
});
afterEach(async () => {
  cleanup();
  await act(historySettles);
  vi.unstubAllGlobals();
});

const WINDOWS = [
  {
    window: 'the document reader', box: 'Edit House rules', question: 'Discard your changes?', leave: 'Discard changes', stay: 'Keep editing',
    save: 'Save', saved: api.updateDocumentContent,
    open: async () => {
      render(<DocumentReader isOpen onClose={onClose} documentId="d1" name="House rules" filename="rules.txt" canEdit />);
      await waitForDialogFocus();
      await screen.findByText('Old text');
      fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    },
  },
  {
    window: 'New document', box: 'Document content', question: 'Discard this document?', leave: 'Discard', stay: 'Keep writing',
    save: 'Create', saved: api.createDocument,
    open: async () => {
      const dialog = (isOpen: boolean) => <NewDocumentDialog isOpen={isOpen} onClose={onClose} onCreated={vi.fn()} />;
      const { rerender } = render(dialog(true));
      onClose.mockImplementation(() => rerender(dialog(false)));
      await waitForDialogFocus();
      fireEvent.change(screen.getByLabelText('Document name'), { target: { value: '' } });
    },
  },
];

describe.each(WINDOWS)('$window, with something typed', ({ box, question, leave, stay, save, saved, open }) => {
  const type = () => fireEvent.change(screen.getByLabelText(box), { target: { value: 'New text' } });
  const answer = (name: string) =>
    fireEvent.click(within(screen.getByRole('dialog', { name: question })).getByRole('button', { name }));

  it('asks as the page is left by the browser\'s Back, and before a reload', async () => {
    await open();
    expect(reloadAsks()).toBe(false);
    type();
    expect(reloadAsks()).toBe(true);

    await act(goBack);
    expect(screen.getByRole('dialog', { name: question })).toHaveTextContent('If you leave now');
    answer(stay);
    expect(screen.getByLabelText(box)).toHaveValue('New text');
    expect(window.location.pathname).toBe('/documents');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: question })).toBeNull());

    await act(goBack);
    answer(leave);
    await waitFor(() => expect(window.location.pathname).toBe('/before'));
  });

  it('asks nothing once it is saved', async () => {
    saved.mockResolvedValue({ asset: { id: 'd1', name: 'House rules', fileSize: 8 } });
    await open();
    type();
    const name = screen.queryByLabelText('Document name');
    if (name) fireEvent.change(name, { target: { value: 'House rules' } });
    fireEvent.click(screen.getByRole('button', { name: save }));
    await waitFor(() => expect(reloadAsks()).toBe(false));
    expect(screen.queryByRole('dialog', { name: question })).toBeNull();
  });
});
