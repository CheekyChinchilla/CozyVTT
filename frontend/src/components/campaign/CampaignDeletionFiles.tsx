// The choice in Delete Campaign's last confirmation: keep the campaign's
// files, moved to their uploaders' personal libraries, or delete the ones
// only this campaign uses along with it. The server decides which those are
// (GET /api/campaigns/:campaignId/deletion-files) and checks again when it
// deletes.

import { useEffect, useState } from 'react';
import { api } from '@/services/api';
import { AssetType, type CampaignDeletionFiles as Files } from '@/types';

const KIND: Record<AssetType, string> = {
  [AssetType.MAP]: 'Map',
  [AssetType.TOKEN]: 'Token',
  [AssetType.AUDIO]: 'Audio',
  [AssetType.AVATAR]: 'Avatar',
  [AssetType.DOCUMENT]: 'Document',
  [AssetType.OTHER]: 'Other',
};

const count = (n: number, one: string, many: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

/** What becomes of the files that are not offered. */
function keptSentence(kept: number, othersOffered: boolean): string {
  const which = othersOffered ? (kept === 1 ? 'The other file' : `The other ${count(kept, 'file', 'files')}`) : (kept === 1 ? "The campaign's file" : `The campaign's ${count(kept, 'file', 'files')}`);
  return `${which} ${kept === 1 ? 'moves' : 'move'} to the personal library of whoever uploaded ${kept === 1 ? 'it' : 'each'}.`;
}

interface CampaignDeletionFilesProps {
  campaignId: string;
  /** While the confirmation is open. The list is read each time it opens. */
  open: boolean;
  /**
   * The ids to delete with the campaign, called when the box changes: all
   * of those offered when it is ticked, none otherwise. It starts unticked
   * each time the confirmation opens, so the parent starts from none too.
   */
  onChange: (ids: string[]) => void;
}

type Loaded = { state: 'loading' } | { state: 'failed' } | { state: 'ready'; files: Files };

export default function CampaignDeletionFiles({ campaignId, open, onChange }: CampaignDeletionFilesProps) {
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });
  const [deleteToo, setDeleteToo] = useState(false);

  useEffect(() => {
    if (!open) return;
    let current = true;
    setLoaded({ state: 'loading' });
    setDeleteToo(false);
    void (async () => {
      try {
        const files = await api.getCampaignDeletionFiles(campaignId);
        if (current) setLoaded({ state: 'ready', files });
      } catch {
        if (current) setLoaded({ state: 'failed' });
      }
    })();
    return () => { current = false; };
  }, [open, campaignId]);

  if (loaded.state === 'loading') {
    return <p className="text-sm text-ink-secondary">Checking the campaign's files…</p>;
  }
  if (loaded.state === 'failed') {
    return <p className="text-sm text-ink-secondary">The campaign's files could not be checked, so each one moves to the personal library of whoever uploaded it.</p>;
  }

  const { files, kept } = loaded.files;
  const toggle = (on: boolean) => {
    setDeleteToo(on);
    onChange(on ? files.map((f) => f.id) : []);
  };

  return (
    <div className="space-y-2 text-sm text-ink">
      {files.length > 0 && (
        <>
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={deleteToo} onChange={(e) => toggle(e.target.checked)} className="mt-0.5" />
            <span>Also delete the {count(files.length, 'file', 'files')} only this campaign uses</span>
          </label>
          <ul className="max-h-40 overflow-y-auto rounded-sm border border-ink/10 px-3 py-2 space-y-1" aria-label="Files only this campaign uses">
            {files.map((f) => (
              <li key={f.id} className="flex justify-between gap-3">
                <span className="min-w-0 truncate">{f.name}</span>
                <span className="shrink-0 text-ink-secondary">{KIND[f.type]}</span>
              </li>
            ))}
          </ul>
          <p className="text-ink-secondary">
            {deleteToo ? 'They are removed from the server and cannot be brought back.' : 'Left unticked, they move to the personal library of whoever uploaded each.'}
          </p>
        </>
      )}
      {kept > 0 && <p className="text-ink-secondary">{keptSentence(kept, files.length > 0)}</p>}
    </div>
  );
}
