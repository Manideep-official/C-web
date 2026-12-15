import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { User, Certificate, Attachment } from '../types';
import { Upload, Award, LogOut, Search, Filter, Plus, X, Video, Settings, Calendar, Save, Edit2, Trash2, ChevronLeft, ChevronRight, Download, Loader2, CheckCircle2, AlertTriangle, WifiOff, Link as LinkIcon, Server, Users, Share2, Globe, FileSpreadsheet, RefreshCw, Trophy, Star, Zap } from 'lucide-react';
import { format, isSameMonth, compareDesc } from 'date-fns';
import { api, setApiUrl, getApiUrl } from '../services/api'; 
import { saveFileLocal, isRemoteUrl } from '../services/persistence';
import { ACTIVITY_CATEGORIES } from '../constants';
import { CachedMedia } from './CachedMedia';
import * as XLSX from 'xlsx';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';

interface StudentDashboardProps {
  user: User; // The logged-in student
  allUsers: User[]; // List of all users for search
  certificates: Certificate[]; // All certificates
  onUpload: (cert: Certificate) => void;
  onEdit: (cert: Certificate) => void;
  onDelete: (certId: string) => void;
  onUpdateProfile: (data: Partial<User>) => void;
  onLogout: () => void;
  onForceSync?: (studentId?: string) => Promise<void>;
  isSyncing?: boolean;
}

// Extended Attachment type for upload tracking
interface UploadingAttachment extends Attachment {
  progress: number;
  status: 'uploading' | 'done' | 'error';
  errorMsg?: string;
}

// Inline Carousel Component
interface MediaCarouselProps {
  attachments: Attachment[];
  onOpen: (index: number) => void;
  aspectRatio?: 'video' | 'square';
}

const MediaCarousel: React.FC<MediaCarouselProps> = ({ attachments, onOpen, aspectRatio = 'video' }) => {
  const [index, setIndex] = useState(0);

  const handleNext = (e: React.MouseEvent) => {
    e.stopPropagation();
    setIndex(prev => (prev + 1) % attachments.length);
  }

  const handlePrev = (e: React.MouseEvent) => {
    e.stopPropagation();
    setIndex(prev => (prev - 1 + attachments.length) % attachments.length);
  }

  const current = attachments[index];

  return (
    <div 
      className={`relative w-full ${aspectRatio === 'square' ? 'aspect-square' : 'aspect-video'} bg-gray-100 rounded-lg overflow-hidden cursor-pointer group/media border border-gray-100 shadow-sm`}
      onClick={(e) => { e.stopPropagation(); onOpen(index); }}
    >
      {current.type === 'video' ? (
        <>
            <CachedMedia attachment={current} className="w-full h-full object-cover" />
            <div className="absolute inset-0 flex items-center justify-center bg-black/20 group-hover/media:bg-black/30 transition-colors">
                 <Video className="text-white drop-shadow-md" size={32} />
            </div>
        </>
      ) : (
         <CachedMedia attachment={current} className="w-full h-full object-cover transition-transform duration-500 group-hover/media:scale-105" />
      )}

      {attachments.length > 1 && (
        <>
          <button onClick={handlePrev} className="absolute left-2 top-1/2 -translate-y-1/2 p-1.5 rounded-full bg-black/30 text-white hover:bg-black/50 backdrop-blur-sm opacity-0 group-hover/media:opacity-100 transition-opacity z-10">
            <ChevronLeft size={16} />
          </button>
          <button onClick={handleNext} className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-full bg-black/30 text-white hover:bg-black/50 backdrop-blur-sm opacity-0 group-hover/media:opacity-100 transition-opacity z-10">
            <ChevronRight size={16} />
          </button>
          <div className="absolute bottom-2 right-2 bg-black/60 backdrop-blur-md text-white text-[10px] font-bold px-2 py-0.5 rounded-full shadow-sm z-10">
            {index + 1} / {attachments.length}
          </div>
        </>
      )}
    </div>
  );
}

export const StudentDashboard: React.FC<StudentDashboardProps> = ({ user, allUsers, certificates, onUpload, onEdit, onDelete, onUpdateProfile, onLogout, onForceSync, isSyncing }) => {
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [filterType, setFilterType] = useState<string>('ALL');
  const [localSearch, setLocalSearch] = useState('');
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  
  // Selection State
  const [selectedCertId, setSelectedCertId] = useState<string | null>(null);
  
  // Deletion Confirmation State
  const [certToDelete, setCertToDelete] = useState<Certificate | null>(null);

  // Media Viewer State
  const [viewingCert, setViewingCert] = useState<Certificate | null>(null);
  const [activeSlideIndex, setActiveSlideIndex] = useState(0);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchedUser, setSearchedUser] = useState<User | null>(null);
  const [isSyncingStudent, setIsSyncingStudent] = useState(false);

  // Profile Form State
  const [profileForm, setProfileForm] = useState({
    name: user.name,
    email: user.email || '',
    bio: user.bio || '',
    mobile: user.mobile || '',
    year: user.year || '1st',
    branch: user.branch || 'AI&ML',
  });

  // Certificate Form State
  const [isEditing, setIsEditing] = useState(false);
  const [currentCertId, setCurrentCertId] = useState<string | null>(null);
  
  // Enhanced Form Data
  const [formData, setFormData] = useState({
    category: 'Co-curricular Activities',
    type: '',
    title: '',
    organizer: '',
    fromDate: '',
    toDate: '',
    description: '',
    achievementLevel: '', // Rank, Score, etc.
    referenceLink: '',
    academicYear: user.year || '1st',
  });
  
  // Use UploadingAttachment to track progress
  const [attachments, setAttachments] = useState<UploadingAttachment[]>([]);

  // Server URL State for Settings
  const [tempServerUrl, setTempServerUrl] = useState(getApiUrl());

  // Online status listener
  useEffect(() => {
    const handleStatusChange = () => {
      setIsOnline(navigator.onLine);
    };

    window.addEventListener('online', handleStatusChange);
    window.addEventListener('offline', handleStatusChange);
    return () => {
      window.removeEventListener('online', handleStatusChange);
      window.removeEventListener('offline', handleStatusChange);
    };
  }, []);


  // State Refs for Back Button
  const stateRef = useRef({
    viewingCert,
    certToDelete,
    isModalOpen,
    isSettingsOpen,
    selectedCertId,
    searchedUser
  });

  useEffect(() => {
    stateRef.current = {
      viewingCert, certToDelete, isModalOpen, isSettingsOpen, selectedCertId, searchedUser
    };
  }, [viewingCert, certToDelete, isModalOpen, isSettingsOpen, selectedCertId, searchedUser]);

  // Mobile Native Back Button Handling
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    const listenerPromise = CapApp.addListener('backButton', () => {
      const s = stateRef.current;
      if (s.viewingCert) setViewingCert(null);
      else if (s.certToDelete) setCertToDelete(null);
      else if (s.isModalOpen) setIsModalOpen(false);
      else if (s.isSettingsOpen) setIsSettingsOpen(false);
      else if (s.selectedCertId) setSelectedCertId(null);
      else if (s.searchedUser) setSearchedUser(null);
      else {
        CapApp.exitApp();
      }
    });

    return () => {
      if (listenerPromise) {
        listenerPromise.then((listener: any) => listener.remove());
      }
    };
  }, []);

  // --- DERIVED DATA ---
  
  const myCertificates = useMemo(() => certificates.filter(c => c.studentId === user.id && !c.isDeleted).sort((a,b) => compareDesc(new Date(a.fromDate), new Date(b.fromDate))), [certificates, user.id]);
  const currentMonthCerts = useMemo(() => myCertificates.filter(c => isSameMonth(new Date(c.uploadDate), new Date())).length, [myCertificates]);
  const currentLevel = Math.max(1, Math.floor(currentMonthCerts / 2) + 1);
  
  const filteredMyCertificates = useMemo(() => {
    return myCertificates.filter(c => {
        const matchesType = filterType === 'ALL' || c.category === filterType || c.type === filterType;
        return matchesType;
    });
  }, [myCertificates, filterType]);

  const globalAnalyticsData = useMemo(() => {
    // Only count certificates from active students in the same year
    const studentIds = new Set(allUsers.filter(u => 
        u.role?.toLowerCase() === 'student' && 
        u.rollNumber !== 'ADMIN' &&
        (!user.year || u.year === user.year)
    ).map(s => s.id));
    
    const allFilteredCerts = certificates.filter(c => {
        if (c.isDeleted) return false;
        if (!studentIds.has(c.studentId)) return false; // Ignore ghost or admin certs
        const matchesType = filterType === 'ALL' || c.category === filterType || c.type === filterType;
        return matchesType;
    });

    const totalAchievements = allFilteredCerts.length;
    const totalWins = allFilteredCerts.filter(c => c.achievementLevel && c.achievementLevel.trim() !== '').length;
    
    const typeCounts: Record<string, number> = {};
    allFilteredCerts.forEach(c => {
      typeCounts[c.type] = (typeCounts[c.type] || 0) + 1;
    });
    
    const topActivities = Object.entries(typeCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([type, count]) => ({ type, count }));
      
    return { totalAchievements, totalWins, topActivities };
  }, [certificates, filterType]);

  const myAnalyticsData = useMemo(() => {
    const totalAchievements = filteredMyCertificates.length;
    const totalWins = filteredMyCertificates.filter(c => c.achievementLevel && c.achievementLevel.trim() !== '').length;
    return { totalAchievements, totalWins };
  }, [filteredMyCertificates]);

  const selectedCert = useMemo(() => myCertificates.find(c => c.id === selectedCertId), [myCertificates, selectedCertId]);

  const searchedUserCertificates = useMemo(() => {
    if (!searchedUser) return [];
    return certificates
      .filter(c => c.studentId === searchedUser.id && !c.isDeleted)
      .sort((a,b) => compareDesc(new Date(a.fromDate), new Date(b.fromDate)));
  }, [certificates, searchedUser]);

  // Only show attachments that have real remote URLs for searched students
  // (idb:// and blob: URLs only exist on the original uploader's device)
  const getRemoteAttachments = (cert: import('../types').Certificate) =>
    (cert.attachments || []).filter(a => a.url.startsWith('http'));


  // --- HANDLERS ---

  const getDynamicLabels = (type: string) => {
    const t = type.toLowerCase();
    let achievementLabel = "Achievement / Rank";
    let linkLabel = "Reference Link / URL";
    let organizerLabel = "Organizer / Platform";

    if (t.includes('paper') || t.includes('journal')) {
        achievementLabel = "Impact Factor / Citation Count (Optional)";
        linkLabel = "Paper URL / DOI";
        organizerLabel = "Journal / Conference Name";
    } else if (t.includes('hackathon') || t.includes('competition') || t.includes('sports') || t.includes('dance')) {
        achievementLabel = "Rank / Position (e.g. 1st Place, Runner up)";
        organizerLabel = "Event Organizer";
    } else if (t.includes('nptel') || t.includes('course') || t.includes('certification')) {
        achievementLabel = "Score / Grade (e.g. 90%, Elite)";
        organizerLabel = "Platform (e.g. Coursera, NPTEL)";
    } else if (t.includes('internship')) {
        achievementLabel = "Role / Designation";
        organizerLabel = "Company Name";
    }

    return { achievementLabel, linkLabel, organizerLabel };
  };

  const handleShare = (cert: Certificate) => {
    const url = `${getApiUrl()}/verify/${cert.id}`;
    navigator.clipboard.writeText(url);
    alert(`Public verification link copied to clipboard!\n\n${url}`);
  };

  const handleExportMyData = () => {
    if (myCertificates.length === 0) {
      alert('No certificates to export.');
      return;
    }

    const sortedCerts = [...myCertificates].sort((a, b) => new Date(a.fromDate).getTime() - new Date(b.fromDate).getTime());

    const rows = sortedCerts.map((cert, idx) => {
      const fromDate = new Date(cert.fromDate);
      const monthYear = format(fromDate, 'MMMM yyyy');
      const verifyLink = `${getApiUrl()}/verify/${cert.id}`;

      return {
        'S.No': idx + 1,
        'Title': cert.title,
        'Category': cert.category || '',
        'Activity Type': cert.type || '',
        'Organizer / Platform': cert.organizer || '',
        'Achievement / Rank': cert.achievementLevel || '',
        'From Date': cert.fromDate ? format(new Date(cert.fromDate), 'dd-MM-yyyy') : '',
        'To Date': cert.toDate ? format(new Date(cert.toDate), 'dd-MM-yyyy') : '',
        'No. of Days': (cert.fromDate && cert.toDate) ? Math.max(1, Math.ceil((new Date(cert.toDate).getTime() - new Date(cert.fromDate).getTime()) / (1000 * 60 * 60 * 24)) + 1) : '',
        'Month-Year': monthYear,
        'Description': cert.description || '',
        'Reference Link': cert.referenceLink || '',
        'Verified': cert.verified ? 'Yes' : 'No',
        'Upload Date': cert.uploadDate ? format(new Date(cert.uploadDate), 'dd-MM-yyyy HH:mm') : '',
        'No. of Attachments': (cert.attachments || []).length,
        'View All Media (Link)': verifyLink,
      };
    });

    const ws = XLSX.utils.json_to_sheet(rows);

    // Auto-size columns
    const colKeys = Object.keys(rows[0]);
    ws['!cols'] = colKeys.map(key => {
      let maxLen = key.length;
      rows.forEach(row => {
        const val = String((row as any)[key] || '');
        if (val.length > maxLen) maxLen = val.length;
      });
      return { wch: Math.min(maxLen + 2, 60) };
    });

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'My Certificates');

    // Monthly summary sheet
    const monthMap = new Map<string, number>();
    rows.forEach(row => {
      const my = row['Month-Year'];
      if (my) monthMap.set(my, (monthMap.get(my) || 0) + 1);
    });
    const summaryRows = Array.from(monthMap.entries())
      .sort((a, b) => new Date(a[0]).getTime() - new Date(b[0]).getTime())
      .map(([month, count]) => ({ 'Month-Year': month, 'Total Certificates': count }));
    summaryRows.push({ 'Month-Year': 'GRAND TOTAL', 'Total Certificates': rows.length });
    const summaryWs = XLSX.utils.json_to_sheet(summaryRows);
    summaryWs['!cols'] = [{ wch: 22 }, { wch: 22 }];
    XLSX.utils.book_append_sheet(wb, summaryWs, 'Monthly Summary');

    const safeName = user.rollNumber.replace(/[^a-zA-Z0-9]/g, '_');
    XLSX.writeFile(wb, `${safeName}_${user.name.replace(/\s+/g, '_')}_Certificates.xlsx`);
  };

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) {
      setSearchedUser(null);
      return;
    }
    const found = allUsers.find(u => u.rollNumber.toLowerCase() === searchQuery.toLowerCase() && u.role === 'STUDENT');
    if (found) {
      setSearchedUser(found);
      setSelectedCertId(null);
    } else {
      alert('Student not found with this Roll Number');
      setSearchedUser(null);
    }
  };

  const clearSearch = () => {
    setSearchQuery('');
    setSearchedUser(null);
  };

  const handleSyncSearchedStudent = async () => {
    if (!searchedUser || !onForceSync || isSyncingStudent) return;
    setIsSyncingStudent(true);
    try {
      await onForceSync(searchedUser.id);
    } finally {
      setIsSyncingStudent(false);
    }
  };

  const handleCloseDetail = () => {
      setSelectedCertId(null);
      setSearchedUser(null);
  };

  const handleSaveSettings = (e: React.FormEvent) => {
    e.preventDefault();
    // 1. Update Profile
    onUpdateProfile(profileForm);

    // 2. Check Server URL
    if (tempServerUrl !== getApiUrl()) {
        const confirmChange = window.confirm("Changing the server URL will reload the application. Continue?");
        if (confirmChange) {
            setApiUrl(tempServerUrl); // This reloads the page
            return;
        }
    }
    setIsSettingsOpen(false);
  };

  const openAddModal = () => {
    const defaultCat = 'Co-curricular Activities';
    setFormData({ 
        category: defaultCat, 
        type: '', 
        title: '', 
        organizer: '', 
        fromDate: '', 
        toDate: '', 
        description: '',
        achievementLevel: '',
        referenceLink: '',
        academicYear: user.year || '1st'
    });
    setAttachments([]);
    setIsEditing(false);
    setCurrentCertId(null);
    setIsModalOpen(true);
  };

  const openEditModal = (cert: Certificate) => {
    setFormData({
      category: cert.category || 'Co-curricular Activities',
      type: cert.type,
      title: cert.title,
      organizer: cert.organizer,
      fromDate: cert.fromDate,
      toDate: cert.toDate,
      description: cert.description,
      achievementLevel: cert.achievementLevel || '',
      referenceLink: cert.referenceLink || '',
      academicYear: cert.academicYear || user.year || '1st'
    });
    const existingAttachments: UploadingAttachment[] = cert.attachments.map(a => ({
      ...a,
      progress: 100,
      status: 'done'
    }));
    setAttachments(existingAttachments);
    setIsEditing(true);
    setCurrentCertId(cert.id);
    setIsModalOpen(true);
  };

  const confirmDelete = (cert: Certificate) => {
    setCertToDelete(cert);
  };

  const executeDelete = () => {
    if (certToDelete) {
      onDelete(certToDelete.id);
      setCertToDelete(null);
      setSelectedCertId(null);
    }
  };

  const openMediaViewer = (cert: Certificate, startIndex: number = 0) => {
    setViewingCert(cert);
    setActiveSlideIndex(startIndex);
  };

  // Store raw File objects for deferred upload on submit
  const [pendingFiles, setPendingFiles] = useState<Map<string, File>>(new Map());

  const handleFileSelection = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files) return;
    const files: File[] = Array.from(e.target.files);
    
    // Only do local preview — NO server upload yet
    const tempAttachments: UploadingAttachment[] = await Promise.all(files.map(async (file) => {
      const id = Math.random().toString(36).substr(2, 9);
      // Persistent Local Save to IndexedDB immediately (for offline resilience)
      const localUrl = await saveFileLocal(file, id);
      return {
        id: id,
        url: localUrl, 
        type: file.type.startsWith('video') ? 'video' : 'image' as 'image' | 'video',
        progress: 100,
        status: 'done' as const
      };
    }));

    setAttachments(prev => [...prev, ...tempAttachments]);

    // Store raw File objects keyed by attachment ID for later upload
    setPendingFiles(prev => {
      const next = new Map(prev);
      files.forEach((file, i) => {
        next.set(tempAttachments[i].id, file);
      });
      return next;
    });
  };

  // attemptUpload is now only called during form submission
  const attemptUpload = async (file: File, tempId: string): Promise<{url: string, id: string, key?: string} | null> => {
      try {
          if (!navigator.onLine) {
              return null; // Will be uploaded later by background sync
          }
          const category = formData.type || formData.category || 'general';
          const result = await api.uploadFile(file, () => {}, category);
          return result;
      } catch (error) {
          console.error("Upload failed, will be retried by background sync", error);
          return null;
      }
  };


  const removeAttachment = (id: string) => {
    setAttachments(prev => prev.filter(a => a.id !== id));
  };

  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmitCertificate = async (e: React.FormEvent) => {
    e.preventDefault();
    if(!formData.type) { alert("Please select an Activity Type"); return; }
    if (attachments.length === 0) { alert("Upload at least one file."); return; }
    if (isSubmitting) return;

    setIsSubmitting(true);

    // Attempt to upload all pending files to server now
    const uploadedAttachments: Attachment[] = await Promise.all(
      attachments.map(async (att) => {
        const { progress, status, errorMsg, ...rest } = att;
        const file = pendingFiles.get(att.id);
        if (file) {
          // This is a newly selected file — try to upload to server
          const result = await attemptUpload(file, att.id);
          if (result && result.url) {
            return { ...rest, url: result.url, key: result.key };
          }
        }
        // Either no pending file (existing attachment) or upload failed
        // Keep the local blob/idb URL — background sync will handle it later
        return rest;
      })
    );

    const baseCert = {
        title: formData.title,
        organizer: formData.organizer,
        category: formData.category,
        type: formData.type,
        fromDate: formData.fromDate,
        toDate: formData.toDate,
        description: formData.description,
        achievementLevel: formData.achievementLevel,
        referenceLink: formData.referenceLink,
        academicYear: formData.academicYear,
        attachments: uploadedAttachments,
        uploadDate: new Date().toISOString(),
        verified: false,
    }

    if (isEditing && currentCertId) {
      const existing = certificates.find(c => c.id === currentCertId);
      const updatedCert: Certificate = {
        ...baseCert,
        id: currentCertId,
        studentId: user.id,
        verified: existing?.verified ?? false
      };
      onEdit(updatedCert);
      setSelectedCertId(currentCertId); 
    } else {
      const newId = Math.random().toString(36).substr(2, 9);
      const newCert: Certificate = { ...baseCert, id: newId, studentId: user.id };
      onUpload(newCert);
      setSelectedCertId(newId);
    }

    // Cleanup
    setPendingFiles(new Map());
    setIsSubmitting(false);
    setIsModalOpen(false);
  };

  const isUploading = isSubmitting;
  const dynamicLabels = getDynamicLabels(formData.type);

  return (
    <div className="min-h-screen md:h-screen flex flex-col bg-gray-50 text-gray-800 font-sans md:overflow-hidden">
      
      {/* 1. HEADER (UNIFIED CONTROLS) */}
      <header className="bg-white shadow-sm flex-shrink-0 z-30 border-b border-gray-200 px-3 md:px-6 min-h-[3.5rem] pt-[calc(env(safe-area-inset-top)+0.5rem)] pb-2 flex items-center justify-between gap-1 md:gap-2 sticky top-0 overflow-x-auto no-scrollbar">
         {/* Left: Logo */}
         <div className="flex items-center gap-2 flex-shrink-0 cursor-pointer hover:opacity-80 transition-opacity min-w-0" onClick={handleCloseDetail}>
           <div className="w-7 h-7 md:w-8 md:h-8 bg-white rounded-lg flex items-center justify-center shadow-sm shadow-indigo-100 overflow-hidden hover:scale-105 transition-transform flex-shrink-0">
               <img src="/logo.png" alt="Logo" className="w-full h-full object-cover" />
           </div>
           <span className="font-black text-lg md:text-xl tracking-tight hidden sm:block text-gray-900 app-logo truncate">C-<span className="text-indigo-600">web</span></span>
         </div>
         
         {/* Center: Controls or Global Search */}
         <div className="flex-1 flex justify-center max-w-2xl mx-2">
                <div className="flex items-center gap-2 w-full">
                    {/* Main Search: Roll Number */}
                    <form onSubmit={handleSearch} className="relative flex-1 group">
                        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400 group-focus-within:text-indigo-500 transition-colors" size={14} />
                        <input 
                            type="text" 
                            placeholder="Search Student Roll No..." 
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            className="w-full pl-8 pr-2 py-1.5 bg-gray-100 border-transparent focus:bg-white focus:ring-2 focus:ring-indigo-500 rounded-lg text-xs transition-all outline-none placeholder:text-gray-400"
                        />
                    </form>
                    
                    {/* Filter Dropdown (Compact) */}
                    <div className="flex items-center gap-2 flex-shrink-0">
                        <div className="relative">
                            <select 
                            value={filterType}
                            onChange={(e) => setFilterType(e.target.value)}
                            className="appearance-none pl-8 pr-3 py-1.5 bg-gray-100 border-transparent hover:bg-white focus:bg-white focus:ring-2 focus:ring-indigo-500 rounded-lg text-xs font-semibold text-gray-700 cursor-pointer w-[40px] sm:w-auto overflow-hidden text-ellipsis whitespace-nowrap"
                            >
                            <option value="ALL">All Categories</option>
                            <option value="Co-curricular Activities">Co-curricular</option>
                            <option value="Extracurricular Activities">Extra-curricular</option>
                            </select>
                            <Filter className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-500 pointer-events-none" size={14} />
                        </div>
                    </div>
                </div>
         </div>

         {/* Right: Actions */}
         <div className="flex items-center gap-1 md:gap-1.5 flex-shrink-0">
             {!isOnline && (
                 <div className="hidden sm:flex items-center gap-1 px-2 py-0.5 bg-amber-50 text-amber-700 text-[10px] font-bold rounded-full border border-amber-200">
                     <WifiOff size={12} /> Offline
                 </div>
             )}
            
            {/* Export My Data Button */}
            <button 
                onClick={handleExportMyData} 
                className="w-7 h-7 md:w-8 md:h-8 flex items-center justify-center text-gray-500 hover:text-emerald-600 hover:bg-emerald-50 rounded-lg transition-colors flex-shrink-0"
                title="Export My Certificates as Excel"
            >
                <Download size={16} className="md:w-[18px] md:h-[18px]" />
            </button>

            {/* Force Sync Button */}
            {onForceSync && (
                <button 
                    onClick={() => onForceSync()} 
                    disabled={isSyncing}
                    className={`w-7 h-7 md:w-8 md:h-8 flex flex-shrink-0 items-center justify-center rounded-lg transition-colors ${isSyncing ? 'text-emerald-600 bg-emerald-50 opacity-70 cursor-not-allowed' : 'text-gray-500 hover:text-emerald-600 hover:bg-emerald-50'}`}
                    title="Force sync data from server"
                >
                    <RefreshCw size={16} className={`md:w-[18px] md:h-[18px] ${isSyncing ? 'animate-spin' : ''}`} />
                </button>
            )}

            <button onClick={() => setIsSettingsOpen(true)} className="w-7 h-7 md:w-8 md:h-8 flex flex-shrink-0 items-center justify-center text-gray-500 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition-colors relative">
               <Settings size={16} className="md:w-[18px] md:h-[18px]" />
            </button>
            <button onClick={onLogout} className="h-7 md:h-8 flex-shrink-0 flex items-center gap-1.5 px-2 md:px-3 py-1 bg-white border border-gray-200 text-gray-500 hover:text-red-600 hover:border-red-200 hover:bg-red-50 rounded-lg transition-colors text-[10px] md:text-xs font-bold shadow-sm">
               <span className="hidden sm:inline">Logout</span> <LogOut size={14} />
            </button>
         </div>
      </header>

      {/* 2. MAIN WORKSPACE */}
      <div className="flex-1 flex flex-col md:flex-row md:overflow-hidden relative">
         
         {/* MAIN AREA: List View (Flexible) */}
         <div className="flex-1 flex flex-col min-w-0 bg-gray-50/50">
            
            {/* List Content */}
            <div className="flex-1 md:overflow-y-auto p-4 md:p-6 pb-20 md:pb-6">
                
                {/* Title and Stats - Integrated into content scroll */}
                <div className="flex flex-col items-start gap-2 mb-6 w-full">
                    
                    {/* Classy Analytics Banner (Global) */}
                    <div className="w-full bg-gradient-to-br from-gray-900 via-indigo-950 to-indigo-900 rounded-2xl p-4 md:p-5 shadow-xl flex flex-col md:flex-row items-start md:items-center justify-between gap-4 border border-indigo-500/20 mb-3 relative overflow-hidden">
                        {/* Decorative Background Glow */}
                        <div className="absolute top-0 right-0 w-64 h-64 bg-indigo-500/10 rounded-full blur-3xl -translate-y-1/2 translate-x-1/2 pointer-events-none"></div>
                        
                        <div className="flex items-center gap-4 z-10">
                             <div className="bg-indigo-500/20 p-3 rounded-xl backdrop-blur-md border border-indigo-400/20 shadow-inner">
                                 <Globe size={28} className="text-indigo-300" />
                             </div>
                             <div>
                                 <p className="text-indigo-200/80 text-[10px] font-black uppercase tracking-widest mb-0.5">
                                     {user.year ? `${user.year} Analytics` : 'Global Analytics'}
                                 </p>
                                 <div className="flex items-baseline gap-2">
                                    <span className="text-white font-black text-2xl md:text-3xl leading-none">{globalAnalyticsData.totalAchievements}</span>
                                    <span className="text-xs font-medium text-indigo-200">Total Achievements</span>
                                 </div>
                             </div>
                        </div>
                        
                        <div className="flex items-center gap-4 md:gap-6 z-10 w-full md:w-auto overflow-x-auto pb-1 md:pb-0 hide-scrollbar">
                             <div className="flex items-center gap-3 bg-white/5 pr-4 pl-1.5 py-1.5 rounded-full border border-white/10 shrink-0">
                                 <div className="bg-amber-400/20 p-1.5 rounded-full">
                                    <Trophy size={16} className="text-amber-400" />
                                 </div>
                                 <div className="flex flex-col">
                                    <span className="text-white font-bold text-sm leading-tight">{globalAnalyticsData.totalWins}</span>
                                    <span className="text-[9px] text-amber-200/80 uppercase tracking-widest font-bold leading-tight">Total Wins</span>
                                 </div>
                             </div>

                             {globalAnalyticsData.topActivities.length > 0 && (
                                <div className="flex items-center gap-3 border-l border-white/10 pl-4 md:pl-6 shrink-0">
                                     <div className="flex flex-col">
                                         <span className="text-[9px] text-indigo-200/80 uppercase tracking-widest font-bold mb-1 flex items-center gap-1"><Zap size={10} className="text-indigo-400"/> Top Activities</span>
                                         <div className="flex gap-2">
                                             {globalAnalyticsData.topActivities.map((act, i) => (
                                                 <div key={i} className="flex items-center gap-1.5 bg-indigo-500/10 hover:bg-indigo-500/20 transition-colors px-2.5 py-1 rounded-lg border border-indigo-400/20 backdrop-blur-sm">
                                                     <Star size={10} className="text-indigo-300" />
                                                     <span className="text-[10px] font-bold text-white whitespace-nowrap">
                                                         {act.type} <span className="opacity-60 ml-0.5">({act.count})</span>
                                                     </span>
                                                 </div>
                                             ))}
                                         </div>
                                     </div>
                                </div>
                             )}
                        </div>
                    </div>

                    <div className="mb-2 mt-2">
                        <h1 className="text-xl md:text-2xl font-bold text-gray-900 leading-tight">My Achievements</h1>
                        <p className="text-xs text-gray-500 mt-0.5">Manage and track your academic achievements</p>
                    </div>

                    {/* Simple My Stats Summary */}
                    <div className="flex items-center gap-2 flex-wrap mb-2">
                        <span className="text-xs font-bold text-gray-500 uppercase tracking-wider mr-1">My Stats:</span>
                        <div className="flex items-center gap-1.5 px-2.5 py-1 bg-indigo-50 rounded-lg border border-indigo-100">
                            <span className="text-sm font-extrabold text-indigo-600">{myAnalyticsData.totalAchievements}</span>
                            <span className="text-[10px] font-bold text-indigo-400 uppercase tracking-wide">Total Achievements</span>
                        </div>

                        <div className="flex items-center gap-1.5 px-2.5 py-1 bg-emerald-50 rounded-lg border border-emerald-100">
                            <span className="text-sm font-extrabold text-emerald-600">{myAnalyticsData.totalWins}</span>
                            <span className="text-[10px] font-bold text-emerald-400 uppercase tracking-wide">Total Wins</span>
                        </div>
                        
                        <div className="flex items-center gap-1.5 px-2.5 py-1 bg-blue-50 rounded-lg border border-blue-100">
                            <span className="text-sm font-extrabold text-blue-600">{filteredMyCertificates.filter(c => c.verified).length}</span>
                            <span className="text-[10px] font-bold text-blue-400 uppercase tracking-wide">Verified</span>
                        </div>
                    </div>
                </div>

                {filteredMyCertificates.length === 0 ? (
                    <div className="flex flex-col items-center justify-center h-64 text-gray-400 border-2 border-dashed border-gray-200 rounded-2xl bg-white/50">
                        <Award size={48} className="mb-4 opacity-20" />
                        <p className="font-medium">No certificates found.</p>
                        <p className="text-sm mt-1">Try adjusting your filters or upload a new one.</p>
                    </div>
                ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 md:gap-6">
                        {filteredMyCertificates.map(cert => (
                            <div 
                               key={cert.id} 
                               onClick={() => { setSelectedCertId(cert.id); setSearchedUser(null); }}
                               className={`bg-white rounded-2xl border transition-all cursor-pointer group flex flex-col overflow-hidden hover:shadow-lg ${selectedCertId === cert.id ? 'ring-2 ring-indigo-500 border-transparent shadow-md' : 'border-gray-200 hover:border-indigo-200'}`}
                            >
                                {/* Card Media */}
                                {cert.attachments && cert.attachments.length > 0 ? (
                                    <div className="w-full h-48 bg-gray-100 relative">
                                        {cert.attachments[0].type === 'video' ? (
                                            <CachedMedia attachment={cert.attachments[0]} className="w-full h-full object-cover" />
                                        ) : (
                                            <CachedMedia attachment={cert.attachments[0]} className="w-full h-full object-cover" />
                                        )}
                                        <div className="absolute inset-0 bg-black/0 group-hover:bg-black/5 transition-colors" />
                                        <div className="absolute top-3 left-3 flex gap-1">
                                            {cert.attachments.every(a => isRemoteUrl(a.url)) ? (
                                                <div className="px-2 py-1 rounded-md text-[10px] font-bold uppercase tracking-wide bg-blue-500 text-white flex items-center gap-1 shadow-sm">
                                                    <CheckCircle2 size={10} fill="white" className="text-blue-500" /> Synced
                                                </div>
                                            ) : (
                                                <div className="px-2 py-1 rounded-md text-[10px] font-bold uppercase tracking-wide bg-amber-500 text-white flex items-center gap-1 shadow-sm">
                                                    <WifiOff size={10} /> Local
                                                </div>
                                            )}
                                        </div>
                                        <div className={`absolute top-3 right-3 px-2 py-1 rounded-md text-[10px] font-bold uppercase tracking-wide backdrop-blur-md shadow-sm ${cert.verified ? 'bg-emerald-500/90 text-white' : 'bg-white/90 text-gray-600'}`}>
                                            {cert.verified ? 'Verified' : 'Pending'}
                                        </div>

                                    </div>
                                ) : (
                                    <div className="w-full h-48 bg-gray-50 flex items-center justify-center text-gray-300">
                                        <Award size={48} />
                                    </div>
                                )}

                                {/* Card Body (Simplified) */}
                                <div className="p-4 flex flex-col flex-1">
                                    <div className="mb-2">
                                        <h3 className="font-bold text-gray-900 leading-tight line-clamp-1">{cert.title}</h3>
                                        <p className="text-xs text-gray-500 mt-1 line-clamp-1">{cert.organizer}</p>
                                    </div>

                                    {/* Removed Description and Level from Main View */}

                                    <div className="mt-auto flex items-center justify-between">
                                        <span className="px-2 py-1 rounded-md bg-indigo-50 text-indigo-700 text-[10px] font-bold uppercase tracking-wide">{cert.type}</span>
                                        <span className="flex items-center gap-1 text-[11px] text-gray-400 font-medium">
                                            <Calendar size={12} /> {format(new Date(cert.fromDate), 'MMM yyyy')}
                                        </span>
                                    </div>
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </div>
         </div>

         {/* SIDE PANE */}
         {(selectedCertId || searchedUser) && (
            <div className="fixed inset-0 z-30 lg:static lg:w-[480px] xl:w-[520px] bg-white border-l border-gray-200 shadow-2xl lg:shadow-none flex flex-col animate-in slide-in-from-right duration-300 md:h-full overflow-y-auto">
                {searchedUser ? (
                    <div className="flex-1 overflow-y-auto p-6 pt-[calc(env(safe-area-inset-top)+1.5rem)] relative">
                        {/* Header Actions */}
                        <div className="flex items-center justify-between mb-4 mt-2">
                            <button onClick={handleCloseDetail} className="p-2 text-gray-400 hover:text-gray-600 rounded-full hover:bg-gray-100 transition-colors"><X size={20} /></button>
                            {onForceSync && (
                                <button
                                    onClick={handleSyncSearchedStudent}
                                    disabled={isSyncingStudent}
                                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors shadow-sm ${
                                        isSyncingStudent
                                            ? 'bg-emerald-50 text-emerald-600 border-emerald-200 cursor-not-allowed opacity-70'
                                            : 'bg-white text-gray-600 border-gray-200 hover:bg-emerald-50 hover:text-emerald-700 hover:border-emerald-300'
                                    }`}
                                    title={`Sync ${searchedUser.name}'s latest data`}
                                >
                                    <RefreshCw size={13} className={isSyncingStudent ? 'animate-spin' : ''} />
                                    {isSyncingStudent ? 'Syncing...' : 'Sync Student'}
                                </button>
                            )}
                        </div>

                        {/* Student Profile Card */}
                        <div className="bg-gradient-to-br from-indigo-50 to-purple-50 rounded-2xl p-6 text-center border border-indigo-100 mb-5">
                            <div className="w-14 h-14 bg-gradient-to-br from-indigo-400 to-purple-500 rounded-2xl flex items-center justify-center text-white text-2xl font-black mx-auto mb-3 shadow-md">
                                {searchedUser.name.charAt(0).toUpperCase()}
                            </div>
                            <h2 className="text-xl font-bold text-gray-900">{searchedUser.name}</h2>
                            <p className="text-sm text-gray-500 mt-0.5">{searchedUser.rollNumber}</p>
                            {searchedUser.bio && <p className="text-xs text-gray-500 mt-2 italic">{searchedUser.bio}</p>}
                        </div>

                        {/* Student Stats */}
                        {(() => {
                            const totalCerts = searchedUserCertificates.length;
                            const verifiedCount = searchedUserCertificates.filter(c => c.verified).length;
                            const thisMonthCerts = searchedUserCertificates.filter(c => isSameMonth(new Date(c.fromDate), new Date())).length;
                            const studentLevel = Math.max(1, Math.floor(thisMonthCerts / 2) + 1);
                            const prizesWon = searchedUserCertificates.filter(c => c.achievementLevel && c.achievementLevel.trim() !== '').length;
                            return (
                                <div className="grid grid-cols-3 gap-2 mb-5">
                                    <div className="flex flex-col items-center p-3 bg-indigo-50 rounded-xl border border-indigo-100">
                                        <span className="text-lg font-extrabold text-indigo-600">{totalCerts}</span>
                                        <span className="text-[10px] font-bold text-indigo-400 uppercase tracking-wide">Total</span>
                                    </div>
                                    <div className="flex flex-col items-center p-3 bg-emerald-50 rounded-xl border border-emerald-100">
                                        <span className="text-lg font-extrabold text-emerald-600">{verifiedCount}</span>
                                        <span className="text-[10px] font-bold text-emerald-400 uppercase tracking-wide">Verified</span>
                                    </div>
                                    <div className="flex flex-col items-center p-3 bg-purple-50 rounded-xl border border-purple-100">
                                        <span className="text-lg font-extrabold text-purple-600">{prizesWon}</span>
                                        <span className="text-[10px] font-bold text-purple-400 uppercase tracking-wide">Prizes</span>
                                    </div>
                                </div>
                            );
                        })()}

                        {/* Certificates */}
                        {searchedUserCertificates.length === 0 ? (
                            <div className="flex flex-col items-center justify-center py-12 text-gray-400 border-2 border-dashed border-gray-200 rounded-2xl">
                                <Award size={36} className="mb-3 opacity-25" />
                                <p className="text-sm font-medium">No certificates yet</p>
                                <p className="text-xs mt-1">Tap Sync to load latest data</p>
                            </div>
                        ) : (
                            <div className="space-y-4">
                                {searchedUserCertificates.map(cert => {
                                    const remoteAtts = getRemoteAttachments(cert);
                                    return (
                                        <div key={cert.id} className="border border-gray-200 rounded-xl overflow-hidden shadow-sm bg-white">
                                            {/* Certificate Media — only remote images */}
                                            {remoteAtts.length > 0 ? (
                                                <div className="rounded-t-xl overflow-hidden border-b border-gray-100">
                                                    <MediaCarousel
                                                        attachments={remoteAtts}
                                                        onOpen={(idx) => openMediaViewer({ ...cert, attachments: remoteAtts }, idx)}
                                                        aspectRatio="video"
                                                    />
                                                </div>
                                            ) : cert.attachments.length > 0 ? (
                                                <div className="aspect-video bg-gray-100 flex flex-col items-center justify-center text-gray-400 text-xs gap-1 border-b border-gray-100">
                                                    <RefreshCw size={20} className="opacity-50" />
                                                    <span>Sync to load images</span>
                                                </div>
                                            ) : null}

                                            {/* Certificate Info */}
                                            <div className="p-3">
                                                <div className="flex items-start justify-between gap-2">
                                                    <div className="min-w-0">
                                                        <h4 className="font-bold text-sm text-gray-900 leading-tight">{cert.title}</h4>
                                                        <p className="text-xs text-gray-500 mt-0.5">{cert.organizer}</p>
                                                    </div>
                                                    <span className={`shrink-0 px-2 py-0.5 rounded text-[10px] font-bold uppercase ${cert.verified ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'}`}>
                                                        {cert.verified ? 'Verified' : 'Pending'}
                                                    </span>
                                                </div>
                                                <div className="flex items-center gap-2 mt-2 flex-wrap">
                                                    <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[10px] font-bold uppercase">{cert.type}</span>
                                                    <span className="flex items-center gap-1 text-[10px] text-gray-400">
                                                        <Calendar size={10} />
                                                        {format(new Date(cert.fromDate), 'MMM yyyy')}
                                                    </span>
                                                    {cert.achievementLevel && (
                                                        <span className="text-[10px] text-indigo-600 font-semibold">🏆 {cert.achievementLevel}</span>
                                                    )}
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                ) : selectedCert && (
                    /* SELECTED CERT VIEW - FULL DETAILS */
                    <div className="flex-1 flex flex-col h-full bg-white">
                        <div className="px-6 pb-4 pt-[calc(env(safe-area-inset-top)+1rem)] border-b border-gray-100 flex justify-between items-center bg-white z-10 sticky top-0">
                            <button onClick={handleCloseDetail} className="lg:hidden p-2 text-gray-500 hover:bg-gray-100 rounded-full">
                                <ChevronLeft size={24} />
                            </button>
                            <div className="flex items-center gap-2 ml-auto">
                                <button onClick={() => handleShare(selectedCert)} className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-50 border border-indigo-200 rounded-lg text-xs font-bold text-indigo-700 hover:bg-indigo-100 transition-colors shadow-sm" title="Copy Public Link">
                                    <Share2 size={14} /> Share
                                </button>
                                <button onClick={() => openEditModal(selectedCert)} className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-gray-300 rounded-lg text-xs font-bold text-gray-700 hover:border-indigo-400 hover:text-indigo-600 transition-colors shadow-sm">
                                    <Edit2 size={14} /> Edit
                                </button>
                                <button onClick={() => confirmDelete(selectedCert)} className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-gray-300 rounded-lg text-xs font-bold text-red-600 hover:border-red-400 hover:bg-red-50 transition-colors shadow-sm">
                                    <Trash2 size={14} /> Delete
                                </button>
                                <button onClick={handleCloseDetail} className="p-2 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-full transition-colors hidden lg:block">
                                    <X size={24} />
                                </button>
                            </div>
                        </div>

                        <div className="flex-1 overflow-y-auto p-6">
                            <div className="mb-6 rounded-xl overflow-hidden border border-gray-100 shadow-sm">
                                {selectedCert.attachments.length > 0 ? (
                                    <MediaCarousel attachments={selectedCert.attachments} onOpen={(idx) => openMediaViewer(selectedCert, idx)} aspectRatio="video" />
                                ) : (
                                    <div className="aspect-video bg-gray-50 flex items-center justify-center text-gray-300">
                                        No media attached
                                    </div>
                                )}
                            </div>

                            <div className="mb-6">
                                <div className="flex items-start justify-between gap-4">
                                    <div>
                                        <h2 className="text-2xl font-bold text-gray-900 leading-snug">{selectedCert.title}</h2>
                                        <p className="text-indigo-600 font-semibold mt-1">{selectedCert.organizer}</p>
                                    </div>
                                    <div className={`shrink-0 px-2 py-1 rounded text-[10px] font-bold uppercase ${selectedCert.verified ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'}`}>
                                        {selectedCert.verified ? 'Verified' : 'Pending'}
                                    </div>
                                </div>
                            </div>

                            <div className="grid grid-cols-2 gap-4 mb-6">
                                <div className="p-3 bg-gray-50 rounded-xl border border-gray-100">
                                    <p className="text-[10px] text-gray-400 font-bold uppercase tracking-wider mb-1">Category</p>
                                    <p className="text-sm font-semibold text-gray-700 leading-tight">{selectedCert.category}</p>
                                </div>
                                <div className="p-3 bg-gray-50 rounded-xl border border-gray-100">
                                    <p className="text-[10px] text-gray-400 font-bold uppercase tracking-wider mb-1">Activity Type</p>
                                    <p className="text-sm font-semibold text-gray-700 leading-tight">{selectedCert.type}</p>
                                </div>
                                <div className="p-3 bg-gray-50 rounded-xl border border-gray-100">
                                    <p className="text-[10px] text-gray-400 font-bold uppercase tracking-wider mb-1">Date</p>
                                    <p className="text-sm font-semibold text-gray-700 leading-tight">{format(new Date(selectedCert.fromDate), 'dd MMM yyyy')}</p>
                                </div>
                                {selectedCert.achievementLevel && (
                                    <div className="p-3 bg-indigo-50 rounded-xl border border-indigo-100">
                                        <p className="text-[10px] text-indigo-400 font-bold uppercase tracking-wider mb-1">Achievement</p>
                                        <p className="text-sm font-bold text-indigo-700 leading-tight">{selectedCert.achievementLevel}</p>
                                    </div>
                                )}
                            </div>
                            
                            <div className="mb-6">
                                <h4 className="text-sm font-bold text-gray-900 mb-2">Description</h4>
                                <div className="p-4 bg-gray-50 rounded-xl border border-gray-100 text-sm text-gray-700 leading-relaxed whitespace-pre-wrap">
                                    {selectedCert.description}
                                </div>
                            </div>

                            <div className="space-y-3">
                                {selectedCert.referenceLink && (
                                    <a 
                                        href={selectedCert.referenceLink} 
                                        target="_blank" 
                                        rel="noreferrer"
                                        className="flex items-center gap-2 text-indigo-600 hover:text-indigo-800 text-sm font-medium p-3 bg-indigo-50 rounded-xl transition-colors"
                                    >
                                        <LinkIcon size={16} /> Open Reference Link
                                    </a>
                                )}
                                <div className="pt-4 border-t border-gray-100 text-center">
                                    <p className="text-[10px] text-gray-400">Uploaded on {format(new Date(selectedCert.uploadDate), 'PPpp')}</p>
                                </div>
                            </div>
                        </div>
                    </div>
                )}
            </div>
          )}
         </div>

      {/* ... SETTINGS & ADD MODAL (Unchanged) ... */}
      {isSettingsOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden animate-in zoom-in-95 duration-200">
                <div className="flex justify-between items-center p-4 border-b border-gray-100">
                    <h3 className="font-bold text-lg text-gray-900">Settings</h3>
                    <button onClick={() => setIsSettingsOpen(false)} className="text-gray-400 hover:text-gray-600 p-1 rounded-full"><X size={20}/></button>
                </div>
                
                <form onSubmit={handleSaveSettings} className="p-5 space-y-6">
                    {/* Profile Section */}
                    <div className="space-y-4">
                        <h4 className="text-xs font-bold text-gray-500 uppercase tracking-wider">My Profile</h4>
                        <div className="space-y-3">
                            <div>
                                <label className="block text-xs font-medium text-gray-700 mb-1">Full Name</label>
                                <input 
                                    type="text" 
                                    value={profileForm.name} 
                                    onChange={e => setProfileForm({...profileForm, name: e.target.value})}
                                    className="w-full px-3 py-2 rounded-lg bg-gray-50 border border-gray-200 text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
                                />
                            </div>
                            <div>
                                <label className="block text-xs font-medium text-gray-700 mb-1">Email Address</label>
                                <input 
                                    type="email" 
                                    value={profileForm.email} 
                                    onChange={e => setProfileForm({...profileForm, email: e.target.value})}
                                    className="w-full px-3 py-2 rounded-lg bg-gray-50 border border-gray-200 text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
                                />
                            </div>
                            <div>
                                 <label className="block text-xs font-medium text-gray-700 mb-1">Mobile Number</label>
                                 <input 
                                    type="text" 
                                    value={profileForm.mobile} 
                                    onChange={e => setProfileForm({...profileForm, mobile: e.target.value})}
                                    className="w-full px-3 py-2 rounded-lg bg-gray-50 border border-gray-200 text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
                                />
                            </div>
                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <label className="block text-xs font-medium text-gray-700 mb-1">Year</label>
                                    <select 
                                        value={profileForm.year} 
                                        onChange={e => setProfileForm({...profileForm, year: e.target.value})}
                                        className="w-full px-3 py-2 rounded-lg bg-gray-50 border border-gray-200 text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
                                    >
                                        <option value="1st">1st Year</option>
                                        <option value="2nd">2nd Year</option>
                                        <option value="3rd">3rd Year</option>
                                        <option value="4th">4th Year</option>
                                        <option value="Passed Out">Passed Out</option>
                                    </select>
                                </div>
                                <div>
                                    <label className="block text-xs font-medium text-gray-700 mb-1">Branch</label>
                                    <select 
                                        value={profileForm.branch} 
                                        onChange={e => setProfileForm({...profileForm, branch: e.target.value})}
                                        className="w-full px-3 py-2 rounded-lg bg-gray-50 border border-gray-200 text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
                                    >
                                        <option value="AI&ML">AI&ML</option>
                                        <option value="CSE">CSE</option>
                                        <option value="IT">IT</option>
                                        <option value="ECE">ECE</option>
                                        <option value="EEE">EEE</option>
                                        <option value="MECH">MECH</option>
                                        <option value="CIVIL">CIVIL</option>
                                    </select>
                                </div>
                            </div>
                             <div>
                                 <label className="block text-xs font-medium text-gray-700 mb-1">Bio / About</label>
                                 <textarea 
                                    rows={2}
                                    value={profileForm.bio} 
                                    onChange={e => setProfileForm({...profileForm, bio: e.target.value})}
                                    className="w-full px-3 py-2 rounded-lg bg-gray-50 border border-gray-200 text-sm focus:ring-2 focus:ring-indigo-500 outline-none resize-none"
                                />
                            </div>
                        </div>
                    </div>


                    <div className="pt-2 flex gap-3">
                        <button type="button" onClick={() => setIsSettingsOpen(false)} className="flex-1 py-2.5 rounded-xl border border-gray-200 text-sm font-bold text-gray-600 hover:bg-gray-50">Cancel</button>
                        <button type="submit" className="flex-1 py-2.5 rounded-xl bg-gray-900 text-white text-sm font-bold hover:bg-black shadow-lg">
                            Save Changes
                        </button>
                    </div>
                </form>
            </div>
        </div>
      )}

      {/* --- ADD/EDIT MODAL --- */}
      {isModalOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4 overflow-y-auto">
           <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden animate-in zoom-in-95 duration-200 max-h-[90vh] overflow-y-auto">
              {/* Header */}
              <div className="flex justify-between items-center p-4 border-b border-gray-100 sticky top-0 bg-white z-10">
                 <h3 className="font-bold text-lg text-gray-900">{isEditing ? 'Edit Achievement' : 'Add Achievement'}</h3>
                 <button onClick={() => setIsModalOpen(false)} className="text-gray-400 hover:text-gray-600 hover:bg-gray-100 p-1 rounded-full"><X size={20}/></button>
              </div>
              <form onSubmit={handleSubmitCertificate} className="p-5 space-y-4">
                  {/* Category & Type */}
                  <div>
                     <label className="block text-xs font-bold text-gray-500 uppercase mb-2">1. Select Sector</label>
                     <div className="grid grid-cols-2 gap-2">
                        {Object.keys(ACTIVITY_CATEGORIES).map(cat => (
                            <button key={cat} type="button" onClick={() => setFormData({...formData, category: cat, type: ''})} className={`py-3 px-2 rounded-xl text-xs font-bold border-2 transition-all ${formData.category === cat ? 'border-indigo-500 bg-indigo-50 text-indigo-700' : 'border-gray-100 bg-gray-50 text-gray-500'}`}>{cat}</button>
                        ))}
                     </div>
                  </div>
                  <div>
                     <select required value={formData.type} onChange={e => setFormData({...formData, type: e.target.value})} className="w-full px-3 py-3 rounded-xl bg-gray-50 border border-gray-200 focus:bg-white focus:border-indigo-500 outline-none text-sm">
                        <option value="" disabled>Select from {formData.category}</option>
                        {/* @ts-ignore */}
                        {ACTIVITY_CATEGORIES[formData.category]?.map((item: string) => (<option key={item} value={item}>{item}</option>))}
                     </select>
                  </div>
                  
                  {/* Dynamic Inputs */}
                  <div className="space-y-4">
                      <div className="grid grid-cols-3 gap-2">
                          <input type="text" placeholder="Topic / Title" required value={formData.title} onChange={e => setFormData({...formData, title: e.target.value})} className="col-span-2 px-3 py-2 rounded-lg bg-gray-50 border border-gray-200 text-sm" />
                          <select required value={formData.academicYear} onChange={e => setFormData({...formData, academicYear: e.target.value})} className="col-span-1 px-3 py-2 rounded-lg bg-gray-50 border border-gray-200 text-sm outline-none">
                              <option value="1st">1st Year</option>
                              <option value="2nd">2nd Year</option>
                              <option value="3rd">3rd Year</option>
                              <option value="4th">4th Year</option>
                          </select>
                      </div>
                      <div className="grid grid-cols-2 gap-4">
                          <input type="text" placeholder={dynamicLabels.organizerLabel} required value={formData.organizer} onChange={e => setFormData({...formData, organizer: e.target.value})} className="w-full px-3 py-2 rounded-lg bg-gray-50 border border-gray-200 text-sm" />
                          <input type="text" placeholder={dynamicLabels.achievementLabel} value={formData.achievementLevel} onChange={e => setFormData({...formData, achievementLevel: e.target.value})} className="w-full px-3 py-2 rounded-lg bg-gray-50 border border-gray-200 text-sm" />
                      </div>
                      <input type="url" placeholder="Reference Link (Optional)" value={formData.referenceLink} onChange={e => setFormData({...formData, referenceLink: e.target.value})} className="w-full px-3 py-2 rounded-lg bg-gray-50 border border-gray-200 text-sm" />
                      <div className="grid grid-cols-2 gap-4">
                          <input type="date" required value={formData.fromDate} onChange={e => setFormData({...formData, fromDate: e.target.value})} className="w-full px-3 py-2 rounded-lg bg-gray-50 border border-gray-200 text-sm" />
                          <input type="date" required value={formData.toDate} onChange={e => setFormData({...formData, toDate: e.target.value})} className="w-full px-3 py-2 rounded-lg bg-gray-50 border border-gray-200 text-sm" />
                      </div>
                      <textarea placeholder="Description" rows={3} required value={formData.description} onChange={e => setFormData({...formData, description: e.target.value})} className="w-full px-3 py-2 rounded-lg bg-gray-50 border border-gray-200 text-sm resize-none" />
                  </div>

                  {/* Compact Upload Area */}
                  <div className="space-y-1.5">
                    <label className="block text-xs font-bold text-gray-500 uppercase">Attachments</label>
                    <div className="border border-dashed border-gray-300 rounded-lg p-2 text-center hover:bg-gray-50 hover:border-indigo-400 transition-colors relative group">
                        <input type="file" multiple accept="image/*,video/*" id="modal-upload" className="hidden" onChange={handleFileSelection} />
                        <label htmlFor="modal-upload" className="cursor-pointer flex flex-row items-center justify-center gap-2 w-full py-1">
                            <div className="p-1.5 bg-indigo-50 text-indigo-500 rounded-full group-hover:scale-110 transition-transform"><Upload size={14} /></div>
                            <div className="text-xs text-gray-500 font-medium">Click to upload</div>
                        </label>
                    </div>
                    {/* Previews */}
                    {attachments.length > 0 && (
                      <div className="grid grid-cols-5 gap-2 mt-2">
                        {attachments.map(file => (
                          <div key={file.id} className="relative aspect-square rounded-lg overflow-hidden border border-gray-200 bg-gray-100 group/item">
                             {file.type === 'video' ? (
                                <video src={file.url} className="w-full h-full object-cover"/>
                             ) : (
                                <img src={file.url} className="w-full h-full object-cover"/>
                             )}
                             <div className="absolute bottom-1 left-1 bg-emerald-500/90 text-white text-[7px] font-bold uppercase px-1 py-0.5 rounded shadow-sm flex items-center gap-0.5">
                                <CheckCircle2 size={8} /> Ready
                             </div>
                             <button type="button" onClick={() => removeAttachment(file.id)} className="absolute top-1 right-1 bg-black/60 text-white rounded-full p-1 z-20 hover:bg-black transition-colors opacity-0 group-hover/item:opacity-100"><X size={10} /></button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <button type="submit" disabled={isUploading} className="w-full bg-gray-900 hover:bg-black disabled:bg-gray-400 text-white font-bold py-3.5 rounded-xl shadow-lg mt-2 flex justify-center items-center gap-2">
                    {isUploading ? <><Loader2 className="animate-spin" size={18} /> Submitting & Uploading...</> : (isEditing ? 'Update Achievement' : 'Submit Achievement')}
                  </button>
              </form>
           </div>
        </div>
      )}

      {/* --- DELETE CONFIRMATION MODAL --- */}
      {certToDelete && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6 text-center animate-in zoom-in-95 duration-200">
            <div className="w-12 h-12 bg-red-50 text-red-500 rounded-full flex items-center justify-center mx-auto mb-4">
              <AlertTriangle size={24} />
            </div>
            <h3 className="text-lg font-bold text-gray-900 mb-2">Delete Certificate?</h3>
            <p className="text-sm text-gray-500 mb-6">"{certToDelete.title}" will be permanently deleted. This action cannot be undone.</p>
            <div className="flex gap-3">
              <button onClick={() => setCertToDelete(null)} className="flex-1 py-2.5 rounded-xl border border-gray-200 text-sm font-bold text-gray-600 hover:bg-gray-50">Cancel</button>
              <button onClick={executeDelete} className="flex-1 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-bold shadow-lg">Delete</button>
            </div>
          </div>
        </div>
      )}

      {/* --- MEDIA VIEWER (FULLSCREEN) --- */}
      {viewingCert && (
        <div className="fixed inset-0 z-[100] bg-black/95 flex flex-col items-center justify-center p-4">
          <button onClick={() => setViewingCert(null)} className="absolute top-[calc(env(safe-area-inset-top)+1rem)] right-4 text-white hover:text-gray-300 p-2 z-10"><X size={32} /></button>
          {viewingCert.attachments[activeSlideIndex]?.type === 'video' ? (
            <CachedMedia attachment={viewingCert.attachments[activeSlideIndex]} controls className="max-h-[85vh] max-w-full rounded shadow-2xl" />
          ) : (
            <CachedMedia attachment={viewingCert.attachments[activeSlideIndex]} className="max-h-[85vh] max-w-full rounded shadow-2xl object-contain" />
          )}
          {viewingCert.attachments.length > 1 && (
            <div className="flex items-center gap-4 mt-4">
              <button onClick={() => setActiveSlideIndex(prev => (prev - 1 + viewingCert.attachments.length) % viewingCert.attachments.length)} className="p-2 text-white hover:bg-white/10 rounded-full"><ChevronLeft size={24} /></button>
              <span className="text-white text-sm font-medium">{activeSlideIndex + 1} / {viewingCert.attachments.length}</span>
              <button onClick={() => setActiveSlideIndex(prev => (prev + 1) % viewingCert.attachments.length)} className="p-2 text-white hover:bg-white/10 rounded-full"><ChevronRight size={24} /></button>
            </div>
          )}
          <p className="text-white mt-4 font-medium">{viewingCert.title}</p>
        </div>
      )}

      {/* --- FLOATING ACTION BUTTON --- */}
      <button 
        onClick={openAddModal}
        className="fixed bottom-6 right-6 z-20 bg-indigo-600 hover:bg-indigo-700 text-white w-14 h-14 rounded-full flex items-center justify-center shadow-lg shadow-indigo-600/40 hover:scale-105 active:scale-95 transition-all"
        title="Add Achievement"
      >
        <Plus size={28} />
      </button>

    </div>
  );
};