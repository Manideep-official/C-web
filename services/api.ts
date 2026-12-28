import { User, Certificate } from '../types';
import { Capacitor } from '@capacitor/core';

export const IS_ADMIN_PORTAL =
  !Capacitor.isNativePlatform() && import.meta.env.VITE_APP_MODE === 'admin';

export const IS_WEB_APP =
  !Capacitor.isNativePlatform() && import.meta.env.VITE_APP_MODE === 'web';

export const ALLOW_ADMIN_UI =
  !Capacitor.isNativePlatform() && (IS_ADMIN_PORTAL || import.meta.env.DEV);

const CONFIGURED_BACKEND_URL = IS_ADMIN_PORTAL
  ? import.meta.env.VITE_ADMIN_BACKEND_URL || ''
  : IS_WEB_APP
    ? import.meta.env.VITE_WEB_BACKEND_URL || ''
    : import.meta.env.VITE_BACKEND_URL || '';

const isLocalBrowser =
  typeof window !== 'undefined' &&
  window.location.hostname === 'localhost' &&
  !Capacitor.isNativePlatform();

const DEFAULT_URL =
  IS_ADMIN_PORTAL || IS_WEB_APP || isLocalBrowser ? '' : CONFIGURED_BACKEND_URL;

const TOKEN_STORAGE_KEY = 'CWEB_AUTH_TOKEN';
const API_URL_STORAGE_KEY = 'CWEB_API_URL';

let API_URL =
  typeof window !== 'undefined'
    ? IS_ADMIN_PORTAL || IS_WEB_APP
      ? CONFIGURED_BACKEND_URL
      : localStorage.getItem(API_URL_STORAGE_KEY) || DEFAULT_URL
    : DEFAULT_URL;

if (
  typeof window !== 'undefined' &&
  (API_URL.includes('ngrok-free.dev') ||
    (Capacitor.isNativePlatform() &&
      CONFIGURED_BACKEND_URL &&
      (!API_URL || API_URL.includes('localhost') || API_URL.includes('127.0.0.1'))))
) {
  localStorage.removeItem('CERTIVAULT_API_URL');
  localStorage.removeItem(API_URL_STORAGE_KEY);
  API_URL = DEFAULT_URL;
}

if (typeof window !== 'undefined' && Capacitor.isNativePlatform() && !API_URL) {
  console.error('VITE_BACKEND_URL is not configured for native mobile build.');
}

export const getApiUrl = () => API_URL;

export async function openAttachmentSafely(rawUrl: string): Promise<void> {
  if (!rawUrl) return;
  const isBackendMedia =
    !rawUrl.includes('backblazeb2.com') &&
    (rawUrl.startsWith('/b2/') ||
      rawUrl.startsWith('/uploads/') ||
      (API_URL && rawUrl.startsWith(`${API_URL}/b2/`)) ||
      (API_URL && rawUrl.startsWith(`${API_URL}/uploads/`)));

  if (!isBackendMedia) {
    if (/^https?:\/\//i.test(rawUrl)) {
      window.open(rawUrl, '_blank', 'noopener,noreferrer');
    }
    return;
  }

  const target = rawUrl.startsWith('/') ? `${API_URL}${rawUrl}` : rawUrl;
  const res = await fetch(target, { headers: authHeaders(false) });
  if (!res.ok) {
    throw new Error(`Unable to open file (${res.status})`);
  }
  const blob = await res.blob();
  const blobUrl = URL.createObjectURL(blob);
  window.open(blobUrl, '_blank', 'noopener,noreferrer');
  setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
}

export const setApiUrl = (url: string) => {
  const cleanUrl = url.replace(/\/$/, '');
  API_URL = cleanUrl;
  if (typeof window !== 'undefined') {
    localStorage.setItem(API_URL_STORAGE_KEY, cleanUrl);
    window.location.reload();
  }
};

export const getAuthToken = (): string | null => {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem(TOKEN_STORAGE_KEY);
};

export const setAuthToken = (token: string) => {
  if (typeof window !== 'undefined') {
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
  }
};

export const clearAuthToken = () => {
  if (typeof window !== 'undefined') {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
  }
};

function authHeaders(includeJson = true): Record<string, string> {
  const headers: Record<string, string> = {};
  if (includeJson) headers['Content-Type'] = 'application/json';
  const token = getAuthToken();
  if (token) headers['Authorization'] = `Bearer ${token}`;
  return headers;
}

async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs = 15000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchWithRetry(
  url: string,
  options: RequestInit = {},
  retries = 2,
  timeoutMs = 15000
): Promise<Response> {
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fetchWithTimeout(url, options, timeoutMs);
    } catch (e) {
      if (attempt === retries) throw e;
      await new Promise((r) => setTimeout(r, 500 * Math.pow(2, attempt)));
    }
  }
  throw new Error('All retries exhausted');
}

function normalizeCertificateUrls(cert: Certificate): Certificate {
  if (!cert?.attachments) return cert;
  return {
    ...cert,
    attachments: cert.attachments
      .map((att) => {
        if (att.url && (att.url.startsWith('/uploads/') || att.url.startsWith('/b2/'))) {
          return { ...att, url: `${API_URL}${att.url}` };
        }
        return att;
      })
      .filter(
        (att) =>
          att.url &&
          att.url.length > 0 &&
          !att.url.startsWith('idb://') &&
          !att.url.startsWith('blob:')
      ),
  };
}

async function parseErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const data = await res.json();
    if (data?.error) return data.error;
  } catch (_) {}
  return fallback;
}

function uploadViaPresignedPut(
  uploadUrl: string,
  file: File,
  contentType: string,
  onProgress: (percent: number) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadUrl);
    xhr.setRequestHeader('Content-Type', contentType);
    xhr.timeout = 5 * 60 * 1000;

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        onProgress((event.loaded / event.total) * 100);
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error(`Backblaze B2 upload failed with status ${xhr.status}`));
    };
    xhr.onerror = () => reject(new Error('Network error during Backblaze B2 upload'));
    xhr.ontimeout = () => reject(new Error('Backblaze B2 upload timed out'));
    xhr.send(file);
  });
}

function uploadViaBackendProxy(
  file: File,
  category: string,
  onProgress: (percent: number) => void
): Promise<{ url: string; id: string; key?: string }> {
  return new Promise((resolve, reject) => {
    const formData = new FormData();
    formData.append('category', category || 'general');
    formData.append('file', file);

    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${API_URL}/upload`);
    const token = getAuthToken();
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.timeout = 5 * 60 * 1000;

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        onProgress((event.loaded / event.total) * 100);
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          const response = JSON.parse(xhr.response);
          const resolvedUrl = response.url.startsWith('/')
            ? `${API_URL}${response.url}`
            : response.url;
          resolve({ url: resolvedUrl, id: response.id, key: response.key });
        } catch (_) {
          reject(new Error('Upload response parse error'));
        }
      } else {
        let message = `Upload failed (${xhr.status})`;
        try {
          const parsed = JSON.parse(xhr.response);
          if (parsed?.error) message = parsed.error;
        } catch (_) {}
        reject(new Error(message));
      }
    };
    xhr.onerror = () => reject(new Error('Network Error during upload'));
    xhr.ontimeout = () => reject(new Error('Upload timed out'));
    xhr.send(formData);
  });
}

export interface VerifyRegistryResponse {
  stepToken: string;
  accountType: 'STUDENT' | 'FACULTY';
  accountKey: string;
  hasPassword: boolean;
  hasGoogleLinked: boolean;
  maskedEmail: string;
  suggestedName: string;
  department: string;
  designation?: string;
}

export interface PasswordResetRequestResponse {
  challengeId: string;
  maskedEmail: string;
  expiresInSeconds: number;
  devOtp?: string;
}

export const api = {
  async verifyRegistry(payload: {
    mode: 'STUDENT' | 'FACULTY';
    rollNumber?: string;
    aaparId?: string;
    facultyId?: string;
    name?: string;
  }): Promise<VerifyRegistryResponse> {
    const res = await fetchWithTimeout(`${API_URL}/auth/verify-registry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      throw new Error(await parseErrorMessage(res, 'Registry verification failed.'));
    }
    return res.json();
  },

  async loginWithPassword(payload: {
    stepToken: string;
    password: string;
    firebaseIdToken?: string;
  }): Promise<{ user: User; token: string }> {
    const res = await fetchWithTimeout(`${API_URL}/auth/login-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      throw new Error(await parseErrorMessage(res, 'Incorrect password.'));
    }
    const data = await res.json();
    if (data?.token) setAuthToken(data.token);
    return data;
  },

  async setupAccount(payload: {
    stepToken: string;
    password: string;
    firebaseIdToken: string;
    profile?: Partial<User>;
  }): Promise<{ user: User; token: string }> {
    const res = await fetchWithTimeout(`${API_URL}/auth/setup-account`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      throw new Error(await parseErrorMessage(res, 'Account setup failed.'));
    }
    const data = await res.json();
    if (data?.token) setAuthToken(data.token);
    return data;
  },

  async loginWithGoogle(idToken: string): Promise<{
    ok: boolean;
    user?: User;
    token?: string;
    needsSetup?: boolean;
    googleEmail?: string;
    googleName?: string;
    error?: string;
  }> {
    const res = await fetchWithTimeout(`${API_URL}/auth/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data?.token) {
      setAuthToken(data.token);
      return { ok: true, user: data.user, token: data.token };
    }
    return {
      ok: false,
      needsSetup: Boolean(data?.needsSetup),
      googleEmail: data?.googleEmail,
      googleName: data?.googleName,
      error: data?.error || 'Google Sign-In failed.',
    };
  },

  async requestPasswordResetOtp(payload: {
    role: 'STUDENT' | 'FACULTY' | 'ADMIN';
    identifier: string;
  }): Promise<PasswordResetRequestResponse> {
    const res = await fetchWithTimeout(`${API_URL}/auth/password-reset/request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      throw new Error(await parseErrorMessage(res, 'Failed to send reset OTP.'));
    }
    return res.json();
  },

  async verifyPasswordResetOtp(payload: {
    challengeId: string;
    otp: string;
    newPassword: string;
  }): Promise<{ reset: boolean; message: string }> {
    const res = await fetchWithTimeout(`${API_URL}/auth/password-reset/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      throw new Error(await parseErrorMessage(res, 'Failed to reset password.'));
    }
    return res.json();
  },

  async loginAdmin(email: string, password: string): Promise<{ user: User; token: string }> {
    const res = await fetchWithTimeout(`${API_URL}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'ADMIN', email, password }),
    });
    if (!res.ok) {
      throw new Error(await parseErrorMessage(res, 'Admin authentication failed.'));
    }
    const payload = await res.json();
    if (payload?.token) setAuthToken(payload.token);
    return payload;
  },

  async fetchBootstrap(): Promise<{ users: User[]; certificates: Certificate[] } | null> {
    if (!getAuthToken()) return null;
    try {
      const res = await fetchWithRetry(
        `${API_URL}/bootstrap`,
        { method: 'GET', headers: authHeaders(false) },
        2,
        20000
      );
      if (res.status === 401) {
        clearAuthToken();
        return null;
      }
      if (!res.ok) throw new Error('Bootstrap failed');
      const data = await res.json();
      if (Array.isArray(data?.certificates)) {
        data.certificates = data.certificates.map(normalizeCertificateUrls);
      }
      return data;
    } catch (_) {
      return null;
    }
  },

  async searchStudentByRoll(
    rollNumber: string
  ): Promise<{ user: User; certificates: Certificate[] }> {
    const res = await fetchWithTimeout(
      `${API_URL}/students/search/${encodeURIComponent(rollNumber.trim().toUpperCase())}`,
      { method: 'GET', headers: authHeaders(false) }
    );
    if (!res.ok) {
      const contentType = res.headers.get('content-type') || '';
      if (res.status === 404 && !contentType.includes('application/json')) {
        const routeErr: any = new Error('Scoped search endpoint unavailable on server.');
        routeErr.isRouteMissing = true;
        throw routeErr;
      }
      throw new Error(await parseErrorMessage(res, 'Student not found with this Roll Number'));
    }
    const data = await res.json();
    return {
      user: data.user,
      certificates: Array.isArray(data.certificates)
        ? data.certificates.map(normalizeCertificateUrls)
        : [],
    };
  },

  async updateMyProfile(profile: Partial<User>): Promise<User> {
    const res = await fetchWithTimeout(`${API_URL}/users/me`, {
      method: 'PATCH',
      headers: authHeaders(true),
      body: JSON.stringify(profile),
    });
    if (!res.ok) throw new Error(await parseErrorMessage(res, 'Failed to update profile'));
    const data = await res.json();
    return data.user;
  },

  async adminUpdateUser(userId: string, profile: Partial<User>): Promise<User> {
    const res = await fetchWithTimeout(`${API_URL}/users/${encodeURIComponent(userId)}`, {
      method: 'PATCH',
      headers: authHeaders(true),
      body: JSON.stringify(profile),
    });
    if (!res.ok) throw new Error(await parseErrorMessage(res, 'Failed to update user'));
    const data = await res.json();
    return data.user;
  },

  async createCertificate(cert: Certificate): Promise<Certificate> {
    const res = await fetchWithTimeout(`${API_URL}/certificates`, {
      method: 'POST',
      headers: authHeaders(true),
      body: JSON.stringify(cert),
    });
    if (!res.ok) throw new Error(await parseErrorMessage(res, 'Failed to create record'));
    const data = await res.json();
    return normalizeCertificateUrls(data.certificate);
  },

  async updateCertificate(certId: string, cert: Partial<Certificate>): Promise<Certificate> {
    const res = await fetchWithTimeout(`${API_URL}/certificates/${encodeURIComponent(certId)}`, {
      method: 'PATCH',
      headers: authHeaders(true),
      body: JSON.stringify(cert),
    });
    if (!res.ok) throw new Error(await parseErrorMessage(res, 'Failed to update record'));
    const data = await res.json();
    return normalizeCertificateUrls(data.certificate);
  },

  async verifyCertificate(certId: string, verified: boolean): Promise<Certificate> {
    const res = await fetchWithTimeout(`${API_URL}/certificates/${encodeURIComponent(certId)}/verify`, {
      method: 'PATCH',
      headers: authHeaders(true),
      body: JSON.stringify({ verified }),
    });
    if (!res.ok) throw new Error(await parseErrorMessage(res, 'Failed to verify record'));
    const data = await res.json();
    return normalizeCertificateUrls(data.certificate);
  },

  async deleteCertificate(certId: string): Promise<void> {
    const res = await fetchWithTimeout(`${API_URL}/certificates/${encodeURIComponent(certId)}`, {
      method: 'DELETE',
      headers: authHeaders(false),
    });
    if (!res.ok) throw new Error(await parseErrorMessage(res, 'Failed to delete record'));
  },

  async bulkImport(
    users: User[],
    certificates: Certificate[]
  ): Promise<{ users: User[]; certificates: Certificate[] }> {
    const res = await fetchWithTimeout(
      `${API_URL}/admin/bulk-import`,
      {
        method: 'POST',
        headers: authHeaders(true),
        body: JSON.stringify({ users, certificates }),
      },
      30000
    );
    if (!res.ok) throw new Error(await parseErrorMessage(res, 'Bulk import failed'));
    const data = await res.json();
    return {
      users: data.users || [],
      certificates: (data.certificates || []).map(normalizeCertificateUrls),
    };
  },

  async downloadBulkZip(params: {
    role?: 'ALL' | 'STUDENT' | 'FACULTY';
    sector?: string;
    category?: string;
    year?: string;
    branch?: string;
    search?: string;
    verified?: 'all' | 'true' | 'false';
    userId?: string;
    fromDate?: string;
    toDate?: string;
  }): Promise<Blob> {
    const query = new URLSearchParams();
    if (params.role && params.role !== 'ALL') query.set('role', params.role);
    if (params.sector && params.sector !== 'ALL') query.set('sector', params.sector);
    if (params.category && params.category !== 'ALL') query.set('category', params.category);
    if (params.year && params.year !== 'ALL') query.set('year', params.year);
    if (params.branch && params.branch !== 'ALL') query.set('branch', params.branch);
    if (params.search && params.search.trim()) query.set('search', params.search.trim());
    if (params.verified && params.verified !== 'all') query.set('verified', params.verified);
    if (params.userId) query.set('userId', params.userId);
    if (params.fromDate) query.set('fromDate', params.fromDate);
    if (params.toDate) query.set('toDate', params.toDate);

    const res = await fetchWithTimeout(
      `${API_URL}/admin/bulk-download?${query.toString()}`,
      {
        method: 'GET',
        headers: authHeaders(false),
      },
      120000
    );
    if (!res.ok) {
      throw new Error(await parseErrorMessage(res, 'No files found for bulk download.'));
    }
    return res.blob();
  },

  async uploadFile(
    file: File,
    onProgress: (percent: number) => void,
    category = 'general'
  ): Promise<{ url: string; id: string; key?: string }> {
    const contentType = file.type || 'image/jpeg';
    const presignRes = await fetchWithTimeout(`${API_URL}/uploads/presign`, {
      method: 'POST',
      headers: authHeaders(true),
      body: JSON.stringify({
        contentType,
        size: file.size,
        fileName: file.name,
        category,
      }),
    });

    if (!presignRes.ok) {
      throw new Error(await parseErrorMessage(presignRes, 'Failed to prepare upload'));
    }

    const presignData = await presignRes.json();
    if (
      (presignData.mode === 'b2-presigned' || presignData.mode === 'r2-presigned') &&
      presignData.uploadUrl
    ) {
      try {
        await uploadViaPresignedPut(presignData.uploadUrl, file, contentType, onProgress);
        const resolvedUrl =
          presignData.publicUrl && presignData.publicUrl.startsWith('/')
            ? `${API_URL}${presignData.publicUrl}`
            : presignData.publicUrl;
        return {
          url: resolvedUrl,
          id: presignData.id,
          key: presignData.key,
        };
      } catch (presignErr) {
        console.warn('Direct B2 presigned upload failed, falling back to backend proxy:', presignErr);
      }
    }

    return uploadViaBackendProxy(file, category, onProgress);
  },
};
