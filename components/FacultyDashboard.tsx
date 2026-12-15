
import React, { useState, useMemo, useRef, useEffect } from 'react';
import { User, Certificate, AppNotification, Attachment, UserRole } from '../types';
import { Search, ChevronRight, X, LogOut, Award, Calendar, MapPin, Bell, Check, Edit2, Download, Video, ChevronLeft, CheckCircle2, Loader2, Link as LinkIcon, RefreshCw, Maximize2, Globe, UploadCloud, FileSpreadsheet, Trophy, Zap, Star, FolderDown, Users, FileText } from 'lucide-react';
import { ACTIVITY_CATEGORIES, FACULTY_ACTIVITY_CATEGORIES } from '../constants';
import { format, getYear } from 'date-fns';
import { api, getApiUrl } from '../services/api';
import { CachedMedia } from './CachedMedia';
import * as XLSX from 'xlsx';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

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

  const handleNext = (e: React.MouseEvent) => {
    e.stopPropagation();
    setIndex(prev => (prev + 1) % attachments.length);
  }

  const handlePrev = (e: React.MouseEvent) => {
    e.stopPropagation();
    setIndex(prev => (prev - 1 + attachments.length) % attachments.length);
  }

  const current = attachments[index];
  
  if (size === 'thumbnail') {
      return (
        <div 
          className="w-16 h-16 bg-gray-100 rounded-lg overflow-hidden flex-shrink-0 relative group/media cursor-pointer border border-gray-200"
          onClick={(e) => { e.stopPropagation(); onOpen(index); }}
        >
          {current.type === 'video' ? (
            <CachedMedia attachment={current} className="w-full h-full object-cover" />
          ) : (
             <CachedMedia attachment={current} className="w-full h-full object-cover" />
          )}

          {attachments.length > 1 && (
            <>
               <div className="absolute inset-0 bg-black/0 group-hover/media:bg-black/10 transition-colors" />
               <div className="absolute bottom-0 right-0 bg-black/60 text-white text-[8px] px-1 font-bold">
                  {index + 1}/{attachments.length}
               </div>
            </>
          )}
        </div>
      );
  }

  return (
    <div 
      className="relative w-full aspect-video bg-gray-100 rounded-xl overflow-hidden cursor-pointer group/media border border-gray-200 shadow-sm"
      onClick={(e) => { e.stopPropagation(); onOpen(index); }}
    >
      {current.type === 'video' ? (
        <>
            <CachedMedia attachment={current} className="w-full h-full object-contain bg-black" />
            <div className="absolute inset-0 flex items-center justify-center bg-black/20 group-hover/media:bg-black/30 transition-colors">
                 <Video className="text-white drop-shadow-md" size={48} />
            </div>
        </>
      ) : (
         <CachedMedia attachment={current} className="w-full h-full object-contain bg-gray-900 transition-transform duration-500 group-hover/media:scale-105" />
      )}

      {attachments.length > 1 && (
        <>
          <button onClick={handlePrev} className="absolute left-3 top-1/2 -translate-y-1/2 p-2 rounded-full bg-black/40 text-white hover:bg-black/60 backdrop-blur-sm opacity-0 group-hover/media:opacity-100 transition-opacity z-10">
            <ChevronLeft size={20} />
          </button>
          <button onClick={handleNext} className="absolute right-3 top-1/2 -translate-y-1/2 p-2 rounded-full bg-black/40 text-white hover:bg-black/60 backdrop-blur-sm opacity-0 group-hover/media:opacity-100 transition-opacity z-10">
            <ChevronRight size={20} />
          </button>
          <div className="absolute bottom-3 right-3 bg-black/70 backdrop-blur-md text-white text-xs font-bold px-3 py-1 rounded-full shadow-sm z-10">
            {index + 1} / {attachments.length}
          </div>
        </>
      )}
      
      <div className="absolute top-3 right-3 p-2 bg-black/50 hover:bg-black/70 text-white rounded-full opacity-0 group-hover/media:opacity-100 transition-opacity backdrop-blur-sm z-10" title="Open Fullscreen Gallery">
         <Maximize2 size={18} />
      </div>
    </div>
  );
}

const FacultyDashboard: React.FC<FacultyDashboardProps> = ({ user, users, onUpdateUser, certificates, onUpdateCertificate, onLogout, notifications, onMarkNotificationsRead, onBulkImport, onForceSync, isSyncing }) => {
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(null);
  const [roleFilter, setRoleFilter] = useState<'ALL' | 'STUDENT' | 'FACULTY'>('ALL');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [isDownloadingZip, setIsDownloadingZip] = useState(false);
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

  // State for Detailed View Modal
  const [expandedCert, setExpandedCert] = useState<Certificate | null>(null);

  // State for Export Date Range Modal
  const [showExportModal, setShowExportModal] = useState(false);
  const [exportFromDate, setExportFromDate] = useState('');
  const [exportToDate, setExportToDate] = useState('');
  
  const fileInputRef = useRef<HTMLInputElement>(null);
  const activeCertificates = useMemo(() => certificates.filter(c => !c.isDeleted), [certificates]);
  const allMembers = useMemo(
    () => users.filter(u => u.role !== UserRole.ADMIN && u.rollNumber !== 'ADMIN'),
    [users]
  );
  const studentMembersCount = useMemo(() => allMembers.filter(u => u.role === UserRole.STUDENT).length, [allMembers]);
  const facultyMembersCount = useMemo(() => allMembers.filter(u => u.role === UserRole.FACULTY).length, [allMembers]);
  const students = useMemo(() => {
    if (roleFilter === 'ALL') return allMembers;
    return allMembers.filter(u => u.role === roleFilter);
  }, [allMembers, roleFilter]);
  
  // State Refs for Back Button
  const stateRef = useRef({
    viewingCert,
    expandedCert,
    showExportModal,
    showNotifications,
    isEditingUserYear,
    selectedStudentId
  });

  useEffect(() => {
    stateRef.current = {
      viewingCert, expandedCert, showExportModal, showNotifications, isEditingUserYear, selectedStudentId
    };
  }, [viewingCert, expandedCert, showExportModal, showNotifications, isEditingUserYear, selectedStudentId]);

  // Mobile Native Back Button Handling
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    const listenerPromise = CapApp.addListener('backButton', () => {
      const s = stateRef.current;
      if (s.viewingCert) setViewingCert(null);
      else if (s.expandedCert) setExpandedCert(null);
      else if (s.showExportModal) setShowExportModal(false);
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
      const matchesCategory =
        categoryFilter === 'ALL' ||
        studentCerts.some(c => (c.categorySlug || c.type) === categoryFilter || c.type === categoryFilter);
      const matchesCertificates = studentCerts.some(c => c.title.toLowerCase().includes(lowerSearch));
      let matchesYear = true;
      if (filterYear !== 'ALL') { matchesYear = (s.year || '').includes(filterYear); }
      let matchesBranch = true;
      if (filterBranch !== 'ALL') { matchesBranch = (s.branch || s.department || '') === filterBranch; }
      return (matchesProfile || matchesCertificates) && matchesYear && matchesBranch && matchesCategory;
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
  }, [students, searchTerm, filterYear, filterBranch, categoryFilter, sortBy, activeCertificates]);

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
  }, [filteredStudents, activeCertificates]);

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
      alert("All certificates for this student are already verified.");
      return;
    }
    
    if (confirm(`Are you sure you want to verify ${unverifiedCerts.length} certificates for ${selectedStudent.name}?`)) {
      unverifiedCerts.forEach(cert => {
        onUpdateCertificate({ ...cert, verified: true });
      });
    }
  };

  const handleBackup = async () => {
      if (onForceSync) {
          await onForceSync();
          alert("Synced latest records from MySQL server!");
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
            alert("Excel sheet appears empty.");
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
                     id: Math.random().toString(36).substring(2, 10),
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
            alert("No valid data found. Check column headers (Roll Number, Title, etc).");
        }

      } catch (err) {
          console.error(err);
          alert("Failed to parse Excel file.");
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
  const buildExportRows = (studentList: User[], certs: Certificate[]) => {
    const rows: Record<string, any>[] = [];
    let serialNo = 0;

    studentList.forEach(student => {
      const studentCerts = certs
        .filter(c => c.studentId === student.id)
        .sort((a, b) => new Date(a.fromDate).getTime() - new Date(b.fromDate).getTime());

      if (studentCerts.length === 0) {
        // Include student even if they have no certs
        serialNo++;
        rows.push({
          'S.No': serialNo,
          'Roll Number': student.rollNumber,
          'Student Name': student.name,
          'Department': student.department || '',
          'Year': student.year || '',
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
          'View All Media (Link)': '',
        });
        return;
      }

      studentCerts.forEach(cert => {
        serialNo++;
        const fromDate = new Date(cert.fromDate);
        const monthYear = format(fromDate, 'MMMM yyyy');
        const verifyLink = `${getApiUrl()}/verify/${cert.id}`;

        rows.push({
          'S.No': serialNo,
          'Roll Number': student.rollNumber,
          'Student Name': student.name,
          'Department': student.department || '',
          'Year': student.year || '',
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
          'View All Media (Link)': verifyLink,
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
      alert('No data to export.');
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
        const result = await Filesystem.writeFile({
          path: fileName,
          data: base64,
          directory: Directory.Documents,
        });
        
        await Share.share({
          title: fileName,
          url: result.uri,
          dialogTitle: 'Save or Share Excel File',
        });
      } catch (err) {
        console.error("Error saving/sharing Excel:", err);
        alert("Failed to save Excel file to device.");
      }
    } else {
      XLSX.writeFile(wb, fileName);
    }
  };

  /**
   * Export a single student's certificates as Excel
   */
  const handleExportStudent = (student: User) => {
    const rows = buildExportRows([student], activeCertificates);
    const safeName = student.rollNumber.replace(/[^a-zA-Z0-9]/g, '_');
    downloadExcel(rows, `${safeName}_${student.name.replace(/\s+/g, '_')}_Certificates.xlsx`);
  };

  /**
   * Opens the Export All modal with date range picker
   */
  const handleExportAll = () => {
    setExportFromDate('');
    setExportToDate('');
    setShowExportModal(true);
  };

  /**
   * Actually runs the export with optional date filtering
   */
  const executeExportAll = () => {
    const allStudents = students;
    
    // Filter certificates by date range if provided
    let filteredCerts = activeCertificates;
    let dateRangeLabel = 'All_Time';
    
    if (exportFromDate || exportToDate) {
      filteredCerts = activeCertificates.filter(cert => {
        const certDate = new Date(cert.fromDate);
        if (exportFromDate && certDate < new Date(exportFromDate)) return false;
        if (exportToDate) {
          const toDateEnd = new Date(exportToDate);
          toDateEnd.setHours(23, 59, 59, 999);
          if (certDate > toDateEnd) return false;
        }
        return true;
      });
      
      if (exportFromDate && exportToDate) {
        dateRangeLabel = `${format(new Date(exportFromDate), 'dd-MMM-yyyy')}_to_${format(new Date(exportToDate), 'dd-MMM-yyyy')}`;
      } else if (exportFromDate) {
        dateRangeLabel = `From_${format(new Date(exportFromDate), 'dd-MMM-yyyy')}`;
      } else if (exportToDate) {
        dateRangeLabel = `Upto_${format(new Date(exportToDate), 'dd-MMM-yyyy')}`;
      }
    }

    const rows = buildExportRows(allStudents, filteredCerts);
    downloadExcel(rows, `C-web_${dateRangeLabel}.xlsx`);
    setShowExportModal(false);
  };

  const handleBulkZipDownload = async () => {
    setIsDownloadingZip(true);
    try {
      const blob = await api.downloadBulkZip({
        role: roleFilter,
        category: categoryFilter,
      });
      const fileName = `c-web-${roleFilter.toLowerCase()}-${categoryFilter === 'ALL' ? 'all' : categoryFilter}.zip`;
      if (Capacitor.isNativePlatform()) {
        const reader = new FileReader();
        reader.onloadend = async () => {
          const base64 = String(reader.result || '').split(',')[1];
          const res = await Filesystem.writeFile({
            path: fileName,
            data: base64,
            directory: Directory.Documents,
          });
          await Share.share({ title: fileName, url: res.uri });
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
    } catch (e: any) {
      alert(e?.message || 'Bulk download failed.');
    } finally {
      setIsDownloadingZip(false);
    }
  };

  return (
    <div className="h-screen flex flex-col bg-gray-50 text-gray-800 font-sans overflow-hidden">
      {/* 1. Header */}
      <header className="bg-emerald-900 text-white px-3 md:px-6 min-h-[4rem] pt-[calc(env(safe-area-inset-top)+0.5rem)] pb-2 flex items-center justify-between shadow-md flex-shrink-0 z-30 gap-1 md:gap-4 overflow-x-auto no-scrollbar">
          <div className="flex items-center gap-2 md:gap-3 flex-shrink-0 min-w-0">
            <img src="/logo.png" alt="C-web Logo" className="w-7 h-7 md:w-8 md:h-8 object-cover rounded-lg shadow-sm shadow-emerald-900/20 flex-shrink-0" />
            <span className="font-black text-base md:text-xl tracking-tight text-white app-logo truncate">C-<span className="text-emerald-300 hidden sm:inline">web</span> <span className="text-[10px] md:text-sm font-bold ml-1 opacity-70">Admin</span></span>
          </div>
         
         <div className="flex items-center gap-1.5 md:gap-5 flex-shrink-0">
            {/* Excel Upload */}
            <input 
                type="file" 
                ref={fileInputRef} 
                className="hidden" 
                accept=".xlsx, .xls, .csv" 
                onChange={handleExcelUpload} 
            />
            <button 
                onClick={handleExportAll}
                className="bg-emerald-800 hover:bg-emerald-700 w-8 h-8 md:w-auto md:px-3 md:py-1.5 rounded-lg text-xs font-bold flex items-center justify-center gap-2 border border-emerald-700 transition-colors shadow-sm flex-shrink-0"
                title="Export All Students Data as Excel"
            >
                <Download size={16} className="text-emerald-200 md:w-[18px] md:h-[18px]" /> <span className="hidden md:block">Export All</span>
            </button>

            <button 
                onClick={() => fileInputRef.current?.click()}
                className="bg-emerald-800 hover:bg-emerald-700 w-8 h-8 md:w-auto md:px-3 md:py-1.5 rounded-lg text-xs font-bold flex items-center justify-center gap-2 border border-emerald-700 transition-colors shadow-sm flex-shrink-0"
                title="Import Students & Certificates from Excel"
            >
                <FileSpreadsheet size={16} className="text-emerald-200 md:w-[18px] md:h-[18px]" /> <span className="hidden md:block">Upload Excel</span>
            </button>

            <button 
                onClick={handleBackup}
                className="bg-emerald-700 hover:bg-emerald-600 w-8 h-8 md:w-auto md:px-3 md:py-1.5 rounded-lg text-xs font-bold flex items-center justify-center gap-2 border border-emerald-600 transition-colors flex-shrink-0"
                title="Sync local data to server"
            >
                <RefreshCw size={14} className="text-emerald-100 md:w-[16px] md:h-[16px]" /> <span className="hidden md:block">Backup / Restore</span>
            </button>



            <button onClick={onLogout} title="Logout" className="flex items-center justify-center gap-2 text-emerald-200 hover:text-white text-sm font-medium border border-emerald-800 hover:border-emerald-600 w-8 h-8 md:w-auto md:px-3 md:h-9 rounded-lg transition-colors flex-shrink-0">
               <span className="hidden md:block">Logout</span> <LogOut size={16} className="md:w-[18px] md:h-[18px]" />
            </button>
         </div>
      </header>

      {/* 2. Main Workspace */}
      <div className="flex-1 flex overflow-hidden relative">
         <div className="flex-1 flex flex-col min-w-0 bg-gray-100">
            {/* Scrollable Content Area */}
            <div className="flex-1 overflow-y-auto px-4 md:px-6 py-4 md:py-6 space-y-4">
                
                {/* Classy Analytics Banner (Global) */}
                <div className="w-full bg-gradient-to-br from-gray-900 via-indigo-950 to-indigo-900 px-5 py-4 shadow-xl rounded-2xl flex flex-col md:flex-row items-start md:items-center justify-between gap-4 border border-indigo-500/20 relative overflow-hidden shrink-0">
                    {/* Decorative Background Glow */}
                    <div className="absolute top-0 right-0 w-64 h-64 bg-indigo-500/10 rounded-full blur-3xl -translate-y-1/2 translate-x-1/2 pointer-events-none"></div>
                    
                    <div className="flex items-center gap-4 z-10">
                         <div className="bg-indigo-500/20 p-3 rounded-xl backdrop-blur-md border border-indigo-400/20 shadow-inner">
                             <Globe size={28} className="text-indigo-300" />
                         </div>
                         <div>
                             <p className="text-indigo-200/80 text-[10px] font-black uppercase tracking-widest mb-0.5">
                                 Global Analytics
                             </p>
                             <div className="flex items-baseline gap-2">
                                <span className="text-white font-black text-2xl md:text-3xl leading-none">{analyticsData.totalAchievements}</span>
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
                                <span className="text-white font-bold text-sm leading-tight">{analyticsData.totalWins}</span>
                                <span className="text-[9px] text-amber-200/80 uppercase tracking-widest font-bold leading-tight">Total Wins</span>
                             </div>
                         </div>

                         {analyticsData.topActivities.length > 0 && (
                            <div className="flex items-center gap-3 border-l border-white/10 pl-4 md:pl-6 shrink-0">
                                 <div className="flex flex-col">
                                     <span className="text-[9px] text-indigo-200/80 uppercase tracking-widest font-bold mb-1 flex items-center gap-1"><Zap size={10} className="text-indigo-400"/> Top Activities</span>
                                     <div className="flex gap-2">
                                         {analyticsData.topActivities.map((act, i) => (
                                             <div key={i} className="flex items-center gap-1.5 bg-indigo-500/10 hover:bg-indigo-500/20 transition-colors px-2.5 py-1 rounded-lg border border-indigo-400/20 backdrop-blur-sm">
                                                 <Star size={10} className="text-indigo-300" />
                                                 <span className="text-[10px] font-bold text-white whitespace-nowrap">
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

                {/* Role Classification Tabs + Bulk ZIP */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="inline-flex bg-white p-1 rounded-xl border border-gray-200 shadow-sm">
                    {([
                      { key: 'ALL', label: `All (${allMembers.length})` },
                      { key: 'STUDENT', label: `Students (${studentMembersCount})` },
                      { key: 'FACULTY', label: `Faculty (${facultyMembersCount})` },
                    ] as const).map((tab) => (
                      <button
                        key={tab.key}
                        onClick={() => {
                          setRoleFilter(tab.key);
                          setSelectedStudentId(null);
                        }}
                        className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-colors flex items-center gap-1.5 ${
                          roleFilter === tab.key
                            ? 'bg-emerald-700 text-white shadow-sm'
                            : 'text-gray-600 hover:bg-gray-50'
                        }`}
                      >
                        <Users size={13} /> {tab.label}
                      </button>
                    ))}
                  </div>

                  <button
                    onClick={handleBulkZipDownload}
                    disabled={isDownloadingZip}
                    className="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-bold flex items-center gap-2 shadow-sm"
                    title="Bulk download attachments from Backblaze B2 organized by Role / Category / User"
                  >
                    {isDownloadingZip ? <Loader2 size={14} className="animate-spin" /> : <FolderDown size={14} />}
                    Bulk Download Files (.zip)
                  </button>
                </div>

                {/* Toolbar */}
                <div className="bg-white p-2 rounded-xl border border-gray-200 shadow-sm flex flex-col md:flex-row gap-2">
                    <div className="relative flex-1">
                       <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
                       <input type="text" placeholder="Search students or faculty..." value={searchTerm} onChange={e => setSearchTerm(e.target.value)} className="w-full pl-9 pr-4 py-2 bg-gray-50 hover:bg-gray-100 focus:bg-white rounded-lg outline-none text-sm transition-colors" />
                    </div>
                    <div className="flex items-center gap-2 overflow-x-auto hide-scrollbar">
                        <select value={categoryFilter} onChange={e => setCategoryFilter(e.target.value)} className="bg-gray-50 border border-transparent hover:bg-gray-100 text-sm font-medium rounded-lg px-3 py-2 outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer max-w-[200px]">
                            <option value="ALL">All Categories</option>
                            <optgroup label="Student Activities">
                              {Object.values(ACTIVITY_CATEGORIES).flat().map(t => (
                                <option key={t} value={t}>{t}</option>
                              ))}
                            </optgroup>
                            <optgroup label="Faculty Activities">
                              {FACULTY_ACTIVITY_CATEGORIES.map(fc => (
                                <option key={fc.type} value={fc.type}>{fc.label}</option>
                              ))}
                            </optgroup>
                        </select>
                        <select value={filterYear} onChange={e => setFilterYear(e.target.value)} className="bg-gray-50 border border-transparent hover:bg-gray-100 text-sm font-medium rounded-lg px-3 py-2 outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer">
                            <option value="ALL">All Years</option>
                            <option value="1st">1st Year</option>
                            <option value="2nd">2nd Year</option>
                            <option value="3rd">3rd Year</option>
                            <option value="4th">4th Year</option>
                            <option value="Passed Out">Passed Out</option>
                        </select>
                        <select value={filterBranch} onChange={e => setFilterBranch(e.target.value)} className="bg-gray-50 border border-transparent hover:bg-gray-100 text-sm font-medium rounded-lg px-3 py-2 outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer">
                            <option value="ALL">All Branches</option>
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
                        <select value={sortBy} onChange={e => setSortBy(e.target.value)} className="bg-gray-50 border border-transparent hover:bg-gray-100 text-sm font-medium rounded-lg px-3 py-2 outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer">
                            <option value="NAME">Sort by Name</option>
                            <option value="ROLL_NUMBER">Sort by Roll Number</option>
                            <option value="TOTAL_CERTS">Total Achievements</option>
                            <option value="PRIZES_WON">Prizes Won</option>
                        </select>
                    </div>
                </div>

                {/* List */}
                <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
                   <table className="w-full text-left border-collapse">
                       <thead className="bg-gray-50 border-b border-gray-200 text-xs font-semibold text-gray-500 uppercase">
                          <tr><th className="px-6 py-3">Name</th><th className="px-6 py-3 text-center">Achievements</th><th className="px-6 py-3 text-center">Prizes Won</th><th className="px-6 py-3"></th></tr>
                       </thead>
                       <tbody className="divide-y divide-gray-100 text-sm">
                          {filteredStudents.map(student => {
                             const studentCerts = activeCertificates.filter(c => c.studentId === student.id);
                             const prizesWon = studentCerts.filter(c => c.achievementLevel && c.achievementLevel.trim() !== '').length;
                             return (
                             <tr key={student.id} onClick={() => setSelectedStudentId(student.id)} className={`cursor-pointer ${selectedStudentId === student.id ? 'bg-emerald-50' : 'hover:bg-gray-50'}`}>
                                <td className="px-6 py-4">
                                   <div className="flex items-center gap-3">
                                      <div className={`w-8 h-8 rounded-full flex items-center justify-center font-bold text-xs ${student.role === UserRole.FACULTY ? 'bg-indigo-100 text-indigo-700' : 'bg-emerald-100 text-emerald-600'}`}>{student.name.charAt(0)}</div>
                                      <div>
                                        <div className="flex items-center gap-2">
                                          <p className="font-bold text-gray-900">{student.name}</p>
                                          <span className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded ${student.role === UserRole.FACULTY ? 'bg-indigo-100 text-indigo-700' : 'bg-emerald-100 text-emerald-700'}`}>
                                            {student.role === UserRole.FACULTY ? 'Faculty' : 'Student'}
                                          </span>
                                        </div>
                                        <p className="text-xs text-gray-500">{student.facultyId || student.rollNumber}{student.designation ? ` • ${student.designation}` : ''}</p>
                                      </div>
                                   </div>
                                </td>
                                <td className="px-6 py-4 text-center"><span className="px-2 py-0.5 bg-gray-100 rounded text-xs font-bold">{studentCerts.length}</span></td>
                                <td className="px-6 py-4 text-center"><span className="px-2 py-0.5 bg-yellow-100 text-yellow-700 rounded text-xs font-bold">{prizesWon}</span></td>
                                <td className="px-6 py-4 text-right"><ChevronRight size={16} className="text-gray-300" /></td>
                             </tr>
                          )})}
                       </tbody>
                   </table>
               </div>
            </div>
         </div>

         {/* Detail Pane - List of Certificates for Selected Student */}
         {selectedStudent && (
             <div className="fixed inset-0 z-40 lg:static lg:z-auto lg:w-[480px] bg-white border-l border-gray-200 shadow-2xl lg:shadow-none flex flex-col animate-in slide-in-from-right duration-300">
                <div className="p-6 pt-[calc(env(safe-area-inset-top)+1.5rem)] border-b border-gray-100">
                    <div className="flex justify-between items-start gap-4">
                        <div className="flex items-center gap-4 flex-1 min-w-0">
                            <div className="w-12 h-12 bg-emerald-100 rounded-full flex items-center justify-center text-xl font-bold text-emerald-700 flex-shrink-0">{selectedStudent.name.charAt(0)}</div>
                            <h2 className="text-lg font-bold leading-tight truncate" title={selectedStudent.name}>{selectedStudent.name}</h2>
                        </div>
                        <div className="flex items-start gap-2 flex-shrink-0">
                            {onForceSync && (
                                <button 
                                    onClick={() => onForceSync(selectedStudent.id)}
                                    disabled={isSyncing}
                                    className={`flex items-center justify-center w-8 h-8 rounded-lg transition-colors shadow-sm border ${isSyncing ? 'bg-indigo-50 border-indigo-200 text-indigo-600 opacity-70 cursor-not-allowed' : 'bg-white border-gray-200 text-gray-500 hover:text-indigo-600 hover:bg-indigo-50 hover:border-indigo-200'}`}
                                    title={`Fetch latest data & images for ${selectedStudent.name}`}
                                >
                                    <RefreshCw size={14} className={isSyncing ? 'animate-spin' : ''} />
                                </button>
                            )}
                            <button 
                                onClick={handleBulkVerify}
                                className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-50 border border-blue-200 rounded-lg text-xs font-bold text-blue-700 hover:bg-blue-100 transition-colors shadow-sm"
                                title={`Verify all of ${selectedStudent.name}'s certificates`}
                            >
                                <CheckCircle2 size={14} /> Verify All
                            </button>
                            <button 
                                onClick={() => handleExportStudent(selectedStudent)}  
                                className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-50 border border-emerald-200 rounded-lg text-xs font-bold text-emerald-700 hover:bg-emerald-100 transition-colors shadow-sm"
                                title={`Download ${selectedStudent.name}'s certificates as Excel`}
                            >
                                <Download size={14} /> Export
                            </button>
                            <button onClick={() => setSelectedStudentId(null)}><X size={20} className="text-gray-400 mt-1 ml-1" /></button>
                        </div>
                    </div>
                    <div className="mt-4">
                        <p className="text-sm text-gray-600 font-medium">{selectedStudent.rollNumber} • {selectedStudent.branch || 'N/A'} • {selectedStudent.year || 'N/A'}</p>
                        {(selectedStudent.email || selectedStudent.mobile) && (
                            <p className="text-sm text-gray-500 mt-1">
                                {selectedStudent.email && <span>{selectedStudent.email}</span>}
                                {selectedStudent.email && selectedStudent.mobile && <span className="mx-2">•</span>}
                                {selectedStudent.mobile && <span>{selectedStudent.mobile}</span>}
                            </p>
                        )}
                        {selectedStudent.bio && <p className="text-sm text-gray-600 italic mt-3 bg-gray-50 p-3 rounded-lg border border-gray-100 whitespace-pre-wrap">{selectedStudent.bio}</p>}
                    </div>
                </div>
                <div className="bg-white border-b border-gray-100 px-6 py-3 flex justify-between items-center">
                    <span className="text-xs font-bold text-gray-500 uppercase">Filter Activities</span>
                    <select value={filterActivityYear} onChange={e => setFilterActivityYear(e.target.value)} className="bg-gray-50 border border-gray-200 text-xs rounded-lg px-2 py-1 outline-none focus:border-emerald-500">
                        <option value="ALL">All Years</option>
                        {Array.from(new Set(activeCertificates.filter(c => c.studentId === selectedStudent?.id).map(c => new Date(c.fromDate).getFullYear().toString()))).sort().reverse().map(y => (
                            <option key={y} value={y}>{y}</option>
                        ))}
                    </select>
                </div>
                <div className="flex-1 overflow-y-auto p-6 bg-gray-50">
                    <div className="space-y-3">
                        {selectedStudentCerts.length === 0 ? (
                           <div className="text-center py-10 text-gray-400">
                               <Award size={40} className="mx-auto mb-2 opacity-30" />
                               <p className="text-sm">No certificates found</p>
                           </div>
                        ) : (
                           selectedStudentCerts.map(cert => (
                            <div 
                                key={cert.id} 
                                className="bg-white p-3 rounded-xl border border-gray-200 flex gap-3 cursor-pointer hover:border-emerald-400 hover:shadow-sm transition-all group" 
                                onClick={() => setExpandedCert(cert)}
                            >
                                {cert.attachments.length > 0 ? (
                                    <div className="flex-shrink-0" onClick={(e) => e.stopPropagation()}>
                                        <MediaCarousel attachments={cert.attachments} onOpen={(idx) => openMediaViewer(cert, idx)} />
                                    </div>
                                ) : (
                                    <div className="w-16 h-16 bg-gray-50 rounded-lg flex items-center justify-center text-gray-300 border border-gray-100">
                                        <Award size={20}/>
                                    </div>
                                )}
                                <div className="flex-1 min-w-0 flex flex-col justify-center">
                                    <h4 className="text-sm font-bold truncate text-gray-900 mb-1 group-hover:text-emerald-700 transition-colors">{cert.title}</h4>
                                    <div className="flex flex-wrap gap-1">
                                        <span className="text-[10px] bg-gray-100 text-gray-600 px-1.5 py-0.5 rounded font-medium border border-gray-200">{cert.type}</span>
                                        {cert.verified && <span className="text-[10px] bg-emerald-50 text-emerald-600 px-1.5 py-0.5 rounded font-medium border border-emerald-100 flex items-center gap-0.5"><CheckCircle2 size={10} /> Verified</span>}
                                    </div>
                                </div>
                                <div className="flex items-center text-gray-300">
                                    <ChevronRight size={16} />
                                </div>
                            </div>
                           ))
                        )}
                    </div>
                </div>
             </div>
         )}
         
         {/* Simple Image Viewer Modal */}
         {viewingCert && (
            <div className="fixed inset-0 z-[100] bg-black/95 flex flex-col items-center justify-center p-4">
                 <button onClick={() => setViewingCert(null)} className="absolute top-[calc(env(safe-area-inset-top)+1rem)] right-4 text-white hover:text-gray-300 p-2 z-10"><X size={32}/></button>
                 
                 {viewingCert.attachments.length > 1 && (
                     <button 
                         onClick={(e) => { e.stopPropagation(); setActiveSlideIndex(prev => (prev - 1 + viewingCert.attachments.length) % viewingCert.attachments.length); }}
                         className="absolute left-4 top-1/2 -translate-y-1/2 p-3 bg-white/10 hover:bg-white/20 text-white rounded-full transition-colors z-10"
                     >
                         <ChevronLeft size={32} />
                     </button>
                 )}

                 {viewingCert.attachments[activeSlideIndex]?.type === 'video' ? (
                   <CachedMedia attachment={viewingCert.attachments[activeSlideIndex]} controls className="max-h-[85vh] max-w-full rounded shadow-2xl" />
                 ) : (
                   <CachedMedia attachment={viewingCert.attachments[activeSlideIndex]} className="max-h-[85vh] max-w-full rounded shadow-2xl object-contain" />
                 )}

                 {viewingCert.attachments.length > 1 && (
                     <button 
                         onClick={(e) => { e.stopPropagation(); setActiveSlideIndex(prev => (prev + 1) % viewingCert.attachments.length); }}
                         className="absolute right-4 top-1/2 -translate-y-1/2 p-3 bg-white/10 hover:bg-white/20 text-white rounded-full transition-colors z-10"
                     >
                         <ChevronRight size={32} />
                     </button>
                 )}

                 <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex flex-col items-center gap-2">
                     <p className="text-white font-medium">{viewingCert.title}</p>
                     {viewingCert.attachments.length > 1 && (
                         <div className="text-white/70 text-sm">
                             {activeSlideIndex + 1} / {viewingCert.attachments.length}
                         </div>
                     )}
                 </div>
            </div>
         )}

         {/* Expanded Certificate Details Modal */}
         {expandedCert && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
                <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-200">
                    {/* Header */}
                    <div className="px-6 py-4 border-b border-gray-100 flex justify-between items-center bg-gray-50">
                        <div>
                            <h3 className="font-bold text-xl text-gray-900">{expandedCert.title}</h3>
                            <p className="text-sm text-gray-500 font-medium">{expandedCert.organizer}</p>
                        </div>
                        <button onClick={() => setExpandedCert(null)} className="p-2 hover:bg-gray-200 rounded-full text-gray-500 transition-colors">
                            <X size={20} />
                        </button>
                    </div>

                    {/* Scrollable Body */}
                    <div className="flex-1 overflow-y-auto p-6">
                        {/* Media Section */}
                        {expandedCert.attachments.length > 0 ? (
                            expandedCert.attachments.every(a => a.type === 'document') ? (
                              <div className="mb-6 space-y-2">
                                {expandedCert.attachments.map((att, idx) => (
                                  <a key={att.id} href={att.url} target="_blank" rel="noreferrer" className="flex items-center justify-between p-4 bg-indigo-50 rounded-xl border border-indigo-200 text-indigo-700 font-bold text-sm hover:bg-indigo-100">
                                    <span className="flex items-center gap-2"><FileText size={18} /> {att.fileName || `Document ${idx + 1}`}</span>
                                    <span>Open / Download</span>
                                  </a>
                                ))}
                              </div>
                            ) : (
                            <div className="mb-6 rounded-xl overflow-hidden shadow-inner relative">
                                <MediaCarousel attachments={expandedCert.attachments} size="large" onOpen={(idx) => openMediaViewer(expandedCert, idx)} />
                            </div>
                            )
                        ) : (
                            <div className="mb-6 h-32 bg-gray-50 rounded-xl border border-dashed border-gray-300 flex items-center justify-center text-gray-400">
                                <span className="text-sm">No attachments available</span>
                            </div>
                        )}

                        {/* Metadata Grid */}
                        <div className="grid grid-cols-2 gap-4 mb-6">
                            <div className="p-3 bg-blue-50/50 rounded-lg border border-blue-100">
                                <span className="text-[10px] font-bold text-blue-400 uppercase tracking-wider block mb-1">Category</span>
                                <span className="text-sm font-semibold text-gray-800">{expandedCert.category}</span>
                            </div>
                            <div className="p-3 bg-purple-50/50 rounded-lg border border-purple-100">
                                <span className="text-[10px] font-bold text-purple-400 uppercase tracking-wider block mb-1">Type</span>
                                <span className="text-sm font-semibold text-gray-800">{expandedCert.type}</span>
                            </div>
                            <div className="p-3 bg-emerald-50/50 rounded-lg border border-emerald-100">
                                <span className="text-[10px] font-bold text-emerald-400 uppercase tracking-wider block mb-1">Date</span>
                                <span className="text-sm font-semibold text-gray-800">
                                    {format(new Date(expandedCert.fromDate), 'MMM d, yyyy')}
                                    {expandedCert.fromDate !== expandedCert.toDate && ` - ${format(new Date(expandedCert.toDate), 'MMM d, yyyy')}`}
                                </span>
                            </div>
                            <div className="p-3 bg-amber-50/50 rounded-lg border border-amber-100">
                                <span className="text-[10px] font-bold text-amber-400 uppercase tracking-wider block mb-1">Achievement</span>
                                <span className="text-sm font-semibold text-gray-800">{expandedCert.achievementLevel || 'Participated'}</span>
                            </div>
                        </div>

                        {/* Faculty Activity Extra Metadata */}
                        {expandedCert.extraFields && Object.keys(expandedCert.extraFields).length > 0 && (
                          <div className="mb-6">
                            <h4 className="text-sm font-bold text-gray-900 mb-2">Structured Activity Details</h4>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-4 bg-indigo-50/40 rounded-xl border border-indigo-100 text-xs">
                              {Object.entries(expandedCert.extraFields)
                                .filter(([k, v]) => v !== '' && v !== false && v !== undefined && !['description', 'fileName', 'fileType'].includes(k))
                                .map(([k, v]) => (
                                  <div key={k} className="flex flex-col">
                                    <span className="text-[10px] font-bold uppercase text-indigo-400">{k.replace(/_/g, ' ').replace(/([A-Z])/g, ' $1')}</span>
                                    <span className="font-semibold text-gray-800 break-words">{String(v)}</span>
                                  </div>
                                ))}
                            </div>
                          </div>
                        )}

                        {/* Description */}
                        <div className="mb-6">
                            <h4 className="text-sm font-bold text-gray-900 mb-2 flex items-center gap-2">
                                Description
                            </h4>
                            <div className="p-4 bg-gray-50 rounded-xl border border-gray-200 text-sm text-gray-700 leading-relaxed whitespace-pre-wrap">
                                {expandedCert.description || "No description provided."}
                            </div>
                        </div>

                        {/* Actions / Links */}
                        <div className="flex flex-col gap-3">
                            {expandedCert.referenceLink && (
                                <a 
                                    href={expandedCert.referenceLink} 
                                    target="_blank" 
                                    rel="noreferrer"
                                    className="flex items-center justify-center gap-2 p-3 rounded-xl border border-gray-200 hover:border-indigo-300 hover:bg-indigo-50 text-indigo-600 font-medium transition-colors text-sm"
                                >
                                    <Globe size={16} /> Open Reference Link
                                </a>
                            )}
                            
                            <div className="flex items-center justify-between text-xs text-gray-400 mt-4 pt-4 border-t border-gray-100">
                                <span>Uploaded: {format(new Date(expandedCert.uploadDate), 'PP p')}</span>
                                <div className="flex items-center gap-2">
                                    <label className="flex items-center gap-2 cursor-pointer group/toggle">
                                        <input 
                                            type="checkbox" 
                                            checked={expandedCert.verified} 
                                            onChange={(e) => {
                                                const updated = { ...expandedCert, verified: e.target.checked };
                                                onUpdateCertificate(updated);
                                                setExpandedCert(updated); // Update local modal state
                                            }}
                                            className="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 border-gray-300"
                                        />
                                        <span className={`text-xs font-bold ${expandedCert.verified ? 'text-emerald-700' : 'text-gray-500 hover:text-gray-700'}`}>
                                            {expandedCert.verified ? 'Verified' : 'Mark as Verified'}
                                        </span>
                                    </label>
                                </div>
                            </div>

                        </div>
                    </div>
                </div>
            </div>
         )}

         {/* --- EXPORT DATE RANGE MODAL --- */}
         {showExportModal && (
           <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
             <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden animate-in zoom-in-95 duration-200">
               <div className="px-6 py-4 border-b border-gray-100 bg-emerald-50 flex justify-between items-center">
                 <div>
                   <h3 className="font-bold text-lg text-gray-900">Export All Students Data</h3>
                   <p className="text-xs text-gray-500 mt-0.5">Select a date range or export all records</p>
                 </div>
                 <button onClick={() => setShowExportModal(false)} className="p-2 hover:bg-gray-200 rounded-full text-gray-500 transition-colors">
                   <X size={18} />
                 </button>
               </div>
               <div className="p-6 space-y-5">
                 <div className="grid grid-cols-2 gap-4">
                   <div>
                     <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-2">From Date</label>
                     <input 
                       type="date" 
                       value={exportFromDate} 
                       onChange={e => setExportFromDate(e.target.value)}
                       className="w-full px-3 py-2.5 rounded-xl bg-gray-50 border border-gray-200 text-sm focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 outline-none"
                     />
                   </div>
                   <div>
                     <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-2">To Date</label>
                     <input 
                       type="date" 
                       value={exportToDate} 
                       onChange={e => setExportToDate(e.target.value)}
                       className="w-full px-3 py-2.5 rounded-xl bg-gray-50 border border-gray-200 text-sm focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 outline-none"
                     />
                   </div>
                 </div>

                 <div className="bg-gray-50 rounded-xl p-4 border border-gray-100">
                   <p className="text-xs text-gray-500"><strong className="text-gray-700">Tip:</strong> Leave both dates empty to export ALL records. The exported Excel will include every student, every certificate field, and a Monthly Summary sheet.</p>
                 </div>

                 <div className="flex gap-3 pt-2">
                   <button 
                     onClick={() => setShowExportModal(false)} 
                     className="flex-1 py-3 rounded-xl border border-gray-200 text-sm font-bold text-gray-600 hover:bg-gray-50 transition-colors"
                   >
                     Cancel
                   </button>
                   <button 
                     onClick={executeExportAll} 
                     className="flex-1 py-3 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-bold shadow-lg transition-colors flex items-center justify-center gap-2"
                   >
                     <Download size={16} /> Download Excel
                   </button>
                 </div>
               </div>
             </div>
           </div>
         )}

      </div>
    </div>
  );
};

export default FacultyDashboard;
