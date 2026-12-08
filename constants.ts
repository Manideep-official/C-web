
import { User, UserRole, Certificate } from './types';

// Valid emails for login verification
export const VALID_STUDENT_EMAILS = [
  'student1@college.edu',
  'student2@college.edu',
  'devendrabitra1@gmail.com',
];

export const VALID_FACULTY_EMAILS = [
  'faculty@college.edu',
  'admin@college.edu',
];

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

// Default Users — NO mock students. Only faculty/admin.
export const MOCK_USERS: User[] = [];

// No pre-loaded certificates — fresh start
export const INITIAL_CERTIFICATES: Certificate[] = [];

export const OTP_CODE = "1234"; // Fixed OTP for demo
export const DEFAULT_PASSKEY = "admin123"; // Fixed passkey
