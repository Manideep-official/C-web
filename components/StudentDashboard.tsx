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
  const touchStartX = useRef<number | null>(null);

  const handleNext = (e: React.MouseEvent) => {
    e.stopPropagation();
    setIndex(prev => (prev + 1) % attachments.length);
  };

  const handlePrev = (e: React.MouseEvent) => {
    e.stopPropagation();
    setIndex(prev => (prev - 1 + attachments.length) % attachments.length);
  };

  const onTouchStart = (e: React.TouchEvent) => {
    touchStartX.current = e.touches[0]?.clientX ?? null;
  };

  const onTouchEnd = (e: React.TouchEvent) => {
    if (touchStartX.current === null || attachments.length <= 1) return;
    const endX = e.changedTouches[0]?.clientX ?? touchStartX.current;
    const diff = endX - touchStartX.current;
    touchStartX.current = null;
    if (Math.abs(diff) < 40) return;
    e.stopPropagation();
    if (diff < 0) setIndex(prev => (prev + 1) % attachments.length);
    else setIndex(prev => (prev - 1 + attachments.length) % attachments.length);
  };

  const current = attachments[index];

  return (
    <div 
      className={`relative w-full ${aspectRatio === 'square' ? 'aspect-square' : 'aspect-video'} bg-zinc-100 rounded-xl overflow-hidden cursor-pointer group/media border border-zinc-200/80`}
      onClick={(e) => { e.stopPropagation(); onOpen(index); }}
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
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
          <button onClick={handlePrev} className="absolute left-2 top-1/2 -translate-y-1/2 p-1.5 rounded-full bg-black/40 text-white hover:bg-black/60 opacity-85 sm:opacity-0 sm:group-hover/media:opacity-100 transition-opacity z-10">
            <ChevronLeft size={16} />
          </button>
          <button onClick={handleNext} className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-full bg-black/40 text-white hover:bg-black/60 opacity-85 sm:opacity-0 sm:group-hover/media:opacity-100 transition-opacity z-10">
            <ChevronRight size={16} />
          </button>
          <div className="absolute bottom-2 right-2 bg-black/65 text-white text-[10px] font-bold px-2 py-0.5 rounded-full z-10">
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
  const viewerTouchStart = useRef<{ x: number; y: number } | null>(null);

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
    <div className="min-h-[100dvh] md:h-[100dvh] flex flex-col bg-white text-zinc-800 font-sans md:overflow-hidden">
      
      {/* 1. HEADER (#EC691F Brand Bar + Safe Area Top) */}
      <header className="bg-[#EC691F] text-white shadow-sm flex-shrink-0 z-30 px-3 sm:px-6 pt-[calc(var(--sat)+0.65rem)] pb-3 flex flex-col md:flex-row md:items-center md:justify-between gap-2.5 sticky top-0">
         <div className="flex items-center justify-between gap-2">
           {/* Left: Logo */}
           <div className="flex items-center gap-2.5 flex-shrink-0 cursor-pointer hover:opacity-90 transition-opacity min-w-0" onClick={handleCloseDetail}>
             <div className="w-8 h-8 bg-white rounded-xl flex items-center justify-center shadow-sm overflow-hidden p-0.5 flex-shrink-0">
                 <img src="/logo.png" alt="Logo" className="w-full h-full object-cover rounded-lg" />
             </div>
             <div className="min-w-0">
               <span className="font-black text-lg tracking-tight text-white app-logo block leading-none">C-web</span>
               <span className="text-[10px] font-semibold text-white/80 block md:hidden truncate">{user.rollNumber}</span>
             </div>
           </div>

           {/* Right Actions (on mobile sits inline with logo, on desktop moves right) */}
           <div className="flex items-center gap-1.5 flex-shrink-0 md:order-3">
               {!isOnline && (
                   <div className="flex items-center gap-1 px-2 py-1 bg-white/20 text-white text-[10px] font-bold rounded-full">
                       <WifiOff size={12} /> <span className="hidden sm:inline">Offline</span>
                   </div>
               )}
              
              <button 
                  onClick={handleExportMyData} 
                  className="w-9 h-9 flex items-center justify-center text-white bg-white/15 hover:bg-white/25 rounded-xl transition-colors flex-shrink-0"
                  title="Export My Certificates as Excel"
              >
                  <Download size={17} />
              </button>

              {onForceSync && (
                  <button 
                      onClick={() => onForceSync()} 
                      disabled={isSyncing}
                      className={`w-9 h-9 flex flex-shrink-0 items-center justify-center rounded-xl bg-white/15 hover:bg-white/25 text-white transition-colors ${isSyncing ? 'opacity-70 cursor-not-allowed' : ''}`}
                      title="Sync data from server"
                  >
                      <RefreshCw size={17} className={isSyncing ? 'animate-spin' : ''} />
                  </button>
              )}

              <button onClick={() => setIsSettingsOpen(true)} className="w-9 h-9 flex flex-shrink-0 items-center justify-center text-white bg-white/15 hover:bg-white/25 rounded-xl transition-colors" title="Settings">
                 <Settings size={17} />
              </button>
              <button onClick={onLogout} className="h-9 flex-shrink-0 flex items-center gap-1.5 px-2.5 sm:px-3 bg-white text-[#EC691F] hover:bg-[#FFF4EC] rounded-xl transition-colors text-xs font-extrabold shadow-sm">
                 <LogOut size={15} /> <span className="hidden sm:inline">Logout</span>
              </button>
           </div>
         </div>
         
         {/* Center: Search + Filter (Full roomy row on mobile, inline on desktop) */}
         <div className="flex-1 flex justify-center md:max-w-xl md:mx-4 md:order-2">
                <div className="flex items-center gap-2 w-full">
                    <form onSubmit={handleSearch} className="relative flex-1 min-w-0">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" size={15} />
                        <input 
                            type="text" 
                            placeholder="Search student roll number..." 
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            className="w-full pl-9 pr-3 py-2 bg-white text-zinc-900 rounded-xl text-xs sm:text-sm outline-none placeholder:text-zinc-400 shadow-sm focus:ring-2 focus:ring-white/40"
                        />
                    </form>
                    
                    <div className="relative flex-shrink-0">
                        <select 
                          value={filterType}
                          onChange={(e) => setFilterType(e.target.value)}
                          className="appearance-none pl-8 pr-3 py-2 bg-white/15 hover:bg-white/25 text-white border border-white/25 rounded-xl text-xs font-bold cursor-pointer outline-none"
                        >
                          <option value="ALL" className="text-zinc-900">All Categories</option>
                          <option value="Co-curricular Activities" className="text-zinc-900">Co-curricular</option>
                          <option value="Extracurricular Activities" className="text-zinc-900">Extra-curricular</option>
                        </select>
                        <Filter className="absolute left-2.5 top-1/2 -translate-y-1/2 text-white pointer-events-none" size={14} />
                    </div>
                </div>
         </div>
      </header>

      {/* 2. MAIN WORKSPACE */}
      <div className="flex-1 flex flex-col md:flex-row md:overflow-hidden relative">
         
         {/* MAIN AREA: List View (Flexible) */}
         <div className="flex-1 flex flex-col min-w-0 bg-zinc-50/70">
            
            {/* List Content */}
            <div className="flex-1 md:overflow-y-auto p-3.5 sm:p-6 pb-[calc(6rem+var(--sab))] md:pb-6">
                
                {/* Title and Stats */}
                <div className="flex flex-col items-start gap-2.5 mb-5 w-full">
                    
                    {/* Clean Orange & White Analytics Card */}
                    <div className="w-full bg-white rounded-2xl p-4 sm:p-5 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-4 border border-zinc-200 mb-2">
                        <div className="flex items-center gap-3.5">
                             <div className="bg-[#FFF4EC] p-3 rounded-xl border border-[#FAD4BD] flex-shrink-0">
                                 <Globe size={24} className="text-[#EC691F]" />
                             </div>
                             <div>
                                 <p className="text-[#EC691F] text-[10px] font-black uppercase tracking-widest mb-0.5">
                                     {user.year ? `${user.year} Year Overview` : 'Portal Overview'}
                                 </p>
                                 <div className="flex items-baseline gap-2 flex-wrap">
                                    <span className="text-zinc-900 font-black text-2xl sm:text-3xl leading-none">{globalAnalyticsData.totalAchievements}</span>
                                    <span className="text-xs font-semibold text-zinc-500">Total Achievements</span>
                                 </div>
                             </div>
                        </div>
                        
                        <div className="flex items-center gap-3 sm:gap-5 w-full md:w-auto overflow-x-auto pb-1 md:pb-0 hide-scrollbar">
                             <div className="flex items-center gap-2.5 bg-[#FFF4EC] pr-3.5 pl-1.5 py-1.5 rounded-full border border-[#FAD4BD] shrink-0">
                                 <div className="bg-[#EC691F] p-1.5 rounded-full">
                                    <Trophy size={14} className="text-white" />
                                 </div>
                                 <div className="flex flex-col">
                                    <span className="text-zinc-900 font-extrabold text-sm leading-tight">{globalAnalyticsData.totalWins}</span>
                                    <span className="text-[9px] text-[#B8490D] uppercase tracking-wider font-bold leading-tight">Wins</span>
                                 </div>
                             </div>

                             {globalAnalyticsData.topActivities.length > 0 && (
                                <div className="flex items-center gap-2 border-l border-zinc-200 pl-3 sm:pl-4 shrink-0">
                                     <div className="flex flex-col">
                                         <span className="text-[9px] text-zinc-500 uppercase tracking-widest font-bold mb-1 flex items-center gap-1"><Zap size={10} className="text-[#EC691F]"/> Top Activities</span>
                                         <div className="flex gap-1.5">
                                             {globalAnalyticsData.topActivities.map((act, i) => (
                                                 <div key={i} className="flex items-center gap-1 bg-zinc-100 px-2.5 py-1 rounded-lg border border-zinc-200">
                                                     <Star size={10} className="text-[#EC691F]" />
                                                     <span className="text-[10px] font-bold text-zinc-800 whitespace-nowrap">
                                                         {act.type} <span className="text-zinc-500 ml-0.5">({act.count})</span>
                                                     </span>
                                                 </div>
                                             ))}
                                         </div>
                                     </div>
                                </div>
                             )}
                        </div>
                    </div>

                    <div className="mt-1">
                        <h1 className="text-xl sm:text-2xl font-bold text-zinc-900 leading-tight">My Achievements</h1>
                        <p className="text-xs text-zinc-500 mt-0.5">Manage and track your academic achievements</p>
                    </div>

                    {/* Simple My Stats Summary */}
                    <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-bold text-zinc-500 uppercase tracking-wider mr-1">My Stats:</span>
                        <div className="flex items-center gap-1.5 px-2.5 py-1 bg-[#FFF4EC] rounded-lg border border-[#FAD4BD]">
                            <span className="text-sm font-extrabold text-[#EC691F]">{myAnalyticsData.totalAchievements}</span>
                            <span className="text-[10px] font-bold text-[#B8490D] uppercase tracking-wide">Total</span>
                        </div>

                        <div className="flex items-center gap-1.5 px-2.5 py-1 bg-emerald-50 rounded-lg border border-emerald-200">
                            <span className="text-sm font-extrabold text-emerald-700">{myAnalyticsData.totalWins}</span>
                            <span className="text-[10px] font-bold text-emerald-600 uppercase tracking-wide">Wins</span>
                        </div>
                        
                        <div className="flex items-center gap-1.5 px-2.5 py-1 bg-zinc-100 rounded-lg border border-zinc-200">
                            <span className="text-sm font-extrabold text-zinc-800">{filteredMyCertificates.filter(c => c.verified).length}</span>
                            <span className="text-[10px] font-bold text-zinc-500 uppercase tracking-wide">Verified</span>
                        </div>
                    </div>
                </div>

                {filteredMyCertificates.length === 0 ? (
                    <div className="flex flex-col items-center justify-center h-64 text-zinc-400 border-2 border-dashed border-zinc-200 rounded-2xl bg-white p-6 text-center">
                        <Award size={44} className="mb-3 text-[#EC691F]/30" />
                        <p className="font-semibold text-zinc-700">No certificates found.</p>
                        <p className="text-xs sm:text-sm mt-1">Tap + below to upload your first certificate.</p>
                    </div>
                ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4 sm:gap-5">
                        {filteredMyCertificates.map(cert => (
                            <div 
                               key={cert.id} 
                               onClick={() => { setSelectedCertId(cert.id); setSearchedUser(null); }}
                               className={`bg-white rounded-2xl border transition-all cursor-pointer group flex flex-col overflow-hidden hover:shadow-md active:scale-[0.99] ${selectedCertId === cert.id ? 'ring-2 ring-[#EC691F] border-transparent shadow-md' : 'border-zinc-200 hover:border-[#FAD4BD]'}`}
                            >
                                {/* Card Media */}
                                {cert.attachments && cert.attachments.length > 0 ? (
                                    <div className="w-full h-48 bg-zinc-100 relative">
                                        <CachedMedia attachment={cert.attachments[0]} className="w-full h-full object-cover" />
                                        <div className="absolute inset-0 bg-black/0 group-hover:bg-black/5 transition-colors" />
                                        <div className="absolute top-3 left-3 flex gap-1">
                                            {cert.attachments.every(a => isRemoteUrl(a.url)) ? (
                                                <div className="px-2 py-1 rounded-md text-[10px] font-bold uppercase tracking-wide bg-zinc-900/80 text-white flex items-center gap-1">
                                                    <CheckCircle2 size={10} /> Synced
                                                </div>
                                            ) : (
                                                <div className="px-2 py-1 rounded-md text-[10px] font-bold uppercase tracking-wide bg-[#EC691F] text-white flex items-center gap-1">
                                                    <WifiOff size={10} /> Local
                                                </div>
                                            )}
                                        </div>
                                        <div className={`absolute top-3 right-3 px-2.5 py-1 rounded-md text-[10px] font-bold uppercase tracking-wide shadow-sm ${cert.verified ? 'bg-emerald-600 text-white' : 'bg-white/95 text-zinc-700'}`}>
                                            {cert.verified ? 'Verified' : 'Pending'}
                                        </div>

                                    </div>
                                ) : (
                                    <div className="w-full h-48 bg-zinc-50 flex items-center justify-center text-zinc-300">
                                        <Award size={48} />
                                    </div>
                                )}

                                {/* Card Body */}
                                <div className="p-4 flex flex-col flex-1">
                                    <div className="mb-2">
                                        <h3 className="font-bold text-zinc-900 leading-tight line-clamp-1">{cert.title}</h3>
                                        <p className="text-xs text-zinc-500 mt-1 line-clamp-1">{cert.organizer}</p>
                                    </div>

                                    <div className="mt-auto flex items-center justify-between gap-2">
                                        <span className="px-2.5 py-1 rounded-md bg-[#FFF4EC] text-[#B8490D] text-[10px] font-bold uppercase tracking-wide truncate max-w-[65%]">{cert.type}</span>
                                        <span className="flex items-center gap-1 text-[11px] text-zinc-400 font-medium flex-shrink-0">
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
            <div className="fixed inset-0 z-30 lg:static lg:w-[480px] xl:w-[520px] bg-white border-l border-zinc-200 shadow-2xl lg:shadow-none flex flex-col animate-in slide-in-from-right duration-200 md:h-full overflow-y-auto">
                {searchedUser ? (
                    <div className="flex-1 overflow-y-auto p-4 sm:p-6 pt-[calc(var(--sat)+1rem)] pb-[calc(1.5rem+var(--sab))] relative">
                        {/* Header Actions */}
                        <div className="flex items-center justify-between mb-4">
                            <button onClick={handleCloseDetail} className="w-10 h-10 flex items-center justify-center text-zinc-500 hover:text-zinc-800 rounded-full hover:bg-zinc-100 transition-colors"><X size={20} /></button>
                            {onForceSync && (
                                <button
                                    onClick={handleSyncSearchedStudent}
                                    disabled={isSyncingStudent}
                                    className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border transition-colors ${
                                        isSyncingStudent
                                            ? 'bg-[#FFF4EC] text-[#B8490D] border-[#FAD4BD] cursor-not-allowed opacity-70'
                                            : 'bg-white text-zinc-700 border-zinc-200 hover:bg-[#FFF4EC] hover:text-[#EC691F] hover:border-[#FAD4BD]'
                                    }`}
                                    title={`Sync ${searchedUser.name}'s latest data`}
                                >
                                    <RefreshCw size={13} className={isSyncingStudent ? 'animate-spin' : ''} />
                                    {isSyncingStudent ? 'Syncing...' : 'Sync Student'}
                                </button>
                            )}
                        </div>

                        {/* Student Profile Card */}
                        <div className="bg-[#FFF4EC] rounded-2xl p-5 text-center border border-[#FAD4BD] mb-5">
                            <div className="w-14 h-14 bg-[#EC691F] rounded-2xl flex items-center justify-center text-white text-2xl font-black mx-auto mb-3 shadow-sm">
                                {searchedUser.name.charAt(0).toUpperCase()}
                            </div>
                            <h2 className="text-xl font-bold text-zinc-900">{searchedUser.name}</h2>
                            <p className="text-sm text-zinc-600 mt-0.5">{searchedUser.rollNumber}</p>
                            {searchedUser.bio && <p className="text-xs text-zinc-500 mt-2 italic">{searchedUser.bio}</p>}
                        </div>

                        {/* Student Stats */}
                        {(() => {
                            const totalCerts = searchedUserCertificates.length;
                            const verifiedCount = searchedUserCertificates.filter(c => c.verified).length;
                            const prizesWon = searchedUserCertificates.filter(c => c.achievementLevel && c.achievementLevel.trim() !== '').length;
                            return (
                                <div className="grid grid-cols-3 gap-2 mb-5">
                                    <div className="flex flex-col items-center p-3 bg-[#FFF4EC] rounded-xl border border-[#FAD4BD]">
                                        <span className="text-lg font-extrabold text-[#EC691F]">{totalCerts}</span>
                                        <span className="text-[10px] font-bold text-[#B8490D] uppercase tracking-wide">Total</span>
                                    </div>
                                    <div className="flex flex-col items-center p-3 bg-emerald-50 rounded-xl border border-emerald-200">
                                        <span className="text-lg font-extrabold text-emerald-700">{verifiedCount}</span>
                                        <span className="text-[10px] font-bold text-emerald-600 uppercase tracking-wide">Verified</span>
                                    </div>
                                    <div className="flex flex-col items-center p-3 bg-zinc-100 rounded-xl border border-zinc-200">
                                        <span className="text-lg font-extrabold text-zinc-800">{prizesWon}</span>
                                        <span className="text-[10px] font-bold text-zinc-500 uppercase tracking-wide">Prizes</span>
                                    </div>
                                </div>
                            );
                        })()}

                        {/* Certificates */}
                        {searchedUserCertificates.length === 0 ? (
                            <div className="flex flex-col items-center justify-center py-12 text-zinc-400 border-2 border-dashed border-zinc-200 rounded-2xl">
                                <Award size={36} className="mb-3 opacity-30" />
                                <p className="text-sm font-medium">No certificates yet</p>
                                <p className="text-xs mt-1">Tap Sync to load latest data</p>
                            </div>
                        ) : (
                            <div className="space-y-4">
                                {searchedUserCertificates.map(cert => {
                                    const remoteAtts = getRemoteAttachments(cert);
                                    return (
                                        <div key={cert.id} className="border border-zinc-200 rounded-xl overflow-hidden shadow-sm bg-white">
                                            {remoteAtts.length > 0 ? (
                                                <div className="rounded-t-xl overflow-hidden border-b border-zinc-100">
                                                    <MediaCarousel
                                                        attachments={remoteAtts}
                                                        onOpen={(idx) => openMediaViewer({ ...cert, attachments: remoteAtts }, idx)}
                                                        aspectRatio="video"
                                                    />
                                                </div>
                                            ) : cert.attachments.length > 0 ? (
                                                <div className="aspect-video bg-zinc-100 flex flex-col items-center justify-center text-zinc-400 text-xs gap-1 border-b border-zinc-100">
                                                    <RefreshCw size={20} className="opacity-50" />
                                                    <span>Sync to load images</span>
                                                </div>
                                            ) : null}

                                            <div className="p-3">
                                                <div className="flex items-start justify-between gap-2">
                                                    <div className="min-w-0">
                                                        <h4 className="font-bold text-sm text-zinc-900 leading-tight">{cert.title}</h4>
                                                        <p className="text-xs text-zinc-500 mt-0.5">{cert.organizer}</p>
                                                    </div>
                                                    <span className={`shrink-0 px-2 py-0.5 rounded text-[10px] font-bold uppercase ${cert.verified ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-800'}`}>
                                                        {cert.verified ? 'Verified' : 'Pending'}
                                                    </span>
                                                </div>
                                                <div className="flex items-center gap-2 mt-2 flex-wrap">
                                                    <span className="px-2 py-0.5 rounded bg-[#FFF4EC] text-[#B8490D] text-[10px] font-bold uppercase">{cert.type}</span>
                                                    <span className="flex items-center gap-1 text-[10px] text-zinc-400">
                                                        <Calendar size={10} />
                                                        {format(new Date(cert.fromDate), 'MMM yyyy')}
                                                    </span>
                                                    {cert.achievementLevel && (
                                                        <span className="text-[10px] text-[#EC691F] font-semibold">{cert.achievementLevel}</span>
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
                        <div className="px-4 sm:px-6 pb-3 pt-[calc(var(--sat)+0.75rem)] border-b border-zinc-200 flex justify-between items-center bg-[#EC691F] text-white z-10 sticky top-0">
                            <button onClick={handleCloseDetail} className="lg:hidden w-9 h-9 flex items-center justify-center text-white hover:bg-white/15 rounded-xl">
                                <ChevronLeft size={22} />
                            </button>
                            <div className="flex items-center gap-1.5 sm:gap-2 ml-auto">
                                <button onClick={() => handleShare(selectedCert)} className="flex items-center gap-1 px-2.5 py-1.5 bg-white/15 hover:bg-white/25 rounded-xl text-xs font-bold text-white transition-colors" title="Copy Public Link">
                                    <Share2 size={14} /> Share
                                </button>
                                <button onClick={() => openEditModal(selectedCert)} className="flex items-center gap-1 px-2.5 py-1.5 bg-white text-[#EC691F] hover:bg-[#FFF4EC] rounded-xl text-xs font-bold transition-colors shadow-sm">
                                    <Edit2 size={14} /> Edit
                                </button>
                                <button onClick={() => confirmDelete(selectedCert)} className="flex items-center gap-1 px-2.5 py-1.5 bg-red-600 hover:bg-red-700 text-white rounded-xl text-xs font-bold transition-colors shadow-sm">
                                    <Trash2 size={14} /> <span className="hidden sm:inline">Delete</span>
                                </button>
                                <button onClick={handleCloseDetail} className="p-2 text-white/80 hover:text-white hover:bg-white/15 rounded-xl transition-colors hidden lg:block">
                                    <X size={20} />
                                </button>
                            </div>
                        </div>

                        <div className="flex-1 overflow-y-auto p-4 sm:p-6 pb-[calc(1.5rem+var(--sab))]">
                            <div className="mb-5 rounded-xl overflow-hidden border border-zinc-200 shadow-sm">
                                {selectedCert.attachments.length > 0 ? (
                                    <MediaCarousel attachments={selectedCert.attachments} onOpen={(idx) => openMediaViewer(selectedCert, idx)} aspectRatio="video" />
                                ) : (
                                    <div className="aspect-video bg-zinc-50 flex items-center justify-center text-zinc-300">
                                        No media attached
                                    </div>
                                )}
                            </div>

                            <div className="mb-5">
                                <div className="flex items-start justify-between gap-3">
                                    <div>
                                        <h2 className="text-xl sm:text-2xl font-bold text-zinc-900 leading-snug">{selectedCert.title}</h2>
                                        <p className="text-[#EC691F] font-semibold mt-1 text-sm">{selectedCert.organizer}</p>
                                    </div>
                                    <div className={`shrink-0 px-2.5 py-1 rounded-md text-[10px] font-bold uppercase ${selectedCert.verified ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-800'}`}>
                                        {selectedCert.verified ? 'Verified' : 'Pending'}
                                    </div>
                                </div>
                            </div>

                            <div className="grid grid-cols-2 gap-3 mb-5">
                                <div className="p-3 bg-zinc-50 rounded-xl border border-zinc-200/80">
                                    <p className="text-[10px] text-zinc-400 font-bold uppercase tracking-wider mb-1">Category</p>
                                    <p className="text-xs sm:text-sm font-semibold text-zinc-800 leading-tight">{selectedCert.category}</p>
                                </div>
                                <div className="p-3 bg-zinc-50 rounded-xl border border-zinc-200/80">
                                    <p className="text-[10px] text-zinc-400 font-bold uppercase tracking-wider mb-1">Activity Type</p>
                                    <p className="text-xs sm:text-sm font-semibold text-zinc-800 leading-tight">{selectedCert.type}</p>
                                </div>
                                <div className="p-3 bg-zinc-50 rounded-xl border border-zinc-200/80">
                                    <p className="text-[10px] text-zinc-400 font-bold uppercase tracking-wider mb-1">Date</p>
                                    <p className="text-xs sm:text-sm font-semibold text-zinc-800 leading-tight">{format(new Date(selectedCert.fromDate), 'dd MMM yyyy')}</p>
                                </div>
                                {selectedCert.achievementLevel && (
                                    <div className="p-3 bg-[#FFF4EC] rounded-xl border border-[#FAD4BD]">
                                        <p className="text-[10px] text-[#B8490D] font-bold uppercase tracking-wider mb-1">Achievement</p>
                                        <p className="text-xs sm:text-sm font-bold text-[#EC691F] leading-tight">{selectedCert.achievementLevel}</p>
                                    </div>
                                )}
                            </div>
                            
                            <div className="mb-5">
                                <h4 className="text-sm font-bold text-zinc-900 mb-2">Description</h4>
                                <div className="p-3.5 bg-zinc-50 rounded-xl border border-zinc-200/80 text-sm text-zinc-700 leading-relaxed whitespace-pre-wrap">
                                    {selectedCert.description}
                                </div>
                            </div>

                            <div className="space-y-3">
                                {selectedCert.referenceLink && (
                                    <a 
                                        href={selectedCert.referenceLink} 
                                        target="_blank" 
                                        rel="noreferrer"
                                        className="flex items-center gap-2 text-[#B8490D] hover:text-[#EC691F] text-sm font-semibold p-3 bg-[#FFF4EC] rounded-xl border border-[#FAD4BD] transition-colors"
                                    >
                                        <LinkIcon size={16} /> Open Reference Link
                                    </a>
                                )}
                                <div className="pt-4 border-t border-zinc-100 text-center">
                                    <p className="text-[10px] text-zinc-400">Uploaded on {format(new Date(selectedCert.uploadDate), 'PPpp')}</p>
                                </div>
                            </div>
                        </div>
                    </div>
                )}
            </div>
          )}
         </div>

      {/* SETTINGS MODAL */}
      {isSettingsOpen && (
        <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4">
            <div className="bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl w-full max-w-md max-h-[92dvh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-200">
                <div className="flex justify-between items-center px-5 py-4 bg-[#EC691F] text-white flex-shrink-0">
                    <h3 className="font-bold text-lg">Settings</h3>
                    <button onClick={() => setIsSettingsOpen(false)} className="text-white hover:bg-white/15 p-1.5 rounded-full"><X size={20}/></button>
                </div>
                
                <form onSubmit={handleSaveSettings} className="p-5 pb-[calc(1.25rem+var(--sab))] space-y-5 overflow-y-auto">
                    <div className="space-y-3">
                        <h4 className="text-xs font-bold text-zinc-500 uppercase tracking-wider">My Profile</h4>
                        <div className="space-y-3">
                            <div>
                                <label className="block text-xs font-medium text-zinc-700 mb-1">Full Name</label>
                                <input 
                                    type="text" 
                                    value={profileForm.name} 
                                    onChange={e => setProfileForm({...profileForm, name: e.target.value})}
                                    className="w-full px-3 py-2.5 rounded-xl bg-zinc-50 border border-zinc-200 text-sm focus:border-[#EC691F] focus:ring-2 focus:ring-[#EC691F]/15 outline-none"
                                />
                            </div>
                            <div>
                                <label className="block text-xs font-medium text-zinc-700 mb-1">Email Address</label>
                                <input 
                                    type="email" 
                                    value={profileForm.email} 
                                    onChange={e => setProfileForm({...profileForm, email: e.target.value})}
                                    className="w-full px-3 py-2.5 rounded-xl bg-zinc-50 border border-zinc-200 text-sm focus:border-[#EC691F] focus:ring-2 focus:ring-[#EC691F]/15 outline-none"
                                />
                            </div>
                            <div>
                                 <label className="block text-xs font-medium text-zinc-700 mb-1">Mobile Number</label>
                                 <input 
                                    type="tel" 
                                    value={profileForm.mobile} 
                                    onChange={e => setProfileForm({...profileForm, mobile: e.target.value})}
                                    className="w-full px-3 py-2.5 rounded-xl bg-zinc-50 border border-zinc-200 text-sm focus:border-[#EC691F] focus:ring-2 focus:ring-[#EC691F]/15 outline-none"
                                />
                            </div>
                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <label className="block text-xs font-medium text-zinc-700 mb-1">Year</label>
                                    <select 
                                        value={profileForm.year} 
                                        onChange={e => setProfileForm({...profileForm, year: e.target.value})}
                                        className="w-full px-3 py-2.5 rounded-xl bg-zinc-50 border border-zinc-200 text-sm focus:border-[#EC691F] outline-none"
                                    >
                                        <option value="1st">1st Year</option>
                                        <option value="2nd">2nd Year</option>
                                        <option value="3rd">3rd Year</option>
                                        <option value="4th">4th Year</option>
                                        <option value="Passed Out">Passed Out</option>
                                    </select>
                                </div>
                                <div>
                                    <label className="block text-xs font-medium text-zinc-700 mb-1">Branch</label>
                                    <select 
                                        value={profileForm.branch} 
                                        onChange={e => setProfileForm({...profileForm, branch: e.target.value})}
                                        className="w-full px-3 py-2.5 rounded-xl bg-zinc-50 border border-zinc-200 text-sm focus:border-[#EC691F] outline-none"
                                    >
                                        <option value="AI&ML">AI&amp;ML</option>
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
                                 <label className="block text-xs font-medium text-zinc-700 mb-1">Bio / About</label>
                                 <textarea 
                                    rows={2}
                                    value={profileForm.bio} 
                                    onChange={e => setProfileForm({...profileForm, bio: e.target.value})}
                                    className="w-full px-3 py-2.5 rounded-xl bg-zinc-50 border border-zinc-200 text-sm focus:border-[#EC691F] outline-none resize-none"
                                />
                            </div>
                        </div>
                    </div>

                    <div className="pt-2 flex gap-3">
                        <button type="button" onClick={() => setIsSettingsOpen(false)} className="flex-1 min-h-[44px] py-2.5 rounded-xl border border-zinc-200 text-sm font-bold text-zinc-600 hover:bg-zinc-50">Cancel</button>
                        <button type="submit" className="flex-1 min-h-[44px] py-2.5 rounded-xl bg-[#EC691F] hover:bg-[#D35814] text-white text-sm font-bold shadow-sm">
                            Save Changes
                        </button>
                    </div>
                </form>
            </div>
        </div>
      )}

      {/* --- ADD/EDIT MODAL --- */}
      {isModalOpen && (
        <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4">
           <div className="bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl w-full max-w-lg max-h-[92dvh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-200">
              <div className="flex justify-between items-center px-5 py-4 bg-[#EC691F] text-white flex-shrink-0">
                 <h3 className="font-bold text-lg">{isEditing ? 'Edit Achievement' : 'Add Achievement'}</h3>
                 <button onClick={() => setIsModalOpen(false)} className="text-white hover:bg-white/15 p-1.5 rounded-full"><X size={20}/></button>
              </div>
              <form onSubmit={handleSubmitCertificate} className="p-5 pb-[calc(1.25rem+var(--sab))] space-y-4 overflow-y-auto">
                  <div>
                     <label className="block text-xs font-bold text-zinc-500 uppercase mb-2">1. Select Sector</label>
                     <div className="grid grid-cols-2 gap-2">
                        {Object.keys(ACTIVITY_CATEGORIES).map(cat => (
                            <button key={cat} type="button" onClick={() => setFormData({...formData, category: cat, type: ''})} className={`min-h-[44px] py-2.5 px-2 rounded-xl text-xs font-bold border transition-all ${formData.category === cat ? 'border-[#EC691F] bg-[#FFF4EC] text-[#B8490D]' : 'border-zinc-200 bg-zinc-50 text-zinc-600'}`}>{cat}</button>
                        ))}
                     </div>
                  </div>
                  <div>
                     <select required value={formData.type} onChange={e => setFormData({...formData, type: e.target.value})} className="w-full px-3.5 py-3 rounded-xl bg-zinc-50 border border-zinc-200 focus:bg-white focus:border-[#EC691F] outline-none text-sm">
                        <option value="" disabled>Select from {formData.category}</option>
                        {/* @ts-ignore */}
                        {ACTIVITY_CATEGORIES[formData.category]?.map((item: string) => (<option key={item} value={item}>{item}</option>))}
                     </select>
                  </div>
                  
                  <div className="space-y-3.5">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                          <input type="text" placeholder="Topic / Title" required value={formData.title} onChange={e => setFormData({...formData, title: e.target.value})} className="sm:col-span-2 px-3 py-2.5 rounded-xl bg-zinc-50 border border-zinc-200 focus:border-[#EC691F] outline-none text-sm" />
                          <select required value={formData.academicYear} onChange={e => setFormData({...formData, academicYear: e.target.value})} className="sm:col-span-1 px-3 py-2.5 rounded-xl bg-zinc-50 border border-zinc-200 focus:border-[#EC691F] text-sm outline-none">
                              <option value="1st">1st Year</option>
                              <option value="2nd">2nd Year</option>
                              <option value="3rd">3rd Year</option>
                              <option value="4th">4th Year</option>
                          </select>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <input type="text" placeholder={dynamicLabels.organizerLabel} required value={formData.organizer} onChange={e => setFormData({...formData, organizer: e.target.value})} className="w-full px-3 py-2.5 rounded-xl bg-zinc-50 border border-zinc-200 focus:border-[#EC691F] outline-none text-sm" />
                          <input type="text" placeholder={dynamicLabels.achievementLabel} value={formData.achievementLevel} onChange={e => setFormData({...formData, achievementLevel: e.target.value})} className="w-full px-3 py-2.5 rounded-xl bg-zinc-50 border border-zinc-200 focus:border-[#EC691F] outline-none text-sm" />
                      </div>
                      <input type="url" placeholder="Reference Link (Optional)" value={formData.referenceLink} onChange={e => setFormData({...formData, referenceLink: e.target.value})} className="w-full px-3 py-2.5 rounded-xl bg-zinc-50 border border-zinc-200 focus:border-[#EC691F] outline-none text-sm" />
                      <div className="grid grid-cols-2 gap-3">
                          <div>
                            <label className="block text-[10px] font-bold text-zinc-500 uppercase mb-1">From Date</label>
                            <input type="date" required value={formData.fromDate} onChange={e => setFormData({...formData, fromDate: e.target.value})} className="w-full px-2.5 py-2.5 rounded-xl bg-zinc-50 border border-zinc-200 focus:border-[#EC691F] outline-none text-sm" />
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold text-zinc-500 uppercase mb-1">To Date</label>
                            <input type="date" required value={formData.toDate} onChange={e => setFormData({...formData, toDate: e.target.value})} className="w-full px-2.5 py-2.5 rounded-xl bg-zinc-50 border border-zinc-200 focus:border-[#EC691F] outline-none text-sm" />
                          </div>
                      </div>
                      <textarea placeholder="Description" rows={3} required value={formData.description} onChange={e => setFormData({...formData, description: e.target.value})} className="w-full px-3 py-2.5 rounded-xl bg-zinc-50 border border-zinc-200 focus:border-[#EC691F] outline-none text-sm resize-none" />
                  </div>

                  {/* Upload Area */}
                  <div className="space-y-2">
                    <label className="block text-xs font-bold text-zinc-500 uppercase">Attachments</label>
                    <div className="border-2 border-dashed border-[#FAD4BD] rounded-xl p-3 text-center bg-[#FFF9F5] hover:bg-[#FFF4EC] transition-colors relative group">
                        <input type="file" multiple accept="image/*,video/*" id="modal-upload" className="hidden" onChange={handleFileSelection} />
                        <label htmlFor="modal-upload" className="cursor-pointer flex flex-row items-center justify-center gap-2 w-full py-1">
                            <div className="p-2 bg-[#FFE8D6] text-[#EC691F] rounded-full"><Upload size={16} /></div>
                            <div className="text-xs text-[#B8490D] font-bold">Tap to upload certificate</div>
                        </label>
                    </div>
                    {attachments.length > 0 && (
                      <div className="grid grid-cols-4 sm:grid-cols-5 gap-2 mt-2">
                        {attachments.map(file => (
                          <div key={file.id} className="relative aspect-square rounded-lg overflow-hidden border border-zinc-200 bg-zinc-100 group/item">
                             {file.type === 'video' ? (
                                <video src={file.url} className="w-full h-full object-cover"/>
                             ) : (
                                <img src={file.url} className="w-full h-full object-cover"/>
                             )}
                             <div className="absolute bottom-1 left-1 bg-emerald-600 text-white text-[8px] font-bold uppercase px-1 py-0.5 rounded flex items-center gap-0.5">
                                <CheckCircle2 size={8} /> Ready
                             </div>
                             <button type="button" onClick={() => removeAttachment(file.id)} className="absolute top-1 right-1 bg-black/75 text-white rounded-full p-1 z-20 opacity-100 sm:opacity-0 sm:group-hover/item:opacity-100 transition-opacity"><X size={11} /></button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <button type="submit" disabled={isUploading} className="w-full min-h-[48px] bg-[#EC691F] hover:bg-[#D35814] disabled:bg-zinc-400 text-white font-bold py-3.5 rounded-xl shadow-sm mt-2 flex justify-center items-center gap-2">
                    {isUploading ? <><Loader2 className="animate-spin" size={18} /> Submitting &amp; Uploading...</> : (isEditing ? 'Update Achievement' : 'Submit Achievement')}
                  </button>
              </form>
           </div>
        </div>
      )}

      {/* --- DELETE CONFIRMATION MODAL --- */}
      {certToDelete && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6 text-center animate-in zoom-in-95 duration-200">
            <div className="w-12 h-12 bg-red-50 text-red-600 rounded-full flex items-center justify-center mx-auto mb-4">
              <AlertTriangle size={24} />
            </div>
            <h3 className="text-lg font-bold text-zinc-900 mb-2">Delete Certificate?</h3>
            <p className="text-sm text-zinc-500 mb-6">"{certToDelete.title}" will be permanently deleted. This action cannot be undone.</p>
            <div className="flex gap-3">
              <button onClick={() => setCertToDelete(null)} className="flex-1 min-h-[44px] py-2.5 rounded-xl border border-zinc-200 text-sm font-bold text-zinc-600 hover:bg-zinc-50">Cancel</button>
              <button onClick={executeDelete} className="flex-1 min-h-[44px] py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-bold">Delete</button>
            </div>
          </div>
        </div>
      )}

      {/* --- MEDIA VIEWER (FULLSCREEN WITH SWIPE) --- */}
      {viewingCert && (
        <div
          className="fixed inset-0 z-[100] bg-black/95 flex flex-col items-center justify-center p-4 pt-[calc(var(--sat)+1rem)] pb-[calc(1rem+var(--sab))]"
          onTouchStart={(e) => {
            const t = e.touches[0];
            if (t) viewerTouchStart.current = { x: t.clientX, y: t.clientY };
          }}
          onTouchEnd={(e) => {
            if (!viewerTouchStart.current) return;
            const t = e.changedTouches[0];
            if (!t) return;
            const dx = t.clientX - viewerTouchStart.current.x;
            const dy = t.clientY - viewerTouchStart.current.y;
            viewerTouchStart.current = null;
            if (Math.abs(dy) > 90 && Math.abs(dy) > Math.abs(dx)) {
              setViewingCert(null);
            } else if (Math.abs(dx) > 50 && viewingCert.attachments.length > 1) {
              if (dx < 0) setActiveSlideIndex(prev => (prev + 1) % viewingCert.attachments.length);
              else setActiveSlideIndex(prev => (prev - 1 + viewingCert.attachments.length) % viewingCert.attachments.length);
            }
          }}
        >
          <button onClick={() => setViewingCert(null)} className="absolute top-[calc(var(--sat)+0.75rem)] right-4 text-white hover:text-zinc-300 p-2 z-10"><X size={28} /></button>
          {viewingCert.attachments[activeSlideIndex]?.type === 'video' ? (
            <CachedMedia attachment={viewingCert.attachments[activeSlideIndex]} controls className="max-h-[80dvh] max-w-full rounded shadow-2xl" />
          ) : (
            <CachedMedia attachment={viewingCert.attachments[activeSlideIndex]} className="max-h-[80dvh] max-w-full rounded shadow-2xl object-contain" />
          )}
          {viewingCert.attachments.length > 1 && (
            <div className="flex items-center gap-4 mt-4">
              <button onClick={() => setActiveSlideIndex(prev => (prev - 1 + viewingCert.attachments.length) % viewingCert.attachments.length)} className="p-2 text-white hover:bg-white/10 rounded-full"><ChevronLeft size={24} /></button>
              <span className="text-white text-sm font-medium">{activeSlideIndex + 1} / {viewingCert.attachments.length}</span>
              <button onClick={() => setActiveSlideIndex(prev => (prev + 1) % viewingCert.attachments.length)} className="p-2 text-white hover:bg-white/10 rounded-full"><ChevronRight size={24} /></button>
            </div>
          )}
          <p className="text-white mt-3 font-medium text-center text-sm px-4">{viewingCert.title}</p>
        </div>
      )}

      {/* --- FLOATING ACTION BUTTON --- */}
      <button 
        onClick={openAddModal}
        className="fixed bottom-[calc(1.25rem+var(--sab))] right-5 z-20 bg-[#EC691F] hover:bg-[#D35814] active:scale-95 text-white w-14 h-14 rounded-full flex items-center justify-center shadow-lg transition-all"
        title="Add Achievement"
      >
        <Plus size={28} />
      </button>

    </div>
  );
};