import { io, Socket } from 'socket.io-client';
import { Capacitor } from '@capacitor/core';
import { getAuthToken } from './api';

const CONFIGURED_BACKEND_URL = import.meta.env.VITE_BACKEND_URL || '';

const isLocalBrowser =
  typeof window !== 'undefined' &&
  window.location.hostname === 'localhost' &&
  !Capacitor.isNativePlatform();
const DEFAULT_URL = isLocalBrowser ? '' : CONFIGURED_BACKEND_URL;

let WS_URL =
  typeof window !== 'undefined'
    ? localStorage.getItem('CWEB_API_URL') || DEFAULT_URL
    : DEFAULT_URL;

if (
  typeof window !== 'undefined' &&
  (WS_URL.includes('ngrok-free.dev') ||
    (Capacitor.isNativePlatform() &&
      CONFIGURED_BACKEND_URL &&
      (!WS_URL || WS_URL.includes('localhost') || WS_URL.includes('127.0.0.1'))))
) {
  WS_URL = DEFAULT_URL;
}

let socket: Socket | null = null;
let onSyncUpdateCallback: ((data: any) => void) | null = null;
let onDeltaUpdateCallback: ((data: any) => void) | null = null;
let onCertDeletedCallback: ((id: string) => void) | null = null;
let onConnectCallback: (() => void) | null = null;
let onDisconnectCallback: (() => void) | null = null;

function normalizeData(data: any) {
  if (data && data.certificates) {
    data.certificates.forEach((cert: any) => {
      if (!cert.attachments) return;
      cert.attachments = cert.attachments
        .map((att: any) => {
          if (att.url && (att.url.startsWith('/uploads/') || att.url.startsWith('/b2/'))) {
            return { ...att, url: `${WS_URL}${att.url}` };
          }
          return att;
        })
        .filter(
          (att: any) =>
            att.url &&
            att.url.length > 0 &&
            !att.url.startsWith('idb://') &&
            !att.url.startsWith('blob:')
        );
    });
  }
  return data;
}

export function connectWebSocket() {
  const token = getAuthToken();
  if (!token) return;
  if (socket?.connected) return;

  if (socket) {
    socket.disconnect();
    socket = null;
  }

  socket = io(WS_URL, {
    auth: { token },
    transports: ['polling', 'websocket'],
    upgrade: true,
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 30000,
    randomizationFactor: 0.3,
    timeout: 20000,
  });

  socket.on('connect', () => {
    if (onConnectCallback) onConnectCallback();
  });

  socket.on('sync_state', (data: any) => {
    if (onSyncUpdateCallback && data) onSyncUpdateCallback(normalizeData(data));
  });

  socket.on('sync_update', (data: any) => {
    if (onSyncUpdateCallback && data) onSyncUpdateCallback(normalizeData(data));
  });

  socket.on('db_delta', (data: any) => {
    if (onDeltaUpdateCallback && data) onDeltaUpdateCallback(normalizeData(data));
  });

  socket.on('cert_deleted', (payload: { id?: string }) => {
    if (onCertDeletedCallback && payload?.id) {
      onCertDeletedCallback(payload.id);
    }
  });

  socket.on('disconnect', () => {
    if (onDisconnectCallback) onDisconnectCallback();
  });

  socket.on('connect_error', (err) => {
    console.warn('⚠️ [WS] Connection error:', err.message);
  });
}

export function onSyncUpdate(callback: (data: any) => void) {
  onSyncUpdateCallback = callback;
}

export function onDeltaUpdate(callback: (data: any) => void) {
  onDeltaUpdateCallback = callback;
}

export function onCertDeleted(callback: (id: string) => void) {
  onCertDeletedCallback = callback;
}

export function onWSConnect(callback: () => void) {
  onConnectCallback = callback;
}

export function onWSDisconnect(callback: () => void) {
  onDisconnectCallback = callback;
}

export function isWSConnected(): boolean {
  return socket?.connected ?? false;
}

export function disconnectWebSocket() {
  if (socket) {
    socket.disconnect();
    socket = null;
  }
}
