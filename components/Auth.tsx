import React, { useState, useEffect, useRef } from 'react';
import { User, UserRole } from '../types';
import { FACULTY_DESIGNATIONS } from '../constants';
import { api, VerifyRegistryResponse, IS_ADMIN_PORTAL, ALLOW_ADMIN_UI } from '../services/api';
import { signInWithGoogleFirebase } from '../services/firebase';
import { CustomSelect } from './CustomSelect';
import { AboutOctoideModal } from './AboutOctoide';
import {
  ShieldCheck,
  Loader2,
  Lock,
  User as UserIcon,
  GraduationCap,
  Briefcase,
  ArrowLeft,
  KeyRound,
  CheckCircle2,
  ArrowRight,
  Eye,
  EyeOff,
  Check,
  Circle,
  Info,
} from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';

interface AuthProps {
  onLogin: (user: User) => void;
  existingUsers: User[];
}

type RoleTab = 'STUDENT' | 'FACULTY' | 'ADMIN';
type PageStage = 'STEP1' | 'STEP2_LOGIN' | 'STEP2_SETUP' | 'FORGOT_REQUEST' | 'FORGOT_VERIFY';

interface PasswordRule {
  id: string;
  label: string;
  met: boolean;
}

function getPasswordRules(password: string): PasswordRule[] {
  return [
    { id: 'len', label: 'Min 8 characters', met: password.length >= 8 },
    { id: 'upper', label: '1 uppercase (A-Z)', met: /[A-Z]/.test(password) },
    { id: 'lower', label: '1 lowercase (a-z)', met: /[a-z]/.test(password) },
    { id: 'num', label: '1 number (0-9)', met: /[0-9]/.test(password) },
    { id: 'sym', label: '1 symbol (!@#$...)', met: /[^A-Za-z0-9\s]/.test(password) },
    { id: 'space', label: 'No spaces', met: password.length > 0 && !/\s/.test(password) },
  ];
}

function getPasswordValidationError(password: string): string | null {
  if (password.length < 8) return 'Password must be at least 8 characters long.';
  if (!/[A-Z]/.test(password)) return 'Password must include at least 1 uppercase letter.';
  if (!/[a-z]/.test(password)) return 'Password must include at least 1 lowercase letter.';
  if (!/[0-9]/.test(password)) return 'Password must include at least 1 number.';
  if (!/[^A-Za-z0-9\s]/.test(password)) return 'Password must include at least 1 special symbol.';
  if (/\s/.test(password)) return 'Password must not contain spaces.';
  return null;
}

interface PasswordInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  required?: boolean;
  autoFocus?: boolean;
  autoComplete?: string;
  inputMode?: React.HTMLAttributes<HTMLInputElement>['inputMode'];
  showLeftIcon?: boolean;
}

const PasswordInput: React.FC<PasswordInputProps> = ({
  value,
  onChange,
  placeholder,
  required = true,
  autoFocus = false,
  autoComplete,
  inputMode,
  showLeftIcon = true,
}) => {
  const [visible, setVisible] = useState(false);

  return (
    <div className="relative">
      {showLeftIcon && (
        <Lock
          className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none"
          size={18}
        />
      )}
      <input
        required={required}
        autoFocus={autoFocus}
        autoComplete={autoComplete}
        inputMode={inputMode}
        type={visible ? 'text' : 'password'}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={`w-full ${
          showLeftIcon ? 'pl-10' : 'pl-3.5'
        } pr-12 py-3 rounded-xl bg-zinc-50 border border-zinc-200 focus:bg-white focus:border-[#EC691F] focus:ring-2 focus:ring-[#EC691F]/15 outline-none transition-all text-sm text-zinc-900 placeholder:text-zinc-400`}
      />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        aria-label={visible ? 'Hide value' : 'Show value'}
        className="absolute right-1 top-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center rounded-lg text-zinc-400 hover:text-[#EC691F] active:bg-zinc-100 transition-colors"
      >
        {visible ? <EyeOff size={18} /> : <Eye size={18} />}
      </button>
    </div>
  );
};

const PasswordChecklist: React.FC<{ password: string; confirmPassword?: string }> = ({
  password,
  confirmPassword,
}) => {
  const rules = getPasswordRules(password);
  const showMatch = confirmPassword !== undefined && (password.length > 0 || confirmPassword.length > 0);
  const matches = Boolean(password && password === confirmPassword);

  return (
    <div className="rounded-xl bg-[#FFF9F5] border border-[#FAD4BD] p-3 space-y-2">
      <p className="text-[11px] font-bold uppercase tracking-wider text-[#B8490D]">
        Password Requirements
      </p>
      <div className="grid grid-cols-2 gap-1.5">
        {rules.map((r) => (
          <div
            key={r.id}
            className={`flex items-center gap-1.5 text-[11px] font-medium ${
              r.met ? 'text-emerald-700' : 'text-zinc-500'
            }`}
          >
            {r.met ? (
              <Check size={13} className="text-emerald-600 flex-shrink-0" />
            ) : (
              <Circle size={11} className="text-zinc-300 flex-shrink-0" />
            )}
            <span>{r.label}</span>
          </div>
        ))}
      </div>
      {showMatch && (
        <div
          className={`pt-1 border-t border-[#FAD4BD]/60 flex items-center gap-1.5 text-[11px] font-semibold ${
            matches ? 'text-emerald-700' : 'text-zinc-500'
          }`}
        >
          {matches ? (
            <Check size={13} className="text-emerald-600 flex-shrink-0" />
          ) : (
            <Circle size={11} className="text-zinc-300 flex-shrink-0" />
          )}
          <span>{matches ? 'Passwords match' : 'Passwords must match'}</span>
        </div>
      )}
    </div>
  );
};

const Auth: React.FC<AuthProps> = ({ onLogin, existingUsers }) => {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const [roleTab, setRoleTab] = useState<RoleTab>(IS_ADMIN_PORTAL ? 'ADMIN' : 'STUDENT');
  const [stage, setStage] = useState<PageStage>('STEP1');

  // Step 1 Inputs
  const [rollNumber, setRollNumber] = useState('');
  const [aaparId, setAaparId] = useState('');
  const [facultyName, setFacultyName] = useState('');
  const [facultyId, setFacultyId] = useState('');

  // Admin Inputs
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');

  // Step 2 State
  const [stepInfo, setStepInfo] = useState<VerifyRegistryResponse | null>(null);
  const [personalPassword, setPersonalPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [studentProfile, setStudentProfile] = useState({
    name: '',
    branch: 'AI&ML',
    year: '1st',
    mobile: '',
  });
  const [facultyProfile, setFacultyProfile] = useState({
    department: 'AI&ML',
    designation: 'Assistant Professor',
    mobile: '',
  });

  // Linked Google Sign-In state
  const [googleIdToken, setGoogleIdToken] = useState('');
  const [googleEmail, setGoogleEmail] = useState('');

  // Forgot Password State
  const [resetRole, setResetRole] = useState<'STUDENT' | 'FACULTY' | 'ADMIN'>(
    IS_ADMIN_PORTAL ? 'ADMIN' : 'STUDENT'
  );
  const [resetIdentifier, setResetIdentifier] = useState('');
  const [resetChallengeId, setResetChallengeId] = useState('');
  const [resetMaskedEmail, setResetMaskedEmail] = useState('');
  const [resetOtp, setResetOtp] = useState('');
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [resetConfirmPassword, setResetConfirmPassword] = useState('');
  const [resetCooldown, setResetCooldown] = useState(0);
  const [devOtpHint, setDevOtpHint] = useState('');
  const [aboutOpen, setAboutOpen] = useState(false);

  // Touch swipe ref for switching Student / Faculty tabs on Step 1
  const touchStartX = useRef<number | null>(null);

  useEffect(() => {
    if (resetCooldown <= 0) return;
    const t = setTimeout(() => setResetCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [resetCooldown]);

  useEffect(() => {
    let listenerPromise: any = null;
    if (Capacitor.isNativePlatform() && (aboutOpen || stage !== 'STEP1' || roleTab !== 'STUDENT')) {
      listenerPromise = CapApp.addListener('backButton', () => {
        if (aboutOpen) {
          setAboutOpen(false);
          return;
        }
        if (stage === 'FORGOT_VERIFY') {
          setStage('FORGOT_REQUEST');
        } else if (stage !== 'STEP1') {
          setStage('STEP1');
          setStepInfo(null);
          setPersonalPassword('');
          setConfirmPassword('');
        } else {
          setRoleTab('STUDENT');
        }
        setError('');
      });
    }
    return () => {
      if (listenerPromise) {
        listenerPromise.then((l: any) => l.remove());
      }
    };
  }, [stage, roleTab, aboutOpen]);

  const resetToStep1 = (nextRole?: RoleTab) => {
    if (nextRole) setRoleTab(nextRole);
    setStage('STEP1');
    setStepInfo(null);
    setPersonalPassword('');
    setConfirmPassword('');
    setError('');
  };

  const handleCardTouchStart = (e: React.TouchEvent) => {
    if (stage !== 'STEP1' || roleTab === 'ADMIN') return;
    touchStartX.current = e.touches[0]?.clientX ?? null;
  };

  const handleCardTouchEnd = (e: React.TouchEvent) => {
    if (stage !== 'STEP1' || roleTab === 'ADMIN' || touchStartX.current === null) return;
    const endX = e.changedTouches[0]?.clientX ?? touchStartX.current;
    const diff = endX - touchStartX.current;
    touchStartX.current = null;
    if (Math.abs(diff) < 60) return;
    if (diff < 0 && roleTab === 'STUDENT') resetToStep1('FACULTY');
    else if (diff > 0 && roleTab === 'FACULTY') resetToStep1('STUDENT');
  };

  // Direct "Sign in with Google"
  const handleDirectGoogleSignIn = async () => {
    setError('');
    setSuccessMsg('');
    setIsLoading(true);
    try {
      const g = await signInWithGoogleFirebase();
      const res = await api.loginWithGoogle(g.idToken);
      if (res.ok && res.user) {
        onLogin(res.user);
        return;
      }
      setGoogleIdToken(g.idToken);
      setGoogleEmail(res.googleEmail || g.email);
      if (res.googleName) {
        setStudentProfile((p) => ({ ...p, name: p.name || res.googleName || '' }));
      }
      setSuccessMsg(
        `Google verified (${res.googleEmail || g.email}). Enter your ID below to finish linking.`
      );
    } catch (err: any) {
      setError(err.message || 'Google Sign-In failed.');
    } finally {
      setIsLoading(false);
    }
  };

  // Link Google during Step 2
  const handleLinkGoogleInSetup = async () => {
    setError('');
    setIsLoading(true);
    try {
      const g = await signInWithGoogleFirebase();
      setGoogleIdToken(g.idToken);
      setGoogleEmail(g.email);
      if (g.name && !studentProfile.name) {
        setStudentProfile((p) => ({ ...p, name: g.name }));
      }
    } catch (err: any) {
      setError(err.message || 'Could not verify Google account.');
    } finally {
      setIsLoading(false);
    }
  };

  // Page 1 Submit -> Verify Registry
  const handleStep1Submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    setIsLoading(true);

    try {
      if (roleTab === 'ADMIN') {
        const res = await api.loginAdmin(adminEmail.trim().toLowerCase(), adminPassword.trim());
        if (res?.user) {
          onLogin(res.user);
        }
        return;
      }

      if (roleTab === 'FACULTY') {
        const res = await api.verifyRegistry({
          mode: 'FACULTY',
          name: facultyName.trim(),
          facultyId: facultyId.trim().toUpperCase(),
        });
        setStepInfo(res);
        setFacultyProfile((p) => ({
          ...p,
          department: res.department || p.department,
          designation: res.designation || p.designation,
        }));
        setStage(res.hasPassword ? 'STEP2_LOGIN' : 'STEP2_SETUP');
        return;
      }

      const res = await api.verifyRegistry({
        mode: 'STUDENT',
        rollNumber: rollNumber.trim().toUpperCase(),
        aaparId: aaparId.trim(),
      });
      setStepInfo(res);
      if (res.suggestedName) {
        setStudentProfile((p) => ({ ...p, name: p.name || res.suggestedName }));
      }
      setStage(res.hasPassword ? 'STEP2_LOGIN' : 'STEP2_SETUP');
    } catch (err: any) {
      if (!navigator.onLine) {
        setError('You are offline. Connect to the internet to sign in.');
        return;
      }
      setError(err.message || 'Verification failed.');
    } finally {
      setIsLoading(false);
    }
  };

  // Page 2A Submit -> Password Login (Returning User)
  const handleStep2LoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stepInfo) return;
    setError('');
    setIsLoading(true);
    try {
      const res = await api.loginWithPassword({
        stepToken: stepInfo.stepToken,
        password: personalPassword,
        firebaseIdToken: googleIdToken || undefined,
      });
      if (res?.user) {
        onLogin(res.user);
      }
    } catch (err: any) {
      setError(err.message || 'Incorrect password.');
    } finally {
      setIsLoading(false);
    }
  };

  // Page 2B Submit -> Set Password + Link Google (First-Time Setup)
  const handleStep2SetupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stepInfo) return;
    setError('');

    const pwdError = getPasswordValidationError(personalPassword);
    if (pwdError) {
      setError(pwdError);
      return;
    }
    if (personalPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    if (!googleIdToken) {
      setError('Please verify your Gmail account before completing setup.');
      return;
    }

    setIsLoading(true);
    try {
      const profile = stepInfo.accountType === 'FACULTY' ? facultyProfile : studentProfile;
      const res = await api.setupAccount({
        stepToken: stepInfo.stepToken,
        password: personalPassword,
        firebaseIdToken: googleIdToken,
        profile,
      });
      if (res?.user) {
        onLogin(res.user);
      }
    } catch (err: any) {
      setError(err.message || 'Account setup failed.');
    } finally {
      setIsLoading(false);
    }
  };

  // Forgot Password Step 1
  const handleForgotRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setIsLoading(true);
    try {
      const res = await api.requestPasswordResetOtp({
        role: resetRole,
        identifier: resetIdentifier.trim(),
      });
      setResetChallengeId(res.challengeId);
      setResetMaskedEmail(res.maskedEmail);
      setDevOtpHint(res.devOtp || '');
      setResetCooldown(60);
      setStage('FORGOT_VERIFY');
    } catch (err: any) {
      setError(err.message || 'Could not send password reset OTP.');
    } finally {
      setIsLoading(false);
    }
  };

  // Forgot Password Step 2
  const handleForgotVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (resetOtp.trim().length !== 6) {
      setError('Enter the 6-digit OTP sent to your email.');
      return;
    }
    const pwdError = getPasswordValidationError(resetNewPassword);
    if (pwdError) {
      setError(pwdError);
      return;
    }
    if (resetNewPassword !== resetConfirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setIsLoading(true);
    try {
      const res = await api.verifyPasswordResetOtp({
        challengeId: resetChallengeId,
        otp: resetOtp.trim(),
        newPassword: resetNewPassword,
      });
      setSuccessMsg(res.message || 'Password updated! Sign in with your new password.');
      setResetOtp('');
      setResetNewPassword('');
      setResetConfirmPassword('');
      setDevOtpHint('');
      setStage('STEP1');
      setStepInfo(null);
    } catch (err: any) {
      setError(err.message || 'Failed to reset password.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleResendResetOtp = async () => {
    if (resetCooldown > 0 || isLoading) return;
    setError('');
    setIsLoading(true);
    try {
      const res = await api.requestPasswordResetOtp({
        role: resetRole,
        identifier: resetIdentifier.trim(),
      });
      setResetChallengeId(res.challengeId);
      setResetMaskedEmail(res.maskedEmail);
      setDevOtpHint(res.devOtp || '');
      setResetCooldown(60);
    } catch (err: any) {
      setError(err.message || 'Failed to resend OTP.');
    } finally {
      setIsLoading(false);
    }
  };

  const openForgotPassword = () => {
    setError('');
    setSuccessMsg('');
    setResetRole(roleTab);
    if (roleTab === 'STUDENT' && rollNumber) setResetIdentifier(rollNumber);
    else if (roleTab === 'FACULTY' && facultyId) setResetIdentifier(facultyId);
    else if (roleTab === 'ADMIN' && adminEmail) setResetIdentifier(adminEmail);
    else setResetIdentifier('');
    setStage('FORGOT_REQUEST');
  };

  const isNativeMobile = Capacitor.isNativePlatform();

  const inputCls =
    'w-full pl-10 pr-4 py-3 rounded-xl bg-zinc-50 border border-zinc-200 focus:bg-white focus:border-[#EC691F] focus:ring-2 focus:ring-[#EC691F]/15 outline-none transition-all text-sm text-zinc-900 placeholder:text-zinc-400';

  const plainInputCls =
    'w-full px-3.5 py-2.5 rounded-xl bg-zinc-50 border border-zinc-200 focus:bg-white focus:border-[#EC691F] focus:ring-2 focus:ring-[#EC691F]/15 text-sm text-zinc-900 placeholder:text-zinc-400 outline-none transition-all';

  const currentStepIdx = stage === 'STEP1' ? 1 : 2;

  return (
    <div className="min-h-screen-safe flex flex-col lg:flex-row bg-zinc-50 font-sans">
      {/* Architectural Orange Header (Mobile/Tablet) + Brand Showcase Panel (Desktop) */}
      <div className="relative bg-[#EC691F] text-white pt-[calc(var(--sat)+1.5rem)] pb-16 px-5 lg:w-[46%] xl:w-[48%] lg:min-h-screen-safe lg:py-12 lg:px-12 xl:px-16 lg:flex lg:flex-col lg:justify-between overflow-hidden flex-shrink-0">
        {/* Crisp geometric rings (no blur/neon) */}
        <div className="absolute -top-12 -right-12 lg:-top-24 lg:-right-24 w-44 h-44 lg:w-80 lg:h-80 rounded-full border-[18px] lg:border-[32px] border-white/10 pointer-events-none" />
        <div className="absolute -bottom-16 -left-10 lg:-bottom-28 lg:-left-20 w-36 h-36 lg:w-72 lg:h-72 rounded-full border-[14px] lg:border-[28px] border-white/10 pointer-events-none" />

        {/* Mobile/Tablet Centered Header */}
        <div className="relative z-10 max-w-md mx-auto flex flex-col items-center text-center lg:hidden">
          <div className="flex items-center gap-2.5 bg-white px-4 py-2.5 rounded-2xl shadow-md mb-3">
            <img src="/logo.png" alt="C-web Logo" className="w-9 h-9 object-contain rounded-lg" />
            <span className="text-2xl font-black tracking-tight app-logo text-zinc-900">
              C-<span className="text-[#EC691F]">web</span>
            </span>
          </div>
          <p className="text-[11px] text-white/90 font-extrabold uppercase tracking-[0.22em]">
            {stage.startsWith('FORGOT')
              ? 'Password Recovery'
              : roleTab === 'ADMIN' && ALLOW_ADMIN_UI
                ? 'Admin Gateway'
                : roleTab === 'FACULTY'
                  ? 'Faculty Sign In'
                  : 'Student Sign In'}
          </p>
        </div>

        {/* Desktop Brand & Trust Panel */}
        <div className="hidden lg:flex relative z-10 items-center gap-3">
          <div className="flex items-center gap-2.5 bg-white px-4 py-2.5 rounded-2xl shadow-lg">
            <img src="/logo.png" alt="C-web Logo" className="w-9 h-9 object-contain rounded-lg" />
            <span className="text-2xl font-black tracking-tight app-logo text-zinc-900">
              C-<span className="text-[#EC691F]">web</span>
            </span>
          </div>
          <span className="text-[11px] font-extrabold uppercase tracking-[0.18em] bg-white/20 px-3 py-1.5 rounded-full">
            Achievement Portal
          </span>
        </div>

        <div className="hidden lg:block relative z-10 max-w-lg my-auto py-8">
          <h1 className="text-4xl xl:text-5xl font-black leading-[1.08] tracking-tight mb-4">
            Institutional Achievement Vault
          </h1>
          <p className="text-base text-white/90 leading-relaxed mb-8">
            Submit, verify, and manage student and faculty certificates directly from your browser with live cloud sync and verified institutional access.
          </p>
          <div className="grid grid-cols-1 gap-3 text-sm">
            <div className="flex items-center gap-3 bg-white/10 backdrop-blur-sm rounded-2xl px-4 py-3 border border-white/15">
              <div className="w-9 h-9 rounded-xl bg-white/20 flex items-center justify-center flex-shrink-0">
                <ShieldCheck size={18} />
              </div>
              <div>
                <p className="font-bold text-white leading-tight">Verified Registry Sign-In</p>
                <p className="text-xs text-white/80">Protected access for registered students and faculty</p>
              </div>
            </div>
            <div className="flex items-center gap-3 bg-white/10 backdrop-blur-sm rounded-2xl px-4 py-3 border border-white/15">
              <div className="w-9 h-9 rounded-xl bg-white/20 flex items-center justify-center flex-shrink-0">
                <CheckCircle2 size={18} />
              </div>
              <div>
                <p className="font-bold text-white leading-tight">Direct Browser Access</p>
                <p className="text-xs text-white/80">Same features and live data as the Android mobile app</p>
              </div>
            </div>
            <div className="flex items-center gap-3 bg-white/10 backdrop-blur-sm rounded-2xl px-4 py-3 border border-white/15">
              <div className="w-9 h-9 rounded-xl bg-white/20 flex items-center justify-center flex-shrink-0">
                <GraduationCap size={18} />
              </div>
              <div>
                <p className="font-bold text-white leading-tight">Real-Time Portfolio Sync</p>
                <p className="text-xs text-white/80">Secure cloud evidence storage with instant updates</p>
              </div>
            </div>
          </div>
        </div>

        <div className="hidden lg:flex relative z-10 items-center justify-between text-xs text-white/80">
          <span>
            {stage.startsWith('FORGOT')
              ? 'Password Recovery'
              : roleTab === 'ADMIN' && ALLOW_ADMIN_UI
                ? 'Admin Gateway'
                : roleTab === 'FACULTY'
                  ? 'Faculty Sign In Portal'
                  : 'Student Sign In Portal'}
          </span>
          <span className="font-semibold">Powered by Octoide</span>
        </div>
      </div>

      {/* Overlapping Elevated Sheet (Mobile/Tablet) + Centered Panel (Desktop) */}
      <div className="flex-1 flex flex-col items-center lg:justify-center px-3.5 sm:px-6 lg:px-10 -mt-9 lg:mt-0 pb-[calc(1.5rem+var(--sab))] lg:py-10 relative z-10">
        <div
          onTouchStart={handleCardTouchStart}
          onTouchEnd={handleCardTouchEnd}
          className="w-full max-w-md bg-white p-5 sm:p-7 lg:p-8 rounded-3xl shadow-xl lg:shadow-lg border border-zinc-200/80"
        >
          <div className="hidden lg:block mb-5">
            <h2 className="text-2xl font-black text-zinc-900 tracking-tight">
              {stage.startsWith('FORGOT')
                ? 'Reset your password'
                : roleTab === 'ADMIN' && ALLOW_ADMIN_UI
                  ? 'Admin Gateway'
                  : stage === 'STEP2_SETUP'
                    ? 'Complete account setup'
                    : stage === 'STEP2_LOGIN'
                      ? 'Welcome back'
                      : 'Sign in to C-web'}
            </h2>
            <p className="text-xs text-zinc-500 mt-1">
              {stage.startsWith('FORGOT')
                ? 'Verify your identity using a one-time email code.'
                : 'Access your achievement portfolio securely.'}
            </p>
          </div>
          {/* Floating Segmented Switcher + Step Dots */}
          {stage === 'STEP1' && roleTab !== 'ADMIN' && !IS_ADMIN_PORTAL ? (
            <div className="grid grid-cols-2 gap-1.5 p-1.5 bg-zinc-100 rounded-2xl mb-5 border border-zinc-200/70">
              <button
                type="button"
                onClick={() => resetToStep1('STUDENT')}
                className={`min-h-[42px] py-2 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 transition-all ${
                  roleTab === 'STUDENT'
                    ? 'bg-[#EC691F] text-white shadow-sm'
                    : 'text-zinc-600 hover:text-zinc-900'
                }`}
              >
                <GraduationCap size={16} /> Student
              </button>
              <button
                type="button"
                onClick={() => resetToStep1('FACULTY')}
                className={`min-h-[42px] py-2 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 transition-all ${
                  roleTab === 'FACULTY'
                    ? 'bg-[#EC691F] text-white shadow-sm'
                    : 'text-zinc-600 hover:text-zinc-900'
                }`}
              >
                <Briefcase size={16} /> Faculty
              </button>
            </div>
          ) : !stage.startsWith('FORGOT') && roleTab !== 'ADMIN' ? (
            <div className="flex items-center justify-center gap-2 mb-4">
              <span className="h-1.5 w-8 rounded-full bg-[#EC691F]" />
              <span
                className={`h-1.5 w-8 rounded-full ${
                  currentStepIdx === 2 ? 'bg-[#EC691F]' : 'bg-zinc-200'
                }`}
              />
            </div>
          ) : null}

          {error && (
            <div className="mb-4 p-3.5 bg-red-50 border border-red-200 text-red-700 text-xs font-medium rounded-xl flex items-center gap-2.5">
              <ShieldCheck size={18} className="flex-shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {successMsg && (
            <div className="mb-4 p-3.5 bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-medium rounded-xl flex items-center gap-2.5">
              <CheckCircle2 size={18} className="flex-shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

          {/* ===================== STAGE: STEP 1 ===================== */}
          {stage === 'STEP1' && (
            <div className="space-y-4">
              {roleTab !== 'ADMIN' && (
                <>
                  <button
                    type="button"
                    onClick={handleDirectGoogleSignIn}
                    disabled={isLoading}
                    className="w-full min-h-[48px] py-3 px-4 rounded-xl border border-zinc-200 hover:border-[#EC691F] hover:bg-[#FFF9F5] bg-white font-bold text-sm text-zinc-800 flex items-center justify-center gap-2.5 transition-all shadow-sm"
                  >
                    <svg className="w-5 h-5 flex-shrink-0" viewBox="0 0 24 24">
                      <path
                        fill="#4285F4"
                        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                      />
                      <path
                        fill="#34A853"
                        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                      />
                      <path
                        fill="#EA4335"
                        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                      />
                    </svg>
                    <span className="truncate">
                      {googleEmail ? `Google Verified (${googleEmail})` : 'Sign in with Google'}
                    </span>
                  </button>

                  <div className="flex items-center gap-3">
                    <div className="flex-1 h-px bg-zinc-200" />
                    <span className="text-[11px] font-bold uppercase text-zinc-400">
                      Or verify ID (Step 1 of 2)
                    </span>
                    <div className="flex-1 h-px bg-zinc-200" />
                  </div>
                </>
              )}

              <form onSubmit={handleStep1Submit} className="space-y-4">
                {roleTab === 'ADMIN' ? (
                  <>
                    <div>
                      <label className="block text-xs font-bold text-zinc-700 uppercase mb-1.5">
                        Admin Email
                      </label>
                      <div className="relative">
                        <UserIcon
                          className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400"
                          size={18}
                        />
                        <input
                          required
                          type="email"
                          autoComplete="email"
                          value={adminEmail}
                          onChange={(e) => setAdminEmail(e.target.value)}
                          placeholder="XXXX@domain.edu"
                          className={inputCls}
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-zinc-700 uppercase mb-1.5">
                        Admin Password
                      </label>
                      <PasswordInput
                        value={adminPassword}
                        onChange={setAdminPassword}
                        placeholder="Enter password"
                        autoComplete="current-password"
                      />
                    </div>
                  </>
                ) : roleTab === 'FACULTY' ? (
                  <>
                    <div>
                      <label className="block text-xs font-bold text-zinc-700 uppercase mb-1.5">
                        Faculty Name
                      </label>
                      <div className="relative">
                        <UserIcon
                          className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400"
                          size={18}
                        />
                        <input
                          required
                          type="text"
                          value={facultyName}
                          onChange={(e) => setFacultyName(e.target.value)}
                          placeholder="e.g. Dr. XXXX"
                          className={inputCls}
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-zinc-700 uppercase mb-1.5">
                        Faculty ID
                      </label>
                      <div className="relative">
                        <KeyRound
                          className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400"
                          size={18}
                        />
                        <input
                          required
                          type="text"
                          autoCapitalize="characters"
                          value={facultyId}
                          onChange={(e) => setFacultyId(e.target.value)}
                          placeholder="e.g. FACXXXX"
                          className={inputCls}
                        />
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      <label className="block text-xs font-bold text-zinc-700 uppercase mb-1.5">
                        Roll Number
                      </label>
                      <div className="relative">
                        <UserIcon
                          className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400"
                          size={18}
                        />
                        <input
                          required
                          type="text"
                          autoCapitalize="characters"
                          value={rollNumber}
                          onChange={(e) => setRollNumber(e.target.value)}
                          placeholder="e.g. XXXXXXXXXX"
                          className={inputCls}
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-zinc-700 uppercase mb-1.5">
                        AAPAR ID
                      </label>
                      <PasswordInput
                        value={aaparId}
                        onChange={setAaparId}
                        placeholder="XXXXXXXXXXXX"
                        inputMode="numeric"
                      />
                    </div>
                  </>
                )}

                <button
                  type="submit"
                  disabled={isLoading}
                  className="w-full min-h-[48px] bg-[#EC691F] hover:bg-[#D35814] active:bg-[#B8490D] text-white font-bold py-3.5 rounded-xl shadow-sm transition-colors flex items-center justify-center gap-2"
                >
                  {isLoading ? (
                    <Loader2 className="animate-spin" size={20} />
                  ) : roleTab === 'ADMIN' ? (
                    'Admin Sign In'
                  ) : (
                    <>
                      Verify &amp; Continue <ArrowRight size={17} />
                    </>
                  )}
                </button>
              </form>

              <div className="pt-2 flex items-center justify-between gap-2 text-xs">
                <button
                  type="button"
                  onClick={openForgotPassword}
                  className="min-h-[36px] font-bold text-[#EC691F] hover:text-[#D35814]"
                >
                  Forgot Password?
                </button>
                {ALLOW_ADMIN_UI && !IS_ADMIN_PORTAL && (
                  roleTab === 'ADMIN' ? (
                    <button
                      type="button"
                      onClick={() => resetToStep1('STUDENT')}
                      className="min-h-[36px] font-bold text-zinc-600 hover:text-zinc-900"
                    >
                      Back to Student / Faculty
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => resetToStep1('ADMIN')}
                      className="min-h-[36px] font-bold text-zinc-700 hover:text-[#EC691F] flex items-center gap-1"
                    >
                      <ShieldCheck size={14} className="text-[#EC691F]" /> Admin Sign In
                    </button>
                  )
                )}
              </div>
            </div>
          )}

          {/* ===================== STAGE: STEP 2A (PASSWORD LOGIN) ===================== */}
          {stage === 'STEP2_LOGIN' && stepInfo && (
            <form onSubmit={handleStep2LoginSubmit} className="space-y-4">
              <div className="p-3.5 rounded-2xl bg-[#FFF4EC] border border-[#FAD4BD] flex items-center gap-3">
                <CheckCircle2 size={20} className="text-[#EC691F] flex-shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-extrabold text-[#B8490D] uppercase">
                    Step 2 of 2 — Identity Verified
                  </p>
                  <p className="text-xs text-zinc-700 truncate">
                    {stepInfo.suggestedName
                      ? `${stepInfo.suggestedName} (${stepInfo.accountKey})`
                      : stepInfo.accountKey}
                  </p>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-zinc-700 uppercase mb-1.5">
                  Enter Your Password
                </label>
                <PasswordInput
                  autoFocus
                  value={personalPassword}
                  onChange={setPersonalPassword}
                  placeholder="Enter your password"
                  autoComplete="current-password"
                />
              </div>

              {!stepInfo.hasGoogleLinked && (
                <button
                  type="button"
                  onClick={handleLinkGoogleInSetup}
                  disabled={isLoading}
                  className="w-full min-h-[44px] py-2.5 px-3 rounded-xl border border-[#FAD4BD] bg-[#FFF4EC] text-[#B8490D] text-xs font-bold flex items-center justify-center gap-2"
                >
                  {googleEmail
                    ? `✓ Ready to link ${googleEmail}`
                    : 'Optional: Link Google Account'}
                </button>
              )}

              <button
                type="submit"
                disabled={isLoading}
                className="w-full min-h-[48px] py-3.5 rounded-xl bg-[#EC691F] hover:bg-[#D35814] text-white font-bold shadow-sm flex items-center justify-center gap-2"
              >
                {isLoading ? <Loader2 className="animate-spin" size={20} /> : 'Sign In Securely'}
              </button>

              <div className="flex items-center justify-between text-xs pt-1">
                <button
                  type="button"
                  onClick={() => resetToStep1()}
                  className="min-h-[36px] font-bold text-zinc-600 hover:text-zinc-900 flex items-center gap-1"
                >
                  <ArrowLeft size={14} /> Back
                </button>
                <button
                  type="button"
                  onClick={openForgotPassword}
                  className="min-h-[36px] font-bold text-[#EC691F] hover:text-[#D35814]"
                >
                  Forgot Password?
                </button>
              </div>
            </form>
          )}

          {/* ===================== STAGE: STEP 2B (FIRST-TIME PASSWORD + GOOGLE LINK) ===================== */}
          {stage === 'STEP2_SETUP' && stepInfo && (
            <form onSubmit={handleStep2SetupSubmit} className="space-y-3.5">
              <div className="p-3.5 rounded-2xl bg-[#FFF4EC] border border-[#FAD4BD] flex items-center gap-3">
                <CheckCircle2 size={20} className="text-[#EC691F] flex-shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-extrabold text-[#B8490D] uppercase">
                    Step 2 of 2 — Complete Account Setup
                  </p>
                  <p className="text-xs text-zinc-700 truncate">
                    Verified: <strong>{stepInfo.accountKey}</strong>
                  </p>
                </div>
              </div>

              {stepInfo.accountType === 'STUDENT' ? (
                <>
                  <div>
                    <label className="block text-xs font-bold text-zinc-700 uppercase mb-1">
                      Full Name *
                    </label>
                    <input
                      required
                      type="text"
                      value={studentProfile.name}
                      onChange={(e) => setStudentProfile({ ...studentProfile, name: e.target.value })}
                      placeholder="Enter your full name"
                      className={plainInputCls}
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-xs font-bold text-zinc-700 uppercase mb-1">
                        Branch
                      </label>
                      <CustomSelect
                        title="Select Branch"
                        value={studentProfile.branch}
                        onChange={(val) => setStudentProfile({ ...studentProfile, branch: val })}
                        options={[
                          { value: 'CSE', label: 'CSE' },
                          { value: 'ECE', label: 'ECE' },
                          { value: 'EEE', label: 'EEE' },
                          { value: 'MECH', label: 'MECH' },
                          { value: 'CIVIL', label: 'CIVIL' },
                          { value: 'AI&ML', label: 'AI & ML' },
                          { value: 'CSD', label: 'CSD' },
                          { value: 'CSM', label: 'CSM' },
                          { value: 'IT', label: 'IT' },
                        ]}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-zinc-700 uppercase mb-1">
                        Year
                      </label>
                      <CustomSelect
                        title="Select Year"
                        value={studentProfile.year}
                        onChange={(val) => setStudentProfile({ ...studentProfile, year: val })}
                        options={[
                          { value: '1st', label: '1st Year' },
                          { value: '2nd', label: '2nd Year' },
                          { value: '3rd', label: '3rd Year' },
                          { value: '4th', label: '4th Year' },
                          { value: 'Passed Out', label: 'Passed Out' },
                        ]}
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-zinc-700 uppercase mb-1">
                      Mobile Number *
                    </label>
                    <input
                      required
                      type="tel"
                      inputMode="tel"
                      value={studentProfile.mobile}
                      onChange={(e) => setStudentProfile({ ...studentProfile, mobile: e.target.value })}
                      placeholder="XXXXXXXXXX"
                      className={plainInputCls}
                    />
                  </div>
                </>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-xs font-bold text-zinc-700 uppercase mb-1">
                      Designation
                    </label>
                    <CustomSelect
                      title="Select Designation"
                      value={facultyProfile.designation}
                      onChange={(val) => setFacultyProfile({ ...facultyProfile, designation: val })}
                      options={FACULTY_DESIGNATIONS.map((d) => ({ value: d, label: d }))}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-zinc-700 uppercase mb-1">
                      Department
                    </label>
                    <input
                      type="text"
                      value={facultyProfile.department}
                      onChange={(e) => setFacultyProfile({ ...facultyProfile, department: e.target.value })}
                      className={plainInputCls}
                    />
                  </div>
                </div>
              )}

              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-bold text-zinc-700 uppercase mb-1">
                    Create Password *
                  </label>
                  <PasswordInput
                    value={personalPassword}
                    onChange={setPersonalPassword}
                    placeholder="Min 8 chars (A-Z, a-z, 0-9, symbol)"
                    autoComplete="new-password"
                    showLeftIcon={false}
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-zinc-700 uppercase mb-1">
                    Confirm Password *
                  </label>
                  <PasswordInput
                    value={confirmPassword}
                    onChange={setConfirmPassword}
                    placeholder="Re-enter password"
                    autoComplete="new-password"
                    showLeftIcon={false}
                  />
                </div>
                <PasswordChecklist password={personalPassword} confirmPassword={confirmPassword} />
              </div>

              <button
                type="button"
                onClick={handleLinkGoogleInSetup}
                disabled={isLoading}
                className={`w-full min-h-[44px] py-2.5 px-4 rounded-xl border text-xs font-extrabold flex items-center justify-center gap-2 transition-colors ${
                  googleIdToken
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                    : 'border-[#FAD4BD] bg-[#FFF4EC] text-[#B8490D] hover:bg-[#FFE8D6]'
                }`}
              >
                {googleIdToken ? (
                  <>
                    <CheckCircle2 size={16} /> Verified: {googleEmail}
                  </>
                ) : (
                  'Verify Gmail with Google *'
                )}
              </button>

              <button
                type="submit"
                disabled={isLoading}
                className="w-full min-h-[48px] py-3.5 rounded-xl bg-[#EC691F] hover:bg-[#D35814] text-white font-bold shadow-sm flex items-center justify-center gap-2"
              >
                {isLoading ? <Loader2 className="animate-spin" size={20} /> : 'Complete Setup & Sign In'}
              </button>

              <button
                type="button"
                onClick={() => resetToStep1()}
                className="min-h-[36px] text-xs font-bold text-zinc-600 hover:text-zinc-900 flex items-center gap-1"
              >
                <ArrowLeft size={14} /> Back to Step 1
              </button>
            </form>
          )}

          {/* ===================== STAGE: FORGOT PASSWORD REQUEST ===================== */}
          {stage === 'FORGOT_REQUEST' && (
            <form onSubmit={handleForgotRequest} className="space-y-4">
              <div className="p-3.5 rounded-2xl bg-[#FFF4EC] border border-[#FAD4BD] text-xs text-zinc-700">
                Enter your account ID or registered email address to receive a 6-digit password reset code.
              </div>

              <div>
                <label className="block text-xs font-bold text-zinc-700 uppercase mb-1.5">
                  Account Type
                </label>
                <CustomSelect
                  title="Select Account Type"
                  value={resetRole}
                  onChange={(val) => setResetRole(val as any)}
                  options={
                    IS_ADMIN_PORTAL
                      ? [{ value: 'ADMIN', label: 'Admin' }]
                      : ALLOW_ADMIN_UI
                        ? [
                            { value: 'STUDENT', label: 'Student' },
                            { value: 'FACULTY', label: 'Faculty' },
                            { value: 'ADMIN', label: 'Admin' },
                          ]
                        : [
                            { value: 'STUDENT', label: 'Student' },
                            { value: 'FACULTY', label: 'Faculty' },
                          ]
                  }
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-zinc-700 uppercase mb-1.5">
                  {resetRole === 'ADMIN'
                    ? 'Admin Email'
                    : resetRole === 'FACULTY'
                      ? 'Faculty ID or Verified Email'
                      : 'Roll Number or Verified Email'}
                </label>
                <div className="relative">
                  <UserIcon
                    className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400"
                    size={18}
                  />
                  <input
                    required
                    type="text"
                    value={resetIdentifier}
                    onChange={(e) => setResetIdentifier(e.target.value)}
                    placeholder={
                      resetRole === 'ADMIN'
                        ? 'XXXX@domain.edu'
                        : resetRole === 'FACULTY'
                          ? 'FACXXXX or name@gmail.com'
                          : 'XXXXXXXXXX or name@gmail.com'
                    }
                    className={inputCls}
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={isLoading}
                className="w-full min-h-[48px] py-3.5 rounded-xl bg-[#EC691F] hover:bg-[#D35814] text-white font-bold shadow-sm flex items-center justify-center gap-2"
              >
                {isLoading ? <Loader2 className="animate-spin" size={20} /> : 'Send Reset OTP'}
              </button>

              <button
                type="button"
                onClick={() => resetToStep1()}
                className="min-h-[36px] text-xs font-bold text-zinc-600 hover:text-zinc-900 flex items-center gap-1"
              >
                <ArrowLeft size={14} /> Back to Login
              </button>
            </form>
          )}

          {/* ===================== STAGE: FORGOT PASSWORD VERIFY ===================== */}
          {stage === 'FORGOT_VERIFY' && (
            <form onSubmit={handleForgotVerify} className="space-y-4">
              <div className="p-3.5 rounded-2xl bg-[#FFF4EC] border border-[#FAD4BD] text-center">
                <p className="text-xs font-bold text-[#B8490D] uppercase">Reset OTP Sent</p>
                <p className="text-xs text-zinc-700 mt-0.5">
                  Check <strong className="font-mono">{resetMaskedEmail}</strong>
                </p>
                {devOtpHint && (
                  <p className="text-[11px] font-mono text-[#B8490D] mt-1">Dev OTP: {devOtpHint}</p>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-zinc-700 uppercase mb-1.5">
                  6-Digit Verification OTP
                </label>
                <div className="relative">
                  <KeyRound
                    className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400"
                    size={18}
                  />
                  <input
                    required
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={resetOtp}
                    onChange={(e) => setResetOtp(e.target.value.replace(/\D/g, ''))}
                    placeholder="XXXXXX"
                    className="w-full pl-10 pr-4 py-3 rounded-xl bg-zinc-50 border border-zinc-200 focus:bg-white focus:border-[#EC691F] focus:ring-2 focus:ring-[#EC691F]/15 outline-none tracking-[0.4em] font-mono text-lg text-center text-zinc-900"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-zinc-700 uppercase mb-1.5">
                  New Password
                </label>
                <PasswordInput
                  value={resetNewPassword}
                  onChange={setResetNewPassword}
                  placeholder="Min 8 chars (A-Z, a-z, 0-9, symbol)"
                  autoComplete="new-password"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-zinc-700 uppercase mb-1.5">
                  Confirm New Password
                </label>
                <PasswordInput
                  value={resetConfirmPassword}
                  onChange={setResetConfirmPassword}
                  placeholder="Re-enter new password"
                  autoComplete="new-password"
                />
              </div>

              <PasswordChecklist
                password={resetNewPassword}
                confirmPassword={resetConfirmPassword}
              />

              <div className="flex items-center justify-between text-xs">
                <button
                  type="button"
                  onClick={() => setStage('FORGOT_REQUEST')}
                  className="min-h-[36px] font-bold text-zinc-600 hover:text-zinc-900 flex items-center gap-1"
                >
                  <ArrowLeft size={14} /> Back
                </button>
                <button
                  type="button"
                  disabled={resetCooldown > 0 || isLoading}
                  onClick={handleResendResetOtp}
                  className="min-h-[36px] font-bold text-[#EC691F] disabled:text-zinc-400"
                >
                  {resetCooldown > 0 ? `Resend in ${resetCooldown}s` : 'Resend OTP'}
                </button>
              </div>

              <button
                type="submit"
                disabled={isLoading}
                className="w-full min-h-[48px] py-3.5 rounded-xl bg-[#EC691F] hover:bg-[#D35814] text-white font-bold shadow-sm flex items-center justify-center gap-2"
              >
                {isLoading ? <Loader2 className="animate-spin" size={20} /> : 'Reset Password'}
              </button>
            </form>
          )}
        </div>

        {/* Short Minimal Powered-by Trigger */}
        <button
          type="button"
          onClick={() => setAboutOpen(true)}
          className="mt-4 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white border border-zinc-200 text-[11px] font-bold text-zinc-600 hover:border-[#EC691F] hover:text-[#EC691F] transition-colors shadow-sm"
        >
          <span>Powered by</span>
          <span className="font-extrabold text-[#EC691F]">Octoide</span>
          <Info size={12} className="text-zinc-400" />
        </button>
      </div>

      <AboutOctoideModal isOpen={aboutOpen} onClose={() => setAboutOpen(false)} />
    </div>
  );
};

export default Auth;
