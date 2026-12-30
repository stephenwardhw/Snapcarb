import React, { useState } from 'react';
import {
  ArrowRight,
  BarChart3,
  ChefHat,
  KeyRound,
  Menu,
  Share2,
  ShieldCheck,
  Target,
  X,
} from 'lucide-react';
import { PWAInstallButton } from './PWAInstallButton.tsx';
import { OfflineIndicator } from './OfflineIndicator.tsx';

interface LandingViewProps {
  authMode: 'local' | 'hybrid';
  hasAdmin: boolean;
  allowRegistration: boolean;
  onLocalLogin: (email: string, password: string) => Promise<void>;
  onLocalRegister: (email: string, password: string, displayName: string) => Promise<void>;
  onGoogleSignIn: () => Promise<void>;
  onOpenRecipes?: () => void;
  authError: string | null;
  signingIn: boolean;
}

export const LandingView: React.FC<LandingViewProps> = ({
  authMode,
  hasAdmin,
  allowRegistration,
  onLocalLogin,
  onLocalRegister,
  onGoogleSignIn,
  onOpenRecipes,
  authError,
  signingIn,
}) => {
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [mode, setMode] = useState<'login' | 'register' | 'forgot' | 'reset'>(
    !hasAdmin && allowRegistration ? 'register' : 'login'
  );
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [resetCode, setResetCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [submittingReset, setSubmittingReset] = useState(false);

  const openAuth = (targetMode: 'login' | 'register' | 'forgot' | 'reset') => {
    setMode(targetMode);
    setLocalError(null);
    setInfoMessage(null);
    setAuthModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setInfoMessage(null);
    try {
      if (mode === 'forgot') {
        setSubmittingReset(true);
        const res = await fetch('/api/auth/forgot-password', {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'SnapCarb',
          },
          body: JSON.stringify({ email }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(body.error || 'Unable to request password reset.');
        }
        setInfoMessage(
          body.message ||
            'Reset request submitted. Enter your 8-character code below to set a new password.'
        );
        setMode('reset');
        return;
      }

      if (mode === 'reset') {
        setSubmittingReset(true);
        const res = await fetch('/api/auth/reset-password', {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'SnapCarb',
          },
          body: JSON.stringify({
            email,
            code: resetCode.trim().toUpperCase(),
            newPassword,
          }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(body.error || 'Unable to reset password.');
        }
        setResetCode('');
        setNewPassword('');
        setPassword('');
        setMode('login');
        setInfoMessage('Password reset! Sign in with your new password.');
        return;
      }

      if (mode === 'register') {
        await onLocalRegister(email, password, displayName);
      } else {
        await onLocalLogin(email, password);
      }
      setAuthModalOpen(false);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmittingReset(false);
    }
  };

  const displayError = localError || authError;

  return (
    <div className="min-h-screen bg-[#F6FAF7] text-[#132A20] flex flex-col">
      {/* Three-Zone Top Bar Contract */}
      <header className="border-b border-[#E2EBE4] bg-white/90 backdrop-blur-md sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 sm:px-8 h-16 flex items-center justify-between gap-4 sm:gap-8">
          <a
            href="#top"
            className="inline-flex items-center gap-2.5 font-display text-xl font-bold tracking-tight text-[#132A20] whitespace-nowrap shrink-0"
          >
            <img
              src="/icon.svg"
              alt="SnapCarb"
              className="w-8 h-8 rounded-lg shrink-0"
            />
            <span>SnapCarb</span>
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#476355]">
            <a
              href="/recipes"
              onClick={(e) => {
                if (onOpenRecipes) {
                  e.preventDefault();
                  onOpenRecipes();
                }
              }}
              className="text-[#15803D] font-semibold hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Recipes
            </a>
            <a
              href="#meals"
              className="hover:text-[#132A20] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Meal Builder
            </a>
            <a
              href="#sharing"
              className="hover:text-[#132A20] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Community
            </a>
            <a
              href="#analytics"
              className="hover:text-[#132A20] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Analytics
            </a>
            <a
              href="#admin"
              className="hover:text-[#132A20] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Admin Controls
            </a>
          </nav>

          <div className="hidden md:block shrink-0">
            <button
              type="button"
              onClick={() => openAuth('login')}
              disabled={signingIn}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 active:scale-[0.98]"
            >
              Sign In
            </button>
          </div>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={mobileMenuOpen}
            className="md:hidden min-h-[40px] min-w-[40px] rounded-xl border border-[#E2EBE4] bg-[#F6FAF7] hover:bg-[#EDF5EF] flex items-center justify-center text-[#132A20] cursor-pointer shrink-0"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>

        {mobileMenuOpen && (
          <div
            role="menu"
            className="md:hidden border-t border-[#E2EBE4] bg-white px-4 py-3 space-y-1.5 shadow-md"
          >
            <a
              href="/recipes"
              role="menuitem"
              onClick={(e) => {
                setMobileMenuOpen(false);
                if (onOpenRecipes) {
                  e.preventDefault();
                  onOpenRecipes();
                }
              }}
              className="block min-h-[42px] px-3.5 py-2.5 rounded-xl text-sm font-semibold text-[#15803D] bg-[#EDF5EF]"
            >
              Recipes
            </a>
            <a
              href="#meals"
              role="menuitem"
              onClick={() => setMobileMenuOpen(false)}
              className="block min-h-[42px] px-3.5 py-2.5 rounded-xl text-sm font-medium text-[#132A20] hover:bg-[#F6FAF7]"
            >
              Meal Builder
            </a>
            <a
              href="#sharing"
              role="menuitem"
              onClick={() => setMobileMenuOpen(false)}
              className="block min-h-[42px] px-3.5 py-2.5 rounded-xl text-sm font-medium text-[#132A20] hover:bg-[#F6FAF7]"
            >
              Community
            </a>
            <a
              href="#analytics"
              role="menuitem"
              onClick={() => setMobileMenuOpen(false)}
              className="block min-h-[42px] px-3.5 py-2.5 rounded-xl text-sm font-medium text-[#132A20] hover:bg-[#F6FAF7]"
            >
              Analytics
            </a>
            <a
              href="#admin"
              role="menuitem"
              onClick={() => setMobileMenuOpen(false)}
              className="block min-h-[42px] px-3.5 py-2.5 rounded-xl text-sm font-medium text-[#132A20] hover:bg-[#F6FAF7]"
            >
              Admin Controls
            </a>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMobileMenuOpen(false);
                openAuth('login');
              }}
              disabled={signingIn}
              className="w-full min-h-[44px] mt-1 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
            >
              Sign In
            </button>
          </div>
        )}
      </header>

      <main id="top" className="flex-1">
        {/* Hero Split */}
        <section className="max-w-7xl mx-auto px-4 sm:px-8 pt-10 pb-12 lg:pt-16 lg:pb-16">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-center">
              <p className="text-sm font-semibold text-[#15803D] tracking-tight mb-3">
                Low-Carb &amp; Keto Meal Studio
              </p>
              <h1 className="font-display text-4xl sm:text-5xl font-bold tracking-tight text-[#132A20] leading-[1.08] max-w-xl">
                Count net carbs with joy, not spreadsheets.
              </h1>
              <p className="mt-5 text-base sm:text-lg text-[#476355] leading-relaxed max-w-xl">
                Build custom low-carb meals from real ingredients, calculate exact net carbs and macros automatically, share recipes with friends, and stay on track across desktop and mobile.
              </p>

              {displayError && !authModalOpen && (
                <div
                  role="alert"
                  className="mt-5 p-3.5 rounded-xl border border-[#FDBA74] bg-[#FFF7ED] text-sm text-[#9A3412]"
                >
                  {displayError}
                </div>
              )}

              <div className="mt-7 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => openAuth(allowRegistration && !hasAdmin ? 'register' : 'login')}
                  disabled={signingIn}
                  className="min-h-[48px] px-6 py-3 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white font-semibold text-base inline-flex items-center gap-2.5 transition-colors cursor-pointer disabled:opacity-60 active:scale-[0.98]"
                >
                  <span>{!hasAdmin && allowRegistration ? 'Create Admin Account' : 'Sign In to Tracker'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
                {allowRegistration && hasAdmin && (
                  <button
                    type="button"
                    onClick={() => openAuth('register')}
                    className="min-h-[48px] px-5 py-3 rounded-xl border border-[#D4E2D7] bg-white hover:bg-[#EDF5EF] text-[#132A20] font-semibold text-sm cursor-pointer"
                  >
                    Create Account
                  </button>
                )}
                <a
                  href="/recipes"
                  onClick={(e) => {
                    if (onOpenRecipes) {
                      e.preventDefault();
                      onOpenRecipes();
                    }
                  }}
                  className="min-h-[48px] px-5 py-3 rounded-xl border border-[#D4E2D7] bg-white hover:bg-[#EDF5EF] text-[#132A20] font-semibold text-sm inline-flex items-center gap-2 transition-colors"
                >
                  <ChefHat className="w-4 h-4 text-[#15803D]" />
                  <span>Browse Recipes</span>
                </a>
                <PWAInstallButton className="min-h-[48px]" />
              </div>
              <p className="mt-3 text-xs text-[#527062]">
                PostgreSQL-backed accounts &amp; sessions · Custom goals · Mobile ready
              </p>
            </div>

            <div className="lg:col-span-6">
              <div className="h-full min-h-[280px] sm:min-h-[360px] rounded-3xl overflow-hidden border border-[#E2EBE4] bg-white">
                {!heroImgFailed ? (
                  <img
                    src="/src/assets/images/hero_lowcarb_spread_1797274289170.jpg"
                    alt="Fresh low-carb meal spread with avocado, herb salmon, soft-boiled eggs, and crisp greens"
                    referrerPolicy="no-referrer"
                    onError={() => setHeroImgFailed(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center p-8 bg-gradient-to-br from-[#EDF5EF] to-[#DCFCE7] text-center">
                    <ChefHat className="w-12 h-12 text-[#15803D] mb-3" />
                    <p className="font-display text-lg font-semibold text-[#132A20]">
                      Fresh Low-Carb Macro Studio
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* 4-Column Feature Strip */}
          <div className="mt-10 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            <div id="meals" className="bg-white rounded-2xl border border-[#E2EBE4] p-5">
              <div className="w-10 h-10 rounded-xl bg-[#EDF5EF] text-[#15803D] flex items-center justify-center mb-3.5">
                <ChefHat className="w-5 h-5" />
              </div>
              <h2 className="font-display text-lg font-semibold text-[#132A20]">
                Ingredient Macro Engine
              </h2>
              <p className="mt-1.5 text-sm text-[#476355] leading-relaxed">
                Pick ingredients and quantities in grams, ounces, cups, or pieces—net carbs and calories update instantly.
              </p>
            </div>

            <div id="sharing" className="bg-white rounded-2xl border border-[#E2EBE4] p-5">
              <div className="w-10 h-10 rounded-xl bg-[#FFF7ED] text-[#EA580C] flex items-center justify-center mb-3.5">
                <Share2 className="w-5 h-5" />
              </div>
              <h2 className="font-display text-lg font-semibold text-[#132A20]">
                Shareable Meal Library
              </h2>
              <p className="mt-1.5 text-sm text-[#476355] leading-relaxed">
                Publish favorite low-carb recipes with a share code so others can clone or log them in one tap.
              </p>
            </div>

            <div id="analytics" className="bg-white rounded-2xl border border-[#E2EBE4] p-5">
              <div className="w-10 h-10 rounded-xl bg-[#F3E8FF] text-[#7C3AED] flex items-center justify-center mb-3.5">
                <BarChart3 className="w-5 h-5" />
              </div>
              <h2 className="font-display text-lg font-semibold text-[#132A20]">
                Streaks &amp; Macro Trends
              </h2>
              <p className="mt-1.5 text-sm text-[#476355] leading-relaxed">
                Track daily net carbs against custom keto or moderate low-carb targets with visual 7–30 day analytics.
              </p>
            </div>

            <div id="admin" className="bg-white rounded-2xl border border-[#E2EBE4] p-5">
              <div className="w-10 h-10 rounded-xl bg-[#FEF3C7] text-[#D97706] flex items-center justify-center mb-3.5">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <h2 className="font-display text-lg font-semibold text-[#132A20]">
                Admin &amp; LAN/VPN Guard
              </h2>
              <p className="mt-1.5 text-sm text-[#476355] leading-relaxed">
                Role-based user management, content moderation, and CIDR allowlists for local network and VPN access.
              </p>
            </div>
          </div>
        </section>

        {/* Bottom CTA Band */}
        <section className="max-w-7xl mx-auto px-4 sm:px-8 pb-16">
          <div className="rounded-3xl bg-white border border-[#E2EBE4] p-6 sm:p-8 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
            <div className="flex items-start gap-4">
              <div className="w-12 h-12 rounded-2xl bg-[#EDF5EF] text-[#15803D] flex items-center justify-center shrink-0">
                <Target className="w-6 h-6" />
              </div>
              <div>
                <h2 className="font-display text-xl font-bold text-[#132A20]">
                  Your personal macro targets, synced everywhere
                </h2>
                <p className="mt-1 text-sm text-[#476355]">
                  Choose Strict Keto (20g net carbs), Moderate Low-Carb (50g), or tailor every gram to your plan.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => openAuth('login')}
              disabled={signingIn}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#132A20] hover:bg-[#1E3F31] text-white text-sm font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            >
              Open Your Tracker
            </button>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#E2EBE4] bg-white py-6">
        <div className="max-w-7xl mx-auto px-4 sm:px-8 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[#527062]">
          <span>
            SnapCarb Low-Carb Tracker · <span className="font-mono">Build v{__APP_VERSION__}</span>
          </span>
          <span>PostgreSQL Accounts · Responsive Mobile &amp; Desktop · PM2 Ready</span>
        </div>
      </footer>

      {/* Local PostgreSQL Sign In / Register / Password Recovery Modal */}
      {authModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Account sign in"
        >
          <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl border border-[#E2EBE4] p-6 space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-[#EDF5EF]">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#EDF5EF] text-[#15803D] flex items-center justify-center">
                  <KeyRound className="w-4 h-4" />
                </div>
                <h3 className="font-display text-xl font-bold text-[#132A20]">
                  {mode === 'register'
                    ? 'Create Account'
                    : mode === 'forgot'
                      ? 'Recover Account'
                      : mode === 'reset'
                        ? 'Reset Password'
                        : 'Sign In'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setAuthModalOpen(false)}
                className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-[#527062] hover:bg-[#F6FAF7] cursor-pointer"
                aria-label="Close modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {allowRegistration && (mode === 'login' || mode === 'register') && (
              <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#F6FAF7] border border-[#E2EBE4]">
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setLocalError(null);
                    setInfoMessage(null);
                  }}
                  className={`min-h-[40px] rounded-lg text-xs font-semibold cursor-pointer ${
                    mode === 'login' ? 'bg-white text-[#132A20] shadow-xs' : 'text-[#527062]'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('register');
                    setLocalError(null);
                    setInfoMessage(null);
                  }}
                  className={`min-h-[40px] rounded-lg text-xs font-semibold cursor-pointer ${
                    mode === 'register' ? 'bg-white text-[#132A20] shadow-xs' : 'text-[#527062]'
                  }`}
                >
                  Create Account
                </button>
              </div>
            )}

            {(mode === 'forgot' || mode === 'reset') && (
              <div className="flex items-center justify-between text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setLocalError(null);
                    setInfoMessage(null);
                  }}
                  className="font-semibold text-[#15803D] hover:underline cursor-pointer"
                >
                  ← Back to Sign In
                </button>
                {mode === 'forgot' && (
                  <button
                    type="button"
                    onClick={() => {
                      setMode('reset');
                      setLocalError(null);
                    }}
                    className="font-semibold text-[#476355] hover:text-[#132A20] hover:underline cursor-pointer"
                  >
                    I already have a code
                  </button>
                )}
              </div>
            )}

            {mode === 'register' && !hasAdmin && (
              <div className="p-3 rounded-xl bg-[#EDF5EF] border border-[#A7D7B8] text-xs text-[#166534] font-medium">
                First-run setup: the first registered account automatically becomes the system Administrator.
              </div>
            )}

            {infoMessage && (
              <div className="p-3 rounded-xl bg-[#EDF5EF] border border-[#A7D7B8] text-xs text-[#166534] leading-relaxed">
                {infoMessage}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-3.5">
              {mode === 'register' && (
                <div>
                  <label className="block text-xs font-semibold text-[#476355] mb-1">
                    Display Name
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Alex Rivera"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#D4E2D7] text-sm"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-[#476355] mb-1">
                  Email Address
                </label>
                <input
                  type="email"
                  required
                  autoComplete="email"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#D4E2D7] text-sm"
                />
              </div>

              {(mode === 'login' || mode === 'register') && (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-semibold text-[#476355]">
                      Password
                    </label>
                    {mode === 'login' && (
                      <button
                        type="button"
                        onClick={() => {
                          setMode('forgot');
                          setPassword('');
                          setLocalError(null);
                          setInfoMessage(null);
                        }}
                        className="text-xs font-semibold text-[#15803D] hover:underline cursor-pointer"
                      >
                        Forgot password?
                      </button>
                    )}
                  </div>
                  <input
                    type="password"
                    required
                    minLength={8}
                    autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                    placeholder="Minimum 8 characters"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#D4E2D7] text-sm"
                  />
                </div>
              )}

              {mode === 'forgot' && (
                <p className="text-xs text-[#527062] leading-relaxed">
                  Enter your account email to request a single-use 8-character reset code (sent via email when SMTP is enabled, or issued by your administrator).
                </p>
              )}

              {mode === 'reset' && (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-[#476355] mb-1">
                      8-Character Reset Code
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={16}
                      placeholder="AB34CD78"
                      value={resetCode}
                      onChange={(e) => setResetCode(e.target.value.toUpperCase())}
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#D4E2D7] font-mono text-sm tracking-widest uppercase"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#476355] mb-1">
                      New Password
                    </label>
                    <input
                      type="password"
                      required
                      minLength={8}
                      autoComplete="new-password"
                      placeholder="Minimum 8 characters"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-[#D4E2D7] text-sm"
                    />
                  </div>
                </>
              )}

              {displayError && (
                <div role="alert" className="text-xs font-medium text-[#DC2626]">
                  {displayError}
                </div>
              )}

              <button
                type="submit"
                disabled={signingIn || submittingReset}
                className="w-full min-h-[46px] rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
              >
                {signingIn || submittingReset
                  ? 'Please wait...'
                  : mode === 'register'
                    ? 'Create Account & Start Tracking'
                    : mode === 'forgot'
                      ? 'Request Reset Code'
                      : mode === 'reset'
                        ? 'Reset Password'
                        : 'Sign In'}
              </button>
            </form>

            {authMode === 'hybrid' && (mode === 'login' || mode === 'register') && (
              <div className="pt-3 border-t border-[#EDF5EF]">
                <button
                  type="button"
                  onClick={onGoogleSignIn}
                  disabled={signingIn}
                  className="w-full min-h-[42px] rounded-xl border border-[#D4E2D7] hover:bg-[#F6FAF7] text-xs font-semibold text-[#132A20] cursor-pointer"
                >
                  Or continue with Google
                </button>
              </div>
            )}
          </div>
        </div>
      )}
      <OfflineIndicator />
    </div>
  );
};
