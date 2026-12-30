/**
 * An asset's row in the Admin Panel's Assets table. Drawn again only for
 * something of its own, as a letter in the search box above draws the page.
 */
import { memo } from 'react';
import {
  ArrowRightLeft, FileAudio, FileText, Globe, Image as ImageIcon, Loader2, MapPin, Trash2, User as UserIcon, Users,
} from 'lucide-react';
import { api } from '@/services/api';
import { AssetScope, AssetType, type Asset } from '@/types';
import { assetScopeLabel } from '@/utils/assetUrl';
import { formatFileSize } from '@/utils/format';
import { ADMIN_SIZES, assetScopeId } from './rows';
import { unlessBusy } from '@/utils/unlessBusy';

interface AssetRowProps {
  asset: Asset;
  /** Its name for its controls, told apart from another of the same name. */
  called: string;
  changingScope: boolean;
  deleting: boolean;
  /** A scope is chosen in its list. */
  onScope: (asset: Asset, scope: string) => void;
  onDelete: (asset: Asset) => void;
}

export default memo(function AssetRow({ asset, called, changingScope, deleting, onScope, onDelete }: AssetRowProps) {
  const thumbUrl = asset.type === AssetType.AVATAR
    ? (asset.uploadedById ? api.getAssetUrl(asset.uploadedById, 'avatars') : '')
    : asset.type === AssetType.MAP
      ? api.getAssetUrl(asset.id, 'maps')
      : asset.type === AssetType.TOKEN
        ? api.getAssetUrl(asset.id, 'tokens')
        : null;

  return (
    <tr className={`border-b border-warm-gray/10 hover:bg-moss-green/5 transition-colors ${deleting ? 'opacity-50' : ''}`}>
      {/* Thumb */}
      <td className="px-3 py-2">
        <div className="w-10 h-10 rounded-sm bg-moss-green/10 overflow-hidden flex items-center justify-center shrink-0">
          {thumbUrl ? (
            <img src={thumbUrl} alt="" className="w-full h-full object-cover" onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }} />
          ) : asset.type === AssetType.AUDIO ? (
            <FileAudio className="w-5 h-5 text-spirit-ink" />
          ) : asset.type === AssetType.DOCUMENT ? (
            <FileText className="w-5 h-5 text-stone-gray/60" />
          ) : (
            <ImageIcon className="w-5 h-5 text-stone-gray/40" />
          )}
        </div>
      </td>
      {/* Name */}
      <td className="px-3 py-2 max-w-[180px]">
        <p className="font-medium text-stone-gray truncate" title={asset.description ?? asset.name}>
          {asset.name}
        </p>
        {asset.description && (
          <p className="text-xs text-warm-gray truncate">{asset.description}</p>
        )}
      </td>
      {/* Type */}
      <td className="px-3 py-2">
        <span className="inline-flex items-center gap-1 text-xs px-1.5 py-0.5 rounded-full bg-parchment border border-moss-green/20 text-stone-gray">
          {asset.type === AssetType.MAP && <MapPin className="w-3 h-3 text-accent-ink" />}
          {asset.type === AssetType.TOKEN && <UserIcon className="w-3 h-3 text-brand-ink" />}
          {asset.type === AssetType.AUDIO && <FileAudio className="w-3 h-3 text-spirit-ink" />}
          {asset.type === AssetType.AVATAR && <UserIcon className="w-3 h-3 text-accent-ink" />}
          {asset.type === AssetType.DOCUMENT && <FileText className="w-3 h-3 text-stone-gray" />}
          {asset.type}
        </span>
      </td>
      {/* Scope */}
      <td className="px-3 py-2">
        <span className={`inline-flex items-center gap-1 text-xs px-1.5 py-0.5 rounded-full font-medium ${
          asset.scope === AssetScope.GLOBAL
            ? 'bg-spirit/10 text-spirit-ink'
            : asset.scope === AssetScope.USER
              ? 'bg-moss-green/15 text-brand-ink'
              : 'bg-warm-amber/15 text-accent-ink'
        }`}>
          {asset.scope === AssetScope.GLOBAL && <Globe className="w-3 h-3" />}
          {asset.scope === AssetScope.USER && <UserIcon className="w-3 h-3" />}
          {asset.scope === AssetScope.CAMPAIGN && <Users className="w-3 h-3" />}
          {assetScopeLabel(asset.scope)}
        </span>
      </td>
      {/* Uploader */}
      <td className="px-3 py-2 text-warm-gray text-xs">
        {asset.uploadedBy?.displayName ?? 'No one'}
      </td>
      {/* Campaign */}
      <td className="px-3 py-2 text-warm-gray text-xs">
        {asset.campaign?.name ?? '—'}
      </td>
      {/* Size */}
      <td className="px-3 py-2 text-warm-gray text-xs whitespace-nowrap">
        {formatFileSize(asset.fileSize, ADMIN_SIZES)}
      </td>
      {/* Actions */}
      <td className="px-3 py-2">
        <div className="flex items-center justify-end gap-1.5">
          {/* Scope change dropdown */}
          <div className="relative">
            <select
              id={assetScopeId(asset.id)}
              value={asset.scope}
              disabled={changingScope || deleting}
              onChange={e => onScope(asset, e.target.value)}
              className="text-xs py-1 px-2 pr-6 rounded-sm field-edge text-stone-gray bg-paper-white cursor-pointer disabled:opacity-50 appearance-none"
              title="Change scope"
              aria-label={`Change scope: ${called}`}
            >
              <option value={AssetScope.GLOBAL}>Global</option>
              <option value={AssetScope.USER}>Personal</option>
              <option value={AssetScope.CAMPAIGN}>Campaign…</option>
            </select>
            {changingScope && (
              <Loader2 className="absolute right-1.5 top-1/2 -translate-y-1/2 w-3 h-3 animate-spin text-brand-ink pointer-events-none" />
            )}
            {!changingScope && (
              <ArrowRightLeft className="absolute right-1.5 top-1/2 -translate-y-1/2 w-3 h-3 text-warm-gray pointer-events-none" />
            )}
          </div>
          {/* Delete */}
          <button
            onClick={unlessBusy(deleting || changingScope, () => onDelete(asset))}
            aria-disabled={deleting || changingScope}
            className="text-xs py-1 px-2 flex items-center gap-1 rounded-sm border border-danger/30 text-danger-ink hover:bg-danger/10 transition-colors disabled:opacity-50"
            title="Delete asset"
            aria-label={`Delete asset ${called}`}
          >
            {deleting
              ? <Loader2 className="w-3 h-3 animate-spin" />
              : <Trash2 className="w-3 h-3" />
            }
          </button>
        </div>
      </td>
    </tr>
  );
});
