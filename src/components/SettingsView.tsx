import {
  ChevronRight,
  CloudUpload,
  Download,
  Globe,
  HardDrive,
  Laptop,
  Lock,
  LogOut,
  Palette,
  RotateCcw,
  Shield,
  Smartphone,
  Trash2,
  User,
  Video,
} from 'lucide-react';
import { useState, type ChangeEvent } from 'react';
import { formatConversationTimestamp } from '../lib/format.ts';
import { LanguageToggle, useLanguage } from '../lib/i18n.tsx';
import {
  DISAPPEARING_OPTIONS,
  formatBytes,
  type BackupRecord,
  type DeviceRecord,
  type DisappearingPolicy,
  type PresenceVisibility,
  type UserProfile,
  type WallpaperConfig,
} from '../shared/types.ts';
import { AdaptivePanel } from './AdaptivePanel.tsx';
import { Avatar } from './Avatar.tsx';
import { InstallAppContent } from './InstallAppPanel.tsx';
import { WallpaperPicker } from './WallpaperPicker.tsx';

interface SettingsViewProps {
  user: UserProfile;
  devices: DeviceRecord[];
  contacts: UserProfile[];
  blockedUserIds: string[];
  backups: BackupRecord[];
  appLockEnabled: boolean;
  onUpdateProfile: (patch: {
    displayName?: string;
    bio?: string;
    lastSeenVisibility?: PresenceVisibility;
    readReceiptsEnabled?: boolean;
    defaultDisappearing?: DisappearingPolicy;
  }) => Promise<void>;
  onUnblock: (userId: string) => void;
  onGenerateLinkCode: () => Promise<{ code: string; expiresAt: number }>;
  onRenameDevice: (id: string, label: string) => Promise<void>;
  onRevokeDevice: (id: string) => Promise<void>;
  onCreateCloudBackup: (passphrase: string) => Promise<void>;
  onRestoreCloudBackup: (backupId: string, passphrase: string) => Promise<void>;
  onDeleteCloudBackup: (backupId: string) => Promise<void>;
  onExportLocalBackup: (passphrase: string) => Promise<void>;
  onImportLocalBackup: (file: File, passphrase: string) => Promise<void>;
  onCleanupStorage: () => Promise<void>;
  onSetAppLock: (passcode: string | null) => Promise<void>;
  onLogout: () => void;
  onDeleteAccount: () => void;
  streamConfigured?: boolean;
  engineMode?: 'builtin' | 'stream';
  onChangeEngineMode?: (mode: 'builtin' | 'stream') => void;
  globalWallpaper: WallpaperConfig;
  onSaveGlobalWallpaper: (config: WallpaperConfig) => void;
  onResetGlobalWallpaper: () => void;
}

type SectionKey =
  | 'account'
  | 'wallpaper'
  | 'privacy'
  | 'storage'
  | 'backups'
  | 'security'
  | 'devices'
  | 'install';

export function SettingsView(props: SettingsViewProps) {
  const { user, devices, contacts, blockedUserIds, backups } = props;
  const { t } = useLanguage();
  const [section, setSection] = useState<SectionKey>('account');
  const [displayName, setDisplayName] = useState(user.displayName);
  const [bio, setBio] = useState(user.bio);
  const [saving, setSaving] = useState(false);

  // Linked device code
  const [linkInfo, setLinkInfo] = useState<{ code: string; expiresAt: number } | null>(null);

  // Backups
  const [backupPass, setBackupPass] = useState('');
  const [restorePass, setRestorePass] = useState('');
  const [restoreTargetId, setRestoreTargetId] = useState<string | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);

  // App lock
  const [lockPin, setLockPin] = useState('');

  // Confirm slide-over
  const [confirmAction, setConfirmAction] = useState<'logout' | 'delete' | null>(null);

  const quotaPct = Math.min(100, Math.round((user.quotaUsedBytes / Math.max(1, user.quotaLimitBytes)) * 100));
  const blockedUsers = contacts.filter((c) => blockedUserIds.includes(c.id));

  async function saveAccount() {
    if (!displayName.trim()) return;
    setSaving(true);
    try {
      await props.onUpdateProfile({ displayName: displayName.trim(), bio: bio.trim() });
    } finally {
      setSaving(false);
    }
  }

  async function handleImportFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !restorePass.trim()) return;
    setBackupBusy(true);
    try {
      await props.onImportLocalBackup(file, restorePass);
      setRestorePass('');
    } finally {
      setBackupBusy(false);
      e.target.value = '';
    }
  }

  const navItems: Array<{ key: SectionKey; label: string; icon: typeof User }> = [
    { key: 'account', label: 'Account', icon: User },
    { key: 'wallpaper', label: t('wallpaper'), icon: Palette },
    { key: 'privacy', label: 'Privacy & Blocks', icon: Shield },
    { key: 'storage', label: 'Storage & Data', icon: HardDrive },
    { key: 'backups', label: 'Encrypted Backups', icon: CloudUpload },
    { key: 'security', label: 'App Lock', icon: Lock },
    { key: 'devices', label: 'Linked Devices', icon: Laptop },
    { key: 'install', label: t('installAppShort'), icon: Download },
  ];

  return (
    <div className="flex h-full flex-col bg-black">
      <header className="flex h-16 shrink-0 items-center justify-between border-b border-white/[0.08] bg-[#09090b] px-5">
        <div>
          <h1 className="text-lg font-semibold text-white">{t('settings')}</h1>
          <p className="text-xs text-[#9ca3af]">{user.identifier}</p>
        </div>
        <button
          type="button"
          onClick={() => setConfirmAction('logout')}
          className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-white/[0.1] bg-white/[0.04] px-3 text-xs font-medium text-[#d1d5db] hover:bg-white/[0.08] hover:text-white"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span>Sign out</span>
        </button>
      </header>

      <div className="flex flex-1 flex-col overflow-hidden md:flex-row">
        {/* Settings sub-nav */}
        <nav className="flex shrink-0 gap-1 overflow-x-auto border-b border-white/[0.08] bg-[#09090b] px-3 py-2 md:w-60 md:flex-col md:overflow-y-auto md:border-r md:border-b-0 md:p-3">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = section === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setSection(item.key)}
                className={`flex shrink-0 items-center justify-between gap-2.5 rounded-xl px-3 py-2.5 text-left text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#4f8ef7]/15 text-white'
                    : 'text-[#9ca3af] hover:bg-white/[0.05] hover:text-white'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className={`h-4 w-4 ${active ? 'text-[#4f8ef7]' : ''}`} />
                  {item.label}
                </span>
                <ChevronRight className="hidden h-3.5 w-3.5 opacity-50 md:block" />
              </button>
            );
          })}
        </nav>

        {/* Settings content */}
        <div className="flex-1 overflow-y-auto p-5 md:p-8">
          <div className="mx-auto max-w-xl space-y-6">
            {section === 'account' && (
              <div className="space-y-6">
                <div className="flex items-center gap-4">
                  <Avatar name={user.displayName} color={user.avatarColor} size="xl" />
                  <div>
                    <h2 className="text-base font-semibold text-white">{user.displayName}</h2>
                    <p className="text-xs text-[#9ca3af]">{user.identifier}</p>
                  </div>
                </div>

                {/* Language & Communication Engine */}
                <div className="space-y-4 rounded-2xl border border-white/[0.08] bg-[#0d0d11] p-5">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <Globe className="h-4 w-4 shrink-0 text-[#4f8ef7]" />
                      <span className="text-sm font-medium text-white">{t('language')}</span>
                    </div>
                    <LanguageToggle />
                  </div>

                  {props.onChangeEngineMode && (
                    <div className="space-y-2.5 border-t border-white/[0.06] pt-4">
                      <div className="flex items-center gap-2.5">
                        <Video className="h-4 w-4 shrink-0 text-[#4f8ef7]" />
                        <span className="text-sm font-medium text-white">
                          {t('communicationEngine')}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <button
                          type="button"
                          onClick={() => props.onChangeEngineMode?.('builtin')}
                          className={`rounded-xl border px-3.5 py-2.5 text-left text-xs font-medium transition-colors ${
                            (props.engineMode ?? 'builtin') === 'builtin'
                              ? 'border-[#4f8ef7]/60 bg-[#4f8ef7]/12 text-white'
                              : 'border-white/[0.08] bg-white/[0.02] text-[#9ca3af] hover:bg-white/[0.06] hover:text-white'
                          }`}
                        >
                          {t('builtInEngine')}
                        </button>
                        <button
                          type="button"
                          onClick={() => props.onChangeEngineMode?.('stream')}
                          className={`rounded-xl border px-3.5 py-2.5 text-left text-xs font-medium transition-colors ${
                            props.engineMode === 'stream'
                              ? 'border-[#4f8ef7]/60 bg-[#4f8ef7]/12 text-white'
                              : 'border-white/[0.08] bg-white/[0.02] text-[#9ca3af] hover:bg-white/[0.06] hover:text-white'
                          }`}
                        >
                          {t('streamSdkEngine')}
                        </button>
                      </div>
                      <p
                        className={`text-[11px] leading-relaxed ${
                          props.streamConfigured ? 'text-[#86efac]' : 'text-[#9ca3af]'
                        }`}
                      >
                        {props.streamConfigured
                          ? t('streamConfigured')
                          : t('streamNotConfigured')}
                      </p>
                    </div>
                  )}
                </div>

                <div className="space-y-4 rounded-2xl border border-white/[0.08] bg-[#0d0d11] p-5">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-[#d1d5db]">Display name</label>
                    <input
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      className="w-full rounded-xl border border-white/[0.1] bg-[#141418] px-3.5 py-2 text-sm text-white focus:border-[#4f8ef7] focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-[#d1d5db]">About / bio</label>
                    <input
                      type="text"
                      value={bio}
                      maxLength={180}
                      onChange={(e) => setBio(e.target.value)}
                      placeholder="Available on NOVA"
                      className="w-full rounded-xl border border-white/[0.1] bg-[#141418] px-3.5 py-2 text-sm text-white placeholder-[#6b7280] focus:border-[#4f8ef7] focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-[#d1d5db]">
                      Default disappearing timer for new chats
                    </label>
                    <select
                      value={user.defaultDisappearing}
                      onChange={(e) =>
                        props.onUpdateProfile({
                          defaultDisappearing: Number(e.target.value) as DisappearingPolicy,
                        })
                      }
                      className="w-full rounded-xl border border-white/[0.1] bg-[#141418] px-3 py-2 text-sm text-white focus:border-[#4f8ef7] focus:outline-none"
                    >
                      {DISAPPEARING_OPTIONS.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={saveAccount}
                    className="rounded-xl bg-[#4f8ef7] px-4 py-2 text-xs font-semibold text-black hover:bg-[#659cf8] disabled:opacity-50"
                  >
                    {saving ? 'Saving…' : 'Save profile'}
                  </button>
                </div>

                <div className="rounded-2xl border border-[#ef4444]/25 bg-[#0d0d11] p-5">
                  <h3 className="text-sm font-semibold text-[#fca5a5]">Delete account</h3>
                  <p className="mt-1 text-xs text-[#9ca3af]">
                    Permanently removes your account, active sessions, cloud backups, and device records from the server.
                  </p>
                  <button
                    type="button"
                    onClick={() => setConfirmAction('delete')}
                    className="mt-3 rounded-xl border border-[#ef4444]/40 bg-[#ef4444]/10 px-3.5 py-2 text-xs font-medium text-[#fca5a5] hover:bg-[#ef4444]/20"
                  >
                    Delete my account
                  </button>
                </div>
              </div>
            )}

            {section === 'privacy' && (
              <div className="space-y-5">
                <div className="space-y-4 rounded-2xl border border-white/[0.08] bg-[#0d0d11] p-5">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium text-[#d1d5db]">
                      Last seen & online presence
                    </label>
                    <select
                      value={user.lastSeenVisibility}
                      onChange={(e) =>
                        props.onUpdateProfile({
                          lastSeenVisibility: e.target.value as PresenceVisibility,
                        })
                      }
                      className="w-full rounded-xl border border-white/[0.1] bg-[#141418] px-3 py-2 text-sm text-white focus:border-[#4f8ef7] focus:outline-none"
                    >
                      <option value="everybody">Everybody</option>
                      <option value="contacts">My contacts</option>
                      <option value="nobody">Nobody</option>
                    </select>
                  </div>

                  <label className="flex cursor-pointer items-center justify-between gap-4 border-t border-white/[0.06] pt-4">
                    <div>
                      <p className="text-sm font-medium text-white">Read receipts</p>
                      <p className="mt-0.5 text-xs text-[#9ca3af]">
                        When off, senders still see delivery ticks but not blue read ticks.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={user.readReceiptsEnabled}
                      onChange={(e) =>
                        props.onUpdateProfile({ readReceiptsEnabled: e.target.checked })
                      }
                      className="h-4 w-4 accent-[#4f8ef7]"
                    />
                  </label>
                </div>

                <div className="rounded-2xl border border-white/[0.08] bg-[#0d0d11] p-5">
                  <h3 className="text-sm font-semibold text-white">
                    Blocked contacts ({blockedUsers.length})
                  </h3>
                  {blockedUsers.length === 0 ? (
                    <p className="mt-2 text-xs text-[#9ca3af]">No blocked contacts.</p>
                  ) : (
                    <div className="mt-3 space-y-2">
                      {blockedUsers.map((b) => (
                        <div
                          key={b.id}
                          className="flex items-center justify-between rounded-xl bg-white/[0.03] px-3 py-2"
                        >
                          <div className="flex items-center gap-2.5">
                            <Avatar name={b.displayName} color={b.avatarColor} size="sm" />
                            <span className="text-xs font-medium text-white">{b.displayName}</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => props.onUnblock(b.id)}
                            className="rounded-lg bg-white/10 px-2.5 py-1 text-xs text-white hover:bg-white/15"
                          >
                            Unblock
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {section === 'storage' && (
              <div className="space-y-4 rounded-2xl border border-white/[0.08] bg-[#0d0d11] p-5">
                <div className="flex items-baseline justify-between">
                  <h2 className="text-sm font-semibold text-white">Cloud storage quota</h2>
                  <span className="font-mono text-xs tabular-nums text-[#9ca3af]">
                    {formatBytes(user.quotaUsedBytes)} / {formatBytes(user.quotaLimitBytes)}
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-white/[0.08]">
                  <div
                    className={`h-full transition-all ${
                      quotaPct >= 95
                        ? 'bg-[#ef4444]'
                        : quotaPct >= 80
                          ? 'bg-[#f59e0b]'
                          : 'bg-[#4f8ef7]'
                    }`}
                    style={{ width: `${quotaPct}%` }}
                  />
                </div>
                <p className="text-xs text-[#9ca3af]">
                  {quotaPct >= 95
                    ? 'Storage nearly full. New media uploads and cloud backups pause at 100%, while text messaging continues normally.'
                    : quotaPct >= 80
                      ? 'You have used over 80% of your encrypted storage quota.'
                      : 'Encrypted attachments and cloud backups count toward your quota.'}
                </p>
                <div className="flex flex-wrap gap-2 pt-2">
                  <button
                    type="button"
                    onClick={props.onCleanupStorage}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.12] bg-white/[0.04] px-3.5 py-2 text-xs font-medium text-white hover:bg-white/[0.1]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Clear cloud backups
                  </button>
                </div>
              </div>
            )}

            {section === 'backups' && (
              <div className="space-y-5">
                <div className="space-y-3 rounded-2xl border border-white/[0.08] bg-[#0d0d11] p-5">
                  <h2 className="text-sm font-semibold text-white">Create encrypted backup</h2>
                  <p className="text-xs leading-relaxed text-[#9ca3af]">
                    Encrypted on your device with PBKDF2 + AES-256-GCM before saving. Passphrases are never sent to the server and cannot be recovered if lost.
                  </p>
                  <input
                    type="password"
                    value={backupPass}
                    onChange={(e) => setBackupPass(e.target.value)}
                    placeholder="Choose backup passphrase (min 6 chars)"
                    className="w-full rounded-xl border border-white/[0.1] bg-[#141418] px-3.5 py-2 text-sm text-white placeholder-[#6b7280] focus:border-[#4f8ef7] focus:outline-none"
                  />
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={backupBusy || backupPass.length < 6}
                      onClick={async () => {
                        setBackupBusy(true);
                        try {
                          await props.onCreateCloudBackup(backupPass);
                          setBackupPass('');
                        } finally {
                          setBackupBusy(false);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#4f8ef7] px-4 py-2 text-xs font-semibold text-black hover:bg-[#659cf8] disabled:opacity-50"
                    >
                      <CloudUpload className="h-3.5 w-3.5" />
                      Back up to cloud
                    </button>
                    <button
                      type="button"
                      disabled={backupBusy || backupPass.length < 6}
                      onClick={async () => {
                        setBackupBusy(true);
                        try {
                          await props.onExportLocalBackup(backupPass);
                          setBackupPass('');
                        } finally {
                          setBackupBusy(false);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.12] bg-white/[0.04] px-4 py-2 text-xs font-medium text-white hover:bg-white/[0.1] disabled:opacity-50"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Export local file
                    </button>
                  </div>
                </div>

                <div className="space-y-3 rounded-2xl border border-white/[0.08] bg-[#0d0d11] p-5">
                  <h3 className="text-sm font-semibold text-white">Restore from backup</h3>
                  <input
                    type="password"
                    value={restorePass}
                    onChange={(e) => setRestorePass(e.target.value)}
                    placeholder="Enter backup passphrase"
                    className="w-full rounded-xl border border-white/[0.1] bg-[#141418] px-3.5 py-2 text-sm text-white placeholder-[#6b7280] focus:border-[#4f8ef7] focus:outline-none"
                  />
                  <label className="block cursor-pointer rounded-xl border border-dashed border-white/[0.15] px-4 py-2.5 text-center text-xs text-[#d1d5db] hover:border-[#4f8ef7]">
                    <span>Import local `.novabak` file</span>
                    <input
                      type="file"
                      accept=".json,.novabak,application/json"
                      disabled={!restorePass.trim() || backupBusy}
                      className="hidden"
                      onChange={handleImportFile}
                    />
                  </label>

                  {backups.length > 0 && (
                    <div className="space-y-2 pt-2">
                      <p className="text-[11px] font-medium text-[#9ca3af]">Cloud backups</p>
                      {backups.map((b) => (
                        <div
                          key={b.id}
                          className="flex items-center justify-between gap-3 rounded-xl bg-white/[0.03] px-3 py-2.5 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="text-white">
                              {formatConversationTimestamp(b.createdAt)} ·{' '}
                              <span className="tabular-nums">{b.messageCount} msgs</span>
                            </p>
                            <p className="font-mono text-[11px] tabular-nums text-[#6b7280]">
                              {formatBytes(b.sizeBytes)} · SHA {b.checksum.slice(0, 8)}
                            </p>
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              disabled={!restorePass.trim() || backupBusy}
                              onClick={async () => {
                                setRestoreTargetId(b.id);
                                setBackupBusy(true);
                                try {
                                  await props.onRestoreCloudBackup(b.id, restorePass);
                                  setRestorePass('');
                                } finally {
                                  setBackupBusy(false);
                                  setRestoreTargetId(null);
                                }
                              }}
                              className="inline-flex items-center gap-1 rounded-lg bg-[#4f8ef7]/15 px-2.5 py-1.5 text-[11px] font-medium text-[#9cb8df] hover:bg-[#4f8ef7]/25 disabled:opacity-40"
                            >
                              <RotateCcw className="h-3 w-3" />
                              {restoreTargetId === b.id ? 'Restoring…' : 'Restore'}
                            </button>
                            <button
                              type="button"
                              onClick={() => props.onDeleteCloudBackup(b.id)}
                              aria-label="Delete backup"
                              className="flex h-7 w-7 items-center justify-center rounded-lg text-[#9ca3af] hover:bg-[#ef4444]/15 hover:text-[#ef4444]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {section === 'security' && (
              <div className="space-y-4 rounded-2xl border border-white/[0.08] bg-[#0d0d11] p-5">
                <h2 className="text-sm font-semibold text-white">Local App Lock</h2>
                <p className="text-xs text-[#9ca3af]">
                  Protect this browser session with a passcode. Stored locally as a SHA-256 hash.
                </p>
                {props.appLockEnabled ? (
                  <div className="flex items-center justify-between rounded-xl bg-[#22c55e]/10 px-3.5 py-3 text-xs text-[#bbf7d0]">
                    <span>App lock is enabled</span>
                    <button
                      type="button"
                      onClick={() => props.onSetAppLock(null)}
                      className="rounded-lg bg-white/10 px-3 py-1 text-white hover:bg-white/20"
                    >
                      Disable
                    </button>
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <input
                      type="password"
                      value={lockPin}
                      onChange={(e) => setLockPin(e.target.value)}
                      placeholder="Set passcode (min 4 chars)"
                      className="flex-1 rounded-xl border border-white/[0.1] bg-[#141418] px-3.5 py-2 text-sm text-white placeholder-[#6b7280] focus:border-[#4f8ef7] focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={lockPin.length < 4}
                      onClick={async () => {
                        await props.onSetAppLock(lockPin);
                        setLockPin('');
                      }}
                      className="rounded-xl bg-[#4f8ef7] px-4 py-2 text-xs font-semibold text-black hover:bg-[#659cf8] disabled:opacity-50"
                    >
                      Enable
                    </button>
                  </div>
                )}
              </div>
            )}

            {section === 'devices' && (
              <div className="space-y-5">
                <div className="space-y-3 rounded-2xl border border-white/[0.08] bg-[#0d0d11] p-5">
                  <div className="flex items-center justify-between">
                    <div>
                      <h2 className="text-sm font-semibold text-white">Link a new device</h2>
                      <p className="mt-0.5 text-xs text-[#9ca3af]">
                        Generate a one-time 6-digit pairing code valid for 10 minutes.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await props.onGenerateLinkCode();
                        setLinkInfo(res);
                      }}
                      className="shrink-0 rounded-xl bg-[#4f8ef7] px-3.5 py-2 text-xs font-semibold text-black hover:bg-[#659cf8]"
                    >
                      Generate code
                    </button>
                  </div>

                  {linkInfo && (
                    <div className="rounded-xl border border-[#4f8ef7]/30 bg-[#4f8ef7]/10 p-4 text-center">
                      <p className="font-mono text-2xl font-semibold tracking-[0.35em] tabular-nums text-white">
                        {linkInfo.code}
                      </p>
                      <p className="mt-1 text-[11px] text-[#cfe0ff]">
                        Enter this code under "Link existing device" on the new browser.
                      </p>
                    </div>
                  )}
                </div>

                <div className="space-y-2 rounded-2xl border border-white/[0.08] bg-[#0d0d11] p-5">
                  <h3 className="mb-3 text-sm font-semibold text-white">
                    Active sessions ({devices.length})
                  </h3>
                  {devices.map((d) => (
                    <div
                      key={d.id}
                      className="flex items-center justify-between gap-3 rounded-xl bg-white/[0.03] px-3.5 py-3"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        {d.platform === 'android' ? (
                          <Smartphone className="h-4.5 w-4.5 shrink-0 text-[#9ca3af]" />
                        ) : (
                          <Laptop className="h-4.5 w-4.5 shrink-0 text-[#9ca3af]" />
                        )}
                        <div className="min-w-0">
                          <p className="truncate text-xs font-medium text-white">
                            {d.label}
                            {d.isCurrent && (
                              <span className="ml-2 text-[11px] font-normal text-[#4f8ef7]">
                                This device
                              </span>
                            )}
                          </p>
                          <p className="mt-0.5 text-[11px] text-[#6b7280]">
                            Active {formatConversationTimestamp(d.lastSeenAt)}
                          </p>
                        </div>
                      </div>

                      {!d.isCurrent && (
                        <button
                          type="button"
                          onClick={() => props.onRevokeDevice(d.id)}
                          className="shrink-0 rounded-lg border border-[#ef4444]/30 px-2.5 py-1 text-[11px] text-[#fca5a5] hover:bg-[#ef4444]/15"
                        >
                          Sign out
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {section === 'wallpaper' && (
              <div className="space-y-4">
                <div>
                  <h2 className="text-base font-semibold text-white">{t('wallpaper')}</h2>
                  <p className="mt-0.5 text-xs text-[#9ca3af]">{t('wallpaperSubtitle')}</p>
                </div>
                <WallpaperPicker
                  effectiveWallpaper={props.globalWallpaper}
                  scope="global"
                  onApply={props.onSaveGlobalWallpaper}
                  onReset={props.onResetGlobalWallpaper}
                />
              </div>
            )}

            {section === 'install' && (
              <div className="space-y-4">
                <div>
                  <h2 className="text-base font-semibold text-white">
                    {t('downloadAppsTitle')}
                  </h2>
                  <p className="mt-0.5 text-xs text-[#9ca3af]">
                    Windows 10/11 · Android · iOS
                  </p>
                </div>
                <InstallAppContent />
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Confirmation drawer / bottom sheet (no modal popup) */}
      <AdaptivePanel
        open={confirmAction !== null}
        title={confirmAction === 'delete' ? 'Delete account?' : 'Sign out of this device?'}
        onClose={() => setConfirmAction(null)}
        footer={
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setConfirmAction(null)}
              className="flex-1 rounded-xl border border-white/[0.12] bg-white/[0.04] py-2.5 text-xs font-medium text-white"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                const act = confirmAction;
                setConfirmAction(null);
                if (act === 'delete') props.onDeleteAccount();
                else props.onLogout();
              }}
              className="flex-1 rounded-xl bg-[#ef4444] py-2.5 text-xs font-semibold text-white hover:bg-[#dc2626]"
            >
              {confirmAction === 'delete' ? 'Delete permanently' : 'Sign out'}
            </button>
          </div>
        }
      >
        <p className="text-sm leading-relaxed text-[#9ca3af]">
          {confirmAction === 'delete'
            ? 'This will remove your profile, active sessions, cloud backups, and message links from the server. This action cannot be undone.'
            : 'Your other linked devices will remain signed in. Local encrypted keys stay on this browser until cleared.'}
        </p>
      </AdaptivePanel>
    </div>
  );
}
