
export enum UserRole {
  STUDENT = 'STUDENT',
  FACULTY = 'FACULTY',
}

// Removed CertificateType enum to support the extensive list of activities dynamically

export interface User {
  id: string;
  name: string;
  email: string;
  rollNumber: string;
  role: UserRole;
  mobile?: string;
  department?: string;
  year?: string;
  branch?: string; // Added branch
  bio?: string;
  aaparId?: string; // Cached for offline login validation
}

export interface Attachment {
  id: string;
  url: string;
  type: 'image' | 'video';
  key?: string;
}

export interface Certificate {
  id: string;
  studentId: string;
  title: string;
  organizer: string;
  category: string; // New: Co-curricular vs Extracurricular
  type: string; // Specific activity name
  achievementLevel?: string; // New: Rank, Score, Position, etc.
  referenceLink?: string; // New: Project URL, Paper Link, etc.
  academicYear?: string; // New: 1st, 2nd, 3rd, 4th year
  fromDate: string; // ISO Date string
  toDate: string; // ISO Date string
  description: string;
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
