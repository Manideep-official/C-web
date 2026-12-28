import React, { useState, useMemo, useEffect, useRef } from 'react';
import { User, Certificate, Attachment } from '../types';
import { Upload, Award, Search, Filter, Plus, X, Video, Calendar, Edit2, Trash2, ChevronLeft, ChevronRight, Loader2, CheckCircle2, WifiOff, Link as LinkIcon, RefreshCw, Menu, Layers } from 'lucide-react';
import { format, isSameMonth, compareDesc } from 'date-fns';
import { api } from '../services/api'; 
import { saveFileLocal } from '../services/persistence';
import { showNotice } from '../services/notify';
import { ACTIVITY_CATEGORIES } from '../constants';
import { CachedMedia } from './CachedMedia';
import { CustomSelect, SelectOption } from './CustomSelect';
import { AboutOctoideModal } from './AboutOctoide';
import { PortalSidebarDrawer } from './PortalSidebarDrawer';
import { ConfirmDialog } from './ConfirmDialog';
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
  const [isAboutOpen, setIsAboutOpen] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isLogoutConfirmOpen, setIsLogoutConfirmOpen] = useState(false);
  const [filterSector, setFilterSector] = useState<string>('ALL');
  const [filterType, setFilterType] = useState<string>('ALL');

  const handleSectorFilterChange = (nextSector: string) => {
    setFilterSector(nextSector);
    setFilterType('ALL');
  };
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
  const [searchedUserCertificates, setSearchedUserCertificates] = useState<Certificate[]>([]);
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

  useEffect(() => {
    setProfileForm({
      name: user.name,
      email: user.email || '',
      bio: user.bio || '',
      mobile: user.mobile || '',
      year: user.year || '1st',
      branch: user.branch || 'AI&ML',
    });
  }, [user.name, user.email, user.bio, user.mobile, user.year, user.branch]);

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
    isLogoutConfirmOpen,
    isModalOpen,
    isSettingsOpen,
    isAboutOpen,
    isSidebarOpen,
    selectedCertId,
    searchedUser
  });

  useEffect(() => {
    stateRef.current = {
      viewingCert, certToDelete, isLogoutConfirmOpen, isModalOpen, isSettingsOpen, isAboutOpen, isSidebarOpen, selectedCertId, searchedUser
    };
  }, [viewingCert, certToDelete, isLogoutConfirmOpen, isModalOpen, isSettingsOpen, isAboutOpen, isSidebarOpen, selectedCertId, searchedUser]);

  // Mobile Native Back Button Handling
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    const listenerPromise = CapApp.addListener('backButton', () => {
      const s = stateRef.current;
      if (s.viewingCert) setViewingCert(null);
      else if (s.certToDelete) setCertToDelete(null);
      else if (s.isLogoutConfirmOpen) setIsLogoutConfirmOpen(false);
      else if (s.isAboutOpen) setIsAboutOpen(false);
      else if (s.isModalOpen) setIsModalOpen(false);
      else if (s.isSettingsOpen) setIsSettingsOpen(false);
      else if (s.isSidebarOpen) setIsSidebarOpen(false);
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

  // Desktop Keyboard Navigation (Escape to close, Arrow keys in viewer)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const s = stateRef.current;
      if (e.key === 'Escape') {
        if (s.viewingCert) setViewingCert(null);
        else if (s.certToDelete) setCertToDelete(null);
        else if (s.isLogoutConfirmOpen) setIsLogoutConfirmOpen(false);
        else if (s.isAboutOpen) setIsAboutOpen(false);
        else if (s.isModalOpen) setIsModalOpen(false);
        else if (s.isSettingsOpen) setIsSettingsOpen(false);
        else if (s.isSidebarOpen) setIsSidebarOpen(false);
        else if (s.selectedCertId) setSelectedCertId(null);
        else if (s.searchedUser) setSearchedUser(null);
      } else if (s.viewingCert && s.viewingCert.attachments.length > 1) {
        if (e.key === 'ArrowRight') {
          setActiveSlideIndex(prev => (prev + 1) % s.viewingCert!.attachments.length);
        } else if (e.key === 'ArrowLeft') {
          setActiveSlideIndex(prev => (prev - 1 + s.viewingCert!.attachments.length) % s.viewingCert!.attachments.length);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // --- DERIVED DATA ---
  
  const myCertificates = useMemo(() => certificates.filter(c => c.studentId === user.id && !c.isDeleted).sort((a,b) => compareDesc(new Date(a.fromDate), new Date(b.fromDate))), [certificates, user.id]);
  const currentMonthCerts = useMemo(() => myCertificates.filter(c => isSameMonth(new Date(c.uploadDate), new Date())).length, [myCertificates]);
  const currentLevel = Math.max(1, Math.floor(currentMonthCerts / 2) + 1);

  const matchesCategoryFilters = (c: Certificate) => {
    if (filterSector !== 'ALL') {
      const sectorItems = ACTIVITY_CATEGORIES[filterSector as keyof typeof ACTIVITY_CATEGORIES] || [];
      if (c.category !== filterSector && !sectorItems.includes(c.type)) {
        return false;
      }
    }
    if (filterType !== 'ALL' && c.type !== filterType) {
      return false;
    }
    return true;
  };

  const sectorFilterOptions: SelectOption[] = useMemo(() => {
    const coCount = myCertificates.filter(
      (c) =>
        c.category === 'Co-curricular Activities' ||
        ACTIVITY_CATEGORIES['Co-curricular Activities'].includes(c.type)
    ).length;
    const extraCount = myCertificates.filter(
      (c) =>
        c.category === 'Extracurricular Activities' ||
        ACTIVITY_CATEGORIES['Extracurricular Activities'].includes(c.type)
    ).length;
    return [
      { value: 'ALL', label: `All Sectors (${myCertificates.length})` },
      { value: 'Co-curricular Activities', label: `Co-curricular (${coCount})` },
      { value: 'Extracurricular Activities', label: `Extracurricular (${extraCount})` },
    ];
  }, [myCertificates]);

  const activityTypeOptions: SelectOption[] = useMemo(() => {
    const opts: SelectOption[] = [
      {
        value: 'ALL',
        label: filterSector === 'ALL' ? 'All Activities' : 'All in Sector',
      },
    ];
    if (filterSector === 'ALL' || filterSector === 'Co-curricular Activities') {
      ACTIVITY_CATEGORIES['Co-curricular Activities'].forEach((item) => {
        opts.push({
          value: item,
          label: item,
          group: filterSector === 'ALL' ? 'Co-curricular Activities' : undefined,
        });
      });
    }
    if (filterSector === 'ALL' || filterSector === 'Extracurricular Activities') {
      ACTIVITY_CATEGORIES['Extracurricular Activities'].forEach((item) => {
        opts.push({
          value: item,
          label: item,
          group: filterSector === 'ALL' ? 'Extracurricular Activities' : undefined,
        });
      });
    }
    return opts;
  }, [filterSector]);
  
  const filteredMyCertificates = useMemo(() => {
    return myCertificates.filter(matchesCategoryFilters);
  }, [myCertificates, filterSector, filterType]);

  const globalAnalyticsData = useMemo(() => {
    const typeCounts: Record<string, number> = {};
    filteredMyCertificates.forEach(c => {
      typeCounts[c.type] = (typeCounts[c.type] || 0) + 1;
    });

    const topActivities = Object.entries(typeCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([type, count]) => ({ type, count }));

    return {
      totalAchievements: filteredMyCertificates.length,
      totalWins: filteredMyCertificates.filter(c => c.achievementLevel && c.achievementLevel.trim() !== '').length,
      topActivities,
    };
  }, [filteredMyCertificates]);

  const myAnalyticsData = useMemo(() => {
    const totalAchievements = filteredMyCertificates.length;
    const totalWins = filteredMyCertificates.filter(c => c.achievementLevel && c.achievementLevel.trim() !== '').length;
    return { totalAchievements, totalWins };
  }, [filteredMyCertificates]);

  const selectedCert = useMemo(() => myCertificates.find(c => c.id === selectedCertId), [myCertificates, selectedCertId]);

  const isSafeHttpUrl = (url?: string) => Boolean(url && /^https?:\/\//i.test(url.trim()));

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

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchQuery.trim();
    if (!q) {
      setSearchedUser(null);
      setSearchedUserCertificates([]);
      return;
    }
    setIsSyncingStudent(true);
    try {
      const res = await api.searchStudentByRoll(q);
      setSearchedUser(res.user);
      setSearchedUserCertificates(
        res.certificates.sort((a, b) => compareDesc(new Date(a.fromDate), new Date(b.fromDate)))
      );
      setSelectedCertId(null);
    } catch (err: any) {
      if (err?.isRouteMissing) {
        const found = allUsers.find(
          (u) => u.rollNumber.toUpperCase() === q.toUpperCase() && u.role === 'STUDENT'
        );
        if (found) {
          setSearchedUser(found);
          setSearchedUserCertificates(
            certificates
              .filter((c) => c.studentId === found.id && !c.isDeleted)
              .sort((a, b) => compareDesc(new Date(a.fromDate), new Date(b.fromDate)))
          );
          setSelectedCertId(null);
          return;
        }
      }
      showNotice(err?.message || 'Student not found with this Roll Number', {
        title: 'Not Found',
        tone: 'error',
      });
      setSearchedUser(null);
      setSearchedUserCertificates([]);
    } finally {
      setIsSyncingStudent(false);
    }
  };

  const clearSearch = () => {
    setSearchQuery('');
    setSearchedUser(null);
    setSearchedUserCertificates([]);
  };

  const handleSyncSearchedStudent = async () => {
    if (!searchedUser || isSyncingStudent) return;
    setIsSyncingStudent(true);
    try {
      const res = await api.searchStudentByRoll(searchedUser.rollNumber);
      setSearchedUser(res.user);
      setSearchedUserCertificates(
        res.certificates.sort((a, b) => compareDesc(new Date(a.fromDate), new Date(b.fromDate)))
      );
    } catch (_) {
      showNotice('Failed to refresh student records.', { tone: 'error' });
    } finally {
      setIsSyncingStudent(false);
    }
  };

  const handleCloseDetail = () => {
      setSelectedCertId(null);
      setSearchedUser(null);
      setSearchedUserCertificates([]);
  };

  const handleSaveSettings = (e: React.FormEvent) => {
    e.preventDefault();
    const { email: _ignoredEmail, ...safeProfile } = profileForm;
    onUpdateProfile(safeProfile);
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
    const rawFiles: File[] = Array.from(e.target.files);
    e.target.value = '';
    const maxBytes = 25 * 1024 * 1024;
    const files = rawFiles.filter((f) => {
      if (f.size > maxBytes) {
        showNotice(`${f.name} exceeds the 25 MB upload limit.`, { tone: 'error' });
        return false;
      }
      return true;
    });
    if (files.length === 0) return;
    
    // Only do local preview — NO server upload yet
    const tempAttachments: UploadingAttachment[] = await Promise.all(files.map(async (file) => {
      const id =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      // Persistent Local Save to IndexedDB immediately (for offline resilience)
      const localUrl = await saveFileLocal(file, id);
      return {
        id: id,
        url: localUrl,
        fileName: file.name,
        mimeType: file.type,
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
    if (!formData.type) { showNotice('Please select an Activity Type.', { tone: 'error' }); return; }
    if (attachments.length === 0) { showNotice('Please upload at least one file.', { tone: 'error' }); return; }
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
      const newId =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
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
    <div className="min-h-screen-safe h-desktop-safe flex flex-col bg-white text-zinc-800 font-sans md:overflow-hidden">
      
      {/* 1. CLEAN HEADER (Menu Sidebar + Brand + Search & Filter) */}
      <header className="bg-[#EC691F] text-white shadow-sm flex-shrink-0 z-30 px-3 sm:px-6 pt-[calc(var(--sat)+0.65rem)] pb-3 flex flex-col md:flex-row md:items-center md:justify-between gap-2.5 sticky top-0">
         <div className="flex items-center justify-between gap-2">
           <div className="flex items-center gap-2.5 min-w-0">
             <button
               type="button"
               onClick={() => setIsSidebarOpen(true)}
               aria-label="Open Menu"
               className="w-9 h-9 flex items-center justify-center rounded-xl bg-white/15 hover:bg-white/25 text-white flex-shrink-0 transition-colors"
             >
               <Menu size={20} />
             </button>
             <div className="flex items-center gap-2 flex-shrink-0 cursor-pointer hover:opacity-90 transition-opacity min-w-0" onClick={handleCloseDetail}>
               <div className="w-8 h-8 bg-white rounded-xl flex items-center justify-center shadow-sm overflow-hidden p-0.5 flex-shrink-0">
                   <img src="/logo.png" alt="Logo" className="w-full h-full object-contain rounded-lg" />
               </div>
               <div className="min-w-0">
                 <span className="font-black text-lg tracking-tight text-white app-logo block leading-none">C-web</span>
                 <span className="text-[10px] font-semibold text-white/80 block md:hidden truncate">{user.rollNumber}</span>
               </div>
             </div>
           </div>

           {!isOnline && (
             <div className="flex items-center gap-1 px-2.5 py-1 bg-white/20 text-white text-[10px] font-bold rounded-full md:order-3">
               <WifiOff size={12} /> <span>Offline</span>
             </div>
           )}
         </div>
         
         {/* Student Roll Number Search */}
         <div className="flex-1 flex justify-center md:max-w-md md:mx-4 md:order-2">
                <form onSubmit={handleSearch} className="relative w-full">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" size={15} />
                    <input 
                        type="text" 
                        placeholder="Search student roll number..." 
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        className="w-full pl-9 pr-3 py-2 bg-white text-zinc-900 rounded-xl text-xs sm:text-sm outline-none placeholder:text-zinc-400 shadow-sm focus:ring-2 focus:ring-white/40"
                    />
                </form>
         </div>

         {/* Desktop Header Actions */}
         <div className="hidden md:flex items-center gap-2.5 flex-shrink-0 md:order-4">
           {onForceSync && (
             <button
               type="button"
               disabled={isSyncing}
               onClick={() => onForceSync()}
               className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/15 hover:bg-white/25 disabled:opacity-70 text-white text-xs font-bold transition-colors"
               title="Sync latest achievements"
             >
               <RefreshCw size={14} className={isSyncing ? 'animate-spin' : ''} />
               <span>{isSyncing ? 'Syncing...' : 'Sync'}</span>
             </button>
           )}
           <button
             type="button"
             onClick={openAddModal}
             className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white text-[#EC691F] hover:bg-[#FFF4EC] text-xs font-extrabold shadow-sm transition-colors"
           >
             <Plus size={16} />
             <span>Add Achievement</span>
           </button>
         </div>
      </header>

      {/* 2. MAIN WORKSPACE */}
      <div className="flex-1 flex flex-col md:flex-row md:overflow-hidden relative">
         
         {/* MAIN AREA: List View (Clean home screen without stats container) */}
         <div className="flex-1 flex flex-col min-w-0 bg-zinc-50/70">
            
            {/* List Content */}
            <div className="flex-1 md:overflow-y-auto p-3.5 sm:p-6 pb-[calc(6rem+var(--sab))] md:pb-8">
                <div className="max-w-[1600px] mx-auto">
                
                <div className="mb-3.5">
                    <h1 className="text-xl sm:text-2xl font-bold text-zinc-900 leading-tight">My Achievements</h1>
                    <p className="text-xs text-zinc-500 mt-0.5">Manage and track your academic achievements</p>
                </div>

                {/* Dual Sector & Activity Type Filter Bar */}
                <div className="bg-white rounded-2xl p-2.5 sm:p-3 border border-zinc-200 shadow-sm mb-4 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <CustomSelect
                      title="Select Sector"
                      value={filterSector}
                      onChange={handleSectorFilterChange}
                      options={sectorFilterOptions}
                      icon={<Layers size={15} className="text-[#EC691F]" />}
                    />
                    <CustomSelect
                      title="Select Activity Type"
                      value={filterType}
                      onChange={setFilterType}
                      options={activityTypeOptions}
                      icon={<Filter size={15} className="text-[#EC691F]" />}
                      searchable
                    />
                </div>

                {filteredMyCertificates.length === 0 ? (
                    <div className="flex flex-col items-center justify-center h-64 text-zinc-400 border-2 border-dashed border-zinc-200 rounded-2xl bg-white p-6 text-center">
                        <Award size={44} className="mb-3 text-[#EC691F]/30" />
                        <p className="font-semibold text-zinc-700">No certificates found.</p>
                        <p className="text-xs sm:text-sm mt-1">Click Add Achievement to upload your first certificate.</p>
                    </div>
                ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-4 sm:gap-5">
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
                                        <div className="absolute inset-0 bg-black/0 group-hover/media:bg-black/5 transition-colors" />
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
                                {isSafeHttpUrl(selectedCert.referenceLink) && (
                                    <a 
                                        href={selectedCert.referenceLink} 
                                        target="_blank" 
                                        rel="noopener noreferrer"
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
            <div className="bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl w-full max-w-md modal-sheet-max flex flex-col overflow-hidden animate-in zoom-in-95 duration-200">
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
                                <label className="block text-xs font-medium text-zinc-700 mb-1">Verified Email Address</label>
                                <input 
                                    type="email" 
                                    value={profileForm.email} 
                                    disabled
                                    readOnly
                                    className="w-full px-3 py-2.5 rounded-xl bg-zinc-100 border border-zinc-200 text-sm text-zinc-500 cursor-not-allowed outline-none"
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
                                    <CustomSelect
                                        title="Select Year"
                                        value={profileForm.year}
                                        onChange={val => setProfileForm({...profileForm, year: val})}
                                        options={[
                                            { value: '1st', label: '1st Year' },
                                            { value: '2nd', label: '2nd Year' },
                                            { value: '3rd', label: '3rd Year' },
                                            { value: '4th', label: '4th Year' },
                                            { value: 'Passed Out', label: 'Passed Out' },
                                        ]}
                                    />
                                </div>
                                <div>
                                    <label className="block text-xs font-medium text-zinc-700 mb-1">Branch</label>
                                    <CustomSelect
                                        title="Select Branch"
                                        value={profileForm.branch}
                                        onChange={val => setProfileForm({...profileForm, branch: val})}
                                        options={[
                                            { value: 'AI&ML', label: 'AI & ML' },
                                            { value: 'CSE', label: 'CSE' },
                                            { value: 'IT', label: 'IT' },
                                            { value: 'ECE', label: 'ECE' },
                                            { value: 'EEE', label: 'EEE' },
                                            { value: 'MECH', label: 'MECH' },
                                            { value: 'CIVIL', label: 'CIVIL' },
                                        ]}
                                    />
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
           <div className="bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl w-full max-w-lg modal-sheet-max flex flex-col overflow-hidden animate-in zoom-in-95 duration-200">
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
                     <CustomSelect
                       required
                       title={`Select from ${formData.category}`}
                       placeholder={`Select from ${formData.category}`}
                       value={formData.type}
                       onChange={val => setFormData({...formData, type: val})}
                       searchable
                       options={((ACTIVITY_CATEGORIES as any)[formData.category] || []).map((item: string) => ({
                         value: item,
                         label: item,
                       }))}
                     />
                  </div>
                  
                  <div className="space-y-3.5">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                          <input type="text" placeholder="Topic / Title" required value={formData.title} onChange={e => setFormData({...formData, title: e.target.value})} className="sm:col-span-2 px-3 py-2.5 rounded-xl bg-zinc-50 border border-zinc-200 focus:border-[#EC691F] outline-none text-sm" />
                          <CustomSelect
                            required
                            title="Academic Year"
                            value={formData.academicYear}
                            onChange={val => setFormData({...formData, academicYear: val})}
                            className="sm:col-span-1"
                            options={[
                              { value: '1st', label: '1st Year' },
                              { value: '2nd', label: '2nd Year' },
                              { value: '3rd', label: '3rd Year' },
                              { value: '4th', label: '4th Year' },
                            ]}
                          />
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

      {/* --- DELETE & LOGOUT CONFIRMATION MODALS --- */}
      <ConfirmDialog
        isOpen={Boolean(certToDelete)}
        variant="danger"
        title="Delete Achievement?"
        message={
          certToDelete
            ? `"${certToDelete.title}" and its attached files will be permanently removed. This action cannot be undone.`
            : ''
        }
        confirmLabel="Yes, Delete"
        onCancel={() => setCertToDelete(null)}
        onConfirm={executeDelete}
      />

      <ConfirmDialog
        isOpen={isLogoutConfirmOpen}
        variant="logout"
        title="Log out of C-web?"
        message="You are about to sign out of your account on this device. You will need to sign in again to access or upload certificates."
        confirmLabel="Yes, Log Out"
        cancelLabel="Stay Signed In"
        onCancel={() => setIsLogoutConfirmOpen(false)}
        onConfirm={() => {
          setIsLogoutConfirmOpen(false);
          onLogout();
        }}
      />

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
            <CachedMedia attachment={viewingCert.attachments[activeSlideIndex]} controls className="viewer-media-max max-w-full rounded shadow-2xl" />
          ) : (
            <CachedMedia attachment={viewingCert.attachments[activeSlideIndex]} className="viewer-media-max max-w-full rounded shadow-2xl object-contain" />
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

      {/* --- FLOATING ACTION BUTTON (Mobile) --- */}
      <button 
        onClick={openAddModal}
        className="md:hidden fixed bottom-[calc(1.25rem+var(--sab))] right-5 z-20 bg-[#EC691F] hover:bg-[#D35814] active:scale-95 text-white w-14 h-14 rounded-full flex items-center justify-center shadow-lg transition-all"
        title="Add Achievement"
      >
        <Plus size={28} />
      </button>

      <PortalSidebarDrawer
        isOpen={isSidebarOpen}
        onClose={() => setIsSidebarOpen(false)}
        user={user}
        roleLabel="Student"
        overviewTitle="My Bio & Stats"
        stats={[
          { label: 'Total', value: myAnalyticsData.totalAchievements, tone: 'orange' },
          { label: 'Wins', value: myAnalyticsData.totalWins, tone: 'green' },
          { label: 'Verified', value: filteredMyCertificates.filter(c => c.verified).length, tone: 'neutral' },
        ]}
        topActivities={globalAnalyticsData.topActivities}
        isOnline={isOnline}
        isSyncing={isSyncing}
        onSync={onForceSync ? () => onForceSync() : undefined}
        onOpenSettings={() => setIsSettingsOpen(true)}
        onOpenAbout={() => setIsAboutOpen(true)}
        onLogout={() => setIsLogoutConfirmOpen(true)}
      />

      <AboutOctoideModal isOpen={isAboutOpen} onClose={() => setIsAboutOpen(false)} />

    </div>
  );
};