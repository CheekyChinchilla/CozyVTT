/**
 * A user's row in the Admin Panel's Users table: who they are, what they may
 * do, and the buttons for what an administrator does to the account. What a
 * button opens under the row is the page's.
 *
 * Drawn again only for something of its own: the page draws every account on
 * the instance.
 */
import { memo } from 'react';
import { Check, FileText, Globe, KeyRound, Loader2, LockOpen, Mail, RefreshCw, Shield, Trash2 } from 'lucide-react';
import Button from '@/components/ui/Button';
import { PlatformRole, type AdminListedUser } from '@/types';
import { formatDate, formatLockTime, userControl } from './rows';
import { unlessBusy } from '@/utils/unlessBusy';

export type UserAction =
  | 'role' | 'globalAssets' | 'templates' | 'apiKeys' | 'invite' | 'clearLock' | 'approve' | 'mfa' | 'password' | 'delete';

interface UserRowProps {
  user: AdminListedUser;
  /** Its name for its controls, told apart from another of the same name. */
  called: string;
  /** The administrator's own row. */
  isSelf: boolean;
  /** What the server is being asked for this user. */
  changingRole: boolean;
  changingAssets: boolean;
  changingTemplates: boolean;
  changingApiKeys: boolean;
  inviting: boolean;
  approving: boolean;
  countingFiles: boolean;
  /** API keys are on for the instance. */
  offersApiKeys: boolean;
  /** The server can send an invitation. */
  sendsEmail: boolean;
  onAction: (action: UserAction, user: AdminListedUser) => void;
}

export default memo(function UserRow({
  user: u, called, isSelf, changingRole, changingAssets, changingTemplates, changingApiKeys, inviting, approving, countingFiles,
  offersApiKeys, sendsEmail, onAction,
}: UserRowProps) {
  const isPending = u.isApproved === false;
  return (
    <tr className="border-b border-warm-gray/10 hover:bg-moss-green/5 transition-colors">
      {/* User */}
      <td className="px-4 py-3">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-full bg-moss-green/15 flex items-center justify-center text-brand-ink font-medium text-xs shrink-0">
            {u.displayName.charAt(0).toUpperCase()}
          </div>
          <span className="font-medium text-stone-gray">{u.displayName}</span>
          {isSelf && (
            <span className="text-xs text-warm-gray">(you)</span>
          )}
          {isPending && (
            <span className="text-xs px-1.5 py-0.5 rounded-full bg-warning/10 text-warning-ink font-medium">Pending</span>
          )}
          {u.signInLockedUntil && (
            <span
              className="text-xs px-1.5 py-0.5 rounded-full bg-danger/10 text-danger-ink font-medium whitespace-nowrap"
              title="Too many wrong passwords or sign-in codes. The account cannot sign in until then, or until the lock is cleared."
            >
              Locked until {formatLockTime(u.signInLockedUntil)}
            </span>
          )}
        </div>
      </td>
      {/* Email */}
      <td className="px-4 py-3 text-warm-gray">{u.email}</td>
      {/* Role */}
      <td className="px-4 py-3">
        {/* On a touch screen the badges are 44 pixels tall and keep one line: the table scrolls sideways. */}
        <div className="flex items-center gap-2 flex-wrap pointer-coarse:flex-nowrap pointer-coarse:whitespace-nowrap">
          <button
            onClick={unlessBusy(changingRole, () => onAction('role', u))}
            aria-disabled={changingRole}
            disabled={isSelf}
            aria-label={`Change role of ${called} (currently ${u.platformRole})`}
            title={isSelf ? 'Cannot change your own role' : 'Change role (asks to confirm)'}
            className={`touch-target inline-flex items-center justify-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium transition-colors ${
              u.platformRole === PlatformRole.ADMIN
                ? 'bg-moss-green/15 text-brand-ink enabled:hover:bg-moss-green/20'
                : 'bg-warm-gray/10 text-warm-gray enabled:hover:text-ink enabled:hover:bg-warm-gray/20'
            } ${isSelf ? 'cursor-default' : 'cursor-pointer'}`}
          >
            {changingRole && <Loader2 className="w-3 h-3 animate-spin" />}
            {u.platformRole}
          </button>
          {/* Global Assets toggle — only for non-admin users */}
          {u.platformRole !== PlatformRole.ADMIN && (
            <button
              onClick={unlessBusy(changingAssets, () => onAction('globalAssets', u))}
              aria-disabled={changingAssets}
              disabled={isSelf}
              title="Can upload and delete global assets"
              aria-label={`Global Assets, ${called}`}
              aria-pressed={!!u.globalAssetManager}
              className={`touch-target inline-flex items-center justify-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium transition-colors ${
                u.globalAssetManager
                  ? 'inset-ring inset-ring-accent-ink bg-warm-amber/15 text-accent-ink hover:bg-warm-amber/20'
                  : 'bg-warm-gray/10 text-warm-gray hover:text-ink hover:bg-warm-gray/20'
              } ${isSelf ? 'cursor-default' : 'cursor-pointer'}`}
            >
              {changingAssets
                ? <Loader2 className="w-3 h-3 animate-spin" />
                : <Globe className="w-3 h-3" />
              }
              Global Assets
            </button>
          )}
          {/* Template editor toggle — only for non-admin users */}
          {u.platformRole !== PlatformRole.ADMIN && (
            <button
              onClick={unlessBusy(changingTemplates, () => onAction('templates', u))}
              aria-disabled={changingTemplates}
              disabled={isSelf}
              title="Can edit and delete anyone's character template"
              aria-label={`Templates, ${called}`}
              aria-pressed={!!u.templateEditor}
              className={`touch-target inline-flex items-center justify-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium transition-colors ${
                u.templateEditor
                  ? 'inset-ring inset-ring-spirit-ink bg-spirit-purple/15 text-spirit-ink hover:bg-spirit-purple/20'
                  : 'bg-warm-gray/10 text-warm-gray hover:text-ink hover:bg-warm-gray/20'
              } ${isSelf ? 'cursor-default' : 'cursor-pointer'}`}
            >
              {changingTemplates
                ? <Loader2 className="w-3 h-3 animate-spin" />
                : <FileText className="w-3 h-3" />
              }
              Templates
            </button>
          )}
          {/* API key toggle — admins hold keys regardless; shown while keys are on */}
          {u.platformRole !== PlatformRole.ADMIN && offersApiKeys && (
            <button
              onClick={unlessBusy(changingApiKeys, () => onAction('apiKeys', u))}
              aria-disabled={changingApiKeys}
              disabled={isSelf}
              title="Can make API keys for scripts and other tools"
              aria-label={`API Keys, ${called}`}
              aria-pressed={!!u.apiKeysEnabled}
              className={`touch-target inline-flex items-center justify-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium transition-colors ${
                u.apiKeysEnabled
                  ? 'inset-ring inset-ring-brand-ink bg-moss-green/15 text-brand-ink hover:bg-moss-green/20'
                  : 'bg-warm-gray/10 text-warm-gray hover:text-ink hover:bg-warm-gray/20'
              } ${isSelf ? 'cursor-default' : 'cursor-pointer'}`}
            >
              {changingApiKeys
                ? <Loader2 className="w-3 h-3 animate-spin" />
                : <KeyRound className="w-3 h-3" />
              }
              API Keys
            </button>
          )}
        </div>
      </td>
      {/* MFA */}
      <td className="px-4 py-3">
        <span className={`text-xs font-medium ${u.mfaEnabled ? 'text-success-ink' : 'text-warm-gray'}`}>
          {u.mfaEnabled ? 'Enabled' : 'Off'}
        </span>
      </td>
      {/* Joined */}
      <td className="px-4 py-3 text-warm-gray text-xs">{formatDate(u.createdAt)}</td>
      {/* Last Login */}
      <td className="px-4 py-3 text-warm-gray text-xs">
        {u.lastLoginAt ? (
          formatDate(u.lastLoginAt)
        ) : (
          <span className="inline-flex items-center rounded-full bg-warm-amber/15 text-accent-ink px-2 py-0.5 text-[10px] font-medium">
            Never signed in
          </span>
        )}
      </td>
      {/* Actions */}
      <td className="px-4 py-3">
        <div className="flex items-center justify-end gap-1.5">
          {/* Resend invite: before a first sign-in, for an account with a password to set */}
          {!u.lastLoginAt && u.hasPassword !== false && sendsEmail && (
            <button
              onClick={unlessBusy(inviting, () => onAction('invite', u))}
              aria-disabled={inviting}
              title="Email a fresh invitation link (invalidates any previous one)"
              aria-label={`Invite ${called} again`}
              className="touch-target text-xs py-1 px-2 flex items-center justify-center gap-1 rounded-sm border border-moss-green/30 text-brand-ink hover:bg-moss-green/5 transition-colors disabled:opacity-50"
            >
              {inviting
                ? <Loader2 className="w-3 h-3 animate-spin" />
                : <Mail className="w-3 h-3" />}
              Invite
            </button>
          )}
          {/* Clear lock: only while the account's sign-in is locked */}
          {u.signInLockedUntil && (
            <button
              onClick={() => onAction('clearLock', u)}
              title="Let this account sign in again at once (asks to confirm)"
              aria-label={`Clear lock of ${called}`}
              className="touch-target text-xs py-1 px-2 flex items-center justify-center gap-1 rounded-sm border border-danger/30 text-danger-ink hover:bg-danger/10 transition-colors whitespace-nowrap"
            >
              <LockOpen className="w-3 h-3" />
              Clear lock
            </button>
          )}
          {/* Approve — only when pending */}
          {isPending && (
            <button
              onClick={unlessBusy(approving, () => onAction('approve', u))}
              aria-disabled={approving}
              title="Approve this account"
              aria-label={`Approve ${called}`}
              className="touch-target text-xs py-1 px-2 flex items-center justify-center gap-1 rounded-sm border border-success/30 text-success-ink hover:bg-success/10 transition-colors disabled:opacity-50"
            >
              {approving ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
              Approve
            </button>
          )}
          {/* Reset MFA — only when MFA enabled */}
          {u.mfaEnabled && (
            <button
              id={userControl(u.id, 'mfa')}
              onClick={() => onAction('mfa', u)}
              disabled={isSelf}
              title={isSelf ? 'Cannot reset your own MFA here' : 'Reset MFA'}
              aria-label={`MFA, reset: ${called}`}
              className={`touch-target text-xs py-1 px-2 flex items-center justify-center gap-1 rounded border transition-colors ${
                isSelf
                  ? 'opacity-40 cursor-not-allowed border-warm-gray/20 text-warm-gray'
                  : 'border-warning/30 text-warning-ink hover:bg-warning/10'
              }`}
            >
              <Shield className="w-3 h-3" />
              MFA
            </button>
          )}
          {/* Reset Password */}
          <Button
            id={userControl(u.id, 'reset')}
            onClick={() => onAction('password', u)}
            disabled={isSelf}
            title={isSelf ? 'Cannot reset your own password here' : 'Reset password'}
            aria-label={`Pwd, reset password: ${called}`}
            variant="secondary" className={`touch-target text-xs py-1 px-2 flex items-center justify-center gap-1 ${isSelf ? 'opacity-40 cursor-not-allowed' : ''}`}
          >
            <RefreshCw className="w-3 h-3" />
            Pwd
          </Button>
          {/* Delete */}
          <button
            id={userControl(u.id, 'delete')}
            onClick={unlessBusy(countingFiles, () => onAction('delete', u))}
            aria-disabled={countingFiles}
            disabled={isSelf}
            title={isSelf ? 'Cannot delete your own account' : 'Delete user'}
            aria-label={`Delete ${called}`}
            className={`touch-target text-xs py-1 px-2 flex items-center justify-center gap-1 rounded border transition-colors ${
              isSelf
                ? 'opacity-40 cursor-not-allowed border-warm-gray/20 text-warm-gray'
                : 'border-danger/30 text-danger-ink hover:bg-danger/10'
            }`}
          >
            {countingFiles
              ? <Loader2 className="w-3 h-3 animate-spin" />
              : <Trash2 className="w-3 h-3" />
            }
          </button>
        </div>
      </td>
    </tr>
  );
});
