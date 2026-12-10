import { api } from './api';

/**
 * Uploads go through the authenticated backend presigned Backblaze B2 endpoint
 * (`POST /uploads/presign` -> direct `PUT` to Backblaze B2) so storage keys
 * never ship inside the web bundle or Android APK.
 */
export const uploadFileToStorage = async (
  file: File,
  onProgress: (progress: number) => void
): Promise<{ url: string; id: string; key?: string }> => {
  return api.uploadFile(file, onProgress);
};

export const uploadFileToR2 = uploadFileToStorage;
