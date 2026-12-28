
import { User, Certificate, AppNotification, AuthState } from '../types';
import { MOCK_USERS, INITIAL_CERTIFICATES } from '../constants';
import { Capacitor } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';

const DB_NAME = 'CertiVault_DB';
const DB_VERSION = 2; // Bumped version to add new object store
const STORE_FILES = 'files';
const STORE_STATE = 'app_state'; // New store for large JSON data
const STORAGE_KEY = 'certivault_data_v3'; // Bumped from v2 to clear old cached mock data

// --- IndexedDB Helpers ---

const openDB = (): Promise<IDBDatabase> => {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;
      if (!db.objectStoreNames.contains(STORE_FILES)) {
        db.createObjectStore(STORE_FILES); // Key is attachment ID
      }
      if (!db.objectStoreNames.contains(STORE_STATE)) {
        db.createObjectStore(STORE_STATE); // For saving massive JSON state
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
};

export const saveFileLocal = async (file: Blob, id: string): Promise<string> => {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_FILES, 'readwrite');
    const store = tx.objectStore(STORE_FILES);
    store.put(file, id);
    tx.oncomplete = () => {
        const url = URL.createObjectURL(file);
        resolve(url);
    };
    tx.onerror = () => reject(tx.error);
  });
};

export const getFileLocal = async (id: string): Promise<string | null> => {
  const blob = await getBlobLocal(id);
  return blob ? URL.createObjectURL(blob) : null;
};

export const getBlobLocal = async (id: string): Promise<Blob | null> => {
  const db = await openDB();
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_FILES, 'readonly');
    const store = tx.objectStore(STORE_FILES);
    const request = store.get(id);
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => resolve(null);
  });
};


// --- LocalStorage + Hydration ---

export interface AppData {
  users: User[];
  certificates: Certificate[];
  notifications: AppNotification[];
  authState?: AuthState;
}

/**
 * Determines if a URL is a "remote" (server-hosted) URL that can be
 * displayed across sessions and devices.
 */
export const isRemoteUrl = (url: string): boolean => {
  return (
    url.startsWith('http://') ||
    url.startsWith('https://') ||
    url.startsWith('/b2/') ||
    url.startsWith('/uploads/')
  );
};

/**
 * Determines if a URL is a local-only reference (blob: or idb://)
 * that needs to be resolved or uploaded.
 */
export const isLocalUrl = (url: string): boolean => {
  return url.startsWith('blob:') || url.startsWith('idb://');
};

export const saveState = async (data: AppData) => {
  // Deep clone to modify URLs for storage
  const dataToStore = JSON.parse(JSON.stringify(data));
  
  // Process certificates to handle blob URLs
  dataToStore.certificates.forEach((cert: any) => {
    if (cert.attachments) {
        cert.attachments.forEach((att: any) => {
            // If it's a blob URL, we assume it's stored in IDB with the attachment ID
            if (att.url.startsWith('blob:')) {
                att.url = `idb://${att.id}`;
            }
        });
    }
  });

  // Save to IndexedDB instead of LocalStorage to bypass 5MB quota
  try {
      const db = await openDB();
      await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(STORE_STATE, 'readwrite');
          const store = tx.objectStore(STORE_STATE);
          const req = store.put(JSON.stringify(dataToStore), STORAGE_KEY);
          req.onsuccess = () => resolve();
          req.onerror = () => reject(req.error);
      });
  } catch (e) {
      console.error("Failed to save state to IndexedDB", e);
  }
};

export const loadState = async (): Promise<AppData> => {
  let json: string | null = null;
  
  try {
      const db = await openDB();
      json = await new Promise<string | null>((resolve) => {
          const tx = db.transaction(STORE_STATE, 'readonly');
          const store = tx.objectStore(STORE_STATE);
          const request = store.get(STORAGE_KEY);
          request.onsuccess = () => resolve(request.result || null);
          request.onerror = () => resolve(null);
      });
  } catch (e) {
      console.error("Failed to read state from IndexedDB", e);
  }
  
  // Default Initial State
  let data: AppData = {
    users: MOCK_USERS,
    certificates: INITIAL_CERTIFICATES,
    notifications: [],
    authState: { isAuthenticated: false, user: null }
  };

  if (json) {
    try {
        const parsed = JSON.parse(json);
        // Basic validation
        if (parsed.users && parsed.certificates) {
            data = parsed;
            // Ensure notifications exist for backward compatibility
            if (!data.notifications) data.notifications = [];
            if (!data.authState) data.authState = { isAuthenticated: false, user: null };
        }
    } catch (e) {
        console.error("Failed to parse local storage", e);
    }
  }

  // Hydrate blob URLs from IndexedDB
  const hydratedCertificates = await Promise.all(data.certificates.map(async (cert) => {
      if (!cert.attachments) return cert;
      
      const hydratedAttachments = await Promise.all(cert.attachments.map(async (att) => {
          if (att.url.startsWith('idb://')) {
              // Extract ID and fetch blob
              const url = await getFileLocal(att.id);
              return { ...att, url: url || '' }; 
          }
          return att;
      }));
      
      return { ...cert, attachments: hydratedAttachments };
  }));

  return {
    users: data.users,
    certificates: hydratedCertificates,
    notifications: data.notifications,
    authState: data.authState
  };
};

export const clearState = async () => {
    try {
        const db = await openDB();
        await new Promise<void>((resolve) => {
            const tx = db.transaction([STORE_STATE, STORE_FILES], 'readwrite');
            tx.objectStore(STORE_STATE).clear();
            tx.objectStore(STORE_FILES).clear();
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
        });
        if (Capacitor.isNativePlatform()) {
            await Preferences.remove({ key: STORAGE_KEY });
        }
    } catch (e) {
        console.error("Failed to clear state", e);
    }
};
