// ============================================
// Admin Service
//
// Thin domain wrapper over the api client for admin operations.
// All methods require ADMIN platform role (enforced server-side).
// ============================================

import api, { type RestoreReply } from './api';
import type {
  User,
  AdminListedUser,
  SystemStats,
  AdminHealth,
  AdminSystemSettings,
  AdminActivityData,
  AdminServerConfig,
  AdminBackup,
  CreatedBackup,
} from '@/types';
import type { AdminGameSystem, ArchivePackageFile, PackagePreview, PackageRemoved, PackageSummary, PackageUpdated, RemovalPreview } from '@/types/adminGameSystems';

class AdminService {
  async getStats(): Promise<SystemStats> {
    return api.getAdminStats();
  }

  async getHealth(): Promise<AdminHealth> {
    return api.getAdminHealth();
  }

  async getSettings(): Promise<AdminSystemSettings> {
    return api.getAdminSettings();
  }

  async updateSettings(
    data: Partial<Omit<AdminSystemSettings, 'id'>>
  ): Promise<AdminSystemSettings> {
    return api.updateAdminSettings(data);
  }

  async getUsers(): Promise<AdminListedUser[]> {
    const { users } = await api.listUsers();
    return users;
  }

  async updateUser(
    userId: string,
    data: { platformRole?: string; globalAssetManager?: boolean; templateEditor?: boolean; apiKeysEnabled?: boolean }
  ): Promise<User> {
    const { user } = await api.updateUser(userId, data as Partial<User>);
    return user;
  }

  async resetUserPassword(userId: string): Promise<string> {
    const { temporaryPassword } = await api.adminResetUserPassword(userId);
    return temporaryPassword;
  }

  async sendPasswordResetLink(userId: string): Promise<void> {
    await api.adminSendPasswordResetLink(userId);
  }

  async deleteUser(userId: string): Promise<void> {
    await api.deleteUser(userId);
  }

  async createUser(data: {
    email: string;
    displayName?: string;
    platformRole?: string;
  }): Promise<{ user: User; emailSent: boolean; temporaryPassword?: string }> {
    const result = await api.createAdminUser(data);
    return {
      user: result.user,
      emailSent: result.emailSent,
      temporaryPassword: result.temporaryPassword,
    };
  }

  async inviteUser(data: {
    email: string;
    displayName?: string;
    platformRole?: string;
  }): Promise<{ user: User; expiresInDays: number }> {
    const result = await api.inviteAdminUser(data);
    return { user: result.user, expiresInDays: result.expiresInDays };
  }

  async resendInvite(userId: string): Promise<{ message: string; expiresInDays: number }> {
    return await api.resendAdminUserInvite(userId);
  }

  async resetMfa(userId: string): Promise<void> {
    await api.resetAdminUserMfa(userId);
  }

  async clearSignInLock(userId: string): Promise<void> {
    await api.clearAdminUserSignInLock(userId);
  }

  async approveUser(userId: string): Promise<void> {
    await api.approveAdminUser(userId);
  }

  async getActivity(): Promise<AdminActivityData> {
    return api.getAdminActivity();
  }

  async getConfig(): Promise<AdminServerConfig> {
    return api.getAdminConfig();
  }

  async testSmtp(): Promise<string> {
    const { message } = await api.testAdminSmtp();
    return message;
  }

  async createBackup(): Promise<CreatedBackup> {
    return api.createAdminBackup();
  }

  async listBackups(): Promise<AdminBackup[]> {
    return api.listAdminBackups();
  }

  getBackupDownloadUrl(filename: string): string {
    return api.getAdminBackupDownloadUrl(filename);
  }

  async deleteBackup(filename: string): Promise<void> {
    await api.deleteAdminBackup(filename);
  }

  async restoreBackup(file: File): Promise<RestoreReply> {
    return api.restoreAdminBackup(file);
  }

  async listGameSystems(): Promise<AdminGameSystem[]> {
    return api.listAdminGameSystems();
  }

  async previewGameSystem(file: File): Promise<PackagePreview> {
    return api.previewGameSystemPackage(file);
  }

  /** The package file a campaign archive carries, taken out of it on the server. */
  async packageFromArchive(archive: File): Promise<ArchivePackageFile> {
    return api.packageFromCampaignArchive(archive);
  }

  async importGameSystem(file: File): Promise<{ message: string; system: AdminGameSystem }> {
    return api.importGameSystemPackage(file);
  }

  async updateGameSystem(id: string, file: File): Promise<PackageUpdated> {
    return api.updateGameSystemPackage(id, file);
  }

  /** What restoring the version a package's last update replaced would install and change. */
  async previewGameSystemRestore(id: string): Promise<PackageSummary> {
    return api.previewGameSystemRestore(id);
  }

  async restoreGameSystem(id: string): Promise<PackageUpdated> {
    return api.restoreGameSystem(id);
  }

  async setGameSystemEnabled(id: string, enabled: boolean): Promise<{ message: string; system: AdminGameSystem }> {
    return api.setGameSystemEnabled(id, enabled);
  }

  async gameSystemRemoval(id: string): Promise<RemovalPreview> {
    return api.gameSystemRemoval(id);
  }

  async removeGameSystem(id: string, confirmId?: string): Promise<PackageRemoved | null> {
    return api.removeGameSystem(id, confirmId);
  }
}

export const adminService = new AdminService();
