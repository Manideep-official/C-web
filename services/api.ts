import { User, Certificate } from '../types';
import { Capacitor } from '@capacitor/core';

// ============================================================
//  Smart API URL:
//  - APK (Capacitor native) & Web browser → ngrok tunnel
// ============================================================
const CONFIGURED_BACKEND_URL = import.meta.env.VITE_BACKEND_URL || '';

// If running in local browser development, use the Vite proxy (empty string) to bypass Ngrok CORS issues.
const isLocalBrowser = typeof window !== 'undefined' && window.location.hostname === 'localhost' && !Capacitor.isNativePlatform();
const DEFAULT_URL = isLocalBrowser ? '' : CONFIGURED_BACKEND_URL;

let API_URL = typeof window !== 'undefined' 
    ? (localStorage.getItem('CERTIVAULT_API_URL') || DEFAULT_URL) 
    : DEFAULT_URL;

// Auto-fix local environments that cached the ngrok URL
if (isLocalBrowser && API_URL.includes('ngrok-free.dev')) {
    localStorage.removeItem('CERTIVAULT_API_URL');
    API_URL = '';
}

export const setApiUrl = (url: string) => {
    const cleanUrl = url.replace(/\/$/, "");
    API_URL = cleanUrl;
    localStorage.setItem('CERTIVAULT_API_URL', cleanUrl);
    window.location.reload(); 
};

export const getApiUrl = () => API_URL;

// ============================================================
//  Fetch with Timeout — prevents requests from hanging forever
// ============================================================
async function fetchWithTimeout(
    url: string, 
    options: RequestInit = {}, 
    timeoutMs = 15000
): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const res = await fetch(url, { ...options, signal: controller.signal });
        return res;
    } finally {
        clearTimeout(timer);
    }
}

// ============================================================
//  Retry with Exponential Backoff — for unreliable connections
// ============================================================
async function fetchWithRetry(
    url: string, 
    options: RequestInit = {}, 
    retries = 2,
    timeoutMs = 15000
): Promise<Response> {
    for (let attempt = 0; attempt <= retries; attempt++) {
        try {
            return await fetchWithTimeout(url, options, timeoutMs);
        } catch (e: any) {
            if (attempt === retries) throw e;
            // Exponential backoff: 500ms, 1500ms
            const delay = 500 * Math.pow(2, attempt);
            await new Promise(r => setTimeout(r, delay));
        }
    }
    throw new Error('All retries exhausted');
}

// Standard headers for all requests (including ngrok bypass)
const HEADERS = {
    'Content-Type': 'application/json',
    'ngrok-skip-browser-warning': 'true'
};

export const api = {
  // --- AUTHENTICATION ---
  
  async loginSecure(mode: 'ADMIN'|'LOGIN'|'REGISTER', data: {rollNumber?: string, password?: string, email?: string}) {
      const res = await fetchWithTimeout(`${API_URL}/auth/login`, {
          method: 'POST',
          headers: HEADERS,
          body: JSON.stringify({ mode, ...data })
      });
      if (!res.ok) {
          let msg = "Backend authentication failed.";
          try {
              const err = await res.json();
              if (err.error) msg = err.error;
          } catch (e) {}
          throw new Error(msg);
      }
      return res.json();
  },

  async requestOtp(email: string, rollNumber: string) {
    const res = await fetchWithTimeout(`${API_URL}/auth/otp`, {
      method: 'POST',
      headers: HEADERS,
      body: JSON.stringify({ email, rollNumber })
    });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  },

  async verifyOtp(email: string, otp: string) {
    const res = await fetchWithTimeout(`${API_URL}/auth/verify`, {
      method: 'POST',
      headers: HEADERS,
      body: JSON.stringify({ email, otp })
    });
    if (!res.ok) throw new Error(await res.text());
    return res.json(); // Returns { user, token }
  },

  async syncData(localUsers: User[], localCerts: Certificate[], requesterRole?: string) {
    try {
      const res = await fetchWithRetry(`${API_URL}/sync`, {
        method: 'POST',
        headers: HEADERS,
        body: JSON.stringify({ users: localUsers, certificates: localCerts, requesterRole })
      }, 2, 20000); // 2 retries, 20 second timeout for large payloads
      if (!res.ok) throw new Error("Sync failed");
      const data = await res.json();
      
      // --- CLIENT-SIDE URL NORMALIZATION (safety net) ---
      // Ensures all attachment URLs are absolute and displayable on this device
      if (data && data.certificates) {
        data.certificates.forEach((cert: any) => {
          if (!cert.attachments) return;
          // Convert any remaining relative /uploads/ paths to absolute
          cert.attachments = cert.attachments.map((att: any) => {
            if (att.url && att.url.startsWith('/uploads/')) {
              return { ...att, url: `${API_URL}${att.url}` };
            }
            return att;
          });
          // Remove any broken/empty/local-only URLs that can't display on this device
          cert.attachments = cert.attachments.filter((att: any) => 
            att.url && 
            att.url.length > 0 && 
            !att.url.startsWith('idb://') && 
            !att.url.startsWith('blob:')
          );
        });
      }
      
      return data;
    } catch (e) {
      console.warn("Server unreachable, working offline.");
      return null;
    }
  },

  async adminRestore() {
      try {
        const res = await fetchWithTimeout(`${API_URL}/admin/restore`, { 
            method: 'POST',
            headers: { 'ngrok-skip-browser-warning': 'true' }
        });
        if (!res.ok) throw new Error('Restore failed');
        return res.json();
      } catch (e) {
        console.error(e);
        return null;
      }
  },

  // --- FILE UPLOAD (with XHR timeout) ---

  async uploadFile(file: File, onProgress: (percent: number) => void): Promise<{ url: string, id: string }> {
    return new Promise((resolve, reject) => {
      const formData = new FormData();
      formData.append('file', file);

      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${API_URL}/upload`);
      xhr.setRequestHeader('ngrok-skip-browser-warning', 'true');
      
      // 5 minute timeout for large files through ngrok
      xhr.timeout = 5 * 60 * 1000;

      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) {
          const percentComplete = (event.loaded / event.total) * 100;
          onProgress(percentComplete);
        }
      };

      xhr.onload = () => {
        if (xhr.status === 200) {
          try {
            const response = JSON.parse(xhr.response);
            // Convert relative server path to absolute URL
            const fullUrl = `${API_URL}${response.url}`; 
            resolve({ url: fullUrl, id: response.id });
          } catch (e) {
            console.warn("Upload response parse error");
            reject(new Error("Upload response parse error"));
          }
        } else {
           console.warn("Upload failed with status: " + xhr.status);
           reject(new Error("Upload failed"));
        }
      };

      xhr.onerror = () => {
          console.warn("Network Error during upload");
          reject(new Error("Network Error"));
      };
      
      xhr.ontimeout = () => {
          console.warn("Upload timed out");
          reject(new Error("Upload timed out"));
      };
      
      xhr.send(formData);
    });
  }
};
