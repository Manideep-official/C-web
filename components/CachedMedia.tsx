import React, { useState, useEffect } from 'react';
import { Attachment } from '../types';
import { getFileLocal, saveFileLocal } from '../services/persistence';
import { getApiUrl } from '../services/api';
import { Loader2 } from 'lucide-react';
import { Capacitor } from '@capacitor/core';

interface CachedMediaProps {
    attachment: Attachment;
    className?: string;
    controls?: boolean;
    autoPlay?: boolean;
}

/**
 * Extracts the /uploads/filename path from any URL format:
 *   - Full ngrok URL: https://xyz.ngrok-free.dev/uploads/file.jpg -> /uploads/file.jpg
 *   - Full localhost URL: http://localhost:3000/uploads/file.jpg -> /uploads/file.jpg
 *   - Relative path: /uploads/file.jpg -> /uploads/file.jpg
 *   - Returns null if no /uploads/ path found
 */
function extractUploadsPath(url: string): string | null {
    if (!url) return null;
    const idx = url.indexOf('/uploads/');
    if (idx !== -1) {
        return url.substring(idx); // returns "/uploads/filename.jpg"
    }
    return null;
}

/**
 * Builds the best possible direct URL for fetching an image.
 * Priority:
 *   1. Same-origin proxy (for Vite dev): /api-proxy/uploads/file.jpg
 *   2. Localhost backend direct: http://localhost:3000/uploads/file.jpg
 *   3. Original URL as-is
 */
function resolveMediaUrl(url: string): string {
    if (!url) return '';
    
    // Already a local blob or data URL - use directly
    if (url.startsWith('blob:') || url.startsWith('data:')) {
        return url;
    }

    // Extract the /uploads/... path from any URL format
    const uploadsPath = extractUploadsPath(url);
    
    if (uploadsPath) {
        // Check if running on localhost (Vite dev server) - use proxy to avoid CORS/ngrok issues
        if (typeof window !== 'undefined' && window.location.hostname === 'localhost' && !Capacitor.isNativePlatform()) {
            return `/api-proxy${uploadsPath}`;
        }
        // On a device/production, use the configured API URL
        return `${getApiUrl()}${uploadsPath}`;
    }

    // For other URLs (like picsum.photos), use as-is
    return url;
}

/**
 * CachedMedia component that reliably loads and displays media from any source.
 * It normalizes URLs to avoid ngrok interstitial pages and CORS issues,
 * caches media locally in IndexedDB, and shows loading/error states.
 */
export const CachedMedia: React.FC<CachedMediaProps> = ({ attachment, className, controls, autoPlay }) => {
    const [src, setSrc] = useState<string>('');
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(false);
    const [retryCount, setRetryCount] = useState(0);

    useEffect(() => {
        const handleForceSync = () => {
            setRetryCount(c => c + 1);
        };
        window.addEventListener('force_sync_media', handleForceSync);
        return () => window.removeEventListener('force_sync_media', handleForceSync);
    }, []);

    useEffect(() => {
        let isMounted = true;
        setLoading(true);
        setError(false);

        const loadMedia = async () => {
            try {
                // 1. Blob/data URLs - use directly, no caching needed
                if (attachment.url.startsWith('blob:') || attachment.url.startsWith('data:')) {
                    if (isMounted) { setSrc(attachment.url); setLoading(false); }
                    return;
                }

                // 2. Check local IndexedDB cache first
                const cachedUrl = await getFileLocal(attachment.id);
                if (cachedUrl) {
                    if (isMounted) { setSrc(cachedUrl); setLoading(false); }
                    return;
                }

                // 3. Also try looking up by the attachment URL-based key (for idb:// references)
                if (attachment.url.startsWith('idb://')) {
                    const idbId = attachment.url.replace('idb://', '');
                    const idbUrl = await getFileLocal(idbId);
                    if (idbUrl && isMounted) { setSrc(idbUrl); setLoading(false); }
                    else if (isMounted) { setError(true); setLoading(false); }
                    return;
                }

                // 4. Fetch from network, cache locally
                const resolvedUrl = resolveMediaUrl(attachment.url);
                if (!resolvedUrl) {
                    if (isMounted) { setError(true); setLoading(false); }
                    return;
                }

                const response = await fetch(resolvedUrl, {
                    headers: { 'ngrok-skip-browser-warning': 'true' }
                });

                if (!response.ok) {
                    throw new Error(`HTTP ${response.status}`);
                }

                // Verify we got an actual image/video, not an HTML page
                const contentType = response.headers.get('content-type') || '';
                if (contentType.includes('text/html')) {
                    // We got the ngrok interstitial page - try direct localhost fallback
                    console.warn(`Got HTML instead of media for ${attachment.id}, trying localhost fallback...`);
                    const uploadsPath = extractUploadsPath(attachment.url);
                    if (uploadsPath) {
                        const fallbackUrl = `http://localhost:3000${uploadsPath}`;
                        const fallbackRes = await fetch(fallbackUrl);
                        if (fallbackRes.ok) {
                            const blob = await fallbackRes.blob();
                            const savedUrl = await saveFileLocal(blob, attachment.id);
                            if (isMounted) { setSrc(savedUrl); setLoading(false); }
                            return;
                        }
                    }
                    throw new Error('Got HTML instead of media');
                }

                const blob = await response.blob();
                const savedUrl = await saveFileLocal(blob, attachment.id);
                if (isMounted) { setSrc(savedUrl); setLoading(false); }

            } catch (e) {
                console.warn(`CachedMedia failed for ${attachment.id}:`, e);
                // Last resort: just set the resolved URL directly and let browser try
                if (isMounted) {
                    const fallbackSrc = resolveMediaUrl(attachment.url);
                    setSrc(fallbackSrc);
                    setLoading(false);
                    // Don't set error - let the img tag try to load it
                }
            }
        };

        loadMedia();
        return () => { isMounted = false; };
    }, [attachment.url, attachment.id, retryCount]);

    // Loading state
    if (loading) {
        return (
            <div className={`flex items-center justify-center bg-gray-100 ${className || ''}`}
                 style={{ minHeight: '4rem', minWidth: '4rem' }}>
                <Loader2 size={20} className="text-gray-400 animate-spin" />
            </div>
        );
    }

    // Error state
    if (error || !src) {
        return (
            <div className={`flex items-center justify-center bg-gray-100 text-gray-400 text-xs ${className || ''}`}
                 style={{ minHeight: '4rem', minWidth: '4rem' }}>
                No image
            </div>
        );
    }

    if (attachment.type === 'video') {
        const videoSrc = src.includes('#t=') ? src : `${src}#t=0.001`;
        return <video src={videoSrc} preload="metadata" className={className} controls={controls} autoPlay={autoPlay} muted playsInline />;
    }
    
    return <img src={src} className={className} alt="Attachment" onError={() => setError(true)} />;
};
