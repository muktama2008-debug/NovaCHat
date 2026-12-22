import { ArrowRight, KeyRound, Link2, Lock, ShieldCheck } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { apiFetch } from '../lib/api.ts';
import { generateDeviceKeypair } from '../lib/crypto.ts';
import { signInWithGoogle } from '../lib/firebase.ts';
import { LanguageToggle, useLanguage } from '../lib/i18n.tsx';
import {
  getDeviceKeypairForIdentifier,
  saveDeviceKeypairForIdentifier,
} from '../lib/storage.ts';
import type { UserProfile } from '../shared/types.ts';
import { InstallAppButton, InstallAppPanel } from './InstallAppPanel.tsx';
import { OfflineIndicator } from './OfflineIndicator.tsx';

interface AuthScreenProps {
  onAuthenticated: (result: {
    token: string;
    user: UserProfile;
    deviceId: string;
    keypair: { publicKeyJwk: JsonWebKey; privateKeyJwk: JsonWebKey; publicKeyString: string };
  }) => void;
}

type AuthMode = 'otp' | 'link';
type OtpStep = 'identifier' | 'verify';

function detectDeviceInfo(): { label: string; platform: 'windows' | 'android' | 'web' } {
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return { label: 'Android Web Client', platform: 'android' };
  if (/Windows/i.test(ua)) return { label: 'Windows Web Client', platform: 'windows' };
  return { label: 'Browser Session', platform: 'web' };
}

export function AuthScreen({ onAuthenticated }: AuthScreenProps) {
  const { t } = useLanguage();
  const [mode, setMode] = useState<AuthMode>('otp');
  const [step, setStep] = useState<OtpStep>('identifier');
  const [identifier, setIdentifier] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [code, setCode] = useState('');
  const [previewCode, setPreviewCode] = useState<string | null>(null);
  const [isExistingUser, setIsExistingUser] = useState(false);
  const [linkCode, setLinkCode] = useState('');
  const [deviceLabel, setDeviceLabel] = useState(() => detectDeviceInfo().label);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [installOpen, setInstallOpen] = useState(false);

  async function handleRequestOtp(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        identifier: string;
        isExistingUser: boolean;
        previewCode?: string;
      }>('/api/auth/request-otp', {
        method: 'POST',
        body: JSON.stringify({ identifier }),
      });
      setIdentifier(res.identifier);
      setIsExistingUser(res.isExistingUser);
      setPreviewCode(res.previewCode ?? null);
      if (res.previewCode) setCode(res.previewCode);
      setStep('verify');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send verification code');
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyOtp(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      let kp = await getDeviceKeypairForIdentifier(identifier);
      if (!kp) {
        kp = await generateDeviceKeypair();
        await saveDeviceKeypairForIdentifier(identifier, kp);
      }
      const info = detectDeviceInfo();
      const res = await apiFetch<{ token: string; user: UserProfile; deviceId: string }>(
        '/api/auth/verify-otp',
        {
          method: 'POST',
          body: JSON.stringify({
            identifier,
            code: code.trim(),
            displayName: displayName.trim() || undefined,
            deviceLabel: deviceLabel.trim() || info.label,
            platform: info.platform,
            publicKey: kp.publicKeyString,
          }),
        }
      );
      onAuthenticated({ ...res, keypair: kp });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed');
    } finally {
      setLoading(false);
    }
  }

  async function handleRedeemLink(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const kp = await generateDeviceKeypair();
      const info = detectDeviceInfo();
      const res = await apiFetch<{ token: string; user: UserProfile; deviceId: string }>(
        '/api/devices/link-redeem',
        {
          method: 'POST',
          body: JSON.stringify({
            code: linkCode.trim(),
            deviceLabel: deviceLabel.trim() || info.label,
            platform: info.platform,
            publicKey: kp.publicKeyString,
          }),
        }
      );
      await saveDeviceKeypairForIdentifier(res.user.identifier, kp);
      onAuthenticated({ ...res, keypair: kp });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Device linking failed');
    } finally {
      setLoading(false);
    }
  }

  async function handleGoogleSignIn() {
    setError(null);
    setLoading(true);
    try {
      const fbUser = await signInWithGoogle();
      const email = fbUser.email?.trim();
      if (!email) {
        throw new Error('Your Google account did not return an email address.');
      }
      const info = detectDeviceInfo();
      const otpRes = await apiFetch<{
        ok: boolean;
        identifier: string;
        isExistingUser: boolean;
        previewCode?: string;
      }>('/api/auth/request-otp', {
        method: 'POST',
        body: JSON.stringify({ identifier: email }),
      });

      if (!otpRes.previewCode) {
        setIdentifier(otpRes.identifier);
        setIsExistingUser(otpRes.isExistingUser);
        setDisplayName(fbUser.displayName ?? '');
        setStep('verify');
        return;
      }

      let kp = await getDeviceKeypairForIdentifier(otpRes.identifier);
      if (!kp) {
        kp = await generateDeviceKeypair();
        await saveDeviceKeypairForIdentifier(otpRes.identifier, kp);
      }

      const authRes = await apiFetch<{ token: string; user: UserProfile; deviceId: string }>(
        '/api/auth/verify-otp',
        {
          method: 'POST',
          body: JSON.stringify({
            identifier: otpRes.identifier,
            code: otpRes.previewCode,
            displayName: fbUser.displayName?.trim() || email.split('@')[0],
            deviceLabel: deviceLabel.trim() || info.label,
            platform: info.platform,
            publicKey: kp.publicKeyString,
          }),
        }
      );
      onAuthenticated({ ...authRes, keypair: kp });
    } catch (err) {
      const code =
        err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setError('Google sign-in was cancelled.');
      } else {
        setError(err instanceof Error ? err.message : 'Google sign-in failed');
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-full w-full items-center justify-center bg-black px-4 py-10 text-[#f5f5f7]">
      <div className="grid w-full max-w-4xl grid-cols-1 overflow-hidden rounded-2xl border border-white/[0.08] bg-[#09090b] md:grid-cols-12">
        {/* Left brand panel */}
        <div className="flex flex-col justify-between border-b border-white/[0.08] bg-[#0d0d11] p-8 md:col-span-5 md:border-r md:border-b-0">
          <div>
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#4f8ef7] text-black">
                <svg viewBox="0 0 24 24" className="h-5 w-5 fill-current" aria-hidden="true">
                  <path d="M12 2L3 7v10l9 5 9-5V7l-9-5zm0 2.3L18.7 8 12 11.7 5.3 8 12 4.3zm-7 5.3l6 3.3v6.5l-6-3.3V9.6zm14 6.5l-6 3.3v-6.5l6-3.3v6.5z" />
                </svg>
              </div>
              <span className="font-display text-lg font-bold tracking-tight text-white">
                NOVA
              </span>
            </div>

            <h1 className="mt-8 text-2xl font-semibold leading-snug tracking-tight text-white">
              {t('headline')}
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-[#9ca3af]">
              {t('subheadline')}
            </p>
          </div>

          <div className="mt-8 space-y-3 border-t border-white/[0.08] pt-6 text-xs text-[#9ca3af]">
            <div className="flex items-center gap-2.5">
              <Lock className="h-4 w-4 shrink-0 text-[#4f8ef7]" />
              <span>Device-generated ECDH P-256 and AES-256-GCM keys</span>
            </div>
            <div className="flex items-center gap-2.5">
              <ShieldCheck className="h-4 w-4 shrink-0 text-[#4f8ef7]" />
              <span>Server stores ciphertext only, never message text</span>
            </div>
            <div className="flex items-center gap-2.5">
              <Link2 className="h-4 w-4 shrink-0 text-[#4f8ef7]" />
              <span>Link multiple browser sessions across devices</span>
            </div>
          </div>
        </div>

        {/* Right form panel */}
        <div className="flex flex-col justify-center p-8 md:col-span-7">
          <div className="mb-4 flex items-center justify-between gap-2">
            <InstallAppButton onOpenGuide={() => setInstallOpen(true)} />
            <LanguageToggle compact />
          </div>
          <div className="mb-6 flex items-center gap-1 rounded-xl bg-white/[0.04] p-1">
            <button
              type="button"
              onClick={() => {
                setMode('otp');
                setError(null);
              }}
              className={`flex-1 rounded-lg px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                mode === 'otp'
                  ? 'bg-[#1a1a22] text-white'
                  : 'text-[#9ca3af] hover:text-white'
              }`}
            >
              Sign in with code
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('link');
                setError(null);
              }}
              className={`flex-1 rounded-lg px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                mode === 'link'
                  ? 'bg-[#1a1a22] text-white'
                  : 'text-[#9ca3af] hover:text-white'
              }`}
            >
              Link existing device
            </button>
          </div>

          {error && (
            <div className="mb-4 rounded-xl border border-[#ef4444]/30 bg-[#ef4444]/10 px-3.5 py-2.5 text-xs text-[#fca5a5]">
              {error}
            </div>
          )}

          {mode === 'otp' && step === 'identifier' && (
            <form onSubmit={handleRequestOtp} className="space-y-4">
              <div>
                <h2 className="text-lg font-semibold text-white">Continue to NOVA</h2>
                <p className="mt-1 text-xs text-[#9ca3af]">
                  Use an email address or phone number. New accounts are created automatically.
                </p>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="nova-identifier" className="block text-xs font-medium text-[#d1d5db]">
                  Email or phone number
                </label>
                <input
                  id="nova-identifier"
                  type="text"
                  autoFocus
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="alex@example.com or +15551234567"
                  className="w-full rounded-xl border border-white/[0.1] bg-[#111114] px-3.5 py-2.5 text-sm text-white placeholder-[#6b7280] focus:border-[#4f8ef7] focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={loading || identifier.trim().length < 4}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#4f8ef7] px-4 py-2.5 text-sm font-semibold text-black transition-colors hover:bg-[#659cf8] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {loading ? 'Sending code…' : 'Send verification code'}
                {!loading && <ArrowRight className="h-4 w-4" />}
              </button>

              <div className="relative flex items-center py-1">
                <div className="flex-1 border-t border-white/[0.08]" />
                <span className="px-3 text-[11px] text-[#6b7280]">or</span>
                <div className="flex-1 border-t border-white/[0.08]" />
              </div>

              <button
                type="button"
                disabled={loading}
                onClick={handleGoogleSignIn}
                className="flex w-full items-center justify-center gap-2.5 rounded-xl border border-white/[0.12] bg-[#111114] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#1a1a22] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
                  />
                </svg>
                Continue with Google
              </button>

              <p className="pt-1 text-[11px] leading-relaxed text-[#6b7280]">
                Tip: Open a second tab and sign in with another email (like{' '}
                <span className="font-mono text-[#9ca3af]">maya@example.com</span>) to test real-time E2EE chat and live WebRTC calls.
              </p>
            </form>
          )}

          {mode === 'otp' && step === 'verify' && (
            <form onSubmit={handleVerifyOtp} className="space-y-4">
              <div>
                <h2 className="text-lg font-semibold text-white">Enter verification code</h2>
                <p className="mt-1 text-xs text-[#9ca3af]">
                  Code generated for <span className="text-white">{identifier}</span>
                  {' · '}
                  <button
                    type="button"
                    onClick={() => {
                      setStep('identifier');
                      setError(null);
                    }}
                    className="text-[#4f8ef7] hover:underline"
                  >
                    Change
                  </button>
                </p>
              </div>

              {previewCode && (
                <div className="rounded-xl border border-[#4f8ef7]/25 bg-[#4f8ef7]/10 px-3.5 py-2.5 text-xs text-[#cfe0ff]">
                  One-time code (local preview):{' '}
                  <span className="font-mono font-semibold tabular-nums text-white">
                    {previewCode}
                  </span>
                </div>
              )}

              <div className="space-y-1.5">
                <label htmlFor="nova-otp" className="block text-xs font-medium text-[#d1d5db]">
                  6-digit code
                </label>
                <input
                  id="nova-otp"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="000000"
                  className="w-full rounded-xl border border-white/[0.1] bg-[#111114] px-3.5 py-2.5 font-mono text-base tracking-[0.25em] tabular-nums text-white placeholder-[#6b7280] focus:border-[#4f8ef7] focus:outline-none"
                />
              </div>

              {!isExistingUser && (
                <div className="space-y-1.5">
                  <label htmlFor="nova-name" className="block text-xs font-medium text-[#d1d5db]">
                    Display name
                  </label>
                  <input
                    id="nova-name"
                    type="text"
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Alex Rivera"
                    className="w-full rounded-xl border border-white/[0.1] bg-[#111114] px-3.5 py-2.5 text-sm text-white placeholder-[#6b7280] focus:border-[#4f8ef7] focus:outline-none"
                  />
                </div>
              )}

              <div className="space-y-1.5">
                <label htmlFor="nova-device" className="block text-xs font-medium text-[#d1d5db]">
                  Device name
                </label>
                <input
                  id="nova-device"
                  type="text"
                  value={deviceLabel}
                  onChange={(e) => setDeviceLabel(e.target.value)}
                  placeholder="Workstation Browser"
                  className="w-full rounded-xl border border-white/[0.1] bg-[#111114] px-3.5 py-2.5 text-sm text-white placeholder-[#6b7280] focus:border-[#4f8ef7] focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={loading || code.length !== 6}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#4f8ef7] px-4 py-2.5 text-sm font-semibold text-black transition-colors hover:bg-[#659cf8] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <KeyRound className="h-4 w-4" />
                {loading ? 'Generating keys…' : 'Verify and continue'}
              </button>
            </form>
          )}

          {mode === 'link' && (
            <form onSubmit={handleRedeemLink} className="space-y-4">
              <div>
                <h2 className="text-lg font-semibold text-white">Link this browser</h2>
                <p className="mt-1 text-xs text-[#9ca3af]">
                  Open Settings → Linked Devices on an already signed-in device and generate a 6-digit pairing code.
                </p>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="nova-link-code" className="block text-xs font-medium text-[#d1d5db]">
                  Pairing code
                </label>
                <input
                  id="nova-link-code"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={linkCode}
                  onChange={(e) => setLinkCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="123456"
                  className="w-full rounded-xl border border-white/[0.1] bg-[#111114] px-3.5 py-2.5 font-mono text-base tracking-[0.25em] tabular-nums text-white placeholder-[#6b7280] focus:border-[#4f8ef7] focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="nova-link-label" className="block text-xs font-medium text-[#d1d5db]">
                  Device label
                </label>
                <input
                  id="nova-link-label"
                  type="text"
                  value={deviceLabel}
                  onChange={(e) => setDeviceLabel(e.target.value)}
                  placeholder="Home Desktop"
                  className="w-full rounded-xl border border-white/[0.1] bg-[#111114] px-3.5 py-2.5 text-sm text-white placeholder-[#6b7280] focus:border-[#4f8ef7] focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={loading || linkCode.length !== 6}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#4f8ef7] px-4 py-2.5 text-sm font-semibold text-black transition-colors hover:bg-[#659cf8] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Link2 className="h-4 w-4" />
                {loading ? 'Linking device…' : 'Link device'}
              </button>
            </form>
          )}
        </div>
      </div>
      <InstallAppPanel open={installOpen} onClose={() => setInstallOpen(false)} />
      <OfflineIndicator />
    </div>
  );
}
