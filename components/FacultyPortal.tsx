import React, { useState, useMemo, useEffect, useRef } from 'react';
import { User, Certificate } from '../types';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { FACULTY_ACTIVITY_CATEGORIES, FACULTY_DESIGNATIONS } from '../constants';
import { FacultyActivityModal } from './FacultyActivityModal';
import { CachedMedia } from './CachedMedia';
import { CustomSelect } from './CustomSelect';
import { AboutOctoideModal, AboutOctoideInlineCard } from './AboutOctoide';
import { PortalSidebarDrawer } from './PortalSidebarDrawer';
import { getApiUrl } from '../services/api';
import { isRemoteUrl } from '../services/persistence';
import {
  Plus,
  Edit2,
  Trash2,
  CheckCircle2,
  Clock,
  FileText,
  ExternalLink,
  X,
  BookOpen,
  Share2,
  WifiOff,
  Menu,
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
  const [filterType, setFilterType] = useState('ALL');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState<Certificate | null>(null);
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
    const syncNet = () => setIsOnline(navigator.onLine);
    window.addEventListener('online', syncNet);
    window.addEventListener('offline', syncNet);
    return () => {
      window.removeEventListener('online', syncNet);
      window.removeEventListener('offline', syncNet);
    };
  }, []);

  const navRef = useRef({ modalOpen, settingsOpen, aboutOpen, sidebarOpen });
  navRef.current = { modalOpen, settingsOpen, aboutOpen, sidebarOpen };

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    const listenerPromise = CapApp.addListener('backButton', () => {
      if (navRef.current.aboutOpen) setAboutOpen(false);
      else if (navRef.current.modalOpen) setModalOpen(false);
      else if (navRef.current.settingsOpen) setSettingsOpen(false);
      else if (navRef.current.sidebarOpen) setSidebarOpen(false);
      else CapApp.exitApp();
    });
    return () => {
      listenerPromise.then((l: any) => l.remove());
    };
  }, []);

  const myRecords = useMemo(
    () =>
      certificates
        .filter((c) => c.studentId === user.id && !c.isDeleted)
        .sort((a, b) => new Date(b.uploadDate).getTime() - new Date(a.uploadDate).getTime()),
    [certificates, user.id]
  );

  const filteredRecords = useMemo(() => {
    if (filterType === 'ALL') return myRecords;
    return myRecords.filter((r) => r.type === filterType);
  }, [myRecords, filterType]);

  const verifiedCount = myRecords.filter((r) => r.verified).length;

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

  const copyVerifyLink = (cert: Certificate) => {
    const url = `${getApiUrl() || window.location.origin}/verify/${cert.id}`;
    navigator.clipboard?.writeText(url);
    alert(`Verification link copied:\n${url}`);
  };

  return (
    <div className="min-h-screen-safe bg-zinc-50/70 text-zinc-800 flex flex-col">
      {/* Clean Header (Menu Sidebar + Brand + Quick Add) */}
      <header className="bg-[#EC691F] text-white px-3.5 sm:px-8 pt-[calc(var(--sat)+0.75rem)] pb-3.5 flex items-center justify-between gap-2 shadow-sm sticky top-0 z-30">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => setSidebarOpen(true)}
            aria-label="Open Menu"
            className="w-9 h-9 flex items-center justify-center rounded-xl bg-white/15 hover:bg-white/25 text-white flex-shrink-0 transition-colors"
          >
            <Menu size={20} />
          </button>
          <img src="/logo.png" alt="C-web Logo" className="w-9 h-9 rounded-xl object-cover bg-white p-0.5 flex-shrink-0" />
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

        <button
          onClick={() => {
            setEditingRecord(null);
            setModalOpen(true);
          }}
          className="h-9 flex items-center gap-1.5 px-3 rounded-xl bg-white text-[#EC691F] hover:bg-[#FFF4EC] text-xs font-extrabold shadow-sm flex-shrink-0"
        >
          <Plus size={16} /> <span className="hidden sm:inline">Add Activity</span>
        </button>
      </header>

      <main className="max-w-7xl w-full mx-auto px-3.5 sm:px-8 py-5 pb-[calc(5.5rem+var(--sab))] space-y-5 flex-1">

        {/* Category Filter */}
        <div className="bg-white rounded-2xl p-3.5 sm:p-4 border border-zinc-200 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-zinc-700">
            <BookOpen size={17} className="text-[#EC691F]" />
            <span>Filter by Activity Category</span>
          </div>
          <CustomSelect
            title="Filter by Activity Category"
            value={filterType}
            onChange={setFilterType}
            icon={<BookOpen size={15} className="text-[#EC691F]" />}
            className="w-full sm:w-80"
            searchable
            options={[
              { value: 'ALL', label: `All Categories (${myRecords.length})` },
              ...FACULTY_ACTIVITY_CATEGORIES.map((cat) => ({
                value: cat.type,
                label: `${cat.label} (${myRecords.filter((r) => r.type === cat.type).length})`,
              })),
            ]}
          />
        </div>

        {/* Activity Cards */}
        {filteredRecords.length === 0 ? (
          <div className="bg-white rounded-3xl p-10 text-center border border-zinc-200">
            <p className="text-zinc-500 font-medium mb-4 text-sm">
              No faculty activities submitted in this category yet.
            </p>
            <button
              onClick={() => {
                setEditingRecord(null);
                setModalOpen(true);
              }}
              className="px-5 py-2.5 rounded-xl bg-[#EC691F] hover:bg-[#D35814] text-white text-sm font-bold"
            >
              Add First Activity
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
            {filteredRecords.map((cert) => {
              const allRemote =
                cert.attachments.length > 0 && cert.attachments.every((a) => isRemoteUrl(a.url));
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
                  className="bg-white rounded-2xl border border-zinc-200 shadow-sm overflow-hidden flex flex-col"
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

                    <div className="absolute top-3 left-3 flex gap-1.5">
                      {allRemote ? (
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase bg-zinc-900/80 text-white flex items-center gap-1">
                          <CheckCircle2 size={10} /> Synced
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase bg-[#EC691F] text-white flex items-center gap-1">
                          <WifiOff size={10} /> Local
                        </span>
                      )}
                    </div>

                    <div
                      className={`absolute top-3 right-3 px-2.5 py-0.5 rounded-md text-[10px] font-bold uppercase flex items-center gap-1 ${
                        cert.verified
                          ? 'bg-emerald-600 text-white'
                          : 'bg-white/95 text-zinc-700'
                      }`}
                    >
                      {cert.verified ? <CheckCircle2 size={11} /> : <Clock size={11} />}
                      {cert.verified ? 'Verified' : 'Pending'}
                    </div>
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
                          <a
                            href={cert.attachments[0].url}
                            target="_blank"
                            rel="noreferrer"
                            className="p-2 rounded-lg bg-zinc-100 hover:bg-[#FFF4EC] text-zinc-600 hover:text-[#EC691F]"
                            title="Open Attachment"
                          >
                            <ExternalLink size={15} />
                          </a>
                        )}
                        <button
                          onClick={() => copyVerifyLink(cert)}
                          className="p-2 rounded-lg bg-zinc-100 hover:bg-[#FFF4EC] text-zinc-600 hover:text-[#EC691F]"
                          title="Copy Verification Link"
                        >
                          <Share2 size={15} />
                        </button>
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
                          onClick={() => {
                            if (window.confirm(`Delete "${cert.title}"?`)) {
                              onDelete(cert.id);
                            }
                          }}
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
              <div className="pt-2 border-t border-zinc-100 space-y-2">
                <label className="block text-xs font-bold uppercase text-zinc-500">About</label>
                <AboutOctoideInlineCard onOpenModal={() => { setSettingsOpen(false); setAboutOpen(true); }} />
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
        className="fixed bottom-[calc(1.25rem+var(--sab))] right-5 z-20 bg-[#EC691F] hover:bg-[#D35814] active:scale-95 text-white w-14 h-14 rounded-full flex items-center justify-center shadow-lg transition-all"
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
        onLogout={onLogout}
      />

      <AboutOctoideModal isOpen={aboutOpen} onClose={() => setAboutOpen(false)} />
    </div>
  );
};
