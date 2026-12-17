-- C-web MySQL 8 InnoDB Schema (3-Role: Student, Faculty, Admin + Gmail OTP + B2 Tree)

CREATE TABLE IF NOT EXISTS valid_accounts (
    id INT AUTO_INCREMENT PRIMARY KEY,
    account_type ENUM('STUDENT', 'FACULTY', 'ADMIN') NOT NULL,
    roll_number VARCHAR(64) NULL UNIQUE,
    faculty_id VARCHAR(64) NULL UNIQUE,
    email VARCHAR(255) NULL UNIQUE,
    secret_hash TEXT NOT NULL,
    name VARCHAR(255) NOT NULL DEFAULT '',
    department VARCHAR(128) NOT NULL DEFAULT '',
    designation VARCHAR(128) NOT NULL DEFAULT '',
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS users (
    id VARCHAR(128) PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    email VARCHAR(255) NOT NULL,
    email_verified BOOLEAN NOT NULL DEFAULT FALSE,
    firebase_uid VARCHAR(128) NULL UNIQUE,
    password_hash TEXT NULL,
    token_version INT NOT NULL DEFAULT 0,
    roll_number VARCHAR(64) NOT NULL,
    faculty_id VARCHAR(64) NULL,
    role ENUM('STUDENT', 'FACULTY', 'ADMIN') NOT NULL,
    mobile VARCHAR(32) NOT NULL DEFAULT '',
    department VARCHAR(128) NOT NULL DEFAULT '',
    designation VARCHAR(128) NOT NULL DEFAULT '',
    year VARCHAR(32) NOT NULL DEFAULT 'N/A',
    branch VARCHAR(128) NOT NULL DEFAULT '',
    bio TEXT NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    INDEX idx_users_roll_number (roll_number),
    INDEX idx_users_faculty_id (faculty_id),
    INDEX idx_users_firebase_uid (firebase_uid),
    INDEX idx_users_role (role),
    INDEX idx_users_year (year)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS otp_challenges (
    id INT AUTO_INCREMENT PRIMARY KEY,
    challenge_id VARCHAR(64) NOT NULL UNIQUE,
    account_type ENUM('STUDENT', 'FACULTY', 'ADMIN') NOT NULL,
    account_key VARCHAR(128) NOT NULL,
    email VARCHAR(255) NOT NULL,
    otp_hash TEXT NOT NULL,
    profile_json JSON NULL,
    attempts INT NOT NULL DEFAULT 0,
    max_attempts INT NOT NULL DEFAULT 5,
    expires_at DATETIME(3) NOT NULL,
    consumed_at DATETIME(3) NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX idx_otp_email_created (email, created_at),
    INDEX idx_otp_expires (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS certificates (
    id VARCHAR(128) PRIMARY KEY,
    student_id VARCHAR(128) NOT NULL,
    owner_role ENUM('STUDENT', 'FACULTY') NOT NULL DEFAULT 'STUDENT',
    title VARCHAR(500) NOT NULL,
    organizer VARCHAR(255) NOT NULL DEFAULT '',
    category VARCHAR(255) NOT NULL,
    category_slug VARCHAR(128) NOT NULL DEFAULT 'general',
    type VARCHAR(255) NOT NULL,
    achievement_level VARCHAR(255) NOT NULL DEFAULT '',
    reference_link TEXT NULL,
    academic_year VARCHAR(32) NOT NULL DEFAULT '',
    from_date VARCHAR(32) NOT NULL,
    to_date VARCHAR(32) NOT NULL,
    description TEXT NULL,
    extra_fields JSON NULL,
    upload_date DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    verified BOOLEAN NOT NULL DEFAULT FALSE,
    is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
    verified_by VARCHAR(128) NULL,
    verified_at DATETIME(3) NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    CONSTRAINT fk_certificates_student
        FOREIGN KEY (student_id) REFERENCES users(id)
        ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_certificates_verifier
        FOREIGN KEY (verified_by) REFERENCES users(id)
        ON DELETE SET NULL ON UPDATE CASCADE,
    INDEX idx_certificates_student_id (student_id),
    INDEX idx_certificates_owner_category (owner_role, category_slug),
    INDEX idx_certificates_active_upload (is_deleted, upload_date),
    INDEX idx_certificates_verified (is_deleted, verified)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS attachments (
    id VARCHAR(128) PRIMARY KEY,
    certificate_id VARCHAR(128) NOT NULL,
    owner_role ENUM('STUDENT', 'FACULTY') NOT NULL DEFAULT 'STUDENT',
    category_slug VARCHAR(128) NOT NULL DEFAULT 'general',
    url TEXT NOT NULL,
    object_key VARCHAR(512) NULL,
    file_name VARCHAR(255) NOT NULL DEFAULT '',
    mime_type VARCHAR(128) NOT NULL DEFAULT '',
    type ENUM('image', 'video', 'document') NOT NULL,
    sort_order INT NOT NULL DEFAULT 0,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    CONSTRAINT fk_attachments_certificate
        FOREIGN KEY (certificate_id) REFERENCES certificates(id)
        ON DELETE CASCADE ON UPDATE CASCADE,
    INDEX idx_attachments_cert_id (certificate_id, sort_order),
    INDEX idx_attachments_category (owner_role, category_slug),
    INDEX idx_attachments_object_key (object_key(255))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
