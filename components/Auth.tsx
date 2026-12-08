import React, { useState } from 'react';
import { User, UserRole } from '../types';
import { api } from '../services/api';
import { ShieldCheck, Loader2, UserCircle, GraduationCap, ChevronRight, Lock, User as UserIcon } from 'lucide-react';
import { VALID_FACULTY_EMAILS } from '../constants';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';

interface AuthProps {
    onLogin: (user: User) => void;
    existingUsers: User[]; // Passed to check if student already exists
}

interface ValidAccount {
    rollNumber?: string;
    aaparId?: string;
    email?: string;
    password?: string;
}

const Auth: React.FC<AuthProps> = ({ onLogin, existingUsers }) => {
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState('');
    const [mode, setMode] = useState<'LOGIN' | 'REGISTER' | 'ADMIN'>('LOGIN');

    // Login Form Data
    const [rollNumber, setRollNumber] = useState('');
    const [password, setPassword] = useState(''); // aaparId

    // Admin Form Data
    const [adminEmail, setAdminEmail] = useState('');
    const [adminPassword, setAdminPassword] = useState('');

    // Registration Form additional data
    const [regForm, setRegForm] = useState({
        name: '',
        email: '',
        branch: 'AI&ML', // Added branch with AI&ML default
        year: '1st',
        mobile: ''
    });

    // Mobile Native Back Button Handling
    React.useEffect(() => {
        let listenerPromise: any = null;
        
        if (Capacitor.isNativePlatform() && mode !== 'LOGIN') {
            listenerPromise = CapApp.addListener('backButton', () => {
                setMode('LOGIN');
                setError('');
            });
        }

        return () => {
            if (listenerPromise) {
                listenerPromise.then((listener: any) => listener.remove());
            }
        };
    }, [mode]);

    const handleAuthSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError('');
        setIsLoading(true);

        try {
            if (mode === 'ADMIN') {
                const normalizedEmail = adminEmail.trim().toLowerCase();
                const normalizedPwdAdmin = adminPassword.trim();
                
                if (!normalizedEmail || !normalizedPwdAdmin) {
                    setError("Admin Email and Password are required.");
                    setIsLoading(false);
                    return;
                }

                try {
                    const res = await api.loginSecure('ADMIN', { email: normalizedEmail, password: normalizedPwdAdmin });
                    if (res && res.user) {
                        onLogin({ ...res.user, aaparId: normalizedPwdAdmin });
                    }
                } catch (err: any) {
                    // Offline fallback
                    const existingAdmin = existingUsers.find(u => u.role === 'faculty' && u.email?.toLowerCase() === normalizedEmail);
                    if (existingAdmin && existingAdmin.aaparId === normalizedPwdAdmin) {
                        onLogin(existingAdmin);
                        return;
                    }
                    throw err; // Rethrow if no valid offline user
                }
                return;
            }

            const normalizedRoll = rollNumber.trim().toUpperCase();
            const normalizedPwd = password.trim();

            if (!normalizedRoll || !normalizedPwd) {
                setError("Roll Number and AAPAR ID are required.");
                setIsLoading(false);
                return;
            }

            if (mode === 'LOGIN') {
                try {
                    const res = await api.loginSecure('LOGIN', { rollNumber: normalizedRoll, password: normalizedPwd });
                    if (res && res.user) {
                        // Update user password cache
                        onLogin({ ...res.user, aaparId: normalizedPwd });
                    }
                } catch (err: any) {
                    // Offline fallback
                    const existingStudent = existingUsers.find(u => u.rollNumber === normalizedRoll && u.role === 'student');
                    if (existingStudent && existingStudent.aaparId === normalizedPwd) {
                        onLogin(existingStudent);
                        return;
                    }
                    throw err; // Rethrow if no valid offline user
                }
            } else {
                // REGISTER MODE
                if (!regForm.name || !regForm.mobile) {
                    setError('Please fill in your Name and Mobile Number to register.');
                    setIsLoading(false);
                    return;
                }

                // Call loginSecure to check validity, it will return valid user info
                // We don't send regForm data to backend login because the backend expects valid_students data.
                // We'll let the backend login happen, then update local state with regForm data.
                const res = await api.loginSecure('REGISTER', { rollNumber: normalizedRoll, password: normalizedPwd });
                if (res && res.user) {
                    const newStudent: User = {
                        ...res.user,
                        name: regForm.name || res.user.name,
                        email: regForm.email || res.user.email,
                        branch: regForm.branch || res.user.branch,
                        year: regForm.year || res.user.year,
                        mobile: regForm.mobile || res.user.mobile,
                        aaparId: normalizedPwd
                    };
                    onLogin(newStudent);
                }
            }
        } catch (err: any) {
            setError(err.message || 'Authentication failed. Please try again.');
        } finally {
            setIsLoading(false);
        }
    };

    // handleDemoLogin removed as per pure explicit login approach

    return (
        <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-indigo-50 to-blue-100 p-4 font-sans">
            <div className="w-full max-w-md">

                <div className="bg-white p-8 rounded-3xl shadow-2xl mb-6 border border-white/50 relative overflow-hidden">
                    {/* Decoration bg elements */}
                    <div className="absolute top-0 right-0 w-32 h-32 bg-indigo-50 rounded-full -mr-10 -mt-10 blur-2xl"></div>
                    <div className="absolute bottom-0 left-0 w-32 h-32 bg-blue-50 rounded-full -ml-10 -mb-10 blur-2xl"></div>

                    <div className="text-center mb-8 relative z-10">
                          <div className="w-24 h-24 bg-white rounded-2xl flex items-center justify-center mx-auto mb-4 shadow-xl shadow-indigo-100 transform hover:scale-105 transition-transform duration-300 overflow-hidden">
                              <img src="/logo.png" alt="Students ERA Logo" className="w-full h-full object-cover" />
                          </div>
                        <h1 className="text-3xl font-black text-gray-900 tracking-tight mb-1 app-logo">
                            Students<span className="text-indigo-600">_ERA</span>
                        </h1>
                        <p className="text-xs text-gray-400 font-bold uppercase tracking-[0.2em]">{mode === 'ADMIN' ? 'Faculty Admin Gateway' : 'Student Auth Gateway'}</p>
                    </div>

                    {error && (
                        <div className="mb-6 p-4 bg-red-50 border border-red-100 text-red-600 text-xs font-medium rounded-xl flex items-center gap-3 relative z-10 animate-in slide-in-from-top-2">
                            <ShieldCheck size={20} className="flex-shrink-0" />
                            <span>{error}</span>
                        </div>
                    )}

                    <form onSubmit={handleAuthSubmit} className="space-y-4 relative z-10">
                        {mode === 'ADMIN' ? (
                            <div className="space-y-4 animate-in fade-in zoom-in-95 duration-200">
                                <div>
                                    <label className="block text-xs font-bold text-gray-700 uppercase mb-1">Admin Email</label>
                                    <div className="relative">
                                        <UserIcon className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
                                        <input
                                            required
                                            type="email"
                                            value={adminEmail}
                                            onChange={e => setAdminEmail(e.target.value)}
                                            placeholder="admin@college.edu"
                                            className="w-full pl-10 pr-4 py-3 rounded-xl bg-gray-50 border-2 border-gray-100 focus:bg-white focus:border-indigo-500 outline-none transition-colors"
                                        />
                                    </div>
                                </div>
                                <div>
                                    <label className="block text-xs font-bold text-gray-700 uppercase mb-1">Admin Password</label>
                                    <div className="relative">
                                        <Lock className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
                                        <input
                                            required
                                            type="password"
                                            value={adminPassword}
                                            onChange={e => setAdminPassword(e.target.value)}
                                            placeholder="Password"
                                            className="w-full pl-10 pr-4 py-3 rounded-xl bg-gray-50 border-2 border-gray-100 focus:bg-white focus:border-indigo-500 outline-none transition-colors"
                                        />
                                    </div>
                                </div>
                            </div>
                        ) : (
                            <div className="space-y-4 animate-in fade-in zoom-in-95 duration-200">
                                <div>
                                    <label className="block text-xs font-bold text-gray-700 uppercase mb-1">Roll Number</label>
                                    <div className="relative">
                                        <UserIcon className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
                                        <input
                                            required
                                            type="text"
                                            value={rollNumber}
                                            onChange={e => setRollNumber(e.target.value)}
                                            placeholder="e.g. 21CSE001"
                                            className="w-full pl-10 pr-4 py-3 rounded-xl bg-gray-50 border-2 border-gray-100 focus:bg-white focus:border-indigo-500 outline-none transition-colors"
                                        />
                                    </div>
                                </div>

                                <div>
                                    <label className="block text-xs font-bold text-gray-700 uppercase mb-1">Password / AAPAR ID</label>
                                    <div className="relative">
                                        <Lock className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={18} />
                                        <input
                                            required
                                            type="password"
                                            value={password}
                                            onChange={e => setPassword(e.target.value)}
                                            placeholder="AAPAR ID"
                                            className="w-full pl-10 pr-4 py-3 rounded-xl bg-gray-50 border-2 border-gray-100 focus:bg-white focus:border-indigo-500 outline-none transition-colors"
                                        />
                                    </div>
                                </div>
                            </div>
                        )}

                        {/* Extra Register Fields */}
                        {mode === 'REGISTER' && (
                            <div className="space-y-4 pt-4 border-t border-gray-100 animate-in fade-in slide-in-from-top-4 duration-300">
                                <div>
                                    <label className="block text-xs font-bold text-gray-700 uppercase mb-1">Full Name</label>
                                    <input required type="text" value={regForm.name} onChange={e => setRegForm({ ...regForm, name: e.target.value })} placeholder="Student Name" className="w-full px-4 py-3 rounded-xl bg-gray-50 border-2 border-gray-100 focus:bg-white focus:border-indigo-500 outline-none transition-colors" />
                                </div>
                                <div className="grid grid-cols-2 gap-4">
                                    <div>
                                        <label className="block text-xs font-bold text-gray-700 uppercase mb-1">Branch</label>
                                        <select value={regForm.branch} onChange={e => setRegForm({ ...regForm, branch: e.target.value })} className="w-full px-4 py-3 rounded-xl bg-gray-50 border-2 border-gray-100 focus:bg-white focus:border-indigo-500 outline-none">
                                            <option value="CSE">CSE</option>
                                            <option value="ECE">ECE</option>
                                            <option value="EEE">EEE</option>
                                            <option value="MECH">MECH</option>
                                            <option value="CIVIL">CIVIL</option>
                                            <option value="AI&ML">AI & ML</option>
                                            <option value="CSD">CSD</option>
                                            <option value="CSM">CSM</option>
                                            <option value="IT">IT</option>
                                        </select>
                                    </div>
                                    <div>
                                        <label className="block text-xs font-bold text-gray-700 uppercase mb-1">Year</label>
                                        <select value={regForm.year} onChange={e => setRegForm({ ...regForm, year: e.target.value })} className="w-full px-4 py-3 rounded-xl bg-gray-50 border-2 border-gray-100 focus:bg-white focus:border-indigo-500 outline-none">
                                            <option value="1st">1st Year</option>
                                            <option value="2nd">2nd Year</option>
                                            <option value="3rd">3rd Year</option>
                                            <option value="4th">4th Year</option>
                                            <option value="Passed Out">Passed Out</option>
                                        </select>
                                    </div>
                                </div>
                                <div>
                                    <label className="block text-xs font-bold text-gray-700 uppercase mb-1">Mobile Number</label>
                                    <input required type="tel" value={regForm.mobile} onChange={e => setRegForm({ ...regForm, mobile: e.target.value })} placeholder="10-digit number" className="w-full px-4 py-3 rounded-xl bg-gray-50 border-2 border-gray-100 focus:bg-white focus:border-indigo-500 outline-none transition-colors" />
                                </div>
                                <div>
                                    <label className="block text-xs font-bold text-gray-700 uppercase mb-1">Email <span className="text-gray-400 font-normal lowercase">(Optional)</span></label>
                                    <input type="email" value={regForm.email} onChange={e => setRegForm({ ...regForm, email: e.target.value })} placeholder="student@college.edu" className="w-full px-4 py-3 rounded-xl bg-gray-50 border-2 border-gray-100 focus:bg-white focus:border-indigo-500 outline-none transition-colors" />
                                </div>
                            </div>
                        )}

                        <button
                            type="submit"
                            disabled={isLoading}
                            className={`w-full text-white font-bold py-4 rounded-xl shadow-lg transition-all focus:scale-95 flex items-center justify-center gap-2 mt-2 ${mode === 'ADMIN' ? 'bg-emerald-600 hover:bg-emerald-700 disabled:bg-emerald-300 shadow-emerald-200' : 'bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-300 shadow-indigo-200'}`}
                        >
                            {isLoading ? <Loader2 className="animate-spin text-white" size={24} /> : (
                                mode === 'ADMIN' ? 'Admin Login Securely' : mode === 'LOGIN' ? 'Login Securely' : 'Create & Register Profile'
                            )}
                        </button>
                    </form>

                    <div className="mt-8 relative z-10 space-y-3">
                        {mode !== 'ADMIN' ? (
                            <button
                                onClick={() => {
                                    setMode(mode === 'LOGIN' ? 'REGISTER' : 'LOGIN');
                                    setError('');
                                }}
                                className="block w-full text-xs font-bold text-gray-500 hover:text-indigo-600 transition-colors"
                            >
                                {mode === 'LOGIN' ? "Don't have an account? Create one." : "Already have an account? Login here."}
                            </button>
                        ) : (
                            <button
                                onClick={() => {
                                    setMode('LOGIN');
                                    setError('');
                                }}
                                className="block w-full text-xs font-bold text-gray-500 hover:text-indigo-600 transition-colors"
                            >
                                Switch to Student Login
                            </button>
                        )}

                        <div className="pt-3 border-t border-gray-100 text-center">
                           {mode !== 'ADMIN' && (
                               <button
                                   onClick={() => {
                                       setMode('ADMIN');
                                       setError('');
                                   }}
                                   className="text-[11px] font-bold text-emerald-600 hover:text-emerald-700 uppercase tracking-widest flex items-center justify-center gap-2 w-full mx-auto p-2 rounded hover:bg-emerald-50 transition-colors"
                               >
                                   <ShieldCheck size={14} /> Faculty & Admin Sign In
                               </button>
                           )}
                        </div>
                    </div>
                </div>

                <div className="mt-6 text-center text-xs text-gray-400 font-medium relative z-10">
                    <p>Secured via AAPAR Hardware Authentication Database</p>
                </div>
            </div>
        </div>
    );
};

export default Auth;