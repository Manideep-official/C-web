import { User, Certificate, ActivityType } from './types';

export const ACTIVITY_CATEGORIES = {
  "Co-curricular Activities": [
    "Paper Publication in Journal",
    "Paper Presentations in Conferences",
    "Hackathon",
    "NPTEL",
    "YouTube Videos",
    "Short Term Training Programs",
    "Project Expo",
    "Internship",
    "Workshops",
    "Seminars",
    "Industrial Visit",
    "Skill Certifications",
    "Coding Competitions",
    "Prototyping Competitions",
    "Online Courses",
    "Tech Talks",
    "Webinars"
  ],
  "Extracurricular Activities": [
    "Sports",
    "Dance",
    "Photography",
    "Creative Writing",
    "Painting",
    "Pencil Art",
    "Poetry",
    "Group Discussions",
    "Essay Writing",
    "Rangoli",
    "Public Speaking",
    "Volunteering",
    "Event Management",
    "Music",
    "Yoga",
    "Film/Ad-making",
    "Drama",
    "Social Service",
    "Community Outreach",
    "Singing"
  ]
};

export type FacultySector =
  | 'Research & Publications'
  | 'FDP, Workshops & Seminars'
  | 'Certifications & Achievements';

export const FACULTY_SECTORS: FacultySector[] = [
  'Research & Publications',
  'FDP, Workshops & Seminars',
  'Certifications & Achievements',
];

export interface FacultyCategoryMeta {
  type: ActivityType;
  label: string;
  slug: string;
  sector: FacultySector;
  dateLabel: string;
  evidenceLabel: string;
  titleLabel: string;
  titlePlaceholder: string;
}

export const FACULTY_DESIGNATIONS = [
  'Professor',
  'Associate Professor',
  'Assistant Professor',
];

export const FACULTY_ACTIVITY_CATEGORIES: FacultyCategoryMeta[] = [
  {
    type: ActivityType.JOURNAL_PUBLICATION,
    label: 'Paper Publication in Journal / Conference',
    slug: 'journal-publication',
    sector: 'Research & Publications',
    dateLabel: 'Month & Year of Publication',
    evidenceLabel: 'Upload Published Paper / Evidence',
    titleLabel: 'Title of the Paper',
    titlePlaceholder: 'Title of the paper',
  },
  {
    type: ActivityType.PRESENTER_ATTENDEE,
    label: 'Presenter / Attendee / Publication in Conference',
    slug: 'presenter-attendee',
    sector: 'Research & Publications',
    dateLabel: 'Date(s) of the Conference',
    evidenceLabel: 'Upload Certificate (Proof of Participation) - PDF format only',
    titleLabel: 'Title of the Conference',
    titlePlaceholder: 'Name of the conference',
  },
  {
    type: ActivityType.SEMINAR_ATTENDED,
    label: 'Seminar attended',
    slug: 'seminar-attended',
    sector: 'FDP, Workshops & Seminars',
    dateLabel: 'Activity Date',
    evidenceLabel: 'Upload Published Paper / Evidence',
    titleLabel: 'Seminar Topic',
    titlePlaceholder: 'Enter title',
  },
  {
    type: ActivityType.WORKSHOP_ATTENDED,
    label: 'Workshop attended',
    slug: 'workshop-attended',
    sector: 'FDP, Workshops & Seminars',
    dateLabel: 'Activity Date',
    evidenceLabel: 'Upload Published Paper / Evidence',
    titleLabel: 'Workshop Title',
    titlePlaceholder: 'Enter title',
  },
  {
    type: ActivityType.BOOKS_PUBLISHED,
    label: 'Books Published',
    slug: 'books-published',
    sector: 'Research & Publications',
    dateLabel: 'Month & Year of Publication',
    evidenceLabel: 'Upload Cover page of the Book',
    titleLabel: 'Title of the Book',
    titlePlaceholder: 'Main Book Title',
  },
  {
    type: ActivityType.FDP_ATTENDED,
    label: 'FDP attended',
    slug: 'fdp-attended',
    sector: 'FDP, Workshops & Seminars',
    dateLabel: 'Event Duration Dates',
    evidenceLabel: 'Upload FDP attended Certificate',
    titleLabel: 'Title of the FDP',
    titlePlaceholder: 'e.g. Deep Learning Applications',
  },
  {
    type: ActivityType.PATENT,
    label: 'Patent',
    slug: 'patent',
    sector: 'Research & Publications',
    dateLabel: 'Publication Date',
    evidenceLabel: 'Upload Patent Certificate',
    titleLabel: 'Title of the Patent',
    titlePlaceholder: 'e.g. Smart Irrigation System',
  },
  {
    type: ActivityType.BOOK_CHAPTER,
    label: 'Book Chapter',
    slug: 'book-chapter',
    sector: 'Research & Publications',
    dateLabel: 'Month & Year of Publication',
    evidenceLabel: 'Upload Published Book Chapter',
    titleLabel: 'Title of the Book Chapter',
    titlePlaceholder: 'Chapter Title',
  },
  {
    type: ActivityType.ACHIEVEMENTS,
    label: 'Achievements',
    slug: 'achievements',
    sector: 'Certifications & Achievements',
    dateLabel: 'Date of Achievement',
    evidenceLabel: 'Upload Achievement Evidence / Certificate',
    titleLabel: 'Title of Achievement',
    titlePlaceholder: 'e.g. Outstanding Faculty Award 2024',
  },
  {
    type: ActivityType.NPTEL,
    label: 'NPTEL',
    slug: 'nptel',
    sector: 'Certifications & Achievements',
    dateLabel: 'Year & Month Cleared',
    evidenceLabel: 'Upload NPTEL Certificate - Two certificates (Marks, Score)',
    titleLabel: 'Name of the Course in NPTEL',
    titlePlaceholder: 'e.g. Cloud Computing',
  },
  {
    type: ActivityType.FDP_CONDUCTED,
    label: 'FDP Conducted',
    slug: 'fdp-conducted',
    sector: 'FDP, Workshops & Seminars',
    dateLabel: 'Event Duration Dates',
    evidenceLabel: 'Upload FDP Brouchure / Completion Report',
    titleLabel: 'Title of the FDP',
    titlePlaceholder: 'e.g. Deep Learning Applications',
  },
  {
    type: ActivityType.WORKSHOP_CONDUCTED,
    label: 'Workshop Conducted',
    slug: 'workshop-conducted',
    sector: 'FDP, Workshops & Seminars',
    dateLabel: 'Activity Date',
    evidenceLabel: 'Upload Event Brouchure / Photos / Report',
    titleLabel: 'Title of the Workshop',
    titlePlaceholder: 'Practical Cyber Security',
  },
  {
    type: ActivityType.SEMINAR_CONDUCTED,
    label: 'Seminar Conducted',
    slug: 'seminar-conducted',
    sector: 'FDP, Workshops & Seminars',
    dateLabel: 'Activity Date',
    evidenceLabel: 'Upload Event Brouchure / Photos / Report',
    titleLabel: 'Topic of the Seminar',
    titlePlaceholder: 'Future of AI',
  },
];

export const MOCK_USERS: User[] = [];
export const INITIAL_CERTIFICATES: Certificate[] = [];
