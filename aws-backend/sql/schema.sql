-- C-web MySQL 8 InnoDB Schema

CREATE TABLE IF NOT EXISTS valid_accounts (
    id INT AUTO_INCREMENT PRIMARY KEY,
    account_type ENUM('STUDENT', 'ADMIN') NOT NULL,
    roll_number VARCHAR(64) NULL UNIQUE,
    email VARCHAR(255) NULL UNIQUE,
    secret_hash TEXT NOT NULL,
    name VARCHAR(255) NOT NULL DEFAULT '',
    department VARCHAR(128) NOT NULL DEFAULT '',
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS users (
    id VARCHAR(128) PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    email VARCHAR(255) NOT NULL,
    roll_number VARCHAR(64) NOT NULL,
    role ENUM('STUDENT', 'FACULTY') NOT NULL,
    mobile VARCHAR(32) NOT NULL DEFAULT '',
    department VARCHAR(128) NOT NULL DEFAULT '',
    year VARCHAR(32) NOT NULL DEFAULT 'N/A',
    branch VARCHAR(128) NOT NULL DEFAULT '',
    bio TEXT NULL,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    INDEX idx_users_roll_number (roll_number),
    INDEX idx_users_role (role),
    INDEX idx_users_year (year)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS certificates (
    id VARCHAR(128) PRIMARY KEY,
    student_id VARCHAR(128) NOT NULL,
    title VARCHAR(500) NOT NULL,
    organizer VARCHAR(255) NOT NULL DEFAULT '',
    category VARCHAR(255) NOT NULL,
    type VARCHAR(255) NOT NULL,
    achievement_level VARCHAR(255) NOT NULL DEFAULT '',
    reference_link TEXT NULL,
    academic_year VARCHAR(32) NOT NULL DEFAULT '',
    from_date VARCHAR(32) NOT NULL,
    to_date VARCHAR(32) NOT NULL,
    description TEXT NULL,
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
    INDEX idx_certificates_active_upload (is_deleted, upload_date),
    INDEX idx_certificates_verified (is_deleted, verified)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS attachments (
    id VARCHAR(128) PRIMARY KEY,
    certificate_id VARCHAR(128) NOT NULL,
    url TEXT NOT NULL,
    object_key VARCHAR(512) NULL,
    type ENUM('image', 'video') NOT NULL,
    sort_order INT NOT NULL DEFAULT 0,
    created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    CONSTRAINT fk_attachments_certificate
        FOREIGN KEY (certificate_id) REFERENCES certificates(id)
        ON DELETE CASCADE ON UPDATE CASCADE,
    INDEX idx_attachments_cert_id (certificate_id, sort_order)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
