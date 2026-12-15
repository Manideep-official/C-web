import React, { useState, useEffect } from 'react';
import { ActivityType, Attachment, Certificate, User } from '../types';
import { FACULTY_ACTIVITY_CATEGORIES, FACULTY_DESIGNATIONS } from '../constants';
import { api } from '../services/api';
import { saveFileLocal } from '../services/persistence';
import { X, UploadCloud, FileText, Trash2, Loader2 } from 'lucide-react';

interface FacultyActivityModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: User;
  editingRecord: Certificate | null;
  onSave: (record: Certificate, isEdit: boolean) => Promise<void> | void;
}

const todayStr = () => new Date().toISOString().split('T')[0];

function defaultExtraFields(type: ActivityType, user: User): Record<string, any> {
  const defaultDesignation = user.designation || 'Assistant Professor';
  const defaultDept = ['AI&ML', 'ECE', 'CIVIL'].includes(user.department || '')
    ? user.department
    : 'AI&ML';
  const today = todayStr();

  switch (type) {
    case ActivityType.JOURNAL_PUBLICATION:
      return {
        pubCategory: 'Journal',
        confType: 'National',
        journalConfName: '',
        authors: '',
        publisher: '',
        issn: '',
        volume: '',
        pageNo: '',
        linkDoi: '',
        indexed_UGC: false,
        indexed_Scopus: false,
        indexed_ESCI: false,
        indexed_SCI: false,
        impactFactor: '',
        quartile: '',
        nriAffiliation: 'No',
      };
    case ActivityType.PRESENTER_ATTENDEE:
      return {
        role: 'Presenter',
        paperTitle: '',
        confType: 'National',
        organizer: '',
        mode: 'Online',
        venue: '',
      };
    case ActivityType.SEMINAR_ATTENDED:
    case ActivityType.WORKSHOP_ATTENDED:
      return {
        leader: '',
        organizer: '',
        mode: '',
        duration: '',
      };
    case ActivityType.BOOKS_PUBLISHED:
      return {
        authors: '',
        publisher: '',
        isbnIssn: '',
        bookLink: '',
      };
    case ActivityType.FDP_ATTENDED:
      return {
        designation: defaultDesignation,
        durationDays: '',
        fromDate: today,
        toDate: today,
        instituteDetails: '',
      };
    case ActivityType.PATENT:
      return {
        country: '',
        applicationNumber: '',
        patentStatus: 'Published',
      };
    case ActivityType.BOOK_CHAPTER:
      return {
        bookTitle: '',
        authors: '',
        publisher: '',
        isbnIssn: '',
        pageNo: '',
        bookLink: '',
      };
    case ActivityType.ACHIEVEMENTS:
      return {
        designation: defaultDesignation,
        achievementCategory: 'Award',
      };
    case ActivityType.NPTEL:
      return {
        designation: defaultDesignation,
        department: defaultDept,
        timeline: '',
        assignmentScore: '',
        examScore: '',
        finalScore: '',
        certType: 'Elite',
        fdpEligible: 'No',
      };
    case ActivityType.FDP_CONDUCTED:
      return {
        designation: defaultDesignation,
        role: 'Coordinator',
        fromDate: today,
        toDate: today,
        durationDays: '',
        instituteDetails: '',
        participantCount: '',
      };
    case ActivityType.WORKSHOP_CONDUCTED:
      return {
        designation: defaultDesignation,
        role: 'Convener',
        mode: 'Offline',
        participantCount: '',
        venue: '',
      };
    case ActivityType.SEMINAR_CONDUCTED:
      return {
        designation: defaultDesignation,
        role: 'Organizer',
        speakerInfo: '',
        mode: 'Offline',
        participantCount: '',
        venue: '',
      };
    default:
      return {};
  }
}

function classifyAttachmentType(file: File): 'image' | 'video' | 'document' {
  if (file.type.startsWith('image/')) return 'image';
  if (file.type.startsWith('video/')) return 'video';
  return 'document';
}

export const FacultyActivityModal: React.FC<FacultyActivityModalProps> = ({
  isOpen,
  onClose,
  user,
  editingRecord,
  onSave,
}) => {
  const [activityType, setActivityType] = useState<ActivityType>(ActivityType.JOURNAL_PUBLICATION);
  const [title, setTitle] = useState('');
  const [date, setDate] = useState(todayStr());
  const [detailsText, setDetailsText] = useState('');
  const [extraFields, setExtraFields] = useState<Record<string, any>>({});
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [pendingFiles, setPendingFiles] = useState<Map<string, File>>(new Map());
  const [isSubmitting, setIsSubmitting] = useState(false);

  const meta =
    FACULTY_ACTIVITY_CATEGORIES.find((c) => c.type === activityType) ||
    FACULTY_ACTIVITY_CATEGORIES[0];

  useEffect(() => {
    if (!isOpen) return;
    if (editingRecord) {
      const matchedType = (Object.values(ActivityType).includes(editingRecord.type as ActivityType)
        ? (editingRecord.type as ActivityType)
        : ActivityType.JOURNAL_PUBLICATION);
      setActivityType(matchedType);
      setTitle(editingRecord.title || '');
      setDate(editingRecord.fromDate || todayStr());
      setDetailsText(editingRecord.description || editingRecord.extraFields?.description || '');
      setExtraFields({
        ...defaultExtraFields(matchedType, user),
        ...(editingRecord.extraFields || {}),
      });
      setAttachments(editingRecord.attachments || []);
      setPendingFiles(new Map());
    } else {
      setActivityType(ActivityType.JOURNAL_PUBLICATION);
      setTitle('');
      setDate(todayStr());
      setDetailsText('');
      setExtraFields(defaultExtraFields(ActivityType.JOURNAL_PUBLICATION, user));
      setAttachments([]);
      setPendingFiles(new Map());
    }
  }, [isOpen, editingRecord, user]);

  if (!isOpen) return null;

  const handleCategoryChange = (nextType: ActivityType) => {
    setActivityType(nextType);
    setExtraFields(defaultExtraFields(nextType, user));
  };

  const setField = (key: string, value: any) => {
    setExtraFields((prev) => ({ ...prev, [key]: value }));
  };

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files) return;
    const files: File[] = Array.from(e.target.files);
    const maxBytes = 20 * 1024 * 1024;
    const validFiles = files.filter((f) => {
      if (f.size > maxBytes) {
        alert(`${f.name} exceeds 20 MB limit.`);
        return false;
      }
      return true;
    });
    if (validFiles.length === 0) return;

    const nextPending = new Map(pendingFiles);
    const createdAtts: Attachment[] = await Promise.all(
      validFiles.map(async (file) => {
        const id = Math.random().toString(36).slice(2, 11);
        const localUrl = await saveFileLocal(file, id);
        nextPending.set(id, file);
        return {
          id,
          url: localUrl,
          type: classifyAttachmentType(file),
          fileName: file.name,
          mimeType: file.type,
        };
      })
    );
    setPendingFiles(nextPending);
    setAttachments((prev) => [...prev, ...createdAtts]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    if (activityType === ActivityType.JOURNAL_PUBLICATION) {
      const hasIndexing =
        extraFields.indexed_UGC ||
        extraFields.indexed_Scopus ||
        extraFields.indexed_ESCI ||
        extraFields.indexed_SCI;
      if (!hasIndexing) {
        alert('Please tick at least one Indexing option (UGC / Scopus / ESCI / SCI).');
        return;
      }
    }
    if (attachments.length === 0) {
      alert('Please upload supporting evidence (PDF, PNG, JPG, XLS, or DOC up to 20MB).');
      return;
    }

    setIsSubmitting(true);
    try {
      const uploadedAttachments: Attachment[] = await Promise.all(
        attachments.map(async (att) => {
          const file = pendingFiles.get(att.id);
          if (file && navigator.onLine) {
            try {
              const res = await api.uploadFile(file, () => {}, meta.slug);
              if (res?.url) {
                return { ...att, url: res.url, key: res.key };
              }
            } catch (err) {
              console.warn('Upload failed, queued locally:', err);
            }
          }
          return att;
        })
      );

      const fromDate = extraFields.fromDate || date || todayStr();
      const toDate = extraFields.toDate || date || fromDate;
      const organizer =
        extraFields.organizer ||
        extraFields.publisher ||
        extraFields.journalConfName ||
        extraFields.instituteDetails ||
        extraFields.venue ||
        '';

      const record: Certificate = {
        id: editingRecord?.id || Math.random().toString(36).slice(2, 11),
        studentId: user.id,
        ownerRole: 'FACULTY',
        title: title.trim(),
        organizer,
        category: meta.label,
        categorySlug: meta.slug,
        type: activityType,
        achievementLevel:
          extraFields.certType ||
          extraFields.patentStatus ||
          extraFields.achievementCategory ||
          extraFields.role ||
          '',
        referenceLink: extraFields.linkDoi || extraFields.bookLink || '',
        academicYear: extraFields.timeline || '',
        fromDate,
        toDate,
        description: detailsText,
        extraFields: {
          ...extraFields,
          description: detailsText,
          fileName: uploadedAttachments[0]?.fileName,
          fileType: uploadedAttachments[0]?.mimeType,
        },
        attachments: uploadedAttachments,
        uploadDate: editingRecord?.uploadDate || new Date().toISOString(),
        verified: editingRecord?.verified ?? false,
      };

      await onSave(record, Boolean(editingRecord));
      onClose();
    } finally {
      setIsSubmitting(false);
    }
  };

  const inputCls =
    'w-full px-3.5 py-2.5 rounded-xl bg-zinc-50 border border-zinc-200 focus:bg-white focus:border-[#EC691F] focus:ring-2 focus:ring-[#EC691F]/15 outline-none text-sm text-zinc-900';
  const labelCls = 'block text-xs font-bold text-zinc-700 uppercase mb-1';

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl w-full max-w-2xl max-h-[92dvh] flex flex-col overflow-hidden">
        <div className="px-5 sm:px-6 py-4 flex items-center justify-between bg-[#EC691F] text-white flex-shrink-0">
          <div className="min-w-0 pr-2">
            <h2 className="text-lg font-extrabold truncate">
              {editingRecord ? 'Edit Faculty Activity' : 'Submit Faculty Activity'}
            </h2>
            <p className="text-xs text-white/85 truncate">
              {meta.label}
            </p>
          </div>
          <button onClick={onClose} className="p-2 rounded-full hover:bg-white/15 flex-shrink-0">
            <X size={20} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 sm:p-6 pb-[calc(1.25rem+var(--sab))] overflow-y-auto space-y-4">
          {/* Category Selector */}
          <div>
            <label className={labelCls}>Activity Category *</label>
            <select
              value={activityType}
              disabled={Boolean(editingRecord)}
              onChange={(e) => handleCategoryChange(e.target.value as ActivityType)}
              className={inputCls}
            >
              {FACULTY_ACTIVITY_CATEGORIES.map((cat) => (
                <option key={cat.type} value={cat.type}>
                  {cat.label}
                </option>
              ))}
            </select>
          </div>

          {/* Primary Title & Date */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>{meta.titleLabel} *</label>
              <input
                required
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={meta.titlePlaceholder}
                className={inputCls}
              />
            </div>
            <div>
              <label className={labelCls}>{meta.dateLabel} *</label>
              <input
                required
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className={inputCls}
              />
            </div>
          </div>

          {/* 1. JOURNAL_PUBLICATION */}
          {activityType === ActivityType.JOURNAL_PUBLICATION && (
            <div className="space-y-4 pt-2 border-t border-gray-100">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className={labelCls}>Journal / Conference *</label>
                  <select
                    required
                    value={extraFields.pubCategory || 'Journal'}
                    onChange={(e) => setField('pubCategory', e.target.value)}
                    className={inputCls}
                  >
                    <option value="Journal">Journal</option>
                    <option value="Conference">Conference</option>
                  </select>
                </div>
                {extraFields.pubCategory === 'Conference' && (
                  <div>
                    <label className={labelCls}>Conference Type *</label>
                    <select
                      required
                      value={extraFields.confType || 'National'}
                      onChange={(e) => setField('confType', e.target.value)}
                      className={inputCls}
                    >
                      <option value="National">National</option>
                      <option value="International">International</option>
                    </select>
                  </div>
                )}
              </div>

              <div>
                <label className={labelCls}>Name of the Journal / Conference *</label>
                <input
                  required
                  type="text"
                  value={extraFields.journalConfName || ''}
                  onChange={(e) => setField('journalConfName', e.target.value)}
                  placeholder="e.g. International Journal of CS"
                  className={inputCls}
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className={labelCls}>Author's Names *</label>
                  <input
                    required
                    type="text"
                    value={extraFields.authors || ''}
                    onChange={(e) => setField('authors', e.target.value)}
                    placeholder="e.g. Dr. A. Smith, Prof. J. Doe"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Publisher *</label>
                  <input
                    required
                    type="text"
                    value={extraFields.publisher || ''}
                    onChange={(e) => setField('publisher', e.target.value)}
                    placeholder="e.g. Springer, Elsevier"
                    className={inputCls}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className={labelCls}>ISSN *</label>
                  <input
                    required
                    type="text"
                    value={extraFields.issn || ''}
                    onChange={(e) => setField('issn', e.target.value)}
                    placeholder="XXXX-XXXX"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Volume no.</label>
                  <input
                    type="text"
                    value={extraFields.volume || ''}
                    onChange={(e) => setField('volume', e.target.value)}
                    placeholder="e.g. 12"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Page No.</label>
                  <input
                    type="text"
                    value={extraFields.pageNo || ''}
                    onChange={(e) => setField('pageNo', e.target.value)}
                    placeholder="e.g. 102-115"
                    className={inputCls}
                  />
                </div>
              </div>

              <div>
                <label className={labelCls}>Link / DOI *</label>
                <input
                  required
                  type="text"
                  value={extraFields.linkDoi || ''}
                  onChange={(e) => setField('linkDoi', e.target.value)}
                  placeholder="https://doi.org/..."
                  className={inputCls}
                />
              </div>

              <div>
                <label className={labelCls}>Indexing (Tick all applicable) *</label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                  {(['UGC', 'Scopus', 'ESCI', 'SCI'] as const).map((idxKey) => {
                    const fieldKey = `indexed_${idxKey}`;
                    return (
                      <label
                        key={idxKey}
                        className="flex items-center gap-2 p-2.5 rounded-xl border border-gray-200 bg-gray-50 cursor-pointer text-sm font-semibold"
                      >
                        <input
                          type="checkbox"
                          checked={Boolean(extraFields[fieldKey])}
                          onChange={(e) => setField(fieldKey, e.target.checked)}
                          className="rounded accent-[#EC691F] text-[#EC691F]"
                        />
                        {idxKey}
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className={labelCls}>Impact factor</label>
                  <input
                    type="text"
                    value={extraFields.impactFactor || ''}
                    onChange={(e) => setField('impactFactor', e.target.value)}
                    placeholder="e.g. 4.5"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Quartile</label>
                  <select
                    value={extraFields.quartile || ''}
                    onChange={(e) => setField('quartile', e.target.value)}
                    className={inputCls}
                  >
                    <option value="">None</option>
                    <option value="Q1">Q1</option>
                    <option value="Q2">Q2</option>
                    <option value="Q3">Q3</option>
                    <option value="Q4">Q4</option>
                  </select>
                </div>
                <div>
                  <label className={labelCls}>NRI affiliation? *</label>
                  <select
                    required
                    value={extraFields.nriAffiliation || 'No'}
                    onChange={(e) => setField('nriAffiliation', e.target.value)}
                    className={inputCls}
                  >
                    <option value="No">No</option>
                    <option value="Yes">Yes</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          {/* 2. PRESENTER_ATTENDEE */}
          {activityType === ActivityType.PRESENTER_ATTENDEE && (
            <div className="space-y-4 pt-2 border-t border-gray-100">
              <div>
                <label className={labelCls}>Role in Conference *</label>
                <div className="grid grid-cols-2 gap-2">
                  {['Presenter', 'Attendee'].map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setField('role', r)}
                      className={`py-2.5 rounded-xl font-bold text-sm border ${
                        (extraFields.role || 'Presenter') === r
                          ? 'bg-[#EC691F] text-white border-[#EC691F]'
                          : 'bg-zinc-50 text-zinc-700 border-zinc-200'
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
              </div>

              {(extraFields.role || 'Presenter') === 'Presenter' && (
                <div>
                  <label className={labelCls}>Title of the Paper *</label>
                  <input
                    required
                    type="text"
                    value={extraFields.paperTitle || ''}
                    onChange={(e) => setField('paperTitle', e.target.value)}
                    placeholder="Your published paper title"
                    className={inputCls}
                  />
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className={labelCls}>Type of Conference *</label>
                  <select
                    required
                    value={extraFields.confType || 'National'}
                    onChange={(e) => setField('confType', e.target.value)}
                    className={inputCls}
                  >
                    <option value="National">National</option>
                    <option value="International">International</option>
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Organized By / Institution Name *</label>
                  <input
                    required
                    type="text"
                    value={extraFields.organizer || ''}
                    onChange={(e) => setField('organizer', e.target.value)}
                    placeholder="e.g. IEEE, IIT Delhi"
                    className={inputCls}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className={labelCls}>Mode of Participation *</label>
                  <select
                    required
                    value={extraFields.mode || 'Online'}
                    onChange={(e) => setField('mode', e.target.value)}
                    className={inputCls}
                  >
                    <option value="Online">Online</option>
                    <option value="Offline">Offline</option>
                  </select>
                </div>
                {extraFields.mode === 'Offline' && (
                  <div>
                    <label className={labelCls}>Place / Venue *</label>
                    <input
                      required
                      type="text"
                      value={extraFields.venue || ''}
                      onChange={(e) => setField('venue', e.target.value)}
                      placeholder="City, Country"
                      className={inputCls}
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 3 & 4. SEMINAR_ATTENDED / WORKSHOP_ATTENDED */}
          {(activityType === ActivityType.SEMINAR_ATTENDED ||
            activityType === ActivityType.WORKSHOP_ATTENDED) && (
            <div className="space-y-4 pt-2 border-t border-gray-100">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className={labelCls}>
                    {activityType === ActivityType.SEMINAR_ATTENDED ? 'Speaker(s) *' : 'Facilitator *'}
                  </label>
                  <input
                    required
                    type="text"
                    value={extraFields.leader || ''}
                    onChange={(e) => setField('leader', e.target.value)}
                    placeholder="Expert name"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Organizer *</label>
                  <input
                    required
                    type="text"
                    value={extraFields.organizer || ''}
                    onChange={(e) => setField('organizer', e.target.value)}
                    placeholder="Institution Name"
                    className={inputCls}
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className={labelCls}>Mode / Venue *</label>
                  <input
                    required
                    type="text"
                    value={extraFields.mode || ''}
                    onChange={(e) => setField('mode', e.target.value)}
                    placeholder="e.g. Online, Seminar Hall-A"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Duration *</label>
                  <input
                    required
                    type="text"
                    value={extraFields.duration || ''}
                    onChange={(e) => setField('duration', e.target.value)}
                    placeholder="e.g. 1 Day, 4 Hours"
                    className={inputCls}
                  />
                </div>
              </div>
              <div>
                <label className={labelCls}>Key Takeaways / Learnings</label>
                <textarea
                  rows={3}
                  value={detailsText}
                  onChange={(e) => setDetailsText(e.target.value)}
                  placeholder="Briefly describe what was gained..."
                  className={inputCls}
                />
              </div>
            </div>
          )}

          {/* 5. BOOKS_PUBLISHED */}
          {activityType === ActivityType.BOOKS_PUBLISHED && (
            <div className="space-y-4 pt-2 border-t border-gray-100">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className={labelCls}>Author's Names *</label>
                  <input
                    required
                    type="text"
                    value={extraFields.authors || ''}
                    onChange={(e) => setField('authors', e.target.value)}
                    placeholder="e.g. Dr. A. Smith, Prof. J. Doe"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Name of the publisher *</label>
                  <input
                    required
                    type="text"
                    value={extraFields.publisher || ''}
                    onChange={(e) => setField('publisher', e.target.value)}
                    placeholder="e.g. Pearson, Oxford Press"
                    className={inputCls}
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className={labelCls}>ISBN/ ISSN *</label>
                  <input
                    required
                    type="text"
                    value={extraFields.isbnIssn || ''}
                    onChange={(e) => setField('isbnIssn', e.target.value)}
                    placeholder="e.g. 978-3-16-148410-0"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Link to website / DOI *</label>
                  <input
                    required
                    type="text"
                    value={extraFields.bookLink || ''}
                    onChange={(e) => setField('bookLink', e.target.value)}
                    placeholder="https://..."
                    className={inputCls}
                  />
                </div>
              </div>
            </div>
          )}

          {/* 6. FDP_ATTENDED */}
          {activityType === ActivityType.FDP_ATTENDED && (
            <div className="space-y-4 pt-2 border-t border-gray-100">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className={labelCls}>Designation *</label>
                  <select
                    required
                    value={extraFields.designation || 'Assistant Professor'}
                    onChange={(e) => setField('designation', e.target.value)}
                    className={inputCls}
                  >
                    {FACULTY_DESIGNATIONS.map((d) => (
                      <option key={d} value={d}>{d}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Duration (Days) *</label>
                  <input
                    required
                    type="number"
                    min={1}
                    value={extraFields.durationDays || ''}
                    onChange={(e) => setField('durationDays', e.target.value)}
                    placeholder="Ex: 5"
                    className={inputCls}
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className={labelCls}>From Date *</label>
                  <input
                    required
                    type="date"
                    value={extraFields.fromDate || date}
                    onChange={(e) => setField('fromDate', e.target.value)}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>To Date *</label>
                  <input
                    required
                    type="date"
                    value={extraFields.toDate || date}
                    onChange={(e) => setField('toDate', e.target.value)}
                    className={inputCls}
                  />
                </div>
              </div>
              <div>
                <label className={labelCls}>Organizing Institute Details *</label>
                <textarea
                  required
                  rows={2}
                  value={extraFields.instituteDetails || ''}
                  onChange={(e) => setField('instituteDetails', e.target.value)}
                  placeholder="Institution Name & complete Address"
                  className={inputCls}
                />
              </div>
            </div>
          )}

          {/* 7. PATENT */}
          {activityType === ActivityType.PATENT && (
            <div className="space-y-4 pt-2 border-t border-gray-100">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className={labelCls}>Which Country patent *</label>
                  <input
                    required
                    type="text"
                    value={extraFields.country || ''}
                    onChange={(e) => setField('country', e.target.value)}
                    placeholder="e.g. India, USA"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Application / Design Number *</label>
                  <input
                    required
                    type="text"
                    value={extraFields.applicationNumber || ''}
                    onChange={(e) => setField('applicationNumber', e.target.value)}
                    placeholder="e.g. 2023410XXXXX"
                    className={inputCls}
                  />
                </div>
              </div>
              <div>
                <label className={labelCls}>Is Patent Published / Granted? *</label>
                <div className="grid grid-cols-2 gap-2">
                  {['Published', 'Granted'].map((status) => (
                    <button
                      key={status}
                      type="button"
                      onClick={() => setField('patentStatus', status)}
                      className={`py-2.5 rounded-xl font-bold text-sm border ${
                        (extraFields.patentStatus || 'Published') === status
                          ? 'bg-[#EC691F] text-white border-[#EC691F]'
                          : 'bg-zinc-50 text-zinc-700 border-zinc-200'
                      }`}
                    >
                      {status}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* 8. BOOK_CHAPTER */}
          {activityType === ActivityType.BOOK_CHAPTER && (
            <div className="space-y-4 pt-2 border-t border-gray-100">
              <div>
                <label className={labelCls}>Title of the Book *</label>
                <input
                  required
                  type="text"
                  value={extraFields.bookTitle || ''}
                  onChange={(e) => setField('bookTitle', e.target.value)}
                  placeholder="Main Book Title"
                  className={inputCls}
                />
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className={labelCls}>Author's Names *</label>
                  <input
                    required
                    type="text"
                    value={extraFields.authors || ''}
                    onChange={(e) => setField('authors', e.target.value)}
                    placeholder="e.g. Dr. A. Smith, Prof. J. Doe"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Name of the publisher *</label>
                  <input
                    required
                    type="text"
                    value={extraFields.publisher || ''}
                    onChange={(e) => setField('publisher', e.target.value)}
                    placeholder="e.g. Pearson, Oxford Press"
                    className={inputCls}
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className={labelCls}>ISBN/ ISSN *</label>
                  <input
                    required
                    type="text"
                    value={extraFields.isbnIssn || ''}
                    onChange={(e) => setField('isbnIssn', e.target.value)}
                    placeholder="e.g. 978-3-16-148410-0"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Page No. (from - to) *</label>
                  <input
                    required
                    type="text"
                    value={extraFields.pageNo || ''}
                    onChange={(e) => setField('pageNo', e.target.value)}
                    placeholder="e.g. 45-67"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Link to website / DOI *</label>
                  <input
                    required
                    type="text"
                    value={extraFields.bookLink || ''}
                    onChange={(e) => setField('bookLink', e.target.value)}
                    placeholder="https://..."
                    className={inputCls}
                  />
                </div>
              </div>
            </div>
          )}

          {/* 9. ACHIEVEMENTS */}
          {activityType === ActivityType.ACHIEVEMENTS && (
            <div className="space-y-4 pt-2 border-t border-gray-100">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className={labelCls}>Designation *</label>
                  <select
                    required
                    value={extraFields.designation || 'Assistant Professor'}
                    onChange={(e) => setField('designation', e.target.value)}
                    className={inputCls}
                  >
                    {FACULTY_DESIGNATIONS.map((d) => (
                      <option key={d} value={d}>{d}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Achievement Category *</label>
                  <select
                    required
                    value={extraFields.achievementCategory || 'Award'}
                    onChange={(e) => setField('achievementCategory', e.target.value)}
                    className={inputCls}
                  >
                    <option value="Award">Award</option>
                    <option value="Qualified in any exams">Qualified in any exams</option>
                    <option value="Reviewer">Reviewer</option>
                  </select>
                </div>
              </div>
              <div>
                <label className={labelCls}>Detailed Description</label>
                <textarea
                  rows={3}
                  value={detailsText}
                  onChange={(e) => setDetailsText(e.target.value)}
                  placeholder="Provide more context about your achievement..."
                  className={inputCls}
                />
              </div>
            </div>
          )}

          {/* 10. NPTEL */}
          {activityType === ActivityType.NPTEL && (
            <div className="space-y-4 pt-2 border-t border-gray-100">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className={labelCls}>Designation *</label>
                  <select
                    required
                    value={extraFields.designation || 'Assistant Professor'}
                    onChange={(e) => setField('designation', e.target.value)}
                    className={inputCls}
                  >
                    {FACULTY_DESIGNATIONS.map((d) => (
                      <option key={d} value={d}>{d}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Department *</label>
                  <select
                    required
                    value={extraFields.department || 'AI&ML'}
                    onChange={(e) => setField('department', e.target.value)}
                    className={inputCls}
                  >
                    <option value="AI&ML">AI&amp;ML</option>
                    <option value="ECE">ECE</option>
                    <option value="CIVIL">CIVIL</option>
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Timeline (Ex: Jan - Apr.2025) *</label>
                  <input
                    required
                    type="text"
                    value={extraFields.timeline || ''}
                    onChange={(e) => setField('timeline', e.target.value)}
                    placeholder="Jan - Apr.2025"
                    className={inputCls}
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className={labelCls}>Assignment *</label>
                  <input
                    required
                    type="number"
                    step="0.01"
                    value={extraFields.assignmentScore || ''}
                    onChange={(e) => setField('assignmentScore', e.target.value)}
                    placeholder="0.0"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Exam *</label>
                  <input
                    required
                    type="number"
                    step="0.01"
                    value={extraFields.examScore || ''}
                    onChange={(e) => setField('examScore', e.target.value)}
                    placeholder="0.0"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Final *</label>
                  <input
                    required
                    type="number"
                    step="0.01"
                    value={extraFields.finalScore || ''}
                    onChange={(e) => setField('finalScore', e.target.value)}
                    placeholder="0.0"
                    className={inputCls}
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className={labelCls}>Certificate Type *</label>
                  <select
                    required
                    value={extraFields.certType || 'Elite'}
                    onChange={(e) => setField('certType', e.target.value)}
                    className={inputCls}
                  >
                    <option value="Elite">Elite</option>
                    <option value="Elite +">Elite +</option>
                    <option value="Elite + Silver">Elite + Silver</option>
                    <option value="Sucessfully Completed">Sucessfully Completed</option>
                  </select>
                </div>
                <div>
                  <label className={labelCls}>FDP Eligible *</label>
                  <select
                    required
                    value={extraFields.fdpEligible || 'No'}
                    onChange={(e) => setField('fdpEligible', e.target.value)}
                    className={inputCls}
                  >
                    <option value="Yes">Yes</option>
                    <option value="No">No</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          {/* 11. FDP_CONDUCTED */}
          {activityType === ActivityType.FDP_CONDUCTED && (
            <div className="space-y-4 pt-2 border-t border-gray-100">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className={labelCls}>Designation *</label>
                  <select
                    required
                    value={extraFields.designation || 'Assistant Professor'}
                    onChange={(e) => setField('designation', e.target.value)}
                    className={inputCls}
                  >
                    {FACULTY_DESIGNATIONS.map((d) => (
                      <option key={d} value={d}>{d}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Role *</label>
                  <select
                    required
                    value={extraFields.role || 'Coordinator'}
                    onChange={(e) => setField('role', e.target.value)}
                    className={inputCls}
                  >
                    <option value="Coordinator">Coordinator</option>
                    <option value="Co-coordinator">Co-coordinator</option>
                    <option value="Resource Person">Resource Person</option>
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Total Days *</label>
                  <input
                    required
                    type="number"
                    min={1}
                    value={extraFields.durationDays || ''}
                    onChange={(e) => setField('durationDays', e.target.value)}
                    placeholder="Ex: 5"
                    className={inputCls}
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className={labelCls}>From Date *</label>
                  <input
                    required
                    type="date"
                    value={extraFields.fromDate || date}
                    onChange={(e) => setField('fromDate', e.target.value)}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>To Date *</label>
                  <input
                    required
                    type="date"
                    value={extraFields.toDate || date}
                    onChange={(e) => setField('toDate', e.target.value)}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>No. of Participants *</label>
                  <input
                    required
                    type="number"
                    value={extraFields.participantCount || ''}
                    onChange={(e) => setField('participantCount', e.target.value)}
                    placeholder="Ex: 50"
                    className={inputCls}
                  />
                </div>
              </div>
              <div>
                <label className={labelCls}>Sponsoring Agency</label>
                <textarea
                  rows={2}
                  value={extraFields.instituteDetails || ''}
                  onChange={(e) => setField('instituteDetails', e.target.value)}
                  placeholder="Agency Name (if any)"
                  className={inputCls}
                />
              </div>
            </div>
          )}

          {/* 12. WORKSHOP_CONDUCTED */}
          {activityType === ActivityType.WORKSHOP_CONDUCTED && (
            <div className="space-y-4 pt-2 border-t border-gray-100">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className={labelCls}>Designation *</label>
                  <select
                    required
                    value={extraFields.designation || 'Assistant Professor'}
                    onChange={(e) => setField('designation', e.target.value)}
                    className={inputCls}
                  >
                    {FACULTY_DESIGNATIONS.map((d) => (
                      <option key={d} value={d}>{d}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Role *</label>
                  <select
                    required
                    value={extraFields.role || 'Convener'}
                    onChange={(e) => setField('role', e.target.value)}
                    className={inputCls}
                  >
                    <option value="Convener">Convener</option>
                    <option value="Coordinator">Coordinator</option>
                    <option value="Speaker / Resource Person">Speaker / Resource Person</option>
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Mode *</label>
                  <select
                    required
                    value={extraFields.mode || 'Offline'}
                    onChange={(e) => setField('mode', e.target.value)}
                    className={inputCls}
                  >
                    <option value="Offline">Offline</option>
                    <option value="Online">Online</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className={labelCls}>Participant Count *</label>
                  <input
                    required
                    type="number"
                    value={extraFields.participantCount || ''}
                    onChange={(e) => setField('participantCount', e.target.value)}
                    placeholder="Ex: 100"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Venue / Department Details *</label>
                  <input
                    required
                    type="text"
                    value={extraFields.venue || ''}
                    onChange={(e) => setField('venue', e.target.value)}
                    placeholder="Location where it was held"
                    className={inputCls}
                  />
                </div>
              </div>
            </div>
          )}

          {/* 13. SEMINAR_CONDUCTED */}
          {activityType === ActivityType.SEMINAR_CONDUCTED && (
            <div className="space-y-4 pt-2 border-t border-gray-100">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className={labelCls}>Designation *</label>
                  <select
                    required
                    value={extraFields.designation || 'Assistant Professor'}
                    onChange={(e) => setField('designation', e.target.value)}
                    className={inputCls}
                  >
                    {FACULTY_DESIGNATIONS.map((d) => (
                      <option key={d} value={d}>{d}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Role *</label>
                  <select
                    required
                    value={extraFields.role || 'Organizer'}
                    onChange={(e) => setField('role', e.target.value)}
                    className={inputCls}
                  >
                    <option value="Organizer">Organizer</option>
                    <option value="Coordinator">Coordinator</option>
                    <option value="Speaker / Resource Person">Speaker / Resource Person</option>
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Mode *</label>
                  <select
                    required
                    value={extraFields.mode || 'Offline'}
                    onChange={(e) => setField('mode', e.target.value)}
                    className={inputCls}
                  >
                    <option value="Offline">Offline</option>
                    <option value="Online">Online</option>
                  </select>
                </div>
              </div>

              {(extraFields.role || 'Organizer') === 'Organizer' && (
                <div>
                  <label className={labelCls}>Speaker Details *</label>
                  <input
                    required
                    type="text"
                    value={extraFields.speakerInfo || ''}
                    onChange={(e) => setField('speakerInfo', e.target.value)}
                    placeholder="Speaker Name & Organization"
                    className={inputCls}
                  />
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className={labelCls}>Participant Count *</label>
                  <input
                    required
                    type="number"
                    value={extraFields.participantCount || ''}
                    onChange={(e) => setField('participantCount', e.target.value)}
                    placeholder="Ex: 100"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Venue / Department Details *</label>
                  <input
                    required
                    type="text"
                    value={extraFields.venue || ''}
                    onChange={(e) => setField('venue', e.target.value)}
                    placeholder="Location where it was held"
                    className={inputCls}
                  />
                </div>
              </div>
            </div>
          )}

          {/* Evidence Upload */}
          <div className="pt-2 border-t border-zinc-100">
            <label className={labelCls}>{meta.evidenceLabel} *</label>
            <label className="flex flex-col items-center justify-center border-2 border-dashed border-[#FAD4BD] rounded-2xl p-5 bg-[#FFF9F5] hover:bg-[#FFF4EC] cursor-pointer transition-colors">
              <UploadCloud size={28} className="text-[#EC691F] mb-1" />
              <span className="text-xs font-bold text-[#B8490D] text-center">
                Upload PDF, PNG, JPG, XLS, DOC (up to 25MB)
              </span>
              <input
                type="file"
                multiple
                accept=".pdf,.png,.jpg,.jpeg,.webp,.xls,.xlsx,.doc,.docx,image/*,application/pdf"
                onChange={handleFilePick}
                className="hidden"
              />
            </label>

            {attachments.length > 0 && (
              <div className="mt-3 space-y-2">
                {attachments.map((att) => (
                  <div
                    key={att.id}
                    className="flex items-center justify-between px-3 py-2 bg-zinc-50 rounded-xl border border-zinc-200 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <FileText size={16} className="text-[#EC691F] flex-shrink-0" />
                      <span className="truncate font-medium text-zinc-700">
                        {att.fileName || att.id}
                      </span>
                      <span className="uppercase px-1.5 py-0.5 rounded bg-[#FFF4EC] text-[#B8490D] font-bold text-[10px] flex-shrink-0">
                        {att.type}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAttachments((prev) => prev.filter((a) => a.id !== att.id))}
                      className="text-red-500 hover:text-red-700 p-1.5 flex-shrink-0"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex justify-end gap-3 pt-4 border-t border-zinc-100">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-5 py-2.5 rounded-xl font-bold text-sm text-zinc-600 hover:bg-zinc-100"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="min-h-[44px] px-6 py-2.5 rounded-xl font-bold text-sm bg-[#EC691F] hover:bg-[#D35814] text-white shadow-sm flex items-center gap-2 disabled:opacity-60"
            >
              {isSubmitting && <Loader2 size={16} className="animate-spin" />}
              {editingRecord ? 'Save Changes' : 'Submit Activity'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
