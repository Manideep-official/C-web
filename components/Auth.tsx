import React, { useState, useEffect } from 'react';
import { User, UserRole } from '../types';
import { FACULTY_DESIGNATIONS } from '../constants';
import { api, VerifyRegistryResponse } from '../services/api';
import { signInWithGoogleFirebase } from '../services/firebase';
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
} from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';

interface AuthProps {
  onLogin: (user: User) => void;
  existingUsers: User[];
}

type RoleTab = 'STUDENT' | 'FACULTY' | 'ADMIN';
type PageStage = 'STEP1' | 'STEP2_LOGIN' | 'STEP2_SETUP' | 'FORGOT_REQUEST' | 'FORGOT_VERIFY';

const Auth: React.FC<AuthProps> = ({ onLogin, existingUsers }) => {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const [roleTab, setRoleTab] = useState<RoleTab>('STUDENT');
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
  const [resetRole, setResetRole] = useState<'STUDENT' | 'FACULTY' | 'ADMIN'>('STUDENT');
  const [resetIdentifier, setResetIdentifier] = useState('');
  const [resetChallengeId, setResetChallengeId] = useState('');
  const [resetMaskedEmail, setResetMaskedEmail] = useState('');
  const [resetOtp, setResetOtp] = useState('');
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [resetConfirmPassword, setResetConfirmPassword] = useState('');
  const [resetCooldown, setResetCooldown] = useState(0);
  const [devOtpHint, setDevOtpHint] = useState('');

  useEffect(() => {
    if (resetCooldown <= 0) return;
    const t = setTimeout(() => setResetCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [resetCooldown]);

  useEffect(() => {
    let listenerPromise: any = null;
    if (Capacitor.isNativePlatform() && (stage !== 'STEP1' || roleTab !== 'STUDENT')) {
      listenerPromise = CapApp.addListener('backButton', () => {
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
  }, [stage, roleTab]);

  const resetToStep1 = (nextRole?: RoleTab) => {
    if (nextRole) setRoleTab(nextRole);
    setStage('STEP1');
    setStepInfo(null);
    setPersonalPassword('');
    setConfirmPassword('');
    setError('');
  };

  // Direct "Sign in with Google" (Firebase)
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
        `Google verified (${res.googleEmail || g.email}). Verify your Roll Number / Faculty ID below to finish linking.`
      );
    } catch (err: any) {
      setError(err.message || 'Google Sign-In failed.');
    } finally {
      setIsLoading(false);
    }
  };

  // Link Google during Step 2B (First-Time Setup)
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
          onLogin({ ...res.user, aaparId: adminPassword.trim() });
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

      // STUDENT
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
        if (roleTab === 'STUDENT') {
          const offlineStu = existingUsers.find(
            (u) => u.rollNumber === rollNumber.trim().toUpperCase() && u.role === UserRole.STUDENT
          );
          if (offlineStu && offlineStu.aaparId === aaparId.trim()) {
            onLogin(offlineStu);
            return;
          }
        } else if (roleTab === 'ADMIN') {
          const offlineAdm = existingUsers.find(
            (u) => u.role === UserRole.ADMIN && u.email?.toLowerCase() === adminEmail.trim().toLowerCase()
          );
          if (offlineAdm && offlineAdm.aaparId === adminPassword.trim()) {
            onLogin(offlineAdm);
            return;
          }
        }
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
        onLogin({ ...res.user, aaparId: personalPassword });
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

    if (personalPassword.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    if (personalPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    if (!googleIdToken) {
      setError('Please click "Verify Gmail with Google" before finishing setup.');
      return;
    }

    setIsLoading(true);
    try {
      const profile =
        stepInfo.accountType === 'FACULTY'
          ? facultyProfile
          : studentProfile;
      const res = await api.setupAccount({
        stepToken: stepInfo.stepToken,
        password: personalPassword,
        firebaseIdToken: googleIdToken,
        profile,
      });
      if (res?.user) {
        onLogin({ ...res.user, aaparId: personalPassword });
      }
    } catch (err: any) {
      setError(err.message || 'Account setup failed.');
    } finally {
      setIsLoading(false);
    }
  };

  // Forgot Password Step 1 -> Send OTP via Google Gmail API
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

  // Forgot Password Step 2 -> Verify OTP & Set New Password
  const handleForgotVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (resetOtp.trim().length !== 6) {
      setError('Enter the 6-digit OTP sent to your Gmail.');
      return;
    }
    if (resetNewPassword.length < 6) {
      setError('New password must be at least 6 characters.');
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

  const inputCls =
    'w-full pl-10 pr-4 py-3 rounded-xl bg-gray-50 border-2 border-gray-100 focus:bg-white focus:border-indigo-500 outline-none transition-colors text-sm';

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-indigo-50 to-blue-100 p-4 font-sans">
      <div className="w-full max-w-md">
        <div className="bg-white p-8 rounded-3xl shadow-2xl mb-6 border border-white/50 relative overflow-hidden">
          <div className="absolute top-0 right-0 w-32 h-32 bg-indigo-50 rounded-full -mr-10 -mt-10 blur-2xl" />
          <div className="absolute bottom-0 left-0 w-32 h-32 bg-blue-50 rounded-full -ml-10 -mb-10 blur-2xl" />

          {/* Header */}
          <div className="text-center mb-6 relative z-10">
            <div className="w-20 h-20 bg-white rounded-2xl flex items-center justify-center mx-auto mb-3 shadow-xl shadow-indigo-100 overflow-hidden">
              <img src="/logo.png" alt="C-web Logo" className="w-full h-full object-cover" />
            </div>
            <h1 className="text-3xl font-black text-gray-900 tracking-tight mb-1 app-logo">
              C-<span className="text-indigo-600">web</span>
            </h1>
            <p className="text-xs text-gray-400 font-bold uppercase tracking-[0.2em]">
              {stage.startsWith('FORGOT')
                ? 'Password Recovery (Gmail API)'
                : roleTab === 'ADMIN'
                  ? 'Admin Gateway'
                  : roleTab === 'FACULTY'
                    ? 'Faculty Auth Gateway'
                    : 'Student Auth Gateway'}
            </p>
          </div>

          {/* Role Switcher on Step 1 */}
          {stage === 'STEP1' && roleTab !== 'ADMIN' && (
            <div className="grid grid-cols-2 gap-2 p-1 bg-gray-100 rounded-2xl mb-5 relative z-10">
              <button
                type="button"
                onClick={() => resetToStep1('STUDENT')}
                className={`py-2.5 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 transition-all ${
                  roleTab === 'STUDENT'
                    ? 'bg-white text-indigo-700 shadow-sm'
                    : 'text-gray-500 hover:text-gray-700'
                }`}
              >
                <GraduationCap size={16} /> Student
              </button>
              <button
                type="button"
                onClick={() => resetToStep1('FACULTY')}
                className={`py-2.5 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 transition-all ${
                  roleTab === 'FACULTY'
                    ? 'bg-white text-indigo-700 shadow-sm'
                    : 'text-gray-500 hover:text-gray-700'
                }`}
              >
                <Briefcase size={16} /> Faculty
              </button>
            </div>
          )}

          {error && (
            <div className="mb-4 p-3.5 bg-red-50 border border-red-100 text-red-600 text-xs font-medium rounded-xl flex items-center gap-2.5 relative z-10">
              <ShieldCheck size={18} className="flex-shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {successMsg && (
            <div className="mb-4 p-3.5 bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-medium rounded-xl flex items-center gap-2.5 relative z-10">
              <CheckCircle2 size={18} className="flex-shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

          {/* ===================== STAGE: STEP 1 ===================== */}
          {stage === 'STEP1' && (
            <div className="space-y-4 relative z-10">
              {roleTab !== 'ADMIN' && (
                <>
                  <button
                    type="button"
                    onClick={handleDirectGoogleSignIn}
                    disabled={isLoading}
                    className="w-full py-3 px-4 rounded-xl border-2 border-gray-200 hover:border-indigo-300 hover:bg-indigo-50/40 bg-white font-bold text-sm text-gray-700 flex items-center justify-center gap-2.5 transition-all shadow-sm"
                  >
                    <svg className="w-5 h-5" viewBox="0 0 24 24">
                      <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z" />
                      <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z" />
                      <path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z" />
                      <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z" />
                    </svg>
                    {googleEmail ? `Google Verified (${googleEmail})` : 'Sign in with Google'}
                  </button>

                  <div className="flex items-center gap-3">
                    <div className="flex-1 h-px bg-gray-200" />
                    <span className="text-[11px] font-bold uppercase text-gray-400">
                      Or verify ID (Page 1 of 2)
                    </span>
                    <div className="flex-1 h-px bg-gray-200" />
                  </div>
                </>
              )}

              <form onSubmit={handleStep1Submit} className="space-y-4">
                {roleTab === 'ADMIN' ? (
                  <>
                    <div>
                      <label className="block text-xs font-bold text-gray-700 uppercase mb-1">
                        Admin Email
                      </label>
                      <div className="relative">
                        <UserIcon className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
                        <input
                          required
                          type="email"
                          value={adminEmail}
                          onChange={(e) => setAdminEmail(e.target.value)}
                          placeholder="admin@college.edu"
                          className={inputCls}
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-gray-700 uppercase mb-1">
                        Admin Password
                      </label>
                      <div className="relative">
                        <Lock className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
                        <input
                          required
                          type="password"
                          value={adminPassword}
                          onChange={(e) => setAdminPassword(e.target.value)}
                          placeholder="Password"
                          className={inputCls}
                        />
                      </div>
                    </div>
                  </>
                ) : roleTab === 'FACULTY' ? (
                  <>
                    <div>
                      <label className="block text-xs font-bold text-gray-700 uppercase mb-1">
                        Faculty Name
                      </label>
                      <div className="relative">
                        <UserIcon className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
                        <input
                          required
                          type="text"
                          value={facultyName}
                          onChange={(e) => setFacultyName(e.target.value)}
                          placeholder="e.g. Dr. Sample Faculty"
                          className={inputCls}
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-gray-700 uppercase mb-1">
                        Faculty ID
                      </label>
                      <div className="relative">
                        <Lock className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
                        <input
                          required
                          type="text"
                          value={facultyId}
                          onChange={(e) => setFacultyId(e.target.value)}
                          placeholder="e.g. FAC001"
                          className={inputCls}
                        />
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      <label className="block text-xs font-bold text-gray-700 uppercase mb-1">
                        Roll Number
                      </label>
                      <div className="relative">
                        <UserIcon className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
                        <input
                          required
                          type="text"
                          value={rollNumber}
                          onChange={(e) => setRollNumber(e.target.value)}
                          placeholder="e.g. 24KN1A6164"
                          className={inputCls}
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-gray-700 uppercase mb-1">
                        AAPAR ID
                      </label>
                      <div className="relative">
                        <Lock className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
                        <input
                          required
                          type="password"
                          value={aaparId}
                          onChange={(e) => setAaparId(e.target.value)}
                          placeholder="12-digit AAPAR ID"
                          className={inputCls}
                        />
                      </div>
                    </div>
                  </>
                )}

                <button
                  type="submit"
                  disabled={isLoading}
                  className={`w-full text-white font-bold py-3.5 rounded-xl shadow-lg transition-all flex items-center justify-center gap-2 ${
                    roleTab === 'ADMIN'
                      ? 'bg-emerald-600 hover:bg-emerald-700 shadow-emerald-200'
                      : 'bg-indigo-600 hover:bg-indigo-700 shadow-indigo-200'
                  }`}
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

              <div className="pt-2 flex items-center justify-between text-xs">
                <button
                  type="button"
                  onClick={openForgotPassword}
                  className="font-bold text-indigo-600 hover:text-indigo-700"
                >
                  Forgot Password?
                </button>
                {roleTab === 'ADMIN' ? (
                  <button
                    type="button"
                    onClick={() => resetToStep1('STUDENT')}
                    className="font-bold text-gray-500 hover:text-gray-700"
                  >
                    Back to Student / Faculty
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => resetToStep1('ADMIN')}
                    className="font-bold text-emerald-600 hover:text-emerald-700 flex items-center gap-1"
                  >
                    <ShieldCheck size={14} /> Admin Sign In
                  </button>
                )}
              </div>
            </div>
          )}

          {/* ===================== STAGE: STEP 2A (PASSWORD LOGIN) ===================== */}
          {stage === 'STEP2_LOGIN' && stepInfo && (
            <form onSubmit={handleStep2LoginSubmit} className="space-y-4 relative z-10">
              <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center gap-3">
                <CheckCircle2 size={20} className="text-emerald-600 flex-shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-extrabold text-emerald-800 uppercase">
                    Page 2 of 2 — Identity Verified
                  </p>
                  <p className="text-xs text-emerald-700 truncate">
                    {stepInfo.suggestedName ? `${stepInfo.suggestedName} (${stepInfo.accountKey})` : stepInfo.accountKey}
                  </p>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-700 uppercase mb-1">
                  Enter Your Password
                </label>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
                  <input
                    required
                    autoFocus
                    type="password"
                    value={personalPassword}
                    onChange={(e) => setPersonalPassword(e.target.value)}
                    placeholder="Personal account password"
                    className={inputCls}
                  />
                </div>
              </div>

              {!stepInfo.hasGoogleLinked && (
                <button
                  type="button"
                  onClick={handleLinkGoogleInSetup}
                  disabled={isLoading}
                  className="w-full py-2.5 px-3 rounded-xl border border-indigo-200 bg-indigo-50/60 text-indigo-700 text-xs font-bold flex items-center justify-center gap-2"
                >
                  {googleEmail
                    ? `✓ Ready to link ${googleEmail}`
                    : 'Optional: Link Google Account (for quick sign-in)'}
                </button>
              )}

              <button
                type="submit"
                disabled={isLoading}
                className="w-full py-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold shadow-lg flex items-center justify-center gap-2"
              >
                {isLoading ? <Loader2 className="animate-spin" size={20} /> : 'Sign In Securely'}
              </button>

              <div className="flex items-center justify-between text-xs pt-1">
                <button
                  type="button"
                  onClick={() => resetToStep1()}
                  className="font-bold text-gray-500 hover:text-gray-700 flex items-center gap-1"
                >
                  <ArrowLeft size={14} /> Back
                </button>
                <button
                  type="button"
                  onClick={openForgotPassword}
                  className="font-bold text-indigo-600 hover:text-indigo-700"
                >
                  Forgot Password?
                </button>
              </div>
            </form>
          )}

          {/* ===================== STAGE: STEP 2B (FIRST-TIME PASSWORD + GOOGLE LINK) ===================== */}
          {stage === 'STEP2_SETUP' && stepInfo && (
            <form onSubmit={handleStep2SetupSubmit} className="space-y-3.5 relative z-10">
              <div className="p-3.5 rounded-2xl bg-indigo-50 border border-indigo-100 flex items-center gap-3">
                <CheckCircle2 size={20} className="text-indigo-600 flex-shrink-0" />
                <div>
                  <p className="text-xs font-extrabold text-indigo-900 uppercase">
                    Page 2 of 2 — Set Password &amp; Link Google
                  </p>
                  <p className="text-xs text-indigo-700">
                    Verified: <strong>{stepInfo.accountKey}</strong>
                  </p>
                </div>
              </div>

              {stepInfo.accountType === 'STUDENT' ? (
                <>
                  <div>
                    <label className="block text-xs font-bold text-gray-700 uppercase mb-1">
                      Full Name *
                    </label>
                    <input
                      required
                      type="text"
                      value={studentProfile.name}
                      onChange={(e) => setStudentProfile({ ...studentProfile, name: e.target.value })}
                      placeholder="Student Full Name"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-gray-50 border border-gray-200 text-sm outline-none focus:border-indigo-500"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-xs font-bold text-gray-700 uppercase mb-1">
                        Branch
                      </label>
                      <select
                        value={studentProfile.branch}
                        onChange={(e) => setStudentProfile({ ...studentProfile, branch: e.target.value })}
                        className="w-full px-3 py-2.5 rounded-xl bg-gray-50 border border-gray-200 text-sm outline-none"
                      >
                        <option value="CSE">CSE</option>
                        <option value="ECE">ECE</option>
                        <option value="EEE">EEE</option>
                        <option value="MECH">MECH</option>
                        <option value="CIVIL">CIVIL</option>
                        <option value="AI&ML">AI &amp; ML</option>
                        <option value="CSD">CSD</option>
                        <option value="CSM">CSM</option>
                        <option value="IT">IT</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-gray-700 uppercase mb-1">
                        Year
                      </label>
                      <select
                        value={studentProfile.year}
                        onChange={(e) => setStudentProfile({ ...studentProfile, year: e.target.value })}
                        className="w-full px-3 py-2.5 rounded-xl bg-gray-50 border border-gray-200 text-sm outline-none"
                      >
                        <option value="1st">1st Year</option>
                        <option value="2nd">2nd Year</option>
                        <option value="3rd">3rd Year</option>
                        <option value="4th">4th Year</option>
                        <option value="Passed Out">Passed Out</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-gray-700 uppercase mb-1">
                      Mobile Number *
                    </label>
                    <input
                      required
                      type="tel"
                      value={studentProfile.mobile}
                      onChange={(e) => setStudentProfile({ ...studentProfile, mobile: e.target.value })}
                      placeholder="10-digit mobile number"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-gray-50 border border-gray-200 text-sm outline-none focus:border-indigo-500"
                    />
                  </div>
                </>
              ) : (
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-xs font-bold text-gray-700 uppercase mb-1">
                      Designation
                    </label>
                    <select
                      value={facultyProfile.designation}
                      onChange={(e) => setFacultyProfile({ ...facultyProfile, designation: e.target.value })}
                      className="w-full px-3 py-2.5 rounded-xl bg-gray-50 border border-gray-200 text-sm outline-none"
                    >
                      {FACULTY_DESIGNATIONS.map((d) => (
                        <option key={d} value={d}>{d}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-gray-700 uppercase mb-1">
                      Department
                    </label>
                    <input
                      type="text"
                      value={facultyProfile.department}
                      onChange={(e) => setFacultyProfile({ ...facultyProfile, department: e.target.value })}
                      className="w-full px-3 py-2.5 rounded-xl bg-gray-50 border border-gray-200 text-sm outline-none"
                    />
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-bold text-gray-700 uppercase mb-1">
                    Create Password *
                  </label>
                  <input
                    required
                    type="password"
                    minLength={6}
                    value={personalPassword}
                    onChange={(e) => setPersonalPassword(e.target.value)}
                    placeholder="Min 6 chars"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-gray-50 border border-gray-200 text-sm outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-gray-700 uppercase mb-1">
                    Confirm Password *
                  </label>
                  <input
                    required
                    type="password"
                    minLength={6}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Repeat password"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-gray-50 border border-gray-200 text-sm outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              <button
                type="button"
                onClick={handleLinkGoogleInSetup}
                disabled={isLoading}
                className={`w-full py-2.5 px-4 rounded-xl border-2 text-xs font-extrabold flex items-center justify-center gap-2 transition-colors ${
                  googleIdToken
                    ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                    : 'border-indigo-200 bg-indigo-50/50 text-indigo-700 hover:bg-indigo-50'
                }`}
              >
                {googleIdToken ? (
                  <>
                    <CheckCircle2 size={16} /> Gmail Verified: {googleEmail}
                  </>
                ) : (
                  'Step 2: Verify Gmail with Google *'
                )}
              </button>

              <button
                type="submit"
                disabled={isLoading}
                className="w-full py-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold shadow-lg flex items-center justify-center gap-2"
              >
                {isLoading ? <Loader2 className="animate-spin" size={20} /> : 'Complete Setup & Sign In'}
              </button>

              <button
                type="button"
                onClick={() => resetToStep1()}
                className="text-xs font-bold text-gray-500 hover:text-gray-700 flex items-center gap-1"
              >
                <ArrowLeft size={14} /> Back to Page 1
              </button>
            </form>
          )}

          {/* ===================== STAGE: FORGOT PASSWORD REQUEST ===================== */}
          {stage === 'FORGOT_REQUEST' && (
            <form onSubmit={handleForgotRequest} className="space-y-4 relative z-10">
              <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-800">
                Enter your account ID or verified Gmail. We will send a reset OTP via the{' '}
                <strong>Google Gmail API</strong>.
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-700 uppercase mb-1">
                  Account Type
                </label>
                <select
                  value={resetRole}
                  onChange={(e) => setResetRole(e.target.value as any)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-gray-50 border-2 border-gray-100 text-sm outline-none"
                >
                  <option value="STUDENT">Student</option>
                  <option value="FACULTY">Faculty</option>
                  <option value="ADMIN">Admin</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-700 uppercase mb-1">
                  {resetRole === 'ADMIN'
                    ? 'Admin Email'
                    : resetRole === 'FACULTY'
                      ? 'Faculty ID or Verified Gmail'
                      : 'Roll Number or Verified Gmail'}
                </label>
                <div className="relative">
                  <UserIcon className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
                  <input
                    required
                    type="text"
                    value={resetIdentifier}
                    onChange={(e) => setResetIdentifier(e.target.value)}
                    placeholder={
                      resetRole === 'ADMIN'
                        ? 'admin@college.edu'
                        : resetRole === 'FACULTY'
                          ? 'FAC001 or faculty@gmail.com'
                          : '24KN1A6164 or you@gmail.com'
                    }
                    className={inputCls}
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={isLoading}
                className="w-full py-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold shadow-lg flex items-center justify-center gap-2"
              >
                {isLoading ? <Loader2 className="animate-spin" size={20} /> : 'Send Reset OTP'}
              </button>

              <button
                type="button"
                onClick={() => resetToStep1()}
                className="text-xs font-bold text-gray-500 hover:text-gray-700 flex items-center gap-1"
              >
                <ArrowLeft size={14} /> Back to Login
              </button>
            </form>
          )}

          {/* ===================== STAGE: FORGOT PASSWORD VERIFY ===================== */}
          {stage === 'FORGOT_VERIFY' && (
            <form onSubmit={handleForgotVerify} className="space-y-4 relative z-10">
              <div className="p-3.5 rounded-2xl bg-indigo-50 border border-indigo-100 text-center">
                <p className="text-xs font-bold text-indigo-900 uppercase">Reset OTP Sent</p>
                <p className="text-xs text-indigo-700 mt-0.5">
                  Check <strong className="font-mono">{resetMaskedEmail}</strong>
                </p>
                {devOtpHint && (
                  <p className="text-[11px] font-mono text-amber-700 mt-1">
                    Dev OTP: {devOtpHint}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-700 uppercase mb-1">
                  6-Digit Gmail OTP
                </label>
                <div className="relative">
                  <KeyRound className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
                  <input
                    required
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={resetOtp}
                    onChange={(e) => setResetOtp(e.target.value.replace(/\D/g, ''))}
                    placeholder="123456"
                    className="w-full pl-10 pr-4 py-3 rounded-xl bg-gray-50 border-2 border-gray-100 focus:bg-white focus:border-indigo-500 outline-none tracking-[0.4em] font-mono text-lg text-center"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-700 uppercase mb-1">
                  New Password
                </label>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
                  <input
                    required
                    type="password"
                    minLength={6}
                    value={resetNewPassword}
                    onChange={(e) => setResetNewPassword(e.target.value)}
                    placeholder="Min 6 characters"
                    className={inputCls}
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-700 uppercase mb-1">
                  Confirm New Password
                </label>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
                  <input
                    required
                    type="password"
                    minLength={6}
                    value={resetConfirmPassword}
                    onChange={(e) => setResetConfirmPassword(e.target.value)}
                    placeholder="Repeat new password"
                    className={inputCls}
                  />
                </div>
              </div>

              <div className="flex items-center justify-between text-xs">
                <button
                  type="button"
                  onClick={() => setStage('FORGOT_REQUEST')}
                  className="font-bold text-gray-500 hover:text-gray-700 flex items-center gap-1"
                >
                  <ArrowLeft size={14} /> Back
                </button>
                <button
                  type="button"
                  disabled={resetCooldown > 0 || isLoading}
                  onClick={handleResendResetOtp}
                  className="font-bold text-indigo-600 disabled:text-gray-400"
                >
                  {resetCooldown > 0 ? `Resend in ${resetCooldown}s` : 'Resend OTP'}
                </button>
              </div>

              <button
                type="submit"
                disabled={isLoading}
                className="w-full py-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold shadow-lg flex items-center justify-center gap-2"
              >
                {isLoading ? <Loader2 className="animate-spin" size={20} /> : 'Reset Password'}
              </button>
            </form>
          )}
        </div>

        <div className="mt-6 text-center text-xs text-gray-400 font-medium relative z-10">
          <p>Secured with Firebase Google Sign-In, Password Layer &amp; Gmail API Recovery</p>
        </div>
      </div>
    </div>
  );
};

export default Auth;
