import { useState, useEffect, useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useDebounce } from '@/hooks/useDebounce';
import { useAssetDelete } from '@/hooks/useAssetDelete';
import { useNavigate } from 'react-router';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Upload,
  Search,
  Grid3x3,
  List,
  FolderOpen,
  Globe,
  Users,
  User,
  Home,
  AlertCircle,
  X,
  Tag,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useAssetsQuery, type AssetListParams } from '@/hooks/queries';
import { Asset, AssetType, AssetScope, PlatformRole } from '../types';
import AssetCard from '../components/assets/AssetCard';
import AssetUploadModal from '../components/assets/AssetUploadModal';
import AssetDetailPanel from '../components/assets/AssetDetailPanel';
import Toast from '../components/Toast';
import AssetCardSkeleton from '../components/skeletons/AssetCardSkeleton';
import Button from '@/components/ui/Button';
import { CHOICE, CHOICE_FILLED } from '@/components/common/choice';
import { counted } from '@/utils/format';

type ViewMode = 'grid' | 'list';
type FolderScope = 'all' | 'global' | 'user' | 'campaign';

/** One empty list for every render with no page loaded, so the memos below hold. */
const NO_ASSETS: Asset[] = [];

/**
 * Asset Library Page
 * Asset Library Refactor — three-scope model, tag filtering, search UX
 */
export default function AssetLibraryPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [folderScope, setFolderScope] = useState<FolderScope>('all');
  const [selectedType, setSelectedType] = useState<AssetType | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const debouncedSearch = useDebounce(searchQuery, 300);
  const [sortBy, setSortBy] = useState<'name' | 'date' | 'size'>('date');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);
  const [selectedAsset, setSelectedAsset] = useState<Asset | null>(null);
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);

  const isAdmin = user?.platformRole === PlatformRole.ADMIN;
  const canUploadGlobal = isAdmin || user?.globalAssetManager === true;

  // Server-side page of assets via react-query — one cache entry per
  // (page, scope, type) combination.
  const queryClient = useQueryClient();
  const scopeParam =
    folderScope === 'global' ? AssetScope.GLOBAL
    : folderScope === 'user' ? AssetScope.USER
    : folderScope === 'campaign' ? AssetScope.CAMPAIGN
    : undefined;
  // Search and sort are the server's, so they cover every page.
  const search = debouncedSearch.trim();
  const assetParams: AssetListParams = {
    page: currentPage,
    limit: 24,
    ...(selectedType !== 'all' ? { type: selectedType } : {}),
    ...(scopeParam ? { scope: scopeParam } : {}),
    ...(search ? { search } : {}),
    ...(sortBy !== 'date' ? { sort: sortBy } : {}),
  };
  const assetsQuery = useAssetsQuery(assetParams);

  const assets = assetsQuery.data?.assets ?? NO_ASSETS;
  const totalPages = assetsQuery.data?.pagination.totalPages ?? 1;
  const totalCount = assetsQuery.data?.pagination.total ?? 0;
  const loading = assetsQuery.isPending;

  useEffect(() => {
    if (assetsQuery.isError) {
      setToast({ message: 'Failed to load assets', type: 'error' });
    }
  }, [assetsQuery.isError]);

  // Back to the first page, with no tags chosen, when what is asked for changes
  useEffect(() => {
    setCurrentPage(1);
    setSelectedTags([]);
  }, [folderScope, selectedType, search, sortBy]);

  // All unique tags from the current result set
  const availableTags = useMemo(() => {
    const tagSet = new Set<string>();
    assets.forEach((asset) => asset.tags.forEach((t) => tagSet.add(t)));
    return Array.from(tagSet).sort();
  }, [assets]);

  // The tag chips filter the page on screen, as they say; the server has
  // already searched and sorted it.
  const filteredAssets = useMemo(
    () => (selectedTags.length === 0 ? assets : assets.filter((asset) => selectedTags.every((t) => asset.tags.includes(t)))),
    [assets, selectedTags]
  );

  // Uploads/deletes change page counts, so invalidate every cached asset
  // page rather than splicing one page's array locally.
  const handleUploadSuccess = (_newAsset: Asset) => {
    queryClient.invalidateQueries({ queryKey: ['assets'] });
    setIsUploadModalOpen(false);
    setToast({ message: 'Asset uploaded successfully!', type: 'success' });
  };

  // A move changes which scope filter and campaign list the asset is in, so
  // the library is fetched again, as after an upload or a delete.
  const handleAssetMoved = (moved: Asset) => {
    queryClient.invalidateQueries({ queryKey: ['assets'] });
    setSelectedAsset(moved);
  };

  // The card and the detail panel each ask "delete this?" first. If the server
  // then says something still uses the asset, this shows where and asks again.
  const assetDelete = useAssetDelete({
    onDeleted: () => {
      queryClient.invalidateQueries({ queryKey: ['assets'] });
      setSelectedAsset(null);
      setToast({ message: 'Asset deleted successfully', type: 'success' });
    },
    onError: (message) => setToast({ message, type: 'error' }),
  });
  const handleDeleteAsset = assetDelete.deleteAsset;

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  // Whether to show the upload button in the current scope context
  const showUploadButton = folderScope !== 'global' || canUploadGlobal;

  const folderButtons: { key: FolderScope; label: string; icon: React.ReactNode }[] = [
    { key: 'all', label: 'All Assets', icon: <FolderOpen className="w-4 h-4" /> },
    { key: 'global', label: 'Global', icon: <Globe className="w-4 h-4" /> },
    { key: 'user', label: 'Personal', icon: <User className="w-4 h-4" /> },
    { key: 'campaign', label: 'Campaign', icon: <Users className="w-4 h-4" /> },
  ];

  return (
    <div className="min-h-page bg-linear-to-br/srgb from-soft-cream via-parchment to-warm-amber/20">
      {/* Header */}
      <div className="bg-moss-green/10 border-b border-moss-green/20">
        <div className="max-w-7xl mx-auto px-6 py-6">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-4">
              <Button
                onClick={() => navigate('/dashboard')}
                variant="secondary" className="flex items-center gap-2"
                title="Back to Dashboard"
              >
                <Home className="w-5 h-5" />
                <span className="hidden sm:inline">Dashboard</span>
              </Button>
              <div>
                <h1 className="text-3xl font-bold text-brand-ink mb-2">Asset Library</h1>
                <p className="text-stone-gray">Manage your maps, tokens, audio, and avatars</p>
              </div>
            </div>

            {/* Upload button — hidden when viewing Global as non-manager */}
            {showUploadButton ? (
              <Button
                onClick={() => setIsUploadModalOpen(true)}
                className="flex items-center gap-2"
              >
                <Upload className="w-5 h-5" />
                <span className="max-sm:sr-only">Upload Asset</span>
              </Button>
            ) : (
              <div className="px-4 py-2 text-sm text-stone-gray italic hidden sm:block">
                Managed by administrators
              </div>
            )}
          </div>
        </div>
      </div>

      <main id="main-content" className="max-w-7xl mx-auto px-6 py-8">
        {/* Toolbar */}
        <div className="bg-parchment/50 border border-moss-green/20 rounded-xl p-4 mb-4">
          {/* In a row, what does not fit beside the search box goes under it.
              The box keeps the width its hint needs. */}
          <div className="flex flex-col lg:flex-row lg:flex-wrap lg:items-center gap-4">
            {/* Search */}
            <div className="relative lg:grow lg:basis-56">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-stone-gray" />
              <input
                type="search"
                aria-label="Search assets"
                placeholder="Name or tag"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-10 pr-9 py-2 bg-paper-white field-edge rounded-lg text-ink"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-stone-gray hover:text-ink transition-colors"
                  aria-label="Clear search"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Folder Scope */}
            <div role="group" aria-label="Whose assets" className="flex gap-2 flex-wrap">
              {folderButtons.map(({ key, label, icon }) => (
                <Button
                  key={key}
                  onClick={() => setFolderScope(key)}
                  aria-pressed={folderScope === key}
                  variant={folderScope === key ? 'primary' : 'secondary'}
                  className={`flex items-center gap-2 rounded-lg! ${folderScope === key ? 'border border-brand-ink' : ''}`}
                >
                  {icon}
                  <span className="max-sm:sr-only">{label}</span>
                </Button>
              ))}
            </div>

            {/* These stay together when they go under it. */}
            <div className="flex flex-col lg:flex-row lg:items-center gap-4">
              {/* Type Filter */}
              <select
                aria-label="Type filter"
                value={selectedType}
                onChange={(e) => setSelectedType(e.target.value as AssetType | 'all')}
                className="px-4 py-2 bg-paper-white field-edge rounded-lg text-stone-gray"
              >
                <option value="all">All Types</option>
                <option value={AssetType.MAP}>Maps</option>
                <option value={AssetType.TOKEN}>Tokens</option>
                <option value={AssetType.AUDIO}>Audio</option>
                <option value={AssetType.AVATAR}>Avatars</option>
              </select>

              {/* Sort */}
              <select
                aria-label="Sort order"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as 'name' | 'date' | 'size')}
                className="px-4 py-2 bg-paper-white field-edge rounded-lg text-stone-gray"
              >
                <option value="date">Sort by Date</option>
                <option value="name">Sort by Name</option>
                <option value="size">Sort by Size</option>
              </select>

              {/* View Mode Toggle */}
              <div role="group" aria-label="View mode" className="flex gap-2">
                <button
                  onClick={() => setViewMode('grid')}
                  className={`p-2 rounded-lg border transition-colors ${
                    viewMode === 'grid'
                      ? CHOICE_FILLED
                      : `${CHOICE} bg-paper-white hover:bg-moss-green/10`
                  }`}
                  aria-label="Grid view"
                  aria-pressed={viewMode === 'grid'}
                >
                  <Grid3x3 className="w-5 h-5" aria-hidden="true" />
                </button>
                <button
                  onClick={() => setViewMode('list')}
                  className={`p-2 rounded-lg border transition-colors ${
                    viewMode === 'list'
                      ? CHOICE_FILLED
                      : `${CHOICE} bg-paper-white hover:bg-moss-green/10`
                  }`}
                  aria-label="List view"
                  aria-pressed={viewMode === 'list'}
                >
                  <List className="w-5 h-5" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Tag chips + result count */}
        {!loading && (
          <div className="flex flex-col gap-2 mb-6">
            {/* Result count */}
            <p className="text-sm text-stone-gray">
              {filteredAssets.length === 0
                ? 'No assets found'
                : filteredAssets.length === totalCount
                ? `Showing ${counted(filteredAssets.length, 'asset')}`
                : `Showing ${filteredAssets.length} of ${counted(totalCount, 'asset')}`}
            </p>

            {/* Tag chips */}
            {availableTags.length > 0 && (
              <div className="flex items-center gap-2 flex-wrap">
                <Tag className="w-4 h-4 text-stone-gray shrink-0" aria-hidden="true" />
                <span className="text-xs text-stone-gray">Tags on this page:</span>
                {availableTags.map((tag) => (
                  <button
                    key={tag}
                    onClick={() => toggleTag(tag)}
                    aria-pressed={selectedTags.includes(tag)}
                    className={`px-2 py-0.5 rounded-full text-xs font-medium border transition-colors ${
                      selectedTags.includes(tag)
                        ? CHOICE_FILLED
                        : `${CHOICE} bg-parchment/50`
                    }`}
                  >
                    {tag}
                  </button>
                ))}
                {selectedTags.length > 0 && (
                  <button
                    onClick={() => setSelectedTags([])}
                    className="text-xs text-stone-gray hover:text-ink underline ml-1 transition-colors"
                  >
                    Clear tags
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* Assets Grid/List */}
        {loading ? (
          <div
            className={
              viewMode === 'grid'
                ? 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6'
                : 'space-y-4'
            }
          >
            {[...Array(8)].map((_, i) => (
              <AssetCardSkeleton key={i} viewMode={viewMode} />
            ))}
          </div>
        ) : toast?.type === 'error' && filteredAssets.length === 0 ? (
          <div className="bg-parchment/50 border border-danger/20 rounded-xl p-12 text-center">
            <AlertCircle className="w-12 h-12 mx-auto mb-4 text-danger-ink" />
            <h2 className="text-lg font-semibold text-brand-ink mb-2">Failed to load assets</h2>
            <p className="text-stone-gray mb-6 text-sm">Check your connection and try again.</p>
            <Button onClick={() => assetsQuery.refetch()}>
              Try Again
            </Button>
          </div>
        ) : filteredAssets.length === 0 ? (
          <div className="bg-parchment/50 border border-moss-green/20 rounded-xl p-12 text-center">
            <FolderOpen className="w-16 h-16 mx-auto mb-4 text-stone-gray/30" />
            <h2 className="text-xl font-semibold text-brand-ink mb-2">No assets found</h2>
            <p className="text-stone-gray mb-6">
              {searchQuery || selectedTags.length > 0
                ? 'Try adjusting your search or filters'
                : folderScope === 'global' && !canUploadGlobal
                ? 'No global assets have been uploaded yet'
                : 'Upload your first asset to get started'}
            </p>
            {!searchQuery && selectedTags.length === 0 && showUploadButton && (
              <Button onClick={() => setIsUploadModalOpen(true)}>
                Upload Asset
              </Button>
            )}
          </div>
        ) : (
          <>
            <motion.div
              layout
              className={
                viewMode === 'grid'
                  ? 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6'
                  : 'space-y-4'
              }
            >
              <AnimatePresence>
                {filteredAssets.map((asset) => (
                  <AssetCard
                    key={asset.id}
                    asset={asset}
                    viewMode={viewMode}
                    onView={() => setSelectedAsset(asset)}
                    onDelete={handleDeleteAsset}
                  />
                ))}
              </AnimatePresence>
            </motion.div>

            {/* Pagination */}
            {totalPages > 1 && (
              <div className="flex items-center justify-center gap-2 mt-8">
                <Button
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  disabled={currentPage === 1}
                  variant="secondary" className="disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Previous
                </Button>
                <span className="px-4 py-2 text-stone-gray">
                  Page {currentPage} of {totalPages}
                </span>
                <Button
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  disabled={currentPage === totalPages}
                  variant="secondary" className="disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Next
                </Button>
              </div>
            )}
          </>
        )}
      </main>

      {/* Upload Modal */}
      <AssetUploadModal
        isOpen={isUploadModalOpen}
        onClose={() => setIsUploadModalOpen(false)}
        onSuccess={handleUploadSuccess}
      />

      {/* Detail Panel, inside AnimatePresence so it slides out as it slides in */}
      <AnimatePresence>
        {selectedAsset && (
          <AssetDetailPanel
            key="asset-detail"
            asset={selectedAsset}
            onClose={() => setSelectedAsset(null)}
            onDelete={handleDeleteAsset}
            onUpdate={handleAssetMoved}
          />
        )}
      </AnimatePresence>

      {assetDelete.inUseDialog}

      {/* Toast Notifications */}
      <Toast
        message={toast?.message || ''}
        type={toast?.type || 'info'}
        show={!!toast}
        onClose={() => setToast(null)}
      />
    </div>
  );
}
