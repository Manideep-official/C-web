import React, { useState, useMemo, useEffect, useRef } from 'react';
import { User, Certificate } from '../types';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { FACULTY_ACTIVITY_CATEGORIES, FACULTY_DESIGNATIONS, FACULTY_SECTORS } from '../constants';
import { FacultyActivityModal } from './FacultyActivityModal';
import { CachedMedia } from './CachedMedia';
import { CustomSelect } from './CustomSelect';
import { AboutOctoideModal } from './AboutOctoide';
import { PortalSidebarDrawer } from './PortalSidebarDrawer';
import { ConfirmDialog } from './ConfirmDialog';
import { openAttachmentSafely } from '../services/api';
import { isRemoteUrl } from '../services/persistence';
import { showNotice } from '../services/notify';
import {
  Plus,
  Edit2,
  Trash2,
  FileText,
  ExternalLink,
  X,
  BookOpen,
  Menu,
  Layers,
  Search,
  RefreshCw,
  CheckCircle2,
  Clock,
  Award,
} from 'lucide-react';

interface FacultyPortalProps {
  user: User;
  certificates: Certificate[];
  onUpload: (cert: Certificate) => Promise<void> | void;
  onEdit: (cert: Certificate) => Promise<void> | void;
  onDelete: (certId: string) => Promise<void> | void;
  onUpdateProfile: (data: Partial<User>) => Promise<void> | void;
  onLogout: () => void;
  onForceSync: () => Promise<void>;
  isSyncing: boolean;
}

export const FacultyPortal: React.FC<FacultyPortalProps> = ({
  user,
  certificates,
  onUpload,
  onEdit,
  onDelete,
  onUpdateProfile,
  onLogout,
  onForceSync,
  isSyncing,
}) => {
  const [filterSector, setFilterSector] = useState('ALL');
  const [filterType, setFilterType] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState<Certificate | null>(null);
  const [certToDelete, setCertToDelete] = useState<Certificate | null>(null);
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [isOnline, setIsOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);
  const [profileForm, setProfileForm] = useState({
    name: user.name,
    department: user.department || '',
    designation: user.designation || 'Assistant Professor',
    mobile: user.mobile || '',
    bio: user.bio || '',
  });

  useEffect(() => {
    setProfileForm({
      name: user.name,
      department: user.department || '',
      designation: user.designation || 'Assistant Professor',
      mobile: user.mobile || '',
      bio: user.bio || '',
    });
  }, [user.name, user.department, user.designation, user.mobile, user.bio]);

  useEffect(() => {
    const syncNet = () => setIsOnline(navigator.onLine);
    window.addEventListener('online', syncNet);
    window.addEventListener('offline', syncNet);
    return () => {
      window.removeEventListener('online', syncNet);
      window.removeEventListener('offline', syncNet);
    };
  }, []);

  const navRef = useRef({ modalOpen, settingsOpen, aboutOpen, sidebarOpen, certToDelete, logoutConfirmOpen });
  navRef.current = { modalOpen, settingsOpen, aboutOpen, sidebarOpen, certToDelete, logoutConfirmOpen };

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    const listenerPromise = CapApp.addListener('backButton', () => {
      if (navRef.current.certToDelete) setCertToDelete(null);
      else if (navRef.current.logoutConfirmOpen) setLogoutConfirmOpen(false);
      else if (navRef.current.aboutOpen) setAboutOpen(false);
      else if (navRef.current.modalOpen) setModalOpen(false);
      else if (navRef.current.settingsOpen) setSettingsOpen(false);
      else if (navRef.current.sidebarOpen) setSidebarOpen(false);
      else CapApp.exitApp();
    });
    return () => {
      listenerPromise.then((l: any) => l.remove());
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (navRef.current.certToDelete) setCertToDelete(null);
      else if (navRef.current.logoutConfirmOpen) setLogoutConfirmOpen(false);
      else if (navRef.current.aboutOpen) setAboutOpen(false);
      else if (navRef.current.modalOpen) setModalOpen(false);
      else if (navRef.current.settingsOpen) setSettingsOpen(false);
      else if (navRef.current.sidebarOpen) setSidebarOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const myRecords = useMemo(
    () =>
      certificates
        .filter((c) => c.studentId === user.id && !c.isDeleted)
        .sort((a, b) => new Date(b.uploadDate).getTime() - new Date(a.uploadDate).getTime()),
    [certificates, user.id]
  );

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return myRecords.filter((r) => {
      if (filterSector !== 'ALL') {
        const sectorTypes = FACULTY_ACTIVITY_CATEGORIES.filter((c) => c.sector === filterSector).map((c) => String(c.type));
        if (!sectorTypes.includes(r.type)) return false;
      }
      if (filterType !== 'ALL' && r.type !== filterType) return false;
      if (q) {
        const hay = `${r.title} ${r.category} ${r.type} ${r.description || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [myRecords, filterSector, filterType, searchQuery]);

  const sectorFilterOptions = useMemo(() => {
    return [
      { value: 'ALL', label: `All Sectors (${myRecords.length})` },
      ...FACULTY_SECTORS.map((sec) => {
        const secTypes = FACULTY_ACTIVITY_CATEGORIES.filter((c) => c.sector === sec).map((c) => String(c.type));
        const count = myRecords.filter((r) => secTypes.includes(r.type)).length;
        return { value: sec, label: `${sec} (${count})` };
      }),
    ];
  }, [myRecords]);

  const categoryTypeOptions = useMemo(() => {
    const matchingCats =
      filterSector === 'ALL'
        ? FACULTY_ACTIVITY_CATEGORIES
        : FACULTY_ACTIVITY_CATEGORIES.filter((c) => c.sector === filterSector);
    return [
      { value: 'ALL', label: filterSector === 'ALL' ? `All Activity Types (${myRecords.length})` : 'All in Sector' },
      ...matchingCats.map((cat) => ({
        value: cat.type,
        label: `${cat.label} (${myRecords.filter((r) => r.type === cat.type).length})`,
        group: filterSector === 'ALL' ? cat.sector : undefined,
      })),
    ];
  }, [myRecords, filterSector]);

  const verifiedCount = myRecords.filter((r) => r.verified).length;
  const activeCategoriesCount = useMemo(
    () => new Set(myRecords.map((r) => r.type)).size,
    [myRecords]
  );

  const topActivities = useMemo(() => {
    const counts: Record<string, number> = {};
    myRecords.forEach((r) => {
      counts[r.category] = (counts[r.category] || 0) + 1;
    });
    return Object.entries(counts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([type, count]) => ({ type, count }));
  }, [myRecords]);

  const handleSaveRecord = async (record: Certificate, isEdit: boolean) => {
    if (isEdit) {
      await onEdit(record);
    } else {
      await onUpload(record);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    await onUpdateProfile(profileForm);
    setSettingsOpen(false);
  };

  return (
    <div className="min-h-screen-safe bg-zinc-50/70 text-zinc-800 flex flex-col">
      {/* Clean Header (Menu Sidebar + Brand + Desktop Quick Actions) */}
      <header className="bg-[#EC691F] text-white px-3.5 sm:px-8 pt-[calc(var(--sat)+0.75rem)] pb-3.5 flex items-center justify-between gap-3 shadow-sm sticky top-0 z-30">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => setSidebarOpen(true)}
            aria-label="Open Menu"
            className="w-9 h-9 flex items-center justify-center rounded-xl bg-white/15 hover:bg-white/25 text-white flex-shrink-0 transition-colors"
          >
            <Menu size={20} />
          </button>
          <img src="/logo.png" alt="C-web Logo" className="w-9 h-9 rounded-xl object-contain bg-white p-0.5 flex-shrink-0" />
          <div className="min-w-0">
            <h1 className="font-black text-lg sm:text-xl tracking-tight truncate flex items-center gap-1.5 app-logo">
              <span>C-web</span>
              <span className="text-[10px] font-bold bg-white/20 text-white px-2 py-0.5 rounded-full">
                Faculty
              </span>
            </h1>
            <p className="text-[11px] text-white/85 truncate">
              {user.name} • {user.facultyId || user.rollNumber}
            </p>
          </div>
        </div>

        <div className="hidden md:flex items-center gap-2.5 flex-shrink-0">
          <button
            type="button"
            disabled={isSyncing}
            onClick={() => onForceSync()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/15 hover:bg-white/25 disabled:opacity-70 text-white text-xs font-bold transition-colors"
            title="Sync latest records"
          >
            <RefreshCw size={14} className={isSyncing ? 'animate-spin' : ''} />
            <span>{isSyncing ? 'Syncing...' : 'Sync'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setEditingRecord(null);
              setModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white text-[#EC691F] hover:bg-[#FFF4EC] text-xs font-extrabold shadow-sm transition-colors"
          >
            <Plus size={16} />
            <span>Add Activity</span>
          </button>
        </div>
      </header>

      <main className="max-w-[1440px] w-full mx-auto px-3.5 sm:px-8 py-5 sm:py-6 pb-[calc(5.5rem+var(--sab))] md:pb-10 space-y-5 flex-1">
        {/* Desktop Executive Heading + Summary Cards */}
        <div className="hidden sm:flex items-end justify-between gap-4">
          <div>
            <h2 className="text-2xl font-black text-zinc-900 tracking-tight">My Faculty Portfolio</h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              {user.designation || 'Faculty'} • {user.department || 'Institution'}
            </p>
          </div>
        </div>

        <div className="hidden sm:grid sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div className="bg-white rounded-2xl border border-zinc-200 p-4 shadow-sm flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-[#FFF4EC] text-[#EC691F] flex items-center justify-center flex-shrink-0">
              <Award size={20} />
            </div>
            <div>
              <p className="text-2xl font-black text-zinc-900 leading-none">{myRecords.length}</p>
              <p className="text-[11px] font-bold text-zinc-500 uppercase tracking-wide mt-1">Total Activities</p>
            </div>
          </div>
          <div className="bg-white rounded-2xl border border-zinc-200 p-4 shadow-sm flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center flex-shrink-0">
              <CheckCircle2 size={20} />
            </div>
            <div>
              <p className="text-2xl font-black text-emerald-700 leading-none">{verifiedCount}</p>
              <p className="text-[11px] font-bold text-zinc-500 uppercase tracking-wide mt-1">Verified</p>
            </div>
          </div>
          <div className="bg-white rounded-2xl border border-zinc-200 p-4 shadow-sm flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center flex-shrink-0">
              <Clock size={20} />
            </div>
            <div>
              <p className="text-2xl font-black text-zinc-900 leading-none">{myRecords.length - verifiedCount}</p>
              <p className="text-[11px] font-bold text-zinc-500 uppercase tracking-wide mt-1">Pending Review</p>
            </div>
          </div>
          <div className="bg-white rounded-2xl border border-zinc-200 p-4 shadow-sm flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-zinc-100 text-zinc-700 flex items-center justify-center flex-shrink-0">
              <Layers size={20} />
            </div>
            <div>
              <p className="text-2xl font-black text-zinc-900 leading-none">{activeCategoriesCount}</p>
              <p className="text-[11px] font-bold text-zinc-500 uppercase tracking-wide mt-1">Activity Types</p>
            </div>
          </div>
        </div>

        {/* Sector, Activity Type & Search Filter Bar */}
        <div className="bg-white rounded-2xl p-3 sm:p-4 border border-zinc-200 shadow-sm grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          <CustomSelect
            title="Select Sector"
            value={filterSector}
            onChange={(val) => {
              setFilterSector(val);
              setFilterType('ALL');
            }}
            icon={<Layers size={15} className="text-[#EC691F]" />}
            options={sectorFilterOptions}
          />
          <CustomSelect
            title="Filter by Activity Category"
            value={filterType}
            onChange={setFilterType}
            icon={<BookOpen size={15} className="text-[#EC691F]" />}
            searchable
            options={categoryTypeOptions}
          />
          <div className="relative sm:col-span-2 lg:col-span-1">
            <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search title, category, or notes..."
              className="w-full h-full min-h-[44px] pl-9 pr-8 py-2.5 rounded-xl bg-zinc-50 border border-zinc-200 focus:bg-white focus:border-[#EC691F] focus:ring-2 focus:ring-[#EC691F]/15 text-xs sm:text-sm text-zinc-900 placeholder:text-zinc-400 outline-none transition-all"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700 p-1"
              >
                <X size={14} />
              </button>
            )}
          </div>
        </div>

        {/* Activity Cards */}
        {filteredRecords.length === 0 ? (
          <div className="bg-white rounded-3xl p-12 text-center border border-dashed border-zinc-300">
            <p className="text-zinc-600 font-semibold mb-1.5 text-sm">
              {searchQuery.trim()
                ? `No activities match "${searchQuery.trim()}".`
                : 'No faculty activities submitted in this category yet.'}
            </p>
            <p className="text-xs text-zinc-400 mb-5">
              {searchQuery.trim()
                ? 'Try clearing your search or changing the sector filter.'
                : 'Upload certificates, publications, or FDP records to get started.'}
            </p>
            {searchQuery.trim() ? (
              <button
                onClick={() => setSearchQuery('')}
                className="px-5 py-2.5 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-zinc-800 text-sm font-bold transition-colors"
              >
                Clear Search
              </button>
            ) : (
              <button
                onClick={() => {
                  setEditingRecord(null);
                  setModalOpen(true);
                }}
                className="px-5 py-2.5 rounded-xl bg-[#EC691F] hover:bg-[#D35814] text-white text-sm font-bold transition-colors"
              >
                Add First Activity
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 sm:gap-5">
            {filteredRecords.map((cert) => {
              const extraEntries = Object.entries(cert.extraFields || {}).filter(
                ([k, v]) =>
                  v !== '' &&
                  v !== false &&
                  v !== undefined &&
                  !['description', 'fileName', 'fileType'].includes(k)
              );

              return (
                <div
                  key={cert.id}
                  className="bg-white rounded-2xl border border-zinc-200 hover:border-[#FAD4BD] hover:shadow-md transition-all shadow-sm overflow-hidden flex flex-col"
                >
                  {/* Preview Header */}
                  <div className="relative h-40 bg-zinc-100 flex items-center justify-center overflow-hidden">
                    {cert.attachments[0]?.type === 'image' || cert.attachments[0]?.type === 'video' ? (
                      <CachedMedia
                        attachment={cert.attachments[0]}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="flex flex-col items-center text-[#EC691F] p-4 text-center">
                        <FileText size={38} />
                        <span className="text-xs font-bold mt-2 truncate max-w-[200px] text-zinc-700">
                          {cert.attachments[0]?.fileName || 'Document Attached'}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Body */}
                  <div className="p-4 sm:p-5 flex-1 flex flex-col">
                    <span className="text-[11px] font-extrabold uppercase tracking-wide text-[#EC691F] mb-1">
                      {cert.category}
                    </span>
                    <h3 className="font-bold text-zinc-900 text-base leading-snug mb-1.5">
                      {cert.title}
                    </h3>
                    <p className="text-xs text-zinc-500 mb-3">
                      {cert.fromDate === cert.toDate
                        ? cert.fromDate
                        : `${cert.fromDate} → ${cert.toDate}`}
                    </p>

                    {extraEntries.length > 0 && (
                      <div className="bg-zinc-50 rounded-xl p-3 border border-zinc-200/70 text-xs space-y-1 mb-3 max-h-28 overflow-y-auto">
                        {extraEntries.slice(0, 6).map(([k, v]) => (
                          <div key={k} className="flex justify-between gap-2">
                            <span className="text-zinc-400 font-semibold capitalize">
                              {k.replace(/_/g, ' ').replace(/([A-Z])/g, ' $1')}:
                            </span>
                            <span className="text-zinc-700 font-medium text-right truncate">
                              {String(v)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="mt-auto pt-3 border-t border-zinc-100 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        {cert.attachments[0]?.url && isRemoteUrl(cert.attachments[0].url) && (
                          <button
                            type="button"
                            onClick={() => openAttachmentSafely(cert.attachments[0].url).catch((e) => showNotice(e?.message || 'Unable to open attachment.', { tone: 'error' }))}
                            className="p-2 rounded-lg bg-zinc-100 hover:bg-[#FFF4EC] text-zinc-600 hover:text-[#EC691F]"
                            title="Open Attachment"
                          >
                            <ExternalLink size={15} />
                          </button>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => {
                            setEditingRecord(cert);
                            setModalOpen(true);
                          }}
                          className="p-2 rounded-lg bg-[#FFF4EC] text-[#EC691F] hover:bg-[#FFE8D6]"
                          title="Edit"
                        >
                          <Edit2 size={15} />
                        </button>
                        <button
                          onClick={() => setCertToDelete(cert)}
                          className="p-2 rounded-lg bg-red-50 text-red-600 hover:bg-red-100"
                          title="Delete"
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      <FacultyActivityModal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        user={user}
        editingRecord={editingRecord}
        onSave={handleSaveRecord}
      />

      {settingsOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white rounded-t-3xl sm:rounded-3xl w-full max-w-md modal-sheet-max flex flex-col overflow-hidden shadow-2xl">
            <div className="flex items-center justify-between px-5 py-4 bg-[#EC691F] text-white flex-shrink-0">
              <h3 className="font-extrabold text-lg">Faculty Profile</h3>
              <button type="button" onClick={() => setSettingsOpen(false)} className="p-1.5 rounded-full hover:bg-white/15">
                <X size={20} />
              </button>
            </div>
            <form
              onSubmit={handleSaveProfile}
              className="p-5 pb-[calc(1.25rem+var(--sab))] space-y-4 overflow-y-auto"
            >
              <div>
                <label className="block text-xs font-bold uppercase text-zinc-500 mb-1">Name</label>
                <input
                  type="text"
                  value={profileForm.name}
                  onChange={(e) => setProfileForm({ ...profileForm, name: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 focus:border-[#EC691F] outline-none text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-bold uppercase text-zinc-500 mb-1">
                  Designation
                </label>
                <CustomSelect
                  title="Select Designation"
                  value={profileForm.designation}
                  onChange={(val) => setProfileForm({ ...profileForm, designation: val })}
                  options={FACULTY_DESIGNATIONS.map((d) => ({ value: d, label: d }))}
                />
              </div>
              <div>
                <label className="block text-xs font-bold uppercase text-zinc-500 mb-1">
                  Department
                </label>
                <input
                  type="text"
                  value={profileForm.department}
                  onChange={(e) => setProfileForm({ ...profileForm, department: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 focus:border-[#EC691F] outline-none text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-bold uppercase text-zinc-500 mb-1">Mobile</label>
                <input
                  type="tel"
                  value={profileForm.mobile}
                  onChange={(e) => setProfileForm({ ...profileForm, mobile: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 focus:border-[#EC691F] outline-none text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-bold uppercase text-zinc-500 mb-1">Bio / About</label>
                <textarea
                  rows={2}
                  value={profileForm.bio}
                  onChange={(e) => setProfileForm({ ...profileForm, bio: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 focus:border-[#EC691F] outline-none text-sm resize-none"
                />
              </div>
              <button
                type="submit"
                className="w-full min-h-[46px] py-3 rounded-xl bg-[#EC691F] hover:bg-[#D35814] text-white font-bold text-sm shadow-sm"
              >
                Save Profile
              </button>
            </form>
          </div>
        </div>
      )}

      <button
        onClick={() => {
          setEditingRecord(null);
          setModalOpen(true);
        }}
        className="md:hidden fixed bottom-[calc(1.25rem+var(--sab))] right-5 z-20 bg-[#EC691F] hover:bg-[#D35814] active:scale-95 text-white w-14 h-14 rounded-full flex items-center justify-center shadow-lg transition-all"
        title="Submit Faculty Activity"
      >
        <Plus size={28} />
      </button>

      <PortalSidebarDrawer
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        user={user}
        roleLabel="Faculty"
        overviewTitle="Faculty Bio & Stats"
        stats={[
          { label: 'Total', value: myRecords.length, tone: 'orange' },
          { label: 'Verified', value: verifiedCount, tone: 'green' },
          { label: 'Pending', value: myRecords.length - verifiedCount, tone: 'neutral' },
        ]}
        topActivities={topActivities}
        isOnline={isOnline}
        isSyncing={isSyncing}
        onSync={() => onForceSync()}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenAbout={() => setAboutOpen(true)}
        onLogout={() => setLogoutConfirmOpen(true)}
      />

      <ConfirmDialog
        isOpen={Boolean(certToDelete)}
        variant="danger"
        title="Delete Activity Post?"
        message={
          certToDelete
            ? `"${certToDelete.title}" and its attached evidence will be permanently removed from your portfolio. This action cannot be undone.`
            : ''
        }
        confirmLabel="Yes, Delete"
        onCancel={() => setCertToDelete(null)}
        onConfirm={() => {
          if (certToDelete) {
            onDelete(certToDelete.id);
            setCertToDelete(null);
          }
        }}
      />

      <ConfirmDialog
        isOpen={logoutConfirmOpen}
        variant="logout"
        title="Log out of C-web?"
        message="You are about to sign out of your Faculty account on this device. You will need to sign in again to submit or sync activities."
        confirmLabel="Yes, Log Out"
        cancelLabel="Stay Signed In"
        onCancel={() => setLogoutConfirmOpen(false)}
        onConfirm={() => {
          setLogoutConfirmOpen(false);
          onLogout();
        }}
      />

      <AboutOctoideModal isOpen={aboutOpen} onClose={() => setAboutOpen(false)} />
    </div>
  );
};
