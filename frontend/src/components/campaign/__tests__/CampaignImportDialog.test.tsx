/**
 * What the import dialog says when an archive is refused.
 *
 * A web proxy in front of CozyVTT refuses a body over its size limit with 413
 * and a page of HTML, before the server sees it. The dialog found no message
 * in that and showed "Request failed with status code 413", which tells
 * nobody what to do.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const { previewCampaignImport, importCampaign, checkCampaignImportSystem } = vi.hoisted(() => ({
  previewCampaignImport: vi.fn(), importCampaign: vi.fn(), checkCampaignImportSystem: vi.fn(),
}));
vi.mock('@/services/api', () => ({ default: { previewCampaignImport, importCampaign, checkCampaignImportSystem } }));
const navigate = vi.hoisted(() => vi.fn());
vi.mock('react-router', () => ({ useNavigate: () => navigate }));

import CampaignImportDialog from '../CampaignImportDialog';
import { zipFixture } from '@/test/zipFixture';

/** An error shaped as axios rejects with it. */
function httpError(status: number, data: unknown) {
  return Object.assign(new Error(`Request failed with status code ${status}`), { response: { status, data } });
}

function chooseArchive() {
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  const file = new File(['PK'], 'campaign.cozyvtt', { type: 'application/zip' });
  fireEvent.change(input, { target: { files: [file] } });
}

beforeEach(() => {
  previewCampaignImport.mockReset();
  importCampaign.mockReset();
  checkCampaignImportSystem.mockReset();
  checkCampaignImportSystem.mockResolvedValue(null);
  navigate.mockReset();
});

describe('CampaignImportDialog', () => {
  it('says the archive is too large for the server when a proxy refuses it with 413', async () => {
    previewCampaignImport.mockRejectedValue(httpError(413, '<html><body><h1>413 Request Entity Too Large</h1></body></html>'));
    render(<CampaignImportDialog isOpen onClose={() => undefined} />);

    chooseArchive();

    expect(await screen.findByText('Import Failed')).toBeTruthy();
    expect(
      screen.getByText(
        'This archive is larger than the server accepts. Whoever runs the server can raise the size limit for campaign imports on the web proxy in front of CozyVTT; the deployment guide explains how.'
      )
    ).toBeTruthy();
    expect(screen.queryByText(/status code 413/)).toBeNull();
  });

  it("shows the server's own words when it refuses an archive as too large", async () => {
    previewCampaignImport.mockRejectedValue(
      httpError(413, { error: 'File Too Large', message: 'The archive is larger than 500 MB, the most a campaign archive may be.' })
    );
    render(<CampaignImportDialog isOpen onClose={() => undefined} />);

    chooseArchive();

    expect(await screen.findByRole('alert')).toHaveTextContent('The archive is larger than 500 MB, the most a campaign archive may be.');
  });

  it('says the same when the import itself is refused with 413', async () => {
    previewCampaignImport.mockResolvedValue({
      formatVersion: 1, exportedAt: '2026-10-06T00:00:00.000Z', exportedFrom: 'CozyVTT v1.5.0', campaignName: 'Keep',
      gameSystem: 'FIFTH_EDITION', mapCount: 1, tokenCount: 0, creatureCount: 0, tokenTemplateCount: 0, assetCount: 1,
      includesAudio: false, totalSizeBytes: 100,
    });
    importCampaign.mockRejectedValue(httpError(413, ''));
    render(<CampaignImportDialog isOpen onClose={() => undefined} />);

    chooseArchive();
    fireEvent.click(await screen.findByRole('button', { name: /Import Campaign/ }));

    await waitFor(() => expect(screen.getByText(/This archive is larger than the server accepts\./)).toBeTruthy());
  });

  it('has the list of campaigns read again also where the import failed, since a campaign can be left', async () => {
    previewCampaignImport.mockResolvedValue({
      formatVersion: 1, exportedAt: '2026-10-06T00:00:00.000Z', exportedFrom: 'CozyVTT v1.9.0', campaignName: 'Keep',
      gameSystem: 'FIFTH_EDITION', mapCount: 1, tokenCount: 0, creatureCount: 0, tokenTemplateCount: 0, assetCount: 1,
      includesAudio: false, totalSizeBytes: 100,
    });
    importCampaign.mockRejectedValue(httpError(500, { error: 'Import Failed', message: 'It is among your campaigns as "Keep".' }));
    const onEnded = vi.fn();
    render(<CampaignImportDialog isOpen onClose={() => undefined} onEnded={onEnded} />);

    chooseArchive();
    fireEvent.click(await screen.findByRole('button', { name: /Import Campaign/ }));

    expect(await screen.findByRole('alert')).toHaveTextContent('It is among your campaigns as "Keep".');
    expect(onEnded).toHaveBeenCalledTimes(1);
  });
});

describe('CampaignImportDialog done screen', () => {
  const preview = {
    formatVersion: 1, exportedAt: '2026-10-06T00:00:00.000Z', exportedFrom: 'CozyVTT v1.4.0', campaignName: 'Keep',
    gameSystem: 'FIFTH_EDITION', mapCount: 3, tokenCount: 12, creatureCount: 0, tokenTemplateCount: 0, assetCount: 1,
    includesAudio: false, totalSizeBytes: 100,
  };

  async function importArchive(result: Record<string, unknown>) {
    previewCampaignImport.mockResolvedValue(preview);
    importCampaign.mockResolvedValue({
      campaignId: 'c1', campaignName: 'Keep', mapCount: 2, tokenCount: 11, creatureCount: 0, tokenTemplateCount: 0, ...result,
    });
    render(<CampaignImportDialog isOpen onClose={() => undefined} />);
    chooseArchive();
    fireEvent.click(await screen.findByRole('button', { name: /Import Campaign/ }));
    await screen.findByText('Import Complete!');
  }

  it('lists what the import left out, with the reason, and what it changed', async () => {
    await importArchive({
      warnings: ['Map "Cellar": shortened the notes of 1 token to 5,000 characters.'],
      skipped: [{ kind: 'map', name: 'Vast', reason: 'Map width must be a whole number from 1 to 500 squares' }],
    });

    expect(screen.getByText('Left out')).toBeTruthy();
    const leftOut = screen.getByRole('list', { name: 'Left out' });
    expect(leftOut.textContent).toBe('Vast (map): Map width must be a whole number from 1 to 500 squares');
    expect(screen.getByRole('list', { name: 'Changed to fit' }).textContent).toBe(
      'Map "Cellar": shortened the notes of 1 token to 5,000 characters.'
    );
  });

  // It went to /campaign/<id>, which is no page, and the app sent that on to
  // the dashboard.
  it('opens the imported campaign at its page', async () => {
    await importArchive({ warnings: [], skipped: [] });
    fireEvent.click(screen.getByRole('button', { name: 'Open Campaign' }));
    expect(navigate).toHaveBeenCalledWith('/campaigns/c1');
  });

  it('names the Import tokens switch by its label, and keeps it from shrinking', async () => {
    previewCampaignImport.mockResolvedValue(preview);
    render(<CampaignImportDialog isOpen onClose={() => undefined} />);
    chooseArchive();

    const toggle = await screen.findByRole('switch', { name: 'Import tokens' });
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    expect(toggle).toHaveClass('shrink-0');
  });

  it('counts the maps that were made, not the ones the archive held', async () => {
    await importArchive({ warnings: [], skipped: [] });

    expect(screen.getByText('Maps:').nextElementSibling?.textContent).toBe('2');
    expect(screen.queryByText('Left out')).toBeNull();
    expect(screen.queryByText('Changed to fit')).toBeNull();
  });
});

/**
 * The import window is a dialog to assistive technology: announced with its
 * name when it opens, keeping keyboard focus inside it, and closed by Escape.
 * It was a plain overlay, so a screen reader was not told it had opened and
 * Tab walked out of it onto the dashboard behind.
 */
describe('CampaignImportDialog as a dialog', () => {
  it('is announced as a dialog named Import Campaign', () => {
    render(<CampaignImportDialog isOpen onClose={() => undefined} />);
    const dialog = screen.getByRole('dialog', { name: 'Import Campaign' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
  });

  it('keeps keyboard focus inside it', async () => {
    render(
      <>
        <button type="button">Behind the dialog</button>
        <CampaignImportDialog isOpen onClose={() => undefined} />
      </>
    );
    const dialog = screen.getByRole('dialog', { name: 'Import Campaign' });
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));

    for (let i = 0; i < 4; i++) {
      await userEvent.tab();
      expect(dialog.contains(document.activeElement)).toBe(true);
    }
    await userEvent.tab({ shift: true });
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it('lets the keyboard open the file picker', async () => {
    render(<CampaignImportDialog isOpen onClose={() => undefined} />);
    const picker = screen.getByRole('button', { name: 'Choose a campaign archive' });
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const click = vi.spyOn(input, 'click');
    // The dialog puts focus on its first control as it opens; wait for that.
    await waitFor(() => expect(document.activeElement).not.toBe(document.body));

    picker.focus();
    await userEvent.keyboard('{Enter}');
    expect(click).toHaveBeenCalled();
  });

  it('closes on Escape', async () => {
    const onClose = vi.fn();
    render(<CampaignImportDialog isOpen onClose={onClose} />);
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
  });
});

/**
 * While an import runs the dialog cannot be closed. The request carries on
 * after the window is gone, so the person was left not knowing whether a
 * campaign had been made, and reopening the window showed the old result.
 */
describe('CampaignImportDialog while an import is running', () => {
  const preview = {
    formatVersion: 1, exportedAt: '2026-10-06T00:00:00.000Z', exportedFrom: 'CozyVTT v1.5.1', campaignName: 'Keep',
    gameSystem: 'FIFTH_EDITION', mapCount: 3, tokenCount: 12, creatureCount: 0, tokenTemplateCount: 0, assetCount: 1,
    includesAudio: false, totalSizeBytes: 100,
  };

  async function startImport(onClose: () => void) {
    previewCampaignImport.mockResolvedValue(preview);
    let finish: (result: Record<string, unknown>) => void = () => undefined;
    importCampaign.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    render(<CampaignImportDialog isOpen onClose={onClose} />);
    chooseArchive();
    fireEvent.click(await screen.findByRole('button', { name: /Import Campaign/ }));
    await screen.findByText('Importing campaign...');
    return finish;
  }

  it('ignores Escape, the backdrop and the X', async () => {
    const onClose = vi.fn();
    await startImport(onClose);

    await userEvent.keyboard('{Escape}');
    const backdrop = document.querySelector('[aria-hidden="true"].fixed.inset-0') as HTMLElement;
    fireEvent.click(backdrop);
    fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }));

    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Close dialog' })).toBeDisabled();
    expect(screen.getByText('Importing campaign...')).toBeTruthy();
  });

  it('can be closed again once the import has finished', async () => {
    const onClose = vi.fn();
    const finish = await startImport(onClose);

    finish({ campaignId: 'c1', campaignName: 'Keep', mapCount: 3, tokenCount: 12, creatureCount: 0, tokenTemplateCount: 0 });
    await screen.findByText('Import Complete!');
    await userEvent.keyboard('{Escape}');

    expect(onClose).toHaveBeenCalled();
  });
});

// The window sent the whole archive to the server to show what it holds, then
// sent it again to import it.
describe('CampaignImportDialog sends the archive once', () => {
  const manifest = {
    formatVersion: 1, exportedAt: '2026-10-18T00:00:00.000Z', exportedFrom: 'CozyVTT v1.5.3', campaignName: 'The Sunken Keep',
    gameSystem: 'FIFTH_EDITION', mapCount: 3, tokenCount: 14, creatureCount: 2, tokenTemplateCount: 1, assetCount: 4,
    includesAudio: false, totalSizeBytes: 2048,
  };

  it('reads what the archive holds itself, and sends it only to be imported', async () => {
    importCampaign.mockResolvedValue({ campaignId: 'c1', campaignName: 'The Sunken Keep', mapCount: 3, tokenCount: 14, creatureCount: 2, tokenTemplateCount: 1 });
    render(<CampaignImportDialog isOpen onClose={() => undefined} />);
    const bytes = await zipFixture([{ name: 'manifest.json', data: JSON.stringify(manifest) }]);
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File([bytes as BlobPart], 'keep.cozyvtt', { type: 'application/zip' })] } });

    expect(await screen.findByDisplayValue('The Sunken Keep')).toBeTruthy();
    expect(screen.getByText('Total tokens: 14 | Assets: 4')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Import Campaign/ }));
    await screen.findByText('Import Complete!');

    expect(previewCampaignImport).not.toHaveBeenCalled();
    expect(importCampaign).toHaveBeenCalledTimes(1);
  });

  it('asks the server about an archive it cannot read, and shows why it was refused', async () => {
    previewCampaignImport.mockRejectedValue(httpError(400, { error: 'Invalid Archive', message: 'Invalid archive: missing manifest.json' }));
    render(<CampaignImportDialog isOpen onClose={() => undefined} />);

    chooseArchive();

    expect(await screen.findByText('Invalid archive: missing manifest.json')).toBeTruthy();
    expect(previewCampaignImport).toHaveBeenCalledTimes(1);
    expect(importCampaign).not.toHaveBeenCalled();
  });
});

describe('CampaignImportDialog preview of a campaign on a game system package', () => {
  const manifest = (gameSystem: string) => ({
    formatVersion: 1, exportedAt: '2026-10-06T00:00:00.000Z', exportedFrom: 'CozyVTT v1.8.0', campaignName: 'Salt Marsh',
    gameSystem, mapCount: 2, tokenCount: 4, creatureCount: 1, tokenTemplateCount: 0, assetCount: 2, includesAudio: false, totalSizeBytes: 5000,
  });
  const MISSING = 'Importing will be refused: this campaign is for the game system package "harbour-tales", version 1.0.0, which is not installed on this server or is disabled. An administrator can install it from this archive in the Admin Panel\'s Game Systems tab, or enable it there.';

  /** An archive whose manifest, and package file if `version` is given, are readable in the browser, so the server is not asked to preview it. */
  async function chooseReadable(gameSystem: string, version: string | null) {
    const entries = [
      { name: 'manifest.json', data: JSON.stringify(manifest(gameSystem)) },
      ...(version === null ? [] : [{ name: 'system-package.json', data: JSON.stringify({ id: gameSystem, version }) }]),
    ];
    const bytes = await zipFixture(entries);
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File([bytes as BlobPart], 'salt-marsh.cozyvtt', { type: 'application/zip' })] } });
  }

  it('warns, with what the server says the import would do, before the campaign is named, and still offers the import', async () => {
    checkCampaignImportSystem.mockResolvedValue(MISSING);
    render(<CampaignImportDialog isOpen onClose={() => undefined} />);
    await chooseReadable('harbour-tales', '1.0.0');

    const warning = await screen.findByRole('alert');
    expect(warning).toHaveTextContent(MISSING);
    expect(checkCampaignImportSystem).toHaveBeenCalledWith('harbour-tales', '1.0.0');
    expect(previewCampaignImport).not.toHaveBeenCalled();
    // Above the name box, which it is shown before.
    const name = screen.getByLabelText('Campaign Name');
    expect(warning.compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('button', { name: /Import Campaign/ })).toBeEnabled();
  });

  it('names no version to the server where the archive carries no readable package file', async () => {
    render(<CampaignImportDialog isOpen onClose={() => undefined} />);
    await chooseReadable('harbour-tales', null);
    await screen.findByLabelText('Campaign Name');
    expect(checkCampaignImportSystem).toHaveBeenCalledWith('harbour-tales', null);
  });

  it('shows no warning where the server has nothing to say', async () => {
    render(<CampaignImportDialog isOpen onClose={() => undefined} />);
    await chooseReadable('FIFTH_EDITION', null);
    await screen.findByLabelText('Campaign Name');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows the preview without a warning where asking the server fails', async () => {
    checkCampaignImportSystem.mockRejectedValue(httpError(500, { message: 'Broke' }));
    render(<CampaignImportDialog isOpen onClose={() => undefined} />);
    await chooseReadable('harbour-tales', '1.0.0');
    await screen.findByLabelText('Campaign Name');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('asks about the game system of an archive the server had to preview, too', async () => {
    previewCampaignImport.mockResolvedValue(manifest('harbour-tales'));
    checkCampaignImportSystem.mockResolvedValueOnce(MISSING);
    render(<CampaignImportDialog isOpen onClose={() => undefined} />);
    chooseArchive();
    expect(await screen.findByRole('alert')).toHaveTextContent(MISSING);
    expect(checkCampaignImportSystem).toHaveBeenCalledWith('harbour-tales', null);
  });
});
