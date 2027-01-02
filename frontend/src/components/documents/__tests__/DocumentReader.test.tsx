/**
 * Reading a document inside CozyVTT.
 *
 * The case that matters is Markdown containing HTML. The server serves the
 * file as text/plain so the browser never renders it as a page, and this
 * component renders it with react-markdown, which ignores raw HTML unless
 * rehype-raw is added. That must stay true: a <script> in a shared house-rules
 * file has to end up as visible text, never as a script element.
 *
 * The PDF path is an <iframe> pointing at the document route. What is checked
 * is that it points at the right URL and nothing else, because everything that
 * makes an inline PDF safe is on the response, not in here.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import DocumentReader, { documentFormat, pdfShowsInFrame } from '../DocumentReader';

vi.mock('@/services/api', () => {
  const client = {
    getDocumentUrl: (id: string) => `/api/assets/documents/${id}`,
    updateDocumentContent: vi.fn(),
  };
  return { api: client, default: client };
});

import api from '@/services/api';
const updateDocumentContent = api.updateDocumentContent as ReturnType<typeof vi.fn>;

const originalFetch = globalThis.fetch;

function mockFetch(body: string, status = 200) {
  globalThis.fetch = vi.fn(async () =>
    new Response(body, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })
  ) as typeof fetch;
}

const FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0';
const CHROME = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
const FIREFOX_ANDROID = 'Mozilla/5.0 (Android 14; Mobile; rv:128.0) Gecko/128.0 Firefox/128.0';

/** Run as this browser: which way a PDF is shown depends on it. */
function browserIs(userAgent: string) {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent);
}

beforeEach(() => {
  vi.clearAllMocks();
  browserIs(FIREFOX);
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe('pdfShowsInFrame', () => {
  // Firefox's own viewer runs in the reader's sandboxed frame. Chrome's and
  // Edge's are blocked there, Safari's shows a blank frame, and phones do not
  // show a PDF inside a page at all.
  it('is true for Firefox on a computer only', () => {
    expect(pdfShowsInFrame(FIREFOX)).toBe(true);
    expect(pdfShowsInFrame(CHROME)).toBe(false);
    expect(pdfShowsInFrame(SAFARI)).toBe(false);
    expect(pdfShowsInFrame(FIREFOX_ANDROID)).toBe(false);
  });
});

describe('a PDF in a browser that will not show it in the frame', () => {
  it.each([['Chrome', CHROME], ['Safari', SAFARI], ['Firefox on Android', FIREFOX_ANDROID]])(
    'is offered as a button to open it in a new tab, in %s',
    (_name, userAgent) => {
      browserIs(userAgent);
      const open = vi.spyOn(window, 'open').mockImplementation(() => null);
      render(<DocumentReader isOpen onClose={vi.fn()} documentId="doc-1" name="Rules" filename="rules.pdf" />);

      // No frame: Chrome would show its blocked page in it, Safari nothing.
      expect(document.querySelector('iframe')).toBeNull();
      expect(screen.getByText('This browser does not show a PDF inside CozyVTT.')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Open this PDF in a new tab' }));
      expect(open).toHaveBeenCalledWith('/api/assets/documents/doc-1', '_blank', 'noopener,noreferrer');
    },
  );
});

describe('documentFormat', () => {
  it('decides from the extension, case-insensitively', () => {
    expect(documentFormat('rules.pdf')).toBe('pdf');
    expect(documentFormat('RULES.PDF')).toBe('pdf');
    expect(documentFormat('house-rules.md')).toBe('markdown');
    expect(documentFormat('notes.txt')).toBe('text');
  });

  it('treats anything unrecognised as plain text, the safest reading', () => {
    expect(documentFormat('mystery')).toBe('text');
  });
});

describe('DocumentReader', () => {
  it('shows a PDF in an iframe pointing at the document route', () => {
    render(
      <DocumentReader isOpen onClose={vi.fn()} documentId="doc-1" name="Rules" filename="rules.pdf" />
    );
    const frame = screen.getByTitle('Rules');
    expect(frame.tagName).toBe('IFRAME');
    expect(frame).toHaveAttribute('src', '/api/assets/documents/doc-1');
  });

  it('sandboxes the PDF frame without allow-same-origin', () => {
    // The attribute is what isolates the viewer: a null origin that cannot send
    // the SameSite=Lax session cookie. A sandbox directive on the PDF response
    // does not do this, so the attribute is the only thing standing here.
    render(
      <DocumentReader isOpen onClose={vi.fn()} documentId="doc-1" name="Rules" filename="rules.pdf" />
    );
    const sandbox = screen.getByTitle('Rules').getAttribute('sandbox') ?? '';
    expect(sandbox.split(/\s+/)).toContain('allow-scripts');
    expect(sandbox).not.toMatch(/allow-same-origin/);
  });

  it('does not fetch a PDF itself', () => {
    mockFetch('should not be called');
    render(
      <DocumentReader isOpen onClose={vi.fn()} documentId="doc-1" name="Rules" filename="rules.pdf" />
    );
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('renders Markdown', async () => {
    mockFetch('# House Rules\n\nRoll a d20 for *everything*.');
    render(
      <DocumentReader isOpen onClose={vi.fn()} documentId="doc-2" name="House Rules" filename="rules.md" />
    );
    expect(await screen.findByRole('heading', { name: 'House Rules', level: 1 })).toBeInTheDocument();
    expect(screen.getByText('everything')).toBeInTheDocument();
  });

  it('shows HTML inside Markdown as text, never as elements', async () => {
    mockFetch('Read this:\n\n<script>window.__pwned = true</script>\n\n<img src=x onerror="window.__pwned=true">');
    render(
      <DocumentReader isOpen onClose={vi.fn()} documentId="doc-3" name="Sneaky" filename="sneaky.md" />
    );
    const shown = await screen.findByText(/Read this/);

    // The modal renders through a portal, so look at the document, not the
    // render container. Querying the container would pass with nothing in it,
    // which is the wrong way for a security test to pass.
    const reader = shown.closest('[role="dialog"]') ?? document.body;
    expect(reader.querySelector('script')).toBeNull();
    expect(reader.querySelector('img[src="x"]')).toBeNull();
    expect((window as unknown as { __pwned?: boolean }).__pwned).toBeUndefined();
    // The tag text is still there for a person to read, as text.
    expect(reader.textContent).toContain('<script>');
  });

  it('shows plain text preformatted', async () => {
    mockFetch('line one\n  indented line two');
    render(
      <DocumentReader isOpen onClose={vi.fn()} documentId="doc-4" name="Notes" filename="notes.txt" />
    );
    const shown = await screen.findByText(/line one/);
    expect(shown.tagName).toBe('PRE');
    expect(shown.textContent).toContain('  indented line two');
  });

  it('says so when the document is not available to the reader', async () => {
    mockFetch('', 404);
    render(
      <DocumentReader isOpen onClose={vi.fn()} documentId="doc-5" name="Private" filename="private.md" />
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(/not available to you/i);
  });

  it('offers the same URL for opening in a new tab', () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    render(
      <DocumentReader isOpen onClose={vi.fn()} documentId="doc-1" name="Rules" filename="rules.pdf" />
    );
    screen.getByRole('button', { name: 'Open in a new tab' }).click();
    expect(open).toHaveBeenCalledWith('/api/assets/documents/doc-1', '_blank', 'noopener,noreferrer');
    open.mockRestore();
  });

  it('offers a way out above the frame when a browser will not show a PDF inline', () => {
    // Safari shows a blank frame for an embedded PDF. Whatever the cause, the
    // reader says so and offers the path that works, which is the one the
    // player found for themselves.
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    render(
      <DocumentReader isOpen onClose={vi.fn()} documentId="doc-1" name="Rules" filename="rules.pdf" />
    );
    const hint = screen.getByRole('button', { name: 'Open this PDF in a new tab' });
    hint.click();
    expect(open).toHaveBeenCalledWith('/api/assets/documents/doc-1', '_blank', 'noopener,noreferrer');
    // Two ways out, each with its own name, so neither is ambiguous.
    expect(screen.getByRole('button', { name: 'Open in a new tab' })).not.toBe(hint);
    open.mockRestore();
  });

  it('does not offer it for a document it renders itself', async () => {
    mockFetch('plain words');
    render(
      <DocumentReader isOpen onClose={vi.fn()} documentId="doc-2" name="Notes" filename="notes.txt" />
    );
    await waitFor(() => expect(screen.getByText('plain words')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Open this PDF in a new tab' })).toBeNull();
  });

  it('asks the server before trusting a cached copy', async () => {
    // A text document can be edited in place. With a plain fetch the browser
    // served the pre-edit text from its cache on the next open.
    mockFetch('current text');
    render(
      <DocumentReader isOpen onClose={vi.fn()} documentId="doc-6" name="Notes" filename="notes.txt" />
    );
    await screen.findByText('current text');
    expect(globalThis.fetch).toHaveBeenCalledWith(
      '/api/assets/documents/doc-6',
      expect.objectContaining({ cache: 'no-cache' })
    );
  });

  it('fetches nothing while closed', async () => {
    mockFetch('unused');
    render(
      <DocumentReader isOpen={false} onClose={vi.fn()} documentId="doc-2" name="X" filename="x.md" />
    );
    await waitFor(() => expect(globalThis.fetch).not.toHaveBeenCalled());
  });

  describe('editing', () => {
    it('offers Edit only when allowed, and never for a PDF', async () => {
      mockFetch('text');
      const { unmount } = render(
        <DocumentReader isOpen onClose={vi.fn()} documentId="d" name="N" filename="n.md" canEdit />
      );
      await screen.findByText('text');
      expect(screen.getByRole('button', { name: /^edit$/i })).toBeInTheDocument();
      unmount();

      render(<DocumentReader isOpen onClose={vi.fn()} documentId="d" name="P" filename="p.pdf" canEdit />);
      expect(screen.queryByRole('button', { name: /^edit$/i })).not.toBeInTheDocument();
    });

    it('does not offer Edit without the right', async () => {
      mockFetch('text');
      render(<DocumentReader isOpen onClose={vi.fn()} documentId="d" name="N" filename="n.md" />);
      await screen.findByText('text');
      expect(screen.queryByRole('button', { name: /^edit$/i })).not.toBeInTheDocument();
    });

    it('says that a text is too long before sending it, and keeps it', async () => {
      mockFetch('# Old');
      render(<DocumentReader isOpen onClose={vi.fn()} documentId="d" name="N" filename="n.md" canEdit />);
      await screen.findByRole('heading', { name: 'Old' });
      fireEvent.click(screen.getByRole('button', { name: /^edit$/i }));
      fireEvent.change(screen.getByLabelText('Edit N'), { target: { value: 'x'.repeat(901 * 1024) } });
      fireEvent.click(screen.getByRole('button', { name: /^save$/i }));

      expect(updateDocumentContent).not.toHaveBeenCalled();
      expect(screen.getByRole('alert')).toHaveTextContent('This is about 901 KB of text, and a document written here holds up to 900 KB.');
      expect((screen.getByLabelText('Edit N') as HTMLTextAreaElement).value).toHaveLength(901 * 1024);
    });

    it('saves what was typed and shows it', async () => {
      mockFetch('# Old');
      updateDocumentContent.mockResolvedValue({ asset: { id: 'd', fileSize: 5 } });
      const onSaved = vi.fn();
      render(
        <DocumentReader isOpen onClose={vi.fn()} documentId="d" name="N" filename="n.md" canEdit onSaved={onSaved} />
      );
      await screen.findByRole('heading', { name: 'Old' });
      fireEvent.click(screen.getByRole('button', { name: /^edit$/i }));

      const box = screen.getByLabelText('Edit N');
      expect(box).toHaveValue('# Old');
      fireEvent.change(box, { target: { value: '# New' } });
      fireEvent.click(screen.getByRole('button', { name: /^save$/i }));

      await waitFor(() => expect(updateDocumentContent).toHaveBeenCalledWith('d', '# New'));
      expect(await screen.findByRole('heading', { name: 'New' })).toBeInTheDocument();
      expect(onSaved).toHaveBeenCalledWith('d', 5);
    });

    it('keeps the text and shows the reason when a save is refused', async () => {
      mockFetch('fine');
      updateDocumentContent.mockRejectedValue({
        isAxiosError: true,
        response: { data: { error: 'Validation Error', message: 'The text contains characters that do not belong in a document.' } },
      });
      render(<DocumentReader isOpen onClose={vi.fn()} documentId="d" name="N" filename="n.txt" canEdit />);
      await screen.findByText('fine');
      fireEvent.click(screen.getByRole('button', { name: /^edit$/i }));
      fireEvent.change(screen.getByLabelText('Edit N'), { target: { value: 'attempt' } });
      fireEvent.click(screen.getByRole('button', { name: /^save$/i }));

      expect(await screen.findByRole('alert')).toHaveTextContent(/do not belong in a document/i);
      expect(screen.getByLabelText('Edit N')).toHaveValue('attempt');
    });

    // One error state served the load and the save, so after a refused save
    // and Cancel the reader showed the save's error where the document was.
    it('shows the document again when a refused edit is given up', async () => {
      mockFetch('the saved text');
      updateDocumentContent.mockRejectedValue({
        isAxiosError: true,
        response: { data: { error: 'Validation Error', message: 'Text must be at most 1 MB.' } },
      });
      render(<DocumentReader isOpen onClose={vi.fn()} documentId="d" name="N" filename="n.txt" canEdit />);
      await screen.findByText('the saved text');
      fireEvent.click(screen.getByRole('button', { name: /^edit$/i }));
      fireEvent.change(screen.getByLabelText('Edit N'), { target: { value: 'far too long' } });
      fireEvent.click(screen.getByRole('button', { name: /^save$/i }));
      await screen.findByRole('alert');

      fireEvent.click(screen.getByRole('button', { name: /^cancel$/i }));
      fireEvent.click(within(await screen.findByRole('dialog', { name: 'Discard your changes?' })).getByRole('button', { name: 'Discard changes' }));

      expect(await screen.findByText('the saved text')).toBeInTheDocument();
      expect(screen.queryByText('Text must be at most 1 MB.')).not.toBeInTheDocument();
    });

    it('cancel returns to reading at once when nothing was changed', async () => {
      mockFetch('original');
      render(<DocumentReader isOpen onClose={vi.fn()} documentId="d" name="N" filename="n.txt" canEdit />);
      await screen.findByText('original');
      fireEvent.click(screen.getByRole('button', { name: /^edit$/i }));
      fireEvent.click(screen.getByRole('button', { name: /^cancel$/i }));
      expect(screen.queryByRole('dialog', { name: 'Discard your changes?' })).not.toBeInTheDocument();
      expect(screen.getByText('original')).toBeInTheDocument();
    });

    it('cancel asks before throwing away changes, then returns to reading', async () => {
      mockFetch('original');
      render(<DocumentReader isOpen onClose={vi.fn()} documentId="d" name="N" filename="n.txt" canEdit />);
      await screen.findByText('original');
      fireEvent.click(screen.getByRole('button', { name: /^edit$/i }));
      fireEvent.change(screen.getByLabelText('Edit N'), { target: { value: 'changed' } });
      fireEvent.click(screen.getByRole('button', { name: /^cancel$/i }));

      const ask = await screen.findByRole('dialog', { name: 'Discard your changes?' });
      expect(screen.getByLabelText('Edit N')).toHaveValue('changed');
      fireEvent.click(within(ask).getByRole('button', { name: 'Discard changes' }));

      expect(updateDocumentContent).not.toHaveBeenCalled();
      expect(await screen.findByText('original')).toBeInTheDocument();
    });

    describe('closing with changes', () => {
      const escape = () => fireEvent.keyDown(document, { key: 'Escape' });

      async function editAndChange(onClose: () => void) {
        mockFetch('original');
        render(<DocumentReader isOpen onClose={onClose} documentId="d" name="N" filename="n.txt" canEdit />);
        await screen.findByText('original');
        fireEvent.click(screen.getByRole('button', { name: /^edit$/i }));
        fireEvent.change(screen.getByLabelText('Edit N'), { target: { value: 'changed' } });
      }

      it('asks on Escape, and Keep editing leaves the draft where it was', async () => {
        const onClose = vi.fn();
        await editAndChange(onClose);

        escape();

        const ask = await screen.findByRole('dialog', { name: 'Discard your changes?' });
        expect(onClose).not.toHaveBeenCalled();
        fireEvent.click(within(ask).getByRole('button', { name: 'Keep editing' }));
        await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Discard your changes?' })).not.toBeInTheDocument());
        expect(onClose).not.toHaveBeenCalled();
        expect(screen.getByLabelText('Edit N')).toHaveValue('changed');
      });

      it('closes after Discard changes', async () => {
        const onClose = vi.fn();
        await editAndChange(onClose);

        fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }));
        fireEvent.click(within(await screen.findByRole('dialog', { name: 'Discard your changes?' })).getByRole('button', { name: 'Discard changes' }));

        expect(onClose).toHaveBeenCalledTimes(1);
      });

      it('closes at once when the text was not changed, or while only reading', async () => {
        const onClose = vi.fn();
        mockFetch('original');
        render(<DocumentReader isOpen onClose={onClose} documentId="d" name="N" filename="n.txt" canEdit />);
        await screen.findByText('original');
        escape();
        expect(onClose).toHaveBeenCalledTimes(1);
      });
    });
  });
});
