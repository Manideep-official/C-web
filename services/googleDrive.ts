
// This file is deprecated.
// Storage is now handled by the Docker backend via Cloudflare Tunnel.

export const initGoogleDrive = async () => {
    console.warn("Google Drive storage has been removed.");
};

export const isDriveConnected = () => false;

export const authorizeDrive = async () => {
    throw new Error("Google Drive storage has been removed from this application.");
};

export const uploadFileToDrive = async (file: File, onProgress: (p: number) => void) => {
    throw new Error("Google Drive storage has been removed. Please use the Docker backend.");
};

export const getDriveError = () => "Google Drive Removed";
