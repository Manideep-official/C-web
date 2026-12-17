
import React, { useState, useMemo, useRef, useEffect } from 'react';
import { User, Certificate, AppNotification, Attachment, UserRole } from '../types';
import { Search, ChevronRight, X, LogOut, Award, Calendar, MapPin, Bell, Check, Edit2, Download, Video, ChevronLeft, CheckCircle2, Loader2, Link as LinkIcon, RefreshCw, Maximize2, Globe, UploadCloud, FileSpreadsheet, Trophy, Zap, Star, FolderDown, Users, FileText, Filter, Info, Layers } from 'lucide-react';
import { ACTIVITY_CATEGORIES, FACULTY_ACTIVITY_CATEGORIES, FACULTY_SECTORS } from '../constants';
import { format, getYear } from 'date-fns';
import { api, openAttachmentSafely } from '../services/api';
import { showNotice } from '../services/notify';
import { CachedMedia } from './CachedMedia';
import { CustomSelect, SelectOption } from './CustomSelect';
import { AboutOctoideModal } from './AboutOctoide';
import { ConfirmDialog } from './ConfirmDialog';
import * as XLSX from 'xlsx';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { Filesystem, Directory } from '@capacitor/filesystem';

interface FacultyDashboardProps {
  user: User;
  users: User[];
  onUpdateUser: (userId: string, data: Partial<User>) => void;
  certificates: Certificate[];
  onLogout: () => void;
  notifications: AppNotification[];
  onMarkNotificationsRead: () => void;
  onUpdateCertificate: (updatedCert: Certificate) => void;
  onBulkImport?: (users: User[], certs: Certificate[]) => void;
  onForceSync?: (studentId?: string) => Promise<void>;
  isSyncing?: boolean;
}


// Inline Carousel Component
interface MediaCarouselProps {
  attachments: Attachment[];
  onOpen: (index: number) => void;
  size?: 'thumbnail' | 'large';
}

const MediaCarousel: React.FC<MediaCarouselProps> = ({ attachments, onOpen, size = 'thumbnail' }) => {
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

  const current = attachments[index];
  
  if (size === 'thumbnail') {
      return (
        <div 
          className="w-16 h-16 bg-zinc-100 rounded-lg overflow-hidden flex-shrink-0 relative group/media cursor-pointer border border-zinc-200"
          onClick={(e) => { e.stopPropagation(); onOpen(index); }}
        >
          <CachedMedia attachment={current} className="w-full h-full object-cover" />

          {attachments.length > 1 && (
            <>
               <div className="absolute inset-0 bg-black/0 group-hover/media:bg-black/10 transition-colors" />
               <div className="absolute bottom-0 right-0 bg-black/65 text-white text-[8px] px-1 font-bold">
                  {index + 1}/{attachments.length}
               </div>
            </>
          )}
        </div>
      );
  }

  return (
    <div 
      className="relative w-full aspect-video bg-zinc-100 rounded-xl overflow-hidden cursor-pointer group/media border border-zinc-200 shadow-sm"
      onClick={(e) => { e.stopPropagation(); onOpen(index); }}
      onTouchStart={(e) => { touchStartX.current = e.touches[0]?.clientX ?? null; }}
      onTouchEnd={(e) => {
        if (touchStartX.current === null || attachments.length <= 1) return;
        const endX = e.changedTouches[0]?.clientX ?? touchStartX.current;
        const diff = endX - touchStartX.current;
        touchStartX.current = null;
        if (Math.abs(diff) < 40) return;
        e.stopPropagation();
        if (diff < 0) setIndex(prev => (prev + 1) % attachments.length);
        else setIndex(prev => (prev - 1 + attachments.length) % attachments.length);
      }}
    >
      {current.type === 'video' ? (
        <>
            <CachedMedia attachment={current} className="w-full h-full object-contain bg-black" />
            <div className="absolute inset-0 flex items-center justify-center bg-black/20 group-hover/media:bg-black/30 transition-colors">
                 <Video className="text-white drop-shadow-md" size={48} />
            </div>
        </>
      ) : (
         <CachedMedia attachment={current} className="w-full h-full object-contain bg-zinc-900 transition-transform duration-500 group-hover/media:scale-105" />
      )}

      {attachments.length > 1 && (
        <>
          <button onClick={handlePrev} className="absolute left-3 top-1/2 -translate-y-1/2 p-2 rounded-full bg-black/45 text-white hover:bg-black/65 opacity-85 sm:opacity-0 sm:group-hover/media:opacity-100 transition-opacity z-10">
            <ChevronLeft size={20} />
          </button>
          <button onClick={handleNext} className="absolute right-3 top-1/2 -translate-y-1/2 p-2 rounded-full bg-black/45 text-white hover:bg-black/65 opacity-85 sm:opacity-0 sm:group-hover/media:opacity-100 transition-opacity z-10">
            <ChevronRight size={20} />
          </button>
          <div className="absolute bottom-3 right-3 bg-black/70 text-white text-xs font-bold px-3 py-1 rounded-full z-10">
            {index + 1} / {attachments.length}
          </div>
        </>
      )}
      
      <div className="absolute top-3 right-3 p-2 bg-black/50 hover:bg-black/70 text-white rounded-full opacity-85 sm:opacity-0 sm:group-hover/media:opacity-100 transition-opacity z-10" title="Open Fullscreen Gallery">
         <Maximize2 size={18} />
      </div>
    </div>
  );
}

const FacultyDashboard: React.FC<FacultyDashboardProps> = ({ user, users, onUpdateUser, certificates, onUpdateCertificate, onLogout, notifications, onMarkNotificationsRead, onBulkImport, onForceSync, isSyncing }) => {
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(null);
  const [roleFilter, setRoleFilter] = useState<'STUDENT' | 'FACULTY'>('STUDENT');
  const [sectorFilter, setSectorFilter] = useState('ALL');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [isDownloadingZip, setIsDownloadingZip] = useState(false);
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [bulkVerifiedFilter, setBulkVerifiedFilter] = useState<'all' | 'true' | 'false'>('all');
  const [bulkFromDate, setBulkFromDate] = useState('');
  const [bulkToDate, setBulkToDate] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [filterYear, setFilterYear] = useState('ALL');
  const [filterBranch, setFilterBranch] = useState('ALL');
  const [sortBy, setSortBy] = useState('NAME');
  const [filterActivityYear, setFilterActivityYear] = useState('ALL');
  const [showNotifications, setShowNotifications] = useState(false);
  const [isEditingUserYear, setIsEditingUserYear] = useState(false);
  const [newUserYear, setNewUserYear] = useState('');
  
  // State for image viewer
  const [viewingCert, setViewingCert] = useState<Certificate | null>(null);
  const [activeSlideIndex, setActiveSlideIndex] = useState(0);
  const viewerTouchStart = useRef<{ x: number; y: number } | null>(null);

  // State for Detailed View Modal
  const [expandedCert, setExpandedCert] = useState<Certificate | null>(null);

  // State for Export Date Range Modal, About Modal, Verify Confirm & Logout Confirmation
  const [showExportModal, setShowExportModal] = useState(false);
  const [showAboutModal, setShowAboutModal] = useState(false);
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [verifyAllTargets, setVerifyAllTargets] = useState<Certificate[] | null>(null);
  const [exportFromDate, setExportFromDate] = useState('');
  const [exportToDate, setExportToDate] = useState('');

  const sectorFilterOptions: SelectOption[] = useMemo(() => {
    const opts: SelectOption[] = [{ value: 'ALL', label: 'All Sectors' }];
    if (roleFilter !== 'FACULTY') {
      opts.push(
        { value: 'Co-curricular Activities', label: 'Co-curricular Activities', group: 'Student Sectors' },
        { value: 'Extracurricular Activities', label: 'Extracurricular Activities', group: 'Student Sectors' }
      );
    }
    if (roleFilter !== 'STUDENT') {
      FACULTY_SECTORS.forEach((sec) => {
        opts.push({ value: sec, label: sec, group: 'Faculty Sectors' });
      });
    }
    return opts;
  }, [roleFilter]);

  const categoryFilterOptions: SelectOption[] = useMemo(() => {
    const opts: SelectOption[] = [{ value: 'ALL', label: 'All Activity Types' }];

    if (roleFilter !== 'FACULTY') {
      if (sectorFilter === 'ALL' || sectorFilter === 'Co-curricular Activities') {
        ACTIVITY_CATEGORIES['Co-curricular Activities'].forEach((item) => {
          opts.push({ value: item, label: item, group: 'Co-curricular Activities' });
        });
      }
      if (sectorFilter === 'ALL' || sectorFilter === 'Extracurricular Activities') {
        ACTIVITY_CATEGORIES['Extracurricular Activities'].forEach((item) => {
          opts.push({ value: item, label: item, group: 'Extracurricular Activities' });
        });
      }
    }

    if (roleFilter !== 'STUDENT') {
      const matchingFaculty = FACULTY_ACTIVITY_CATEGORIES.filter(
        (fc) => sectorFilter === 'ALL' || fc.sector === sectorFilter
      );
      matchingFaculty.forEach((fc) => {
        opts.push({ value: fc.type, label: fc.label, group: fc.sector });
      });
    }

    return opts;
  }, [roleFilter, sectorFilter]);
  
  const fileInputRef = useRef<HTMLInputElement>(null);
  const activeCertificates = useMemo(() => certificates.filter(c => !c.isDeleted), [certificates]);
  const allMembers = useMemo(
    () => users.filter(u => u.role !== UserRole.ADMIN && u.rollNumber !== 'ADMIN'),
    [users]
  );
  const studentMembersCount = useMemo(() => allMembers.filter(u => u.role === UserRole.STUDENT).length, [allMembers]);
  const facultyMembersCount = useMemo(() => allMembers.filter(u => u.role === UserRole.FACULTY).length, [allMembers]);
  const isFacultySection = roleFilter === 'FACULTY';
  const students = useMemo(
    () => allMembers.filter(u => u.role === (isFacultySection ? UserRole.FACULTY : UserRole.STUDENT)),
    [allMembers, isFacultySection]
  );

  const certMatchesSectorAndCategory = (
    c: Certificate,
    sector: string,
    category: string
  ): boolean => {
    const matchesSector =
      sector === 'ALL' ||
      (sector === 'Co-curricular Activities' || sector === 'Extracurricular Activities'
        ? c.category === sector || ACTIVITY_CATEGORIES[sector].includes(c.type)
        : FACULTY_ACTIVITY_CATEGORIES.some(
            fc => fc.sector === sector && (c.type === fc.type || c.categorySlug === fc.slug)
          ));
    const matchesCategory =
      category === 'ALL' ||
      (c.categorySlug || c.type) === category ||
      c.type === category ||
      c.category === category;
    return matchesSector && matchesCategory;
  };

  const certMatchesDateAndStatus = (
    c: Certificate,
    fromDate?: string,
    toDate?: string,
    verified: 'all' | 'true' | 'false' = 'all'
  ): boolean => {
    if (verified === 'true' && !c.verified) return false;
    if (verified === 'false' && c.verified) return false;
    if (!fromDate && !toDate) return true;
    const certDate = new Date(c.fromDate);
    if (fromDate && certDate < new Date(fromDate)) return false;
    if (toDate) {
      const end = new Date(toDate);
      end.setHours(23, 59, 59, 999);
      if (certDate > end) return false;
    }
    return true;
  };

  const departmentFilterOptions: SelectOption[] = useMemo(() => {
    const base = ['CSE', 'ECE', 'EEE', 'MECH', 'CIVIL', 'AI&ML', 'CSD', 'CSM', 'IT'];
    const dynamic = Array.from(
      new Set(
        students
          .map(s => (s.branch || s.department || '').trim())
          .filter(Boolean)
      )
    );
    const merged = Array.from(new Set([...base, ...dynamic]));
    return [
      { value: 'ALL', label: isFacultySection ? 'All Departments' : 'All Branches' },
      ...merged.map(dep => ({ value: dep, label: dep === 'AI&ML' ? 'AI & ML' : dep })),
    ];
  }, [students, isFacultySection]);
  
  // State Refs for Back Button
  const stateRef = useRef({
    viewingCert,
    expandedCert,
    showExportModal,
    showBulkModal,
    showAboutModal,
    showLogoutConfirm,
    showNotifications,
    isEditingUserYear,
    selectedStudentId
  });

  useEffect(() => {
    stateRef.current = {
      viewingCert, expandedCert, showExportModal, showBulkModal, showAboutModal, showLogoutConfirm, showNotifications, isEditingUserYear, selectedStudentId
    };
  }, [viewingCert, expandedCert, showExportModal, showBulkModal, showAboutModal, showLogoutConfirm, showNotifications, isEditingUserYear, selectedStudentId]);

  // Mobile Native Back Button Handling
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    const listenerPromise = CapApp.addListener('backButton', () => {
      const s = stateRef.current;
      if (s.viewingCert) setViewingCert(null);
      else if (s.expandedCert) setExpandedCert(null);
      else if (s.showBulkModal) setShowBulkModal(false);
      else if (s.showExportModal) setShowExportModal(false);
      else if (s.showLogoutConfirm) setShowLogoutConfirm(false);
      else if (s.showAboutModal) setShowAboutModal(false);
      else if (s.showNotifications) setShowNotifications(false);
      else if (s.isEditingUserYear) setIsEditingUserYear(false);
      else if (s.selectedStudentId) setSelectedStudentId(null);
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

  const filteredStudents = useMemo(() => {
    const lowerSearch = searchTerm.toLowerCase();
    const result = students.filter(s => {
      const matchesProfile =
        s.name.toLowerCase().includes(lowerSearch) ||
        s.rollNumber.toLowerCase().includes(lowerSearch) ||
        (s.facultyId || '').toLowerCase().includes(lowerSearch);
      const studentCerts = activeCertificates.filter(c => c.studentId === s.id);
      const matchesSectorAndCat =
        (sectorFilter === 'ALL' && categoryFilter === 'ALL') ||
        studentCerts.some(c => certMatchesSectorAndCategory(c, sectorFilter, categoryFilter));
      const matchesCertificates = studentCerts.some(c => c.title.toLowerCase().includes(lowerSearch));
      let matchesYear = true;
      if (!isFacultySection && filterYear !== 'ALL') { matchesYear = (s.year || '').includes(filterYear); }
      let matchesBranch = true;
      if (filterBranch !== 'ALL') { matchesBranch = (s.branch || s.department || '') === filterBranch; }
      return (matchesProfile || matchesCertificates) && matchesYear && matchesBranch && matchesSectorAndCat;
    });

    return result.sort((a, b) => {
      if (sortBy === 'TOTAL_CERTS') {
        const countA = activeCertificates.filter(c => c.studentId === a.id).length;
        const countB = activeCertificates.filter(c => c.studentId === b.id).length;
        if (countB !== countA) return countB - countA;
      }
      if (sortBy === 'PRIZES_WON') {
        const prizeA = activeCertificates.filter(c => c.studentId === a.id && c.achievementLevel && c.achievementLevel.trim() !== '').length;
        const prizeB = activeCertificates.filter(c => c.studentId === b.id && c.achievementLevel && c.achievementLevel.trim() !== '').length;
        if (prizeB !== prizeA) return prizeB - prizeA;
      }
      if (sortBy === 'ROLL_NUMBER') {
        const rollA = a.rollNumber.trim().toLowerCase();
        const rollB = b.rollNumber.trim().toLowerCase();
        
        if (rollA.length < 5 || rollB.length < 5) {
            return rollA.localeCompare(rollB);
        }
        
        const startA = rollA.substring(0, 2);
        const startB = rollB.substring(0, 2);
        
        if (startA !== startB) {
            return startA.localeCompare(startB);
        }
        
        const endA = rollA.slice(-3);
        const endB = rollB.slice(-3);
        
        const isNumA = /^\d+$/.test(endA);
        const isNumB = /^\d+$/.test(endB);
        
        if (isNumA && !isNumB) return -1;
        if (!isNumA && isNumB) return 1;
        
        if (isNumA && isNumB) {
            return parseInt(endA, 10) - parseInt(endB, 10);
        }
        
        return endA.localeCompare(endB);
      }
      return a.name.localeCompare(b.name);
    });
  }, [students, searchTerm, filterYear, filterBranch, sectorFilter, categoryFilter, sortBy, activeCertificates]);

  const getStudentCertCount = (studentId: string) => activeCertificates.filter(c => c.studentId === studentId).length;
  const selectedStudent = useMemo(() => students.find(s => s.id === selectedStudentId), [selectedStudentId, students]);
  const selectedStudentCerts = useMemo(() => {
    if (!selectedStudentId) return [];
    return activeCertificates
      .filter(c => c.studentId === selectedStudentId)
      .filter(c => {
         if (filterActivityYear === 'ALL') return true;
         const y = new Date(c.fromDate).getFullYear().toString();
         return y === filterActivityYear;
      })
      .sort((a,b) => new Date(b.fromDate).getTime() - new Date(a.fromDate).getTime());
  }, [selectedStudentId, activeCertificates, filterActivityYear]);
  
  const analyticsData = useMemo(() => {
    const studentIds = new Set(filteredStudents.map(s => s.id));
    const certs = activeCertificates.filter(c => {
        if (!studentIds.has(c.studentId)) return false;
        if (filterYear !== 'ALL' && c.academicYear !== filterYear) return false;
        return true;
    });
    
    const totalAchievements = certs.length;
    const totalWins = certs.filter(c => c.achievementLevel && c.achievementLevel.trim() !== '').length;
    
    const typeCounts: Record<string, number> = {};
    certs.forEach(c => {
      typeCounts[c.type] = (typeCounts[c.type] || 0) + 1;
    });
    
    const topActivities = Object.entries(typeCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([type, count], index) => `${index + 1}. ${type} (${count})`);
      
    return { totalAchievements, totalWins, topActivities };
  }, [filteredStudents, activeCertificates, filterYear]);

  const unreadCount = notifications.filter(n => !n.read).length;

  const handleEditYearClick = () => {
    if (selectedStudent) {
       setNewUserYear(selectedStudent.year || '');
       setIsEditingUserYear(true);
    }
  };

  const handleSaveUserYear = () => {
    if (selectedStudent) {
      onUpdateUser(selectedStudent.id, { year: newUserYear });
      setIsEditingUserYear(false);
    }
  };

  const handleBulkVerify = () => {
    if (!selectedStudent) return;
    const unverifiedCerts = selectedStudentCerts.filter(c => !c.verified);
    
    if (unverifiedCerts.length === 0) {
      showNotice('All certificates for this student are already verified.', { tone: 'info' });
      return;
    }
    
    setVerifyAllTargets(unverifiedCerts);
  };

  const handleBackup = async () => {
      if (onForceSync) {
          await onForceSync();
          showNotice('Synced latest records!', { title: 'Sync Complete', tone: 'success' });
      }
  }

  const openMediaViewer = (cert: Certificate, startIndex: number = 0) => {
    setViewingCert(cert);
    setActiveSlideIndex(startIndex);
  };
  
  const handleExcelUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if(!file) return;

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const bstr = evt.target?.result;
        const wb = XLSX.read(bstr, { type: 'binary' });
        const wsname = wb.SheetNames[0];
        const ws = wb.Sheets[wsname];
        const data = XLSX.utils.sheet_to_json(ws);
        
        if (data.length === 0) {
            showNotice('Excel sheet appears empty.', { tone: 'error' });
            return;
        }

        const importedUsers: User[] = [];
        const importedCerts: Certificate[] = [];
        
        // Helper to find existing user ID if user is already imported in this batch
        const getImportedUser = (roll: string) => importedUsers.find(u => u.rollNumber === roll);
        // Helper to find existing user ID in system
        const getSystemUser = (roll: string) => users.find(u => u.rollNumber === roll);

        data.forEach((row: any) => {
             // Normalize keys by checking variations
             const getVal = (keys: string[]) => {
                 for(const k of keys) {
                     // Check case-insensitive
                     const foundKey = Object.keys(row).find(rk => rk.toLowerCase() === k.toLowerCase());
                     if(foundKey) return row[foundKey];
                 }
                 return '';
             };

             const roll = getVal(['Roll Number', 'RollNumber', 'Roll No', 'RollNo']);
             if (!roll) return; // Skip if no roll number

             const rollStr = String(roll).trim().toUpperCase();

             // 1. Resolve User
             let userObj = getImportedUser(rollStr) || getSystemUser(rollStr);
             
             if (!userObj) {
                 // Create New User
                 userObj = {
                     id: 's_' + rollStr.toLowerCase().replace(/[^a-z0-9]/g, ''),
                     name: getVal(['Name', 'Student Name', 'StudentName']) || 'Unknown Student',
                     email: getVal(['Email', 'Email ID']) || `${rollStr.toLowerCase()}@college.edu`,
                     rollNumber: rollStr,
                     role: UserRole.STUDENT,
                     department: getVal(['Department', 'Dept']) || 'General',
                     year: getVal(['Year']) || '1st',
                     mobile: getVal(['Mobile', 'Phone']) || ''
                 };
                 importedUsers.push(userObj);
             } else {
                 // If we found the user in system, but want to potentially update their info from excel?
                 const updatedUser = {
                     ...userObj,
                     name: getVal(['Name', 'Student Name']) || userObj.name,
                     department: getVal(['Department']) || userObj.department,
                     year: getVal(['Year']) || userObj.year,
                     mobile: getVal(['Mobile']) || userObj.mobile
                 };
                 // Remove if already in importedUsers to update
                 const existingIdx = importedUsers.findIndex(u => u.rollNumber === rollStr);
                 if (existingIdx > -1) importedUsers[existingIdx] = updatedUser;
                 else importedUsers.push(updatedUser);
                 
                 userObj = updatedUser;
             }

             // 2. Create Certificate (Each row is a certificate/project)
             const title = getVal(['Title', 'Project Title', 'Activity', 'Event Name']);
             if (title) {
                 const newCert: Certificate = {
                     id:
                       typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
                         ? crypto.randomUUID()
                         : `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
                     studentId: userObj.id,
                     title: title,
                     type: getVal(['Type', 'Activity Type']) || 'Project',
                     category: getVal(['Category']) || 'Co-curricular Activities',
                     organizer: getVal(['Organizer', 'Organization', 'Conducted By']) || 'Self',
                     fromDate: getVal(['From Date', 'Date', 'Start Date']) || new Date().toISOString().split('T')[0],
                     toDate: getVal(['To Date', 'End Date']) || new Date().toISOString().split('T')[0],
                     description: getVal(['Description', 'Details']) || '',
                     achievementLevel: getVal(['Achievement', 'Rank', 'Score', 'Position']) || '',
                     referenceLink: getVal(['Link', 'URL', 'Website']) || '',
                     attachments: [], // Cannot import files via Excel easily
                     uploadDate: new Date().toISOString(),
                     verified: true // Admin import implies verification
                 };
                 importedCerts.push(newCert);
             }
        });

        if (importedUsers.length > 0 || importedCerts.length > 0) {
            if (onBulkImport) {
                onBulkImport(importedUsers, importedCerts);
            }
        } else {
            showNotice('No valid data found. Check column headers (Roll Number, Title, etc).', { tone: 'error' });
        }

      } catch (err) {
          console.error(err);
          showNotice('Failed to parse Excel file.', { tone: 'error' });
      }
      
      if (fileInputRef.current) fileInputRef.current.value = '';
    };
    reader.readAsBinaryString(file);
  };

  // ============================================================
  //  📊 EXCEL EXPORT UTILITIES
  // ============================================================

  /**
   * Builds an array of row objects from certificates for a given set of students.
   * Each row includes every field, plus a "Month-Year" column for monthly grouping.
   */
  const buildExportRows = (studentList: User[], certs: Certificate[], includeEmptyMembers = true) => {
    const rows: Record<string, any>[] = [];
    let serialNo = 0;

    studentList.forEach(student => {
      const studentCerts = certs
        .filter(c => c.studentId === student.id)
        .sort((a, b) => new Date(a.fromDate).getTime() - new Date(b.fromDate).getTime());

      const memberId = student.facultyId || student.rollNumber;
      const memberDept = student.department || student.branch || '';
      const memberYearOrDesignation = student.role === UserRole.FACULTY ? (student.designation || '') : (student.year || '');
      const memberRoleLabel = student.role === UserRole.FACULTY ? 'Faculty' : 'Student';

      if (studentCerts.length === 0) {
        if (!includeEmptyMembers) return;
        serialNo++;
        rows.push({
          'S.No': serialNo,
          'Role': memberRoleLabel,
          'ID / Roll Number': memberId,
          'Name': student.name,
          'Department / Branch': memberDept,
          'Year / Designation': memberYearOrDesignation,
          'Email': student.email || '',
          'Mobile': student.mobile || '',
          'Title': '',
          'Category': '',
          'Activity Type': '',
          'Organizer / Platform': '',
          'Achievement / Rank': '',
          'From Date': '',
          'To Date': '',
          'No. of Days': '',
          'Month-Year': '',
          'Description': '',
          'Reference Link': '',
          'Verified': '',
          'Upload Date': '',
          'No. of Attachments': 0,
        });
        return;
      }

      studentCerts.forEach(cert => {
        serialNo++;
        const fromDate = new Date(cert.fromDate);
        const monthYear = format(fromDate, 'MMMM yyyy');

        rows.push({
          'S.No': serialNo,
          'Role': memberRoleLabel,
          'ID / Roll Number': memberId,
          'Name': student.name,
          'Department / Branch': memberDept,
          'Year / Designation': memberYearOrDesignation,
          'Email': student.email || '',
          'Mobile': student.mobile || '',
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
        });
      });
    });

    return rows;
  };

  /**
   * Creates and downloads an Excel workbook from rows.
   * Auto-sizes columns for readability.
   */
  const downloadExcel = async (rows: Record<string, any>[], fileName: string) => {
    if (rows.length === 0) {
      showNotice('No data to export.', { tone: 'info' });
      return;
    }

    const ws = XLSX.utils.json_to_sheet(rows);

    // Auto-size columns
    const colKeys = Object.keys(rows[0]);
    ws['!cols'] = colKeys.map(key => {
      let maxLen = key.length;
      rows.forEach(row => {
        const val = String(row[key] || '');
        if (val.length > maxLen) maxLen = val.length;
      });
      return { wch: Math.min(maxLen + 2, 60) };
    });

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Certificates');

    // Add a monthly summary sheet
    const monthMap = new Map<string, number>();
    rows.forEach(row => {
      const my = row['Month-Year'];
      if (my) monthMap.set(my, (monthMap.get(my) || 0) + 1);
    });
    if (monthMap.size > 0) {
      const summaryRows = Array.from(monthMap.entries())
        .sort((a, b) => {
          // Sort chronologically
          const dateA = new Date(a[0]);
          const dateB = new Date(b[0]);
          return dateA.getTime() - dateB.getTime();
        })
        .map(([month, count]) => ({ 'Month-Year': month, 'Total Certificates': count }));
      summaryRows.push({ 'Month-Year': 'TOTAL', 'Total Certificates': rows.filter(r => r['Title']).length });
      const summaryWs = XLSX.utils.json_to_sheet(summaryRows);
      summaryWs['!cols'] = [{ wch: 20 }, { wch: 20 }];
      XLSX.utils.book_append_sheet(wb, summaryWs, 'Monthly Summary');
    }

    if (Capacitor.isNativePlatform()) {
      try {
        const base64 = XLSX.write(wb, { bookType: 'xlsx', type: 'base64' });
        await Filesystem.writeFile({
          path: fileName,
          data: base64,
          directory: Directory.Documents,
        });
        showNotice(`Saved ${fileName} to Documents folder.`, { title: 'Exported', tone: 'success' });
      } catch (err) {
        console.error("Error saving Excel:", err);
        showNotice('Failed to save Excel file to device.', { tone: 'error' });
      }
    } else {
      XLSX.writeFile(wb, fileName);
    }
  };

  const activeFilterTags = useMemo(() => {
    const tags: string[] = [isFacultySection ? 'Section: Faculty' : 'Section: Students'];
    if (sectorFilter !== 'ALL') tags.push(`Sector: ${sectorFilter}`);
    if (categoryFilter !== 'ALL') tags.push(`Type: ${categoryFilter}`);
    if (!isFacultySection && filterYear !== 'ALL') tags.push(`Year: ${filterYear}`);
    if (filterBranch !== 'ALL') tags.push(`${isFacultySection ? 'Dept' : 'Branch'}: ${filterBranch}`);
    if (searchTerm.trim()) tags.push(`Search: "${searchTerm.trim()}"`);
    return tags;
  }, [isFacultySection, sectorFilter, categoryFilter, filterYear, filterBranch, searchTerm]);

  const matchingBulkSummary = useMemo(() => {
    const targetIds = new Set(filteredStudents.map(s => s.id));
    const matchingCerts = activeCertificates.filter(
      c =>
        targetIds.has(c.studentId) &&
        certMatchesSectorAndCategory(c, sectorFilter, categoryFilter) &&
        certMatchesDateAndStatus(c, bulkFromDate, bulkToDate, bulkVerifiedFilter)
    );
    const matchingMembers = new Set(matchingCerts.map(c => c.studentId)).size;
    const totalFiles = matchingCerts.reduce((sum, c) => sum + (c.attachments?.length || 0), 0);
    return {
      members: matchingMembers,
      posts: matchingCerts.length,
      files: totalFiles,
    };
  }, [filteredStudents, activeCertificates, sectorFilter, categoryFilter, bulkFromDate, bulkToDate, bulkVerifiedFilter]);

  /**
   * Export a single member's certificates as Excel (respecting active sector/type filter if applied)
   */
  const handleExportStudent = (student: User) => {
    const certs = activeCertificates.filter(
      c => c.studentId === student.id && certMatchesSectorAndCategory(c, sectorFilter, categoryFilter)
    );
    const rows = buildExportRows([student], certs);
    const safeName = (student.facultyId || student.rollNumber).replace(/[^a-zA-Z0-9]/g, '_');
    downloadExcel(rows, `${safeName}_${student.name.replace(/\s+/g, '_')}_Certificates.xlsx`);
  };

  /**
   * Opens the Export modal with date range picker
   */
  const handleExportAll = () => {
    setExportFromDate('');
    setExportToDate('');
    setShowExportModal(true);
  };

  /**
   * Actually runs the Excel export strictly following active Section/Filters + Date Range
   */
  const executeExportAll = () => {
    const targetStudents = filteredStudents;
    const targetIds = new Set(targetStudents.map(s => s.id));
    const filteredCerts = activeCertificates.filter(
      c =>
        targetIds.has(c.studentId) &&
        certMatchesSectorAndCategory(c, sectorFilter, categoryFilter) &&
        certMatchesDateAndStatus(c, exportFromDate, exportToDate)
    );

    let dateRangeLabel = 'All_Time';
    if (exportFromDate && exportToDate) {
      dateRangeLabel = `${format(new Date(exportFromDate), 'dd-MMM-yyyy')}_to_${format(new Date(exportToDate), 'dd-MMM-yyyy')}`;
    } else if (exportFromDate) {
      dateRangeLabel = `From_${format(new Date(exportFromDate), 'dd-MMM-yyyy')}`;
    } else if (exportToDate) {
      dateRangeLabel = `Upto_${format(new Date(exportToDate), 'dd-MMM-yyyy')}`;
    }

    const hasCertFilter =
      sectorFilter !== 'ALL' ||
      categoryFilter !== 'ALL' ||
      Boolean(exportFromDate) ||
      Boolean(exportToDate);

    const rows = buildExportRows(targetStudents, filteredCerts, !hasCertFilter);
    if (rows.length === 0) {
      showNotice('No records match the current filters and date range.', {
        title: 'Nothing to Export',
        tone: 'info',
      });
      return;
    }

    const sectionTag = isFacultySection ? 'Faculty' : 'Students';
    const scopeTag =
      categoryFilter !== 'ALL'
        ? categoryFilter.replace(/[^a-zA-Z0-9]+/g, '_')
        : sectorFilter !== 'ALL'
        ? sectorFilter.replace(/[^a-zA-Z0-9]+/g, '_')
        : 'All';

    downloadExcel(rows, `C-web_${sectionTag}_${scopeTag}_${dateRangeLabel}.xlsx`);
    setShowExportModal(false);
  };

  const handleBulkZipDownload = async (overrideUserId?: string) => {
    setIsDownloadingZip(true);
    try {
      const blob = await api.downloadBulkZip({
        role: roleFilter,
        sector: sectorFilter,
        category: categoryFilter,
        year: !isFacultySection ? filterYear : 'ALL',
        branch: filterBranch,
        search: overrideUserId ? '' : searchTerm.trim(),
        verified: overrideUserId ? 'all' : bulkVerifiedFilter,
        userId: overrideUserId,
        fromDate: overrideUserId ? '' : bulkFromDate,
        toDate: overrideUserId ? '' : bulkToDate,
      });
      const safeTag = (categoryFilter !== 'ALL' ? categoryFilter : sectorFilter !== 'ALL' ? sectorFilter : 'all')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-');
      const fileName = overrideUserId
        ? `c-web-member-${overrideUserId}-${safeTag}.zip`
        : `c-web-${roleFilter.toLowerCase()}-${safeTag}.zip`;
      if (Capacitor.isNativePlatform()) {
        const reader = new FileReader();
        reader.onloadend = async () => {
          const base64 = String(reader.result || '').split(',')[1];
          await Filesystem.writeFile({
            path: fileName,
            data: base64,
            directory: Directory.Documents,
          });
          showNotice(`Saved ${fileName} to Documents folder.`, { title: 'Downloaded', tone: 'success' });
        };
        reader.readAsDataURL(blob);
      } else {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        a.click();
        URL.revokeObjectURL(url);
      }
      setShowBulkModal(false);
    } catch (e: any) {
      showNotice(e?.message || 'No matching files found for the selected filters.', { tone: 'error' });
    } finally {
      setIsDownloadingZip(false);
    }
  };

  return (
    <div className="min-h-screen-safe h-desktop-safe flex flex-col bg-zinc-50 text-zinc-800 font-sans md:overflow-hidden">
      {/* 1. Header (#EC691F + Safe Area Top) */}
      <header className="bg-[#EC691F] text-white px-3 sm:px-6 pt-[calc(var(--sat)+0.65rem)] pb-3 flex items-center justify-between shadow-sm flex-shrink-0 z-30 gap-2 sticky top-0">
          <div className="flex items-center gap-2.5 flex-shrink-0 min-w-0">
            <img src="/logo.png" alt="C-web Logo" className="w-8 h-8 object-contain rounded-xl bg-white p-0.5 flex-shrink-0" />
            <div className="min-w-0">
              <span className="font-black text-base sm:text-xl tracking-tight text-white app-logo flex items-center gap-1.5">
                <span>C-web</span>
                <span className="text-[10px] font-bold bg-white/20 px-2 py-0.5 rounded-full">Admin</span>
              </span>
            </div>
          </div>
         
         <div className="flex items-center gap-1.5 sm:gap-2.5 flex-shrink-0">
            <input 
                type="file" 
                ref={fileInputRef} 
                className="hidden" 
                accept=".xlsx, .xls, .csv" 
                onChange={handleExcelUpload} 
            />
            <button 
                onClick={handleExportAll}
                className="bg-white/15 hover:bg-white/25 w-9 h-9 md:w-auto md:px-3 md:py-1.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-colors flex-shrink-0"
                title="Export All Data as Excel"
            >
                <Download size={16} /> <span className="hidden md:block">Export All</span>
            </button>

            <button 
                onClick={() => fileInputRef.current?.click()}
                className="bg-white/15 hover:bg-white/25 w-9 h-9 md:w-auto md:px-3 md:py-1.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-colors flex-shrink-0"
                title="Import Students & Certificates from Excel"
            >
                <FileSpreadsheet size={16} /> <span className="hidden md:block">Upload Excel</span>
            </button>

            <button 
                onClick={handleBackup}
                className="bg-white/15 hover:bg-white/25 w-9 h-9 md:w-auto md:px-3 md:py-1.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-colors flex-shrink-0"
                title="Sync latest data"
            >
                <RefreshCw size={15} className={isSyncing ? 'animate-spin' : ''} /> <span className="hidden md:block">Sync Data</span>
            </button>

            <button
                onClick={() => setShowAboutModal(true)}
                className="bg-white/15 hover:bg-white/25 w-9 h-9 rounded-xl text-xs font-bold flex items-center justify-center transition-colors flex-shrink-0"
                title="About C-web & Octoide Solutions"
            >
                <Info size={16} />
            </button>

            <button onClick={() => setShowLogoutConfirm(true)} title="Logout" className="flex items-center justify-center gap-1.5 bg-white text-[#EC691F] hover:bg-[#FFF4EC] text-xs font-extrabold px-2.5 sm:px-3 h-9 rounded-xl transition-colors flex-shrink-0 shadow-sm">
               <LogOut size={15} /> <span className="hidden md:block">Logout</span>
            </button>
         </div>
      </header>

      {/* 2. Main Workspace */}
      <div className="flex-1 flex flex-col md:flex-row md:overflow-hidden relative">
         <div className="flex-1 flex flex-col min-w-0 bg-zinc-50/70">
            {/* Scrollable Content Area */}
            <div className="flex-1 md:overflow-y-auto px-3.5 sm:px-6 py-4 sm:py-6 pb-[calc(2rem+var(--sab))] space-y-4">
                
                {/* Clean Orange & White Analytics Card */}
                <div className="w-full bg-white px-4 sm:px-5 py-4 shadow-sm rounded-2xl flex flex-col md:flex-row items-start md:items-center justify-between gap-4 border border-zinc-200 shrink-0">
                    <div className="flex items-center gap-3.5">
                         <div className="bg-[#FFF4EC] p-3 rounded-xl border border-[#FAD4BD] flex-shrink-0">
                             <Globe size={24} className="text-[#EC691F]" />
                         </div>
                         <div>
                             <p className="text-[#EC691F] text-[10px] font-black uppercase tracking-widest mb-0.5">
                                 Global Analytics
                             </p>
                             <div className="flex items-baseline gap-2 flex-wrap">
                                <span className="text-zinc-900 font-black text-2xl sm:text-3xl leading-none">{analyticsData.totalAchievements}</span>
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
                                <span className="text-zinc-900 font-extrabold text-sm leading-tight">{analyticsData.totalWins}</span>
                                <span className="text-[9px] text-[#B8490D] uppercase tracking-wider font-bold leading-tight">Total Wins</span>
                             </div>
                         </div>

                         {analyticsData.topActivities.length > 0 && (
                            <div className="flex items-center gap-2 border-l border-zinc-200 pl-3 sm:pl-4 shrink-0">
                                 <div className="flex flex-col">
                                     <span className="text-[9px] text-zinc-500 uppercase tracking-widest font-bold mb-1 flex items-center gap-1"><Zap size={10} className="text-[#EC691F]"/> Top Activities</span>
                                     <div className="flex gap-1.5">
                                         {analyticsData.topActivities.map((act, i) => (
                                             <div key={i} className="flex items-center gap-1 bg-zinc-100 px-2.5 py-1 rounded-lg border border-zinc-200">
                                                 <Star size={10} className="text-[#EC691F]" />
                                                 <span className="text-[10px] font-bold text-zinc-800 whitespace-nowrap">
                                                     {act}
                                                 </span>
                                             </div>
                                         ))}
                                     </div>
                                 </div>
                            </div>
                         )}
                    </div>
                </div>

                {/* Section Switcher: Students vs Faculty + Bulk ZIP */}
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="inline-flex bg-white p-1 rounded-xl border border-zinc-200 shadow-sm overflow-x-auto max-w-full">
                    {([
                      { key: 'STUDENT', label: `Students (${studentMembersCount})` },
                      { key: 'FACULTY', label: `Faculty (${facultyMembersCount})` },
                    ] as const).map((tab) => (
                      <button
                        key={tab.key}
                        onClick={() => {
                          setRoleFilter(tab.key);
                          setSectorFilter('ALL');
                          setCategoryFilter('ALL');
                          setFilterYear('ALL');
                          setFilterBranch('ALL');
                          setSearchTerm('');
                          setSelectedStudentId(null);
                        }}
                        className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                          roleFilter === tab.key
                            ? 'bg-[#EC691F] text-white shadow-sm'
                            : 'text-zinc-600 hover:bg-zinc-50'
                        }`}
                      >
                        <Users size={13} /> {tab.label}
                      </button>
                    ))}
                  </div>

                  <button
                    onClick={() => setShowBulkModal(true)}
                    disabled={isDownloadingZip}
                    className="px-3.5 py-2 rounded-xl bg-[#EC691F] hover:bg-[#D35814] disabled:opacity-60 text-white text-xs font-bold flex items-center gap-2 shadow-sm"
                    title="Bulk download filtered files (.zip)"
                  >
                    {isDownloadingZip ? <Loader2 size={14} className="animate-spin" /> : <FolderDown size={14} />}
                    Bulk Download (.zip)
                  </button>
                </div>

                {/* Toolbar */}
                <div className="bg-white p-2.5 rounded-2xl border border-zinc-200 shadow-sm flex flex-col lg:flex-row gap-2">
                    <div className="relative flex-1">
                       <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" size={16} />
                       <input type="text" placeholder={isFacultySection ? 'Search faculty by name, ID, title...' : 'Search students by name, roll no, title...'} value={searchTerm} onChange={e => setSearchTerm(e.target.value)} className="w-full pl-9 pr-4 py-2.5 bg-zinc-50 hover:bg-zinc-100 focus:bg-white focus:ring-2 focus:ring-[#EC691F]/20 rounded-xl outline-none text-sm transition-colors" />
                    </div>
                    <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
                        <CustomSelect
                          title="Select Sector"
                          value={sectorFilter}
                          onChange={(val) => {
                            setSectorFilter(val);
                            setCategoryFilter('ALL');
                          }}
                          options={sectorFilterOptions}
                          icon={<Layers size={14} className="text-[#EC691F]" />}
                          className="col-span-2 sm:w-48"
                          searchable
                        />
                        <CustomSelect
                          title="Filter by Activity Type"
                          value={categoryFilter}
                          onChange={setCategoryFilter}
                          options={categoryFilterOptions}
                          icon={<Filter size={14} className="text-[#EC691F]" />}
                          className="col-span-2 sm:w-52"
                          searchable
                        />
                        {!isFacultySection && (
                          <CustomSelect
                            title="Filter by Year"
                            value={filterYear}
                            onChange={setFilterYear}
                            className="sm:w-32"
                            options={[
                              { value: 'ALL', label: 'All Years' },
                              { value: '1st', label: '1st Year' },
                              { value: '2nd', label: '2nd Year' },
                              { value: '3rd', label: '3rd Year' },
                              { value: '4th', label: '4th Year' },
                              { value: 'Passed Out', label: 'Passed Out' },
                            ]}
                          />
                        )}
                        <CustomSelect
                          title={isFacultySection ? 'Filter by Department' : 'Filter by Branch'}
                          value={filterBranch}
                          onChange={setFilterBranch}
                          className="sm:w-36"
                          options={departmentFilterOptions}
                        />
                        <CustomSelect
                          title={isFacultySection ? 'Sort Faculty' : 'Sort Students'}
                          value={sortBy}
                          onChange={setSortBy}
                          className="col-span-2 sm:w-36"
                          options={[
                            { value: 'NAME', label: 'Sort by Name' },
                            { value: 'ROLL_NUMBER', label: isFacultySection ? 'Sort by Faculty ID' : 'Sort by Roll No' },
                            { value: 'TOTAL_CERTS', label: isFacultySection ? 'Total Submissions' : 'Total Achievements' },
                            { value: 'PRIZES_WON', label: 'Prizes / Ranks' },
                          ]}
                        />
                    </div>
                </div>

                {/* List */}
                <div className="bg-white rounded-2xl border border-zinc-200 shadow-sm overflow-x-auto">
                   <table className="w-full text-left border-collapse">
                       <thead className="bg-zinc-50 border-b border-zinc-200 text-[11px] font-bold text-zinc-500 uppercase">
                          <tr><th className="px-3.5 sm:px-6 py-3">{isFacultySection ? 'Faculty Member' : 'Student'}</th><th className="px-2 sm:px-6 py-3 text-center">{isFacultySection ? 'Submissions' : 'Achievements'}</th><th className="px-2 sm:px-6 py-3 text-center">{isFacultySection ? 'Verified' : 'Prizes'}</th><th className="px-2 sm:px-4 py-3"></th></tr>
                       </thead>
                       <tbody className="divide-y divide-zinc-100 text-sm">
                          {filteredStudents.length === 0 ? (
                            <tr>
                              <td colSpan={4} className="px-6 py-10 text-center text-xs text-zinc-400">
                                No {isFacultySection ? 'faculty members' : 'students'} match the active filters.
                              </td>
                            </tr>
                          ) : filteredStudents.map(student => {
                             const studentCerts = activeCertificates.filter(
                               c => c.studentId === student.id && certMatchesSectorAndCategory(c, sectorFilter, categoryFilter)
                             );
                             const secondaryCount = isFacultySection
                               ? studentCerts.filter(c => c.verified).length
                               : studentCerts.filter(c => c.achievementLevel && c.achievementLevel.trim() !== '').length;
                             return (
                             <tr key={student.id} onClick={() => setSelectedStudentId(student.id)} className={`cursor-pointer transition-colors ${selectedStudentId === student.id ? 'bg-[#FFF4EC]' : 'hover:bg-zinc-50'}`}>
                                <td className="px-3.5 sm:px-6 py-3.5">
                                   <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                                      <div className={`w-8 h-8 rounded-full flex-shrink-0 flex items-center justify-center font-bold text-xs ${student.role === UserRole.FACULTY ? 'bg-[#EC691F] text-white' : 'bg-[#FFF4EC] text-[#B8490D] border border-[#FAD4BD]'}`}>{student.name.charAt(0)}</div>
                                      <div className="min-w-0">
                                        <p className="font-bold text-zinc-900 truncate max-w-[160px] sm:max-w-none">{student.name}</p>
                                        <p className="text-xs text-zinc-500 truncate">
                                          {student.facultyId || student.rollNumber}
                                          {student.branch || student.department ? ` • ${student.branch || student.department}` : ''}
                                          {isFacultySection
                                            ? (student.designation ? ` • ${student.designation}` : '')
                                            : (student.year ? ` • ${student.year}` : '')}
                                        </p>
                                      </div>
                                   </div>
                                </td>
                                <td className="px-2 sm:px-6 py-3.5 text-center"><span className="px-2 py-0.5 bg-zinc-100 text-zinc-800 rounded text-xs font-bold">{studentCerts.length}</span></td>
                                <td className="px-2 sm:px-6 py-3.5 text-center"><span className="px-2 py-0.5 bg-[#FFF4EC] text-[#B8490D] rounded text-xs font-bold">{secondaryCount}</span></td>
                                <td className="px-2 sm:px-4 py-3.5 text-right"><ChevronRight size={16} className="text-zinc-400 inline" /></td>
                             </tr>
                          )})}
                       </tbody>
                   </table>
               </div>
            </div>
         </div>

         {/* Detail Pane */}
         {selectedStudent && (
             <div className="fixed inset-0 z-40 lg:static lg:z-auto lg:w-[480px] bg-white border-l border-zinc-200 shadow-2xl lg:shadow-none flex flex-col animate-in slide-in-from-right duration-200">
                <div className="px-4 sm:px-6 pb-4 pt-[calc(var(--sat)+0.85rem)] border-b border-zinc-200 bg-white">
                    <div className="flex justify-between items-center gap-2">
                        <div className="flex items-center gap-3 flex-1 min-w-0">
                            <div className="w-11 h-11 bg-[#FFF4EC] border border-[#FAD4BD] rounded-full flex items-center justify-center text-lg font-bold text-[#EC691F] flex-shrink-0">{selectedStudent.name.charAt(0)}</div>
                            <h2 className="text-base sm:text-lg font-bold leading-tight truncate text-zinc-900" title={selectedStudent.name}>{selectedStudent.name}</h2>
                        </div>
                        <button onClick={() => setSelectedStudentId(null)} className="w-9 h-9 flex items-center justify-center rounded-full hover:bg-zinc-100 text-zinc-500 flex-shrink-0"><X size={20} /></button>
                    </div>
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                        {onForceSync && (
                            <button 
                                onClick={() => onForceSync(selectedStudent.id)}
                                disabled={isSyncing}
                                className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold transition-colors border ${isSyncing ? 'bg-[#FFF4EC] border-[#FAD4BD] text-[#EC691F] opacity-70' : 'bg-white border-zinc-200 text-zinc-700 hover:border-[#EC691F] hover:text-[#EC691F]'}`}
                            >
                                <RefreshCw size={13} className={isSyncing ? 'animate-spin' : ''} /> Sync
                            </button>
                        )}
                        <button 
                            onClick={handleBulkVerify}
                            className="flex items-center gap-1 px-2.5 py-1.5 bg-[#FFF4EC] border border-[#FAD4BD] rounded-lg text-xs font-bold text-[#B8490D] hover:bg-[#FFE8D6] transition-colors"
                        >
                            <CheckCircle2 size={14} /> Verify All
                        </button>
                        <button 
                            onClick={() => handleExportStudent(selectedStudent)}  
                            className="flex items-center gap-1 px-2.5 py-1.5 bg-zinc-900 hover:bg-zinc-800 rounded-lg text-xs font-bold text-white transition-colors"
                        >
                            <FileSpreadsheet size={14} /> Excel
                        </button>
                        <button 
                            onClick={() => handleBulkZipDownload(selectedStudent.id)}
                            disabled={isDownloadingZip}
                            className="flex items-center gap-1 px-2.5 py-1.5 bg-[#EC691F] hover:bg-[#D35814] disabled:opacity-60 rounded-lg text-xs font-bold text-white transition-colors"
                        >
                            <FolderDown size={14} /> Files (.zip)
                        </button>
                    </div>
                    <div className="mt-3">
                        <p className="text-xs sm:text-sm text-zinc-600 font-medium">{selectedStudent.facultyId || selectedStudent.rollNumber} • {selectedStudent.branch || selectedStudent.department || 'N/A'} • {selectedStudent.role === UserRole.FACULTY ? (selectedStudent.designation || 'Faculty') : (selectedStudent.year || 'N/A')}</p>
                        {(selectedStudent.email || selectedStudent.mobile) && (
                            <p className="text-xs text-zinc-500 mt-1 break-all">
                                {selectedStudent.email && <span>{selectedStudent.email}</span>}
                                {selectedStudent.email && selectedStudent.mobile && <span className="mx-1.5">•</span>}
                                {selectedStudent.mobile && <span>{selectedStudent.mobile}</span>}
                            </p>
                        )}
                        {selectedStudent.bio && <p className="text-xs text-zinc-600 italic mt-2.5 bg-zinc-50 p-2.5 rounded-xl border border-zinc-100 whitespace-pre-wrap">{selectedStudent.bio}</p>}
                    </div>
                </div>
                <div className="bg-white border-b border-zinc-100 px-4 sm:px-6 py-2.5 flex justify-between items-center gap-3">
                    <span className="text-xs font-bold text-zinc-500 uppercase">Filter Activities</span>
                    <CustomSelect
                      title="Filter by Activity Year"
                      value={filterActivityYear}
                      onChange={setFilterActivityYear}
                      className="w-36"
                      options={[
                        { value: 'ALL', label: 'All Years' },
                        ...Array.from(
                          new Set(
                            activeCertificates
                              .filter(c => c.studentId === selectedStudent?.id)
                              .map(c => new Date(c.fromDate).getFullYear().toString())
                          )
                        )
                          .sort()
                          .reverse()
                          .map((y) => ({ value: y, label: y })),
                      ]}
                    />
                </div>
                <div className="flex-1 overflow-y-auto p-4 sm:p-6 pb-[calc(1.5rem+var(--sab))] bg-zinc-50">
                    <div className="space-y-3">
                        {selectedStudentCerts.length === 0 ? (
                           <div className="text-center py-10 text-zinc-400">
                               <Award size={40} className="mx-auto mb-2 opacity-30" />
                               <p className="text-sm">No certificates found</p>
                           </div>
                        ) : (
                           selectedStudentCerts.map(cert => (
                            <div 
                                key={cert.id} 
                                className="bg-white p-3 rounded-xl border border-zinc-200 flex gap-3 cursor-pointer hover:border-[#EC691F] hover:shadow-sm transition-all group" 
                                onClick={() => setExpandedCert(cert)}
                            >
                                {cert.attachments.length > 0 ? (
                                    <div className="flex-shrink-0" onClick={(e) => e.stopPropagation()}>
                                        <MediaCarousel attachments={cert.attachments} onOpen={(idx) => openMediaViewer(cert, idx)} />
                                    </div>
                                ) : (
                                    <div className="w-16 h-16 bg-zinc-50 rounded-lg flex items-center justify-center text-zinc-300 border border-zinc-100">
                                        <Award size={20}/>
                                    </div>
                                )}
                                <div className="flex-1 min-w-0 flex flex-col justify-center">
                                    <h4 className="text-sm font-bold truncate text-zinc-900 mb-1 group-hover:text-[#EC691F] transition-colors">{cert.title}</h4>
                                    <div className="flex flex-wrap gap-1">
                                        <span className="text-[10px] bg-[#FFF4EC] text-[#B8490D] px-1.5 py-0.5 rounded font-bold">{cert.type}</span>
                                        {cert.verified && <span className="text-[10px] bg-emerald-50 text-emerald-700 px-1.5 py-0.5 rounded font-medium border border-emerald-200 flex items-center gap-0.5"><CheckCircle2 size={10} /> Verified</span>}
                                    </div>
                                </div>
                                <div className="flex items-center text-zinc-300">
                                    <ChevronRight size={16} />
                                </div>
                            </div>
                           ))
                        )}
                    </div>
                </div>
             </div>
         )}
         
         {/* Fullscreen Media Viewer */}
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
                 <button onClick={() => setViewingCert(null)} className="absolute top-[calc(var(--sat)+0.75rem)] right-4 text-white hover:text-zinc-300 p-2 z-10"><X size={28}/></button>
                 
                 {viewingCert.attachments.length > 1 && (
                     <button 
                         onClick={(e) => { e.stopPropagation(); setActiveSlideIndex(prev => (prev - 1 + viewingCert.attachments.length) % viewingCert.attachments.length); }}
                         className="absolute left-3 top-1/2 -translate-y-1/2 p-2.5 bg-white/15 hover:bg-white/25 text-white rounded-full transition-colors z-10"
                     >
                         <ChevronLeft size={26} />
                     </button>
                 )}

                 {viewingCert.attachments[activeSlideIndex]?.type === 'video' ? (
                   <CachedMedia attachment={viewingCert.attachments[activeSlideIndex]} controls className="viewer-media-max max-w-full rounded shadow-2xl" />
                 ) : (
                   <CachedMedia attachment={viewingCert.attachments[activeSlideIndex]} className="viewer-media-max max-w-full rounded shadow-2xl object-contain" />
                 )}

                 {viewingCert.attachments.length > 1 && (
                     <button 
                         onClick={(e) => { e.stopPropagation(); setActiveSlideIndex(prev => (prev + 1) % viewingCert.attachments.length); }}
                         className="absolute right-3 top-1/2 -translate-y-1/2 p-2.5 bg-white/15 hover:bg-white/25 text-white rounded-full transition-colors z-10"
                     >
                         <ChevronRight size={26} />
                     </button>
                 )}

                 <div className="mt-3 flex flex-col items-center gap-1 text-center">
                     <p className="text-white font-medium text-sm">{viewingCert.title}</p>
                     {viewingCert.attachments.length > 1 && (
                         <div className="text-white/70 text-xs">
                             {activeSlideIndex + 1} / {viewingCert.attachments.length}
                         </div>
                     )}
                 </div>
            </div>
         )}

         {/* Expanded Certificate Details Modal */}
         {expandedCert && (
            <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4">
                <div className="bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl w-full max-w-2xl modal-sheet-max flex flex-col overflow-hidden animate-in zoom-in-95 duration-200">
                    <div className="px-5 py-4 flex justify-between items-center bg-[#EC691F] text-white flex-shrink-0">
                        <div className="min-w-0 pr-2">
                            <h3 className="font-bold text-lg sm:text-xl truncate">{expandedCert.title}</h3>
                            <p className="text-xs sm:text-sm text-white/85 font-medium truncate">{expandedCert.organizer}</p>
                        </div>
                        <button onClick={() => setExpandedCert(null)} className="p-1.5 hover:bg-white/15 rounded-full text-white flex-shrink-0">
                            <X size={20} />
                        </button>
                    </div>

                    <div className="flex-1 overflow-y-auto p-5 pb-[calc(1.25rem+var(--sab))]">
                        {expandedCert.attachments.length > 0 ? (
                            expandedCert.attachments.every(a => a.type === 'document') ? (
                              <div className="mb-5 space-y-2">
                                {expandedCert.attachments.map((att, idx) => (
                                  <button key={att.id} type="button" onClick={() => openAttachmentSafely(att.url).catch((e) => showNotice(e?.message || 'Unable to open document.', { tone: 'error' }))} className="w-full text-left flex items-center justify-between p-3.5 bg-[#FFF4EC] rounded-xl border border-[#FAD4BD] text-[#B8490D] font-bold text-sm hover:bg-[#FFE8D6]">
                                    <span className="flex items-center gap-2 min-w-0 truncate"><FileText size={18} className="flex-shrink-0" /> {att.fileName || `Document ${idx + 1}`}</span>
                                    <span className="flex-shrink-0 ml-2">Open</span>
                                  </button>
                                ))}
                              </div>
                            ) : (
                            <div className="mb-5 rounded-xl overflow-hidden shadow-inner relative">
                                <MediaCarousel attachments={expandedCert.attachments} size="large" onOpen={(idx) => openMediaViewer(expandedCert, idx)} />
                            </div>
                            )
                        ) : (
                            <div className="mb-5 h-32 bg-zinc-50 rounded-xl border border-dashed border-zinc-300 flex items-center justify-center text-zinc-400">
                                <span className="text-sm">No attachments available</span>
                            </div>
                        )}

                        <div className="grid grid-cols-2 gap-3 mb-5">
                            <div className="p-3 bg-zinc-50 rounded-xl border border-zinc-200/80">
                                <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider block mb-1">Category</span>
                                <span className="text-xs sm:text-sm font-semibold text-zinc-800">{expandedCert.category}</span>
                            </div>
                            <div className="p-3 bg-[#FFF4EC] rounded-xl border border-[#FAD4BD]">
                                <span className="text-[10px] font-bold text-[#B8490D] uppercase tracking-wider block mb-1">Type</span>
                                <span className="text-xs sm:text-sm font-semibold text-zinc-800">{expandedCert.type}</span>
                            </div>
                            <div className="p-3 bg-zinc-50 rounded-xl border border-zinc-200/80">
                                <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider block mb-1">Date</span>
                                <span className="text-xs sm:text-sm font-semibold text-zinc-800">
                                    {format(new Date(expandedCert.fromDate), 'MMM d, yyyy')}
                                    {expandedCert.fromDate !== expandedCert.toDate && ` - ${format(new Date(expandedCert.toDate), 'MMM d, yyyy')}`}
                                </span>
                            </div>
                            <div className="p-3 bg-zinc-50 rounded-xl border border-zinc-200/80">
                                <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider block mb-1">Achievement</span>
                                <span className="text-xs sm:text-sm font-semibold text-zinc-800">{expandedCert.achievementLevel || 'Participated'}</span>
                            </div>
                        </div>

                        {expandedCert.extraFields && Object.keys(expandedCert.extraFields).length > 0 && (
                          <div className="mb-5">
                            <h4 className="text-sm font-bold text-zinc-900 mb-2">Structured Activity Details</h4>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 p-4 bg-[#FFF9F5] rounded-xl border border-[#FAD4BD] text-xs">
                              {Object.entries(expandedCert.extraFields)
                                .filter(([k, v]) => v !== '' && v !== false && v !== undefined && !['description', 'fileName', 'fileType'].includes(k))
                                .map(([k, v]) => (
                                  <div key={k} className="flex flex-col">
                                    <span className="text-[10px] font-bold uppercase text-[#B8490D]">{k.replace(/_/g, ' ').replace(/([A-Z])/g, ' $1')}</span>
                                    <span className="font-semibold text-zinc-800 break-words">{String(v)}</span>
                                  </div>
                                ))}
                            </div>
                          </div>
                        )}

                        <div className="mb-5">
                            <h4 className="text-sm font-bold text-zinc-900 mb-2">Description</h4>
                            <div className="p-3.5 bg-zinc-50 rounded-xl border border-zinc-200 text-sm text-zinc-700 leading-relaxed whitespace-pre-wrap">
                                {expandedCert.description || "No description provided."}
                            </div>
                        </div>

                        <div className="flex flex-col gap-3">
                            {expandedCert.referenceLink && /^https?:\/\//i.test(expandedCert.referenceLink.trim()) && (
                                <a 
                                    href={expandedCert.referenceLink} 
                                    target="_blank" 
                                    rel="noopener noreferrer"
                                    className="flex items-center justify-center gap-2 p-3 rounded-xl border border-[#FAD4BD] bg-[#FFF4EC] text-[#B8490D] font-bold transition-colors text-sm"
                                >
                                    <Globe size={16} /> Open Reference Link
                                </a>
                            )}
                            
                            <div className="flex items-center justify-between text-xs text-zinc-400 mt-2 pt-4 border-t border-zinc-100 gap-2">
                                <span>Uploaded: {format(new Date(expandedCert.uploadDate), 'PP p')}</span>
                                <label className="flex items-center gap-2 cursor-pointer">
                                    <input 
                                        type="checkbox" 
                                        checked={expandedCert.verified} 
                                        onChange={(e) => {
                                            const updated = { ...expandedCert, verified: e.target.checked };
                                            onUpdateCertificate(updated);
                                            setExpandedCert(updated);
                                        }}
                                        className="w-4 h-4 rounded accent-[#EC691F] border-zinc-300"
                                    />
                                    <span className={`text-xs font-bold ${expandedCert.verified ? 'text-emerald-700' : 'text-zinc-600'}`}>
                                        {expandedCert.verified ? 'Verified' : 'Mark as Verified'}
                                    </span>
                                </label>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
         )}

         {/* --- EXPORT EXCEL MODAL --- */}
         {showExportModal && (
           <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4">
             <div className="bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl w-full max-w-md overflow-hidden animate-in zoom-in-95 duration-200">
               <div className="px-5 py-4 bg-[#EC691F] text-white flex justify-between items-center">
                 <div>
                   <h3 className="font-bold text-lg">Export Filtered Excel</h3>
                   <p className="text-xs text-white/85 mt-0.5">Exports records matching active section &amp; filters</p>
                 </div>
                 <button onClick={() => setShowExportModal(false)} className="p-1.5 hover:bg-white/15 rounded-full text-white">
                   <X size={18} />
                 </button>
               </div>
               <div className="p-5 pb-[calc(1.25rem+var(--sab))] space-y-4">
                 <div className="bg-[#FFF4EC] rounded-xl p-3 border border-[#FAD4BD]">
                   <p className="text-[11px] font-bold text-[#B8490D] uppercase tracking-wider mb-1.5">Active Filters Applied</p>
                   <div className="flex flex-wrap gap-1.5">
                     {activeFilterTags.map(tag => (
                       <span key={tag} className="px-2 py-0.5 rounded-md bg-white border border-[#FAD4BD] text-[11px] font-semibold text-zinc-700">
                         {tag}
                       </span>
                     ))}
                   </div>
                 </div>

                 <div className="grid grid-cols-2 gap-3">
                   <div>
                     <label className="block text-xs font-bold text-zinc-500 uppercase tracking-wider mb-1.5">From Date</label>
                     <input 
                       type="date" 
                       value={exportFromDate} 
                       onChange={e => setExportFromDate(e.target.value)}
                       className="w-full px-3 py-2.5 rounded-xl bg-zinc-50 border border-zinc-200 text-sm focus:border-[#EC691F] outline-none"
                     />
                   </div>
                   <div>
                     <label className="block text-xs font-bold text-zinc-500 uppercase tracking-wider mb-1.5">To Date</label>
                     <input 
                       type="date" 
                       value={exportToDate} 
                       onChange={e => setExportToDate(e.target.value)}
                       className="w-full px-3 py-2.5 rounded-xl bg-zinc-50 border border-zinc-200 text-sm focus:border-[#EC691F] outline-none"
                     />
                   </div>
                 </div>

                 <div className="bg-zinc-50 rounded-xl p-3 border border-zinc-200/80">
                   <p className="text-xs text-zinc-500"><strong className="text-zinc-700">Scope:</strong> Exporting across <strong className="text-zinc-800">{filteredStudents.length}</strong> matching {isFacultySection ? 'faculty member(s)' : 'student(s)'}. Leave dates empty for all-time within these filters.</p>
                 </div>

                 <div className="flex gap-3 pt-1">
                   <button 
                     onClick={() => setShowExportModal(false)} 
                     className="flex-1 min-h-[44px] py-2.5 rounded-xl border border-zinc-200 text-sm font-bold text-zinc-600 hover:bg-zinc-50 transition-colors"
                   >
                     Cancel
                   </button>
                   <button 
                     onClick={executeExportAll} 
                     className="flex-1 min-h-[44px] py-2.5 rounded-xl bg-[#EC691F] hover:bg-[#D35814] text-white text-sm font-bold transition-colors flex items-center justify-center gap-2"
                   >
                     <Download size={16} /> Download Excel
                   </button>
                 </div>
               </div>
             </div>
           </div>
         )}

         {/* --- BULK ZIP DOWNLOAD MODAL --- */}
         {showBulkModal && (
           <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4">
             <div className="bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl w-full max-w-md overflow-hidden animate-in zoom-in-95 duration-200">
               <div className="px-5 py-4 bg-[#EC691F] text-white flex justify-between items-center">
                 <div>
                   <h3 className="font-bold text-lg">Bulk Download (.zip)</h3>
                   <p className="text-xs text-white/85 mt-0.5">Download certificate &amp; evidence files matching your filters</p>
                 </div>
                 <button onClick={() => setShowBulkModal(false)} className="p-1.5 hover:bg-white/15 rounded-full text-white">
                   <X size={18} />
                 </button>
               </div>
               <div className="p-5 pb-[calc(1.25rem+var(--sab))] space-y-4">
                 <div className="bg-[#FFF4EC] rounded-xl p-3 border border-[#FAD4BD]">
                   <p className="text-[11px] font-bold text-[#B8490D] uppercase tracking-wider mb-1.5">Active Filters Applied</p>
                   <div className="flex flex-wrap gap-1.5">
                     {activeFilterTags.map(tag => (
                       <span key={tag} className="px-2 py-0.5 rounded-md bg-white border border-[#FAD4BD] text-[11px] font-semibold text-zinc-700">
                         {tag}
                       </span>
                     ))}
                   </div>
                 </div>

                 <div>
                   <label className="block text-xs font-bold text-zinc-500 uppercase tracking-wider mb-1.5">Verification Status</label>
                   <div className="grid grid-cols-3 gap-2">
                     {([
                       { key: 'all', label: 'All Files' },
                       { key: 'true', label: 'Verified Only' },
                       { key: 'false', label: 'Pending Only' },
                     ] as const).map(opt => (
                       <button
                         key={opt.key}
                         type="button"
                         onClick={() => setBulkVerifiedFilter(opt.key)}
                         className={`py-2 px-2.5 rounded-xl text-xs font-bold border transition-colors ${
                           bulkVerifiedFilter === opt.key
                             ? 'bg-[#EC691F] text-white border-[#EC691F]'
                             : 'bg-zinc-50 text-zinc-700 border-zinc-200 hover:bg-zinc-100'
                         }`}
                       >
                         {opt.label}
                       </button>
                     ))}
                   </div>
                 </div>

                 <div className="grid grid-cols-2 gap-3">
                   <div>
                     <label className="block text-xs font-bold text-zinc-500 uppercase tracking-wider mb-1.5">From Date</label>
                     <input
                       type="date"
                       value={bulkFromDate}
                       onChange={e => setBulkFromDate(e.target.value)}
                       className="w-full px-3 py-2.5 rounded-xl bg-zinc-50 border border-zinc-200 text-sm focus:border-[#EC691F] outline-none"
                     />
                   </div>
                   <div>
                     <label className="block text-xs font-bold text-zinc-500 uppercase tracking-wider mb-1.5">To Date</label>
                     <input
                       type="date"
                       value={bulkToDate}
                       onChange={e => setBulkToDate(e.target.value)}
                       className="w-full px-3 py-2.5 rounded-xl bg-zinc-50 border border-zinc-200 text-sm focus:border-[#EC691F] outline-none"
                     />
                   </div>
                 </div>

                 <div className="bg-zinc-50 rounded-xl p-3 border border-zinc-200/80 flex items-center justify-between text-xs">
                   <span className="text-zinc-600 font-medium">Matching ZIP payload:</span>
                   <span className="font-bold text-zinc-900">
                     {matchingBulkSummary.members} {isFacultySection ? 'faculty' : 'students'} • {matchingBulkSummary.posts} posts • {matchingBulkSummary.files} files
                   </span>
                 </div>

                 <div className="flex gap-3 pt-1">
                   <button
                     onClick={() => setShowBulkModal(false)}
                     className="flex-1 min-h-[44px] py-2.5 rounded-xl border border-zinc-200 text-sm font-bold text-zinc-600 hover:bg-zinc-50 transition-colors"
                   >
                     Cancel
                   </button>
                   <button
                     onClick={() => handleBulkZipDownload()}
                     disabled={isDownloadingZip || matchingBulkSummary.files === 0}
                     className="flex-1 min-h-[44px] py-2.5 rounded-xl bg-[#EC691F] hover:bg-[#D35814] disabled:opacity-50 text-white text-sm font-bold transition-colors flex items-center justify-center gap-2"
                   >
                     {isDownloadingZip ? <Loader2 size={16} className="animate-spin" /> : <FolderDown size={16} />}
                     {isDownloadingZip ? 'Packaging...' : 'Download ZIP'}
                   </button>
                 </div>
               </div>
             </div>
           </div>
         )}

      </div>

      <AboutOctoideModal isOpen={showAboutModal} onClose={() => setShowAboutModal(false)} />

      <ConfirmDialog
        isOpen={Boolean(verifyAllTargets && verifyAllTargets.length > 0)}
        variant="logout"
        title="Verify Certificates?"
        message={
          selectedStudent && verifyAllTargets
            ? `Mark ${verifyAllTargets.length} unverified record(s) for ${selectedStudent.name} as verified?`
            : ''
        }
        confirmLabel="Yes, Verify All"
        onCancel={() => setVerifyAllTargets(null)}
        onConfirm={() => {
          if (verifyAllTargets) {
            verifyAllTargets.forEach((cert) => onUpdateCertificate({ ...cert, verified: true }));
          }
          setVerifyAllTargets(null);
        }}
      />

      <ConfirmDialog
        isOpen={showLogoutConfirm}
        variant="logout"
        title="Log out of C-web Admin?"
        message="You are about to sign out of the Admin console on this device. You will need to sign in again to continue."
        confirmLabel="Yes, Log Out"
        cancelLabel="Stay Signed In"
        onCancel={() => setShowLogoutConfirm(false)}
        onConfirm={() => {
          setShowLogoutConfirm(false);
          onLogout();
        }}
      />
    </div>
  );
};

export default FacultyDashboard;
