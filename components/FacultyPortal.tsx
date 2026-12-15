import React, { useState, useMemo } from 'react';
import { User, Certificate } from '../types';
import { FACULTY_ACTIVITY_CATEGORIES, FACULTY_DESIGNATIONS } from '../constants';
import { FacultyActivityModal } from './FacultyActivityModal';
import { CachedMedia } from './CachedMedia';
import { getApiUrl } from '../services/api';
import { isRemoteUrl } from '../services/persistence';
import * as XLSX from 'xlsx';
import {
  Plus,
  LogOut,
  RefreshCw,
  Edit2,
  Trash2,
  CheckCircle2,
  Clock,
  FileText,
  Download,
  ExternalLink,
  Settings,
  X,
  BookOpen,
  Share2,
  WifiOff,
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
  const [profileForm, setProfileForm] = useState({
    name: user.name,
    department: user.department || '',
    designation: user.designation || 'Assistant Professor',
    mobile: user.mobile || '',
  });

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

  const handleSaveRecord = async (record: Certificate, isEdit: boolean) => {
    if (isEdit) {
      await onEdit(record);
    } else {
      await onUpload(record);
    }
  };

  const handleExportExcel = () => {
    const rows = myRecords.map((r) => ({
      'Faculty ID': user.facultyId || user.rollNumber,
      Name: user.name,
      Department: user.department || '',
      Category: r.category,
      Title: r.title,
      'From Date': r.fromDate,
      'To Date': r.toDate,
      Organizer: r.organizer,
      Verified: r.verified ? 'Yes' : 'Pending',
      Details: JSON.stringify(r.extraFields || {}),
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Faculty Activities');
    XLSX.writeFile(wb, `C-web_Faculty_${user.facultyId || user.rollNumber}.xlsx`);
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
    <div className="min-h-screen bg-slate-50 text-slate-800 flex flex-col">
      {/* Header */}
      <header className="bg-indigo-950 text-white px-4 md:px-8 py-4 flex items-center justify-between shadow-lg sticky top-0 z-30">
        <div className="flex items-center gap-3 min-w-0">
          <img src="/logo.png" alt="C-web Logo" className="w-9 h-9 rounded-xl object-cover bg-white" />
          <div className="min-w-0">
            <h1 className="font-black text-lg md:text-xl tracking-tight truncate">
              C-<span className="text-indigo-300">web</span>{' '}
              <span className="text-xs font-bold bg-indigo-800 px-2 py-0.5 rounded-full ml-1">
                Faculty Portal
              </span>
            </h1>
            <p className="text-xs text-indigo-200 truncate">
              {user.name} • {user.facultyId || user.rollNumber}
              {user.designation ? ` • ${user.designation}` : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => onForceSync()}
            disabled={isSyncing}
            className="p-2 rounded-xl bg-white/10 hover:bg-white/20 transition-colors"
            title="Sync with Server"
          >
            <RefreshCw size={18} className={isSyncing ? 'animate-spin' : ''} />
          </button>
          <button
            onClick={handleExportExcel}
            className="hidden sm:flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold"
          >
            <Download size={16} /> Export
          </button>
          <button
            onClick={() => setSettingsOpen(true)}
            className="p-2 rounded-xl bg-white/10 hover:bg-white/20 transition-colors"
            title="Faculty Profile"
          >
            <Settings size={18} />
          </button>
          <button
            onClick={onLogout}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-red-500/80 hover:bg-red-600 text-xs font-bold"
          >
            <LogOut size={16} /> <span className="hidden sm:inline">Logout</span>
          </button>
        </div>
      </header>

      <main className="max-w-7xl w-full mx-auto px-4 md:px-8 py-6 space-y-6 flex-1">
        {/* Summary + Action Bar */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-sm">
            <p className="text-xs font-bold uppercase text-slate-400">Total Submissions</p>
            <p className="text-3xl font-black text-slate-900 mt-1">{myRecords.length}</p>
          </div>
          <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-sm">
            <p className="text-xs font-bold uppercase text-slate-400">Verified</p>
            <p className="text-3xl font-black text-emerald-600 mt-1">{verifiedCount}</p>
          </div>
          <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-sm">
            <p className="text-xs font-bold uppercase text-slate-400">Pending Review</p>
            <p className="text-3xl font-black text-amber-600 mt-1">
              {myRecords.length - verifiedCount}
            </p>
          </div>
          <button
            onClick={() => {
              setEditingRecord(null);
              setModalOpen(true);
            }}
            className="bg-indigo-600 hover:bg-indigo-700 text-white rounded-2xl p-5 shadow-lg shadow-indigo-200 flex items-center justify-center gap-2 font-extrabold transition-all"
          >
            <Plus size={22} /> Submit Faculty Activity
          </button>
        </div>

        {/* Category Filter */}
        <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-sm flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-700">
            <BookOpen size={18} className="text-indigo-600" />
            <span>Filter by Activity Category</span>
          </div>
          <select
            value={filterType}
            onChange={(e) => setFilterType(e.target.value)}
            className="px-4 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm font-semibold outline-none"
          >
            <option value="ALL">All 13 Categories ({myRecords.length})</option>
            {FACULTY_ACTIVITY_CATEGORIES.map((cat) => (
              <option key={cat.type} value={cat.type}>
                {cat.label} ({myRecords.filter((r) => r.type === cat.type).length})
              </option>
            ))}
          </select>
        </div>

        {/* Activity Cards */}
        {filteredRecords.length === 0 ? (
          <div className="bg-white rounded-3xl p-12 text-center border border-slate-200">
            <p className="text-slate-500 font-medium mb-4">
              No faculty activities submitted in this category yet.
            </p>
            <button
              onClick={() => {
                setEditingRecord(null);
                setModalOpen(true);
              }}
              className="px-5 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-bold"
            >
              Add First Activity
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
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
                  className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden flex flex-col"
                >
                  {/* Preview Header */}
                  <div className="relative h-40 bg-slate-100 flex items-center justify-center overflow-hidden">
                    {cert.attachments[0]?.type === 'image' || cert.attachments[0]?.type === 'video' ? (
                      <CachedMedia
                        attachment={cert.attachments[0]}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="flex flex-col items-center text-indigo-600 p-4 text-center">
                        <FileText size={40} />
                        <span className="text-xs font-bold mt-2 truncate max-w-[200px]">
                          {cert.attachments[0]?.fileName || 'Document Attached'}
                        </span>
                      </div>
                    )}

                    <div className="absolute top-3 left-3 flex gap-1.5">
                      {allRemote ? (
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase bg-blue-600 text-white flex items-center gap-1">
                          <CheckCircle2 size={10} /> Synced
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase bg-amber-500 text-white flex items-center gap-1">
                          <WifiOff size={10} /> Local
                        </span>
                      )}
                    </div>

                    <div
                      className={`absolute top-3 right-3 px-2.5 py-0.5 rounded-md text-[10px] font-bold uppercase flex items-center gap-1 ${
                        cert.verified
                          ? 'bg-emerald-600 text-white'
                          : 'bg-white/95 text-slate-700'
                      }`}
                    >
                      {cert.verified ? <CheckCircle2 size={11} /> : <Clock size={11} />}
                      {cert.verified ? 'Verified' : 'Pending'}
                    </div>
                  </div>

                  {/* Body */}
                  <div className="p-5 flex-1 flex flex-col">
                    <span className="text-[11px] font-extrabold uppercase tracking-wide text-indigo-600 mb-1">
                      {cert.category}
                    </span>
                    <h3 className="font-bold text-slate-900 text-base leading-snug mb-2">
                      {cert.title}
                    </h3>
                    <p className="text-xs text-slate-500 mb-3">
                      {cert.fromDate === cert.toDate
                        ? cert.fromDate
                        : `${cert.fromDate} → ${cert.toDate}`}
                    </p>

                    {extraEntries.length > 0 && (
                      <div className="bg-slate-50 rounded-xl p-3 border border-slate-100 text-xs space-y-1 mb-3 max-h-28 overflow-y-auto">
                        {extraEntries.slice(0, 6).map(([k, v]) => (
                          <div key={k} className="flex justify-between gap-2">
                            <span className="text-slate-400 font-semibold capitalize">
                              {k.replace(/_/g, ' ').replace(/([A-Z])/g, ' $1')}:
                            </span>
                            <span className="text-slate-700 font-medium text-right truncate">
                              {String(v)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="mt-auto pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        {cert.attachments[0]?.url && isRemoteUrl(cert.attachments[0].url) && (
                          <a
                            href={cert.attachments[0].url}
                            target="_blank"
                            rel="noreferrer"
                            className="p-2 rounded-lg bg-slate-100 hover:bg-indigo-50 text-slate-600 hover:text-indigo-600"
                            title="Open Attachment"
                          >
                            <ExternalLink size={15} />
                          </a>
                        )}
                        <button
                          onClick={() => copyVerifyLink(cert)}
                          className="p-2 rounded-lg bg-slate-100 hover:bg-indigo-50 text-slate-600 hover:text-indigo-600"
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
                          className="p-2 rounded-lg bg-indigo-50 text-indigo-600 hover:bg-indigo-100"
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
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveProfile}
            className="bg-white rounded-3xl p-6 w-full max-w-md space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-extrabold text-lg">Faculty Profile</h3>
              <button type="button" onClick={() => setSettingsOpen(false)}>
                <X size={20} />
              </button>
            </div>
            <div>
              <label className="block text-xs font-bold uppercase text-gray-500 mb-1">Name</label>
              <input
                type="text"
                value={profileForm.name}
                onChange={(e) => setProfileForm({ ...profileForm, name: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-bold uppercase text-gray-500 mb-1">
                Designation
              </label>
              <select
                value={profileForm.designation}
                onChange={(e) => setProfileForm({ ...profileForm, designation: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-sm"
              >
                {FACULTY_DESIGNATIONS.map((d) => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold uppercase text-gray-500 mb-1">
                Department
              </label>
              <input
                type="text"
                value={profileForm.department}
                onChange={(e) => setProfileForm({ ...profileForm, department: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-bold uppercase text-gray-500 mb-1">Mobile</label>
              <input
                type="tel"
                value={profileForm.mobile}
                onChange={(e) => setProfileForm({ ...profileForm, mobile: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded-xl border border-gray-200 text-sm"
              />
            </div>
            <button
              type="submit"
              className="w-full py-3 rounded-xl bg-indigo-600 text-white font-bold text-sm"
            >
              Save Profile
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
