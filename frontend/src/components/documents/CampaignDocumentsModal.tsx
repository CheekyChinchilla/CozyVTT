/**
 * The documents shared with this campaign, from inside the campaign.
 *
 * Every member sees the same list and can read any of it; that is what sharing
 * means. The GM also shares and unshares here, choosing from documents they can
 * already read: their own uploads and anything global. The server checks that
 * again on its own, so this picker cannot offer a document the GM has no right
 * to hand out.
 *
 * The one place in a session a player can open a file at all. Every other asset
 * surface is the GM's, which is right for maps and tokens and wrong for a
 * rulebook the whole table is meant to read.
 */

import { useCallback, useEffect, useState } from 'react';
import { BookOpen, ExternalLink, FilePlus, Link2, Loader2, Trash2, Unlink, Upload } from 'lucide-react';
import { Modal, Button } from '@/components/ui';
import ErrorLine from '@/components/common/ErrorLine';
import ConfirmDialog from '@/components/common/ConfirmDialog';
import DocumentReader, { documentFormat, FORMAT_LABEL } from './DocumentReader';
import NewDocumentDialog from './NewDocumentDialog';
import AssetUploadModal from '@/components/assets/AssetUploadModal';
import { useAuth } from '@/contexts/AuthContext';
import { useAssetDelete } from '@/hooks/useAssetDelete';
import api from '@/services/api';
import { apiErrorMessage } from '@/utils/errors';
import { AssetType, AssetScope, type Asset, type CampaignDocument } from '@/types';
import { listEveryAsset } from '@/services/assetPages';
import { namesApart } from '@/utils/namesApart';
import LoadFailed from '@/components/common/LoadFailed';
import { unlessBusy } from '@/utils/unlessBusy';

interface CampaignDocumentsModalProps {
  isOpen: boolean;
  onClose: () => void;
  campaignId: string;
  /** Whether the viewer may share and unshare. The server decides for real. */
  isGM: boolean;
}

export default function CampaignDocumentsModal({ isOpen, onClose, campaignId, isGM }: CampaignDocumentsModalProps) {
  const [shared, setShared] = useState<CampaignDocument[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [reading, setReading] = useState<CampaignDocument | null>(null);
  const [toUnshare, setToUnshare] = useState<CampaignDocument | null>(null);
  const [toDelete, setToDelete] = useState<CampaignDocument | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // GM only: what could be shared.
  const [mine, setMine] = useState<Asset[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [showUpload, setShowUpload] = useState(false);
  const [showNew, setShowNew] = useState(false);

  const { user } = useAuth();

  /** What is shared could not be read, for this reason. */
  const [notLoaded, setNotLoaded] = useState<string | null>(null);
  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { documents } = await api.listCampaignDocuments(campaignId);
      setShared(documents);
      if (isGM) {
        setMine(await listEveryAsset({ type: AssetType.DOCUMENT }));
      }
      setNotLoaded(null);
    } catch (err) {
      setNotLoaded(apiErrorMessage(err) ?? '');
    } finally {
      setLoading(false);
    }
  }, [campaignId, isGM]);

  useEffect(() => {
    if (!isOpen) return;
    void load();
    setPickerOpen(false);
  }, [isOpen, load]);

  // The asset list includes documents from other campaigns the GM belongs to
  // and documents other people uploaded, and for an admin everyone's. The
  // server only lets a GM share their own or a global one, admin or not, so
  // only those are offered.
  const ownOrGlobal = mine.filter(
    (a) => a.scope === AssetScope.GLOBAL || a.uploadedById === user?.id
  );
  const sharedIds = new Set(shared.map((d) => d.id));
  const shareable = ownOrGlobal.filter((a) => !sharedIds.has(a.id));

  const handleShare = async (asset: Asset) => {
    setBusyId(asset.id);
    setError(null);
    try {
      await api.linkCampaignDocument(campaignId, asset.id);
      await load();
    } catch (err) {
      setError(apiErrorMessage(err) ?? 'Could not share that document. Try again.');
    } finally {
      setBusyId(null);
    }
  };

  const handleUnshare = async () => {
    if (!toUnshare) return;
    const doc = toUnshare;
    setToUnshare(null);
    setBusyId(doc.id);
    setError(null);
    try {
      await api.unlinkCampaignDocument(campaignId, doc.id);
      setShared((prev) => prev.filter((d) => d.id !== doc.id));
    } catch (err) {
      setError(apiErrorMessage(err) ?? 'Could not unshare that document. Try again.');
    } finally {
      setBusyId(null);
    }
  };

  const documentDelete = useAssetDelete({
    onDeleted: (deleted) => setShared((prev) => prev.filter((d) => d.id !== deleted.id)),
    onError: setError,
    failureMessage: 'Could not delete that document. Try again.',
  });

  /**
   * Delete one of the campaign's own documents. The server lets the campaign's
   * GM delete its campaign assets, and this is where the GM sees them; it is
   * also the only way to remove one whose uploader has deleted their account.
   */
  const handleDelete = async () => {
    if (!toDelete) return;
    const doc = toDelete;
    setToDelete(null);
    setBusyId(doc.id);
    setError(null);
    try {
      await documentDelete.deleteAsset(doc);
    } finally {
      setBusyId(null);
    }
  };

  const sharedNames = namesApart(shared.map((doc) => doc.name));
  const shareableNames = namesApart(shareable.map((asset) => asset.name));

  return (
    <>
      <Modal open={isOpen} onClose={onClose} title="Campaign documents" icon={BookOpen} size="lg">
        <div className="space-y-4">
          <p className="text-xs text-ink-secondary">
            {isGM
              ? 'Everyone in the campaign can read what is shared here. Share from your own documents or any global one.'
              : 'Rulebooks and handouts your GM has shared with this campaign.'}
          </p>

          {error && (
            <ErrorLine className="text-xs text-danger-ink">
              {error}
            </ErrorLine>
          )}

          {notLoaded !== null && <LoadFailed onRetry={load} className="text-xs">{`The documents could not be loaded. ${notLoaded}`.trim()}</LoadFailed>}

          {loading ? (
            <div className="flex items-center gap-2 text-xs text-ink-secondary">
              <Loader2 className="w-4 h-4 animate-spin" />
              Loading…
            </div>
          ) : shared.length === 0 ? notLoaded === null && (
            <p className="text-xs text-ink-secondary italic">
              {isGM ? 'Nothing shared yet.' : 'Nothing has been shared with this campaign yet.'}
            </p>
          ) : (
            <ul className="space-y-1.5">
              {shared.map((doc, index) => (
                <li
                  key={doc.id}
                  className="flex items-center gap-2 p-2 rounded-lg border border-moss-green/20 bg-surface/40"
                >
                  <div className="flex-1 min-w-0">
                    <button
                      type="button"
                      onClick={() => setReading(doc)}
                      aria-label={sharedNames[index]}
                      className="text-sm text-ink hover:underline truncate block text-left max-w-full"
                    >
                      {doc.name}
                    </button>
                    <p className="text-[11px] text-ink-secondary truncate">
                      {FORMAT_LABEL[documentFormat(doc.filename)]} · shared by {doc.linkedBy?.displayName ?? 'a deleted account'}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setReading(doc)}
                    aria-label={`Read ${sharedNames[index]}`}
                    className="flex items-center gap-1.5 text-xs"
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    Read
                  </Button>
                  <a
                    href={api.getDocumentUrl(doc.id)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="touch-target inline-flex items-center justify-center p-1.5 rounded-lg text-ink-secondary hover:bg-surface"
                    aria-label={`Open ${sharedNames[index]} in a new tab`}
                    title="Open in a new tab"
                  >
                    <ExternalLink className="w-4 h-4" />
                  </a>
                  {isGM && doc.shared && (
                    <button
                      type="button"
                      onClick={unlessBusy(busyId === doc.id, () => setToUnshare(doc))}
                      aria-disabled={busyId === doc.id}
                      className="touch-target inline-flex items-center justify-center p-1.5 rounded-lg text-danger-ink hover:bg-danger/10 disabled:opacity-40"
                      aria-label={`Stop sharing ${sharedNames[index]}`}
                      title="Stop sharing"
                    >
                      {busyId === doc.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Unlink className="w-4 h-4" />}
                    </button>
                  )}
                  {isGM && !doc.shared && (
                    <button
                      type="button"
                      onClick={unlessBusy(busyId === doc.id, () => setToDelete(doc))}
                      aria-disabled={busyId === doc.id}
                      className="touch-target inline-flex items-center justify-center p-1.5 rounded-lg text-danger-ink hover:bg-danger/10 disabled:opacity-40"
                      aria-label={`Delete ${sharedNames[index]}`}
                      title="Delete"
                    >
                      {busyId === doc.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}

          {isGM && (
            <div className="pt-3 border-t border-moss-green/20 space-y-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs text-ink-secondary">Add to this campaign</span>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setShowNew(true)}
                    className="flex items-center gap-1.5 text-xs"
                    title="Write a text or Markdown document for this campaign"
                  >
                    <FilePlus className="w-3.5 h-3.5" />
                    Write
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setShowUpload(true)}
                    className="flex items-center gap-1.5 text-xs"
                    title="Upload a file for this campaign"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Upload
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setPickerOpen((v) => !v)}
                    className="flex items-center gap-1.5 text-xs"
                    title="Share one of your existing documents"
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    {pickerOpen ? 'Hide' : 'Share existing'}
                  </Button>
                </div>
              </div>
              {pickerOpen && notLoaded === null &&
                (shareable.length === 0 ? (
                  <p className="text-xs text-ink-secondary italic">
                    {ownOrGlobal.length === 0
                      ? 'You have no documents yet. Upload one from Documents on your dashboard.'
                      : 'Everything you can share is already shared.'}
                  </p>
                ) : (
                  <ul className="space-y-1.5">
                    {shareable.map((asset, index) => (
                      <li
                        key={asset.id}
                        className="flex items-center gap-2 p-2 rounded-lg border border-dashed border-moss-green/30"
                      >
                        <span className="flex-1 min-w-0 truncate text-sm text-ink">{asset.name}</span>
                        <span className="text-[11px] text-ink-secondary shrink-0">
                          {FORMAT_LABEL[documentFormat(asset.filename)]}
                        </span>
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => handleShare(asset)}
                          aria-label={`Share ${shareableNames[index]}`}
                          busy={busyId === asset.id}
                          className="text-xs"
                        >
                          {busyId === asset.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Share'}
                        </Button>
                      </li>
                    ))}
                  </ul>
                ))}
            </div>
          )}
        </div>
      </Modal>

      <DocumentReader
        isOpen={reading !== null}
        onClose={() => setReading(null)}
        documentId={reading?.id ?? null}
        name={reading?.name ?? ''}
        filename={reading?.filename ?? ''}
        layer="overlay"
        // Edit rights follow the rule for deleting, which turns on facts this
        // page does not have, so the list says, per document, whether the
        // server will take an edit from this user.
        canEdit={reading?.canEdit === true}
        onSaved={(id, fileSize) => setShared((prev) => prev.map((d) => (d.id === id ? { ...d, fileSize } : d)))}
      />

      {isGM && (
        <>
          <AssetUploadModal
            isOpen={showUpload}
            onClose={() => setShowUpload(false)}
            onSuccess={() => {
              // Uploaded at CAMPAIGN scope, so it is the campaign's own and
              // appears in the list with no share step.
              void load();
            }}
            defaultType={AssetType.DOCUMENT}
            defaultScope={AssetScope.CAMPAIGN}
            defaultCampaignId={campaignId}
          />
          <NewDocumentDialog
            isOpen={showNew}
            onClose={() => setShowNew(false)}
            onCreated={() => void load()}
            lockedScope={AssetScope.CAMPAIGN}
            campaignId={campaignId}
          />
        </>
      )}

      <ConfirmDialog
        isOpen={toUnshare !== null}
        title="Stop sharing"
        message={`Stop sharing "${toUnshare?.name ?? ''}" with this campaign? Players will no longer be able to read it. The document itself is not deleted.`}
        confirmLabel="Stop sharing"
        cancelLabel="Cancel"
        variant="warning"
        onConfirm={handleUnshare}
        onCancel={() => setToUnshare(null)}
      />

      <ConfirmDialog
        isOpen={toDelete !== null}
        title="Delete document"
        message={`Delete "${toDelete?.name ?? ''}"? It belongs to this campaign, so it is deleted for everyone: it leaves this list and the asset library, and cannot be brought back.`}
        confirmLabel="Delete"
        cancelLabel="Cancel"
        variant="danger"
        onConfirm={handleDelete}
        onCancel={() => setToDelete(null)}
      />
      {documentDelete.inUseDialog}
    </>
  );
}
