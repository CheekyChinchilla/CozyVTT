// ============================================
// Character Card Component
// Displays character info with glassmorphism style
// ============================================

import { memo, useId, useRef, useState } from 'react';
import type { CharacterSummary, Campaign } from '@/types';
import { User, Calendar, Link2, MoreVertical, Edit, Copy, Trash2, FileDown, Link as LinkIcon } from 'lucide-react';
import GameSystemBadge from '@/components/common/GameSystemBadge';
import { titleWhenCut } from '@/utils/titleWhenCut';
import { motion, AnimatePresence } from 'framer-motion';
import { useMotionExit } from '@/utils/motion';
import { useSmallMenu } from '@/hooks/useSmallMenu';

interface CharacterCardProps {
  character: CharacterSummary;
  campaign?: Campaign | null;
  /** Clicking the card body — opens the sheet to read. */
  onView: (character: CharacterSummary) => void;
  onEdit: (character: CharacterSummary) => void;
  /** False hides Edit, for an owner who is a spectator in the character's campaign. */
  canEdit?: boolean;
  onCopy: (character: CharacterSummary) => void;
  onDelete: (character: CharacterSummary) => void;
  onAssign: (character: CharacterSummary) => void;
  onExport: (character: CharacterSummary) => void;
}

function CharacterCardInner({
  character,
  campaign,
  onView,
  onEdit,
  canEdit = true,
  onCopy,
  onDelete,
  onAssign,
  onExport,
}: CharacterCardProps) {
  const [showMenu, setShowMenu] = useState(false);
  const [menuId, nameId] = [useId(), useId()];
  const menuRef = useRef<HTMLDivElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  useSmallMenu({ open: showMenu, menuRef, openerRef: menuButtonRef, onClose: () => setShowMenu(false) });
  const menuExit = useMotionExit({ opacity: 0, scale: 0.95, y: -10 });

  // Format date
  const formatDate = (dateString: string) => {
    const date = new Date(dateString);
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

    if (diffDays === 0) return 'Today';
    if (diffDays === 1) return 'Yesterday';
    if (diffDays < 7) return `${diffDays} days ago`;
    if (diffDays < 30) return `${Math.floor(diffDays / 7)} weeks ago`;
    if (diffDays < 365) return `${Math.floor(diffDays / 30)} months ago`;
    return `${Math.floor(diffDays / 365)} years ago`;
  };

  // Handle card click — opens the sheet to read, not to edit. Editing is a
  // deliberate step from the Edit button on the sheet or in this card's menu.
  const handleCardClick = () => {
    onView(character);
  };

  // Handle menu item click (prevent card click propagation)
  const handleMenuItemClick = (e: React.MouseEvent, action: () => void) => {
    e.stopPropagation();
    setShowMenu(false);
    action();
  };

  // Toggle menu (prevent card click)
  const handleMenuToggle = (e: React.MouseEvent) => {
    e.stopPropagation();
    setShowMenu(!showMenu);
  };

  // Close menu when clicking outside
  const handleClickOutside = () => {
    if (showMenu) {
      setShowMenu(false);
    }
  };

  return (
    <>
      {/* Backdrop to close menu */}
      {showMenu && (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-10"
          onClick={handleClickOutside}
        />
      )}

      {/* A press anywhere on the card opens the sheet; the keyboard's way to
          do so is the button in it, which has the ring of the whole card and
          stands beside the menu's button. */}
      <div
        onClick={handleCardClick}
        className={`group relative glass-panel p-6 text-left transition-all duration-300
                   hover:scale-105 hover:shadow-xl hover:shadow-moss-green/20
                   has-[>button:focus-visible]:scale-105
                   active:scale-100 w-full cursor-pointer ${showMenu ? 'z-50' : 'z-0'}`}
        style={{
          transformStyle: 'preserve-3d',
        }}
      >
        {/* A key on it is a click, which the card around it answers. Pointers go straight through it. */}
        <button type="button" aria-labelledby={nameId} className="pointer-events-none absolute -inset-px rounded-cozy" />

        {/* Actions Menu Button (Top Right) */}
        <div className="absolute top-4 right-4 z-20">
          <button
            ref={menuButtonRef}
            onClick={handleMenuToggle}
            className="p-2 rounded-lg hover:bg-warm-gray/20 transition-colors"
            aria-label={`Character actions for ${character.name}`}
            aria-expanded={showMenu}
            aria-controls={menuId}
            type="button"
          >
            <MoreVertical className="w-5 h-5 text-stone-gray" />
          </button>

          {/* Dropdown Menu */}
          <AnimatePresence>
            {showMenu && (
              <motion.div
                ref={menuRef}
                id={menuId}
                initial={{ opacity: 0, scale: 0.95, y: -10 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={menuExit}
                transition={{ duration: 0.15 }}
                className="focus-inside absolute right-0 mt-2 w-48 rounded-lg shadow-xl z-50
                           bg-surface-light/95 backdrop-blur-cozy border border-brand/20"
              >
                <div className="py-1">
                  {canEdit && (
                    <button
                      onClick={(e) => handleMenuItemClick(e, () => onEdit(character))}
                      className="w-full px-4 py-2 text-left text-sm text-stone-gray hover:bg-moss-green/10
                               flex items-center gap-2 transition-colors"
                    >
                      <Edit className="w-4 h-4" />
                      Edit Character
                    </button>
                  )}

                  <button
                    onClick={(e) => handleMenuItemClick(e, () => onCopy(character))}
                    className="w-full px-4 py-2 text-left text-sm text-stone-gray hover:bg-moss-green/10
                             flex items-center gap-2 transition-colors"
                  >
                    <Copy className="w-4 h-4" />
                    Copy/Duplicate
                  </button>

                  <button
                    onClick={(e) => handleMenuItemClick(e, () => onAssign(character))}
                    className="w-full px-4 py-2 text-left text-sm text-stone-gray hover:bg-moss-green/10
                             flex items-center gap-2 transition-colors"
                  >
                    <LinkIcon className="w-4 h-4" />
                    {campaign ? 'Reassign Campaign' : 'Assign to Campaign'}
                  </button>

                  <button
                    onClick={(e) => handleMenuItemClick(e, () => onExport(character))}
                    className="w-full px-4 py-2 text-left text-sm text-stone-gray hover:bg-moss-green/10
                             flex items-center gap-2 transition-colors"
                  >
                    <FileDown className="w-4 h-4" />
                    Export as JSON
                  </button>

                  <div className="border-t border-moss-green/20 my-1" />

                  <button
                    onClick={(e) => handleMenuItemClick(e, () => onDelete(character))}
                    className="w-full px-4 py-2 text-left text-sm text-danger-ink hover:bg-spirit-red/10
                             flex items-center gap-2 transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                    Delete Character
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Character Avatar/Token */}
        <div className="mb-4 flex items-center gap-4">
          <div className="w-16 h-16 rounded-lg bg-moss-green/10 border-2 border-moss-green/30
                        flex items-center justify-center overflow-hidden">
            {character.tokenImageUrl ? (
              <img
                src={character.tokenImageUrl}
                alt={character.name}
                loading="lazy"
                className="w-full h-full object-cover"
              />
            ) : (
              <User className="w-8 h-8 text-brand-ink" />
            )}
          </div>

          <div className="flex-1 min-w-0 pr-8">
            {/* Character Name */}
            <h3 id={nameId} onMouseEnter={titleWhenCut} className="text-xl font-semibold text-brand-ink mb-1 truncate
                         group-hover:text-spirit-ink transition-colors">
              {character.name}
            </h3>

            {/* Game System Badge */}
            <GameSystemBadge gameSystem={character.gameSystem} size="md" />
          </div>
        </div>

        {/* Campaign Assignment Status */}
        {campaign && (
          <div className="mb-4 px-3 py-2 rounded-lg bg-spirit-purple/10 border border-spirit-purple/30">
            <div className="flex items-center gap-2">
              <Link2 className="w-4 h-4 text-spirit-ink" />
              <span className="text-sm font-medium text-spirit-ink">
                Assigned to:
              </span>
              <span className="text-sm text-stone-gray truncate">
                {campaign.name}
              </span>
            </div>
          </div>
        )}

        {!campaign && (
          <div className="mb-4 px-3 py-2 rounded-lg bg-warm-gray/10 border border-warm-gray/30">
            <div className="flex items-center gap-2">
              <Link2 className="w-4 h-4 text-warm-gray" />
              <span className="text-sm text-warm-gray">
                Not assigned to any campaign
              </span>
            </div>
          </div>
        )}

        {/* Info Grid */}
        <div className="space-y-2 text-sm">
          {/* Last Updated */}
          <div className="flex items-center gap-2 text-stone-gray">
            <Calendar className="w-4 h-4 text-accent-ink" />
            <span className="text-warm-gray">Updated:</span>
            <span className="text-stone-gray font-medium">{formatDate(character.updatedAt)}</span>
          </div>
        </div>

        {/* Hover Overlay Effect */}
        <div className="absolute inset-0 rounded-lg bg-linear-to-br/srgb from-moss-green/5 to-spirit-purple/5
                        opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none"
             style={{ transform: 'translateZ(-1px)' }} />
      </div>
    </>
  );
}

// Memoised so the character grid only re-renders a card when its own props change
// (e.g. the character was edited or the menu toggled), not on every sibling update.
const CharacterCard = memo(CharacterCardInner);
export default CharacterCard;
