export enum UserRole {
  STUDENT = 'STUDENT',
  FACULTY = 'FACULTY',
  ADMIN = 'ADMIN',
}

export enum ActivityType {
  JOURNAL_PUBLICATION = 'JOURNAL_PUBLICATION',
  PRESENTER_ATTENDEE = 'PRESENTER_ATTENDEE',
  SEMINAR_ATTENDED = 'SEMINAR_ATTENDED',
  WORKSHOP_ATTENDED = 'WORKSHOP_ATTENDED',
  BOOKS_PUBLISHED = 'BOOKS_PUBLISHED',
  FDP_ATTENDED = 'FDP_ATTENDED',
  PATENT = 'PATENT',
  BOOK_CHAPTER = 'BOOK_CHAPTER',
  ACHIEVEMENTS = 'ACHIEVEMENTS',
  NPTEL = 'NPTEL',
  FDP_CONDUCTED = 'FDP_CONDUCTED',
  WORKSHOP_CONDUCTED = 'WORKSHOP_CONDUCTED',
  SEMINAR_CONDUCTED = 'SEMINAR_CONDUCTED',
}

export interface User {
  id: string;
  name: string;
  email: string;
  emailVerified?: boolean;
  rollNumber: string;
  facultyId?: string;
  role: UserRole;
  mobile?: string;
  department?: string;
  designation?: string;
  year?: string;
  branch?: string;
  bio?: string;
  aaparId?: string;
}

export interface Attachment {
  id: string;
  url: string;
  type: 'image' | 'video' | 'document';
  key?: string;
  fileName?: string;
  mimeType?: string;
}

export interface Certificate {
  id: string;
  studentId: string;
  ownerRole?: 'STUDENT' | 'FACULTY';
  title: string;
  organizer: string;
  category: string;
  categorySlug?: string;
  type: string;
  achievementLevel?: string;
  referenceLink?: string;
  academicYear?: string;
  fromDate: string;
  toDate: string;
  description: string;
  extraFields?: Record<string, any>;
  attachments: Attachment[];
  uploadDate: string;
  verified: boolean;
  isDeleted?: boolean;
}

export interface AuthState {
  isAuthenticated: boolean;
  user: User | null;
}

export interface AppNotification {
  id: string;
  message: string;
  timestamp: string;
  read: boolean;
  studentId: string;
}
