import { io, Socket } from 'socket.io-client';
import { Capacitor } from '@capacitor/core';

// ============================================================
//  WebSocket Service — Real-time sync via Socket.IO
//  
//  REPLACES aggressive HTTP polling with a single persistent
//  WebSocket connection. The server pushes updates instantly
//  to all connected clients when any change happens.
//
//  BENEFITS:
//  - Zero polling = zero wasted requests = Ngrok never overwhelmed
//  - Instant sync across all devices
//  - Auto-reconnect with exponential backoff
//  - Works alongside offline-first architecture
// ============================================================

const CONFIGURED_BACKEND_URL = import.meta.env.VITE_BACKEND_URL || '';

const isLocalBrowser = typeof window !== 'undefined' && window.location.hostname === 'localhost' && !Capacitor.isNativePlatform();
const DEFAULT_URL = isLocalBrowser ? '' : CONFIGURED_BACKEND_URL;

let WS_URL = typeof window !== 'undefined'
    ? (localStorage.getItem('CERTIVAULT_API_URL') || DEFAULT_URL)
    : DEFAULT_URL;

if (isLocalBrowser && WS_URL.includes('ngrok-free.dev')) {
    WS_URL = '';
}

let socket: Socket | null = null;
let onSyncUpdateCallback: ((data: any) => void) | null = null;
let onDeltaUpdateCallback: ((data: any) => void) | null = null;
let onConnectCallback: (() => void) | null = null;
let onDisconnectCallback: (() => void) | null = null;

function normalizeData(data: any) {
    if (data && data.certificates) {
        data.certificates.forEach((cert: any) => {
            if (!cert.attachments) return;
            cert.attachments = cert.attachments.map((att: any) => {
                if (att.url && att.url.startsWith('/uploads/')) {
                    return { ...att, url: `${WS_URL}${att.url}` };
                }
                return att;
            });
            cert.attachments = cert.attachments.filter((att: any) => 
                att.url && att.url.length > 0 && 
                !att.url.startsWith('idb://') && !att.url.startsWith('blob:')
            );
        });
    }
    return data;
}

export function connectWebSocket() {
    // Don't create duplicate connections
    if (socket?.connected) return;

    console.log('🔌 [WS] Connecting to', WS_URL);

    socket = io(WS_URL, {
        // Start with polling (works through Ngrok), then upgrade to WebSocket
        transports: ['polling', 'websocket'],
        upgrade: true,
        // Auto-reconnect with exponential backoff
        reconnection: true,
        reconnectionAttempts: Infinity,      // Never give up
        reconnectionDelay: 1000,             // Start at 1s
        reconnectionDelayMax: 30000,         // Max 30s between retries
        randomizationFactor: 0.3,            // Add jitter to prevent thundering herd
        timeout: 20000,                      // 20s connection timeout
        // Extra headers for Ngrok
        extraHeaders: {
            'ngrok-skip-browser-warning': 'true'
        },
    });

    socket.on('connect', () => {
        console.log('✅ [WS] Connected —', socket?.id);
        if (onConnectCallback) onConnectCallback();
    });

    // Server sends full state on connect
    socket.on('sync_state', (data: any) => {
        console.log('📥 [WS] Initial state received:', data?.users?.length, 'users,', data?.certificates?.length, 'certs');
        if (onSyncUpdateCallback && data) onSyncUpdateCallback(normalizeData(data));
    });

    // Server broadcasts when ANY client causes a change (Full sync fallback)
    socket.on('sync_update', (data: any) => {
        console.log('📥 [WS] Live update received:', data?.users?.length, 'users,', data?.certificates?.length, 'certs');
        if (onSyncUpdateCallback && data) onSyncUpdateCallback(normalizeData(data));
    });

    // Server broadcasts ONLY what changed (Delta sync)
    socket.on('db_delta', (data: any) => {
        console.log('📥 [WS] Delta update received:', data?.users?.length, 'users,', data?.certificates?.length, 'certs');
        if (onDeltaUpdateCallback && data) onDeltaUpdateCallback(normalizeData(data));
    });

    socket.on('disconnect', (reason) => {
        console.log('📴 [WS] Disconnected:', reason);
        if (onDisconnectCallback) onDisconnectCallback();
    });

    socket.on('reconnect_attempt', (attempt) => {
        console.log(`🔄 [WS] Reconnecting... attempt ${attempt}`);
    });

    socket.on('reconnect', () => {
        console.log('✅ [WS] Reconnected successfully');
    });

    socket.on('connect_error', (err) => {
        // Don't spam the console — just log once per connection attempt
        console.warn('⚠️ [WS] Connection error:', err.message);
    });
}

export function onSyncUpdate(callback: (data: any) => void) {
    onSyncUpdateCallback = callback;
}

export function onDeltaUpdate(callback: (data: any) => void) {
    onDeltaUpdateCallback = callback;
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
        console.log('🔌 [WS] Disconnected manually');
    }
}
