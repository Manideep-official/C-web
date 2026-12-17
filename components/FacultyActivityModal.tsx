import React, { useState, useEffect } from 'react';
import { ActivityType, Attachment, Certificate, User } from '../types';
import { FACULTY_ACTIVITY_CATEGORIES, FACULTY_DESIGNATIONS } from '../constants';
import { api } from '../services/api';
import { saveFileLocal } from '../services/persistence';
import { showNotice } from '../services/notify';
import { CustomSelect } from './CustomSelect';
import { X, UploadCloud, FileText, Trash2, Loader2 } from 'lucide-react';

const DESIGNATION_OPTIONS = FACULTY_DESIGNATIONS.map((d) => ({ value: d, label: d }));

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
    e.target.value = '';
    const maxBytes = 25 * 1024 * 1024;
    const validFiles = files.filter((f) => {
      if (f.size > maxBytes) {
        showNotice(`${f.name} exceeds 25 MB limit.`, { tone: 'error' });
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
        showNotice('Please tick at least one Indexing option (UGC / Scopus / ESCI / SCI).', { tone: 'error' });
        return;
      }
    }
    if (attachments.length === 0) {
      showNotice('Please upload supporting evidence (PDF, PNG, JPG, XLS, or DOC up to 25MB).', { tone: 'error' });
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
      <div className="bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl w-full max-w-2xl modal-sheet-max flex flex-col overflow-hidden">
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
            <CustomSelect
              title="Activity Category"
              value={activityType}
              disabled={Boolean(editingRecord)}
              onChange={(val) => handleCategoryChange(val as ActivityType)}
              searchable
              options={FACULTY_ACTIVITY_CATEGORIES.map((cat) => ({
                value: cat.type,
                label: cat.label,
                group: cat.sector,
              }))}
            />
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
                  <CustomSelect
                    required
                    title="Journal / Conference"
                    value={extraFields.pubCategory || 'Journal'}
                    onChange={(val) => setField('pubCategory', val)}
                    options={[
                      { value: 'Journal', label: 'Journal' },
                      { value: 'Conference', label: 'Conference' },
                    ]}
                  />
                </div>
                {extraFields.pubCategory === 'Conference' && (
                  <div>
                    <label className={labelCls}>Conference Type *</label>
                    <CustomSelect
                      required
                      title="Conference Type"
                      value={extraFields.confType || 'National'}
                      onChange={(val) => setField('confType', val)}
                      options={[
                        { value: 'National', label: 'National' },
                        { value: 'International', label: 'International' },
                      ]}
                    />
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
                  <CustomSelect
                    title="Quartile"
                    value={extraFields.quartile || ''}
                    onChange={(val) => setField('quartile', val)}
                    options={[
                      { value: '', label: 'None' },
                      { value: 'Q1', label: 'Q1' },
                      { value: 'Q2', label: 'Q2' },
                      { value: 'Q3', label: 'Q3' },
                      { value: 'Q4', label: 'Q4' },
                    ]}
                  />
                </div>
                <div>
                  <label className={labelCls}>NRI affiliation? *</label>
                  <CustomSelect
                    required
                    title="NRI affiliation?"
                    value={extraFields.nriAffiliation || 'No'}
                    onChange={(val) => setField('nriAffiliation', val)}
                    options={[
                      { value: 'No', label: 'No' },
                      { value: 'Yes', label: 'Yes' },
                    ]}
                  />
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
                  <CustomSelect
                    required
                    title="Type of Conference"
                    value={extraFields.confType || 'National'}
                    onChange={(val) => setField('confType', val)}
                    options={[
                      { value: 'National', label: 'National' },
                      { value: 'International', label: 'International' },
                    ]}
                  />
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
                  <CustomSelect
                    required
                    title="Mode of Participation"
                    value={extraFields.mode || 'Online'}
                    onChange={(val) => setField('mode', val)}
                    options={[
                      { value: 'Online', label: 'Online' },
                      { value: 'Offline', label: 'Offline' },
                    ]}
                  />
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
                  <CustomSelect
                    required
                    title="Designation"
                    value={extraFields.designation || 'Assistant Professor'}
                    onChange={(val) => setField('designation', val)}
                    options={DESIGNATION_OPTIONS}
                  />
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
                  <CustomSelect
                    required
                    title="Designation"
                    value={extraFields.designation || 'Assistant Professor'}
                    onChange={(val) => setField('designation', val)}
                    options={DESIGNATION_OPTIONS}
                  />
                </div>
                <div>
                  <label className={labelCls}>Achievement Category *</label>
                  <CustomSelect
                    required
                    title="Achievement Category"
                    value={extraFields.achievementCategory || 'Award'}
                    onChange={(val) => setField('achievementCategory', val)}
                    options={[
                      { value: 'Award', label: 'Award' },
                      { value: 'Qualified in any exams', label: 'Qualified in any exams' },
                      { value: 'Reviewer', label: 'Reviewer' },
                    ]}
                  />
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
                  <CustomSelect
                    required
                    title="Designation"
                    value={extraFields.designation || 'Assistant Professor'}
                    onChange={(val) => setField('designation', val)}
                    options={DESIGNATION_OPTIONS}
                  />
                </div>
                <div>
                  <label className={labelCls}>Department *</label>
                  <CustomSelect
                    required
                    title="Department"
                    value={extraFields.department || 'AI&ML'}
                    onChange={(val) => setField('department', val)}
                    options={[
                      { value: 'AI&ML', label: 'AI&ML' },
                      { value: 'ECE', label: 'ECE' },
                      { value: 'CIVIL', label: 'CIVIL' },
                    ]}
                  />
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
                  <CustomSelect
                    required
                    title="Certificate Type"
                    value={extraFields.certType || 'Elite'}
                    onChange={(val) => setField('certType', val)}
                    options={[
                      { value: 'Elite', label: 'Elite' },
                      { value: 'Elite +', label: 'Elite +' },
                      { value: 'Elite + Silver', label: 'Elite + Silver' },
                      { value: 'Sucessfully Completed', label: 'Sucessfully Completed' },
                    ]}
                  />
                </div>
                <div>
                  <label className={labelCls}>FDP Eligible *</label>
                  <CustomSelect
                    required
                    title="FDP Eligible"
                    value={extraFields.fdpEligible || 'No'}
                    onChange={(val) => setField('fdpEligible', val)}
                    options={[
                      { value: 'Yes', label: 'Yes' },
                      { value: 'No', label: 'No' },
                    ]}
                  />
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
                  <CustomSelect
                    required
                    title="Designation"
                    value={extraFields.designation || 'Assistant Professor'}
                    onChange={(val) => setField('designation', val)}
                    options={DESIGNATION_OPTIONS}
                  />
                </div>
                <div>
                  <label className={labelCls}>Role *</label>
                  <CustomSelect
                    required
                    title="Role"
                    value={extraFields.role || 'Coordinator'}
                    onChange={(val) => setField('role', val)}
                    options={[
                      { value: 'Coordinator', label: 'Coordinator' },
                      { value: 'Co-coordinator', label: 'Co-coordinator' },
                      { value: 'Resource Person', label: 'Resource Person' },
                    ]}
                  />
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
                  <CustomSelect
                    required
                    title="Designation"
                    value={extraFields.designation || 'Assistant Professor'}
                    onChange={(val) => setField('designation', val)}
                    options={DESIGNATION_OPTIONS}
                  />
                </div>
                <div>
                  <label className={labelCls}>Role *</label>
                  <CustomSelect
                    required
                    title="Role"
                    value={extraFields.role || 'Convener'}
                    onChange={(val) => setField('role', val)}
                    options={[
                      { value: 'Convener', label: 'Convener' },
                      { value: 'Coordinator', label: 'Coordinator' },
                      { value: 'Speaker / Resource Person', label: 'Speaker / Resource Person' },
                    ]}
                  />
                </div>
                <div>
                  <label className={labelCls}>Mode *</label>
                  <CustomSelect
                    required
                    title="Mode"
                    value={extraFields.mode || 'Offline'}
                    onChange={(val) => setField('mode', val)}
                    options={[
                      { value: 'Offline', label: 'Offline' },
                      { value: 'Online', label: 'Online' },
                    ]}
                  />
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
                  <CustomSelect
                    required
                    title="Designation"
                    value={extraFields.designation || 'Assistant Professor'}
                    onChange={(val) => setField('designation', val)}
                    options={DESIGNATION_OPTIONS}
                  />
                </div>
                <div>
                  <label className={labelCls}>Role *</label>
                  <CustomSelect
                    required
                    title="Role"
                    value={extraFields.role || 'Organizer'}
                    onChange={(val) => setField('role', val)}
                    options={[
                      { value: 'Organizer', label: 'Organizer' },
                      { value: 'Coordinator', label: 'Coordinator' },
                      { value: 'Speaker / Resource Person', label: 'Speaker / Resource Person' },
                    ]}
                  />
                </div>
                <div>
                  <label className={labelCls}>Mode *</label>
                  <CustomSelect
                    required
                    title="Mode"
                    value={extraFields.mode || 'Offline'}
                    onChange={(val) => setField('mode', val)}
                    options={[
                      { value: 'Offline', label: 'Offline' },
                      { value: 'Online', label: 'Online' },
                    ]}
                  />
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
