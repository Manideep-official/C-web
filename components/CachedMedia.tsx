import React, { useState, useEffect } from 'react';
import { Attachment } from '../types';
import { getFileLocal, saveFileLocal } from '../services/persistence';
import { getApiUrl, getAuthToken } from '../services/api';
import { Loader2 } from 'lucide-react';
import { Capacitor } from '@capacitor/core';

interface CachedMediaProps {
    attachment: Attachment;
    className?: string;
    controls?: boolean;
    autoPlay?: boolean;
}

function extractBackendMediaPath(url: string): string | null {
    if (!url) return null;
    const uploadsIdx = url.indexOf('/uploads/');
    if (uploadsIdx !== -1) return url.substring(uploadsIdx);
    const b2Idx = url.indexOf('/b2/');
    if (b2Idx !== -1) return url.substring(b2Idx);
    return null;
}

function resolveMediaUrl(url: string): string {
    if (!url) return '';
    if (url.startsWith('blob:') || url.startsWith('data:')) {
        return url;
    }

    const mediaPath = extractBackendMediaPath(url);
    if (
        mediaPath &&
        !url.includes('backblazeb2.com') &&
        !url.includes('.r2.dev') &&
        !url.includes('r2.cloudflarestorage.com')
    ) {
        if (
            import.meta.env.DEV &&
            typeof window !== 'undefined' &&
            window.location.hostname === 'localhost' &&
            !Capacitor.isNativePlatform()
        ) {
            return `/api-proxy${mediaPath}`;
        }
        return `${getApiUrl()}${mediaPath}`;
    }

    return url;
}

export const CachedMedia: React.FC<CachedMediaProps> = ({ attachment, className, controls, autoPlay }) => {
    const [src, setSrc] = useState<string>('');
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(false);
    const [retryCount, setRetryCount] = useState(0);

    useEffect(() => {
        const handleForceSync = () => setRetryCount(c => c + 1);
        window.addEventListener('force_sync_media', handleForceSync);
        return () => window.removeEventListener('force_sync_media', handleForceSync);
    }, []);

    useEffect(() => {
        let isMounted = true;
        setLoading(true);
        setError(false);

        const loadMedia = async () => {
            try {
                if (attachment.url.startsWith('blob:') || attachment.url.startsWith('data:')) {
                    if (isMounted) { setSrc(attachment.url); setLoading(false); }
                    return;
                }

                const cachedUrl = await getFileLocal(attachment.id);
                if (cachedUrl) {
                    if (isMounted) { setSrc(cachedUrl); setLoading(false); }
                    return;
                }

                if (attachment.url.startsWith('idb://')) {
                    const idbId = attachment.url.replace('idb://', '');
                    const idbUrl = await getFileLocal(idbId);
                    if (idbUrl && isMounted) { setSrc(idbUrl); setLoading(false); }
                    else if (isMounted) { setError(true); setLoading(false); }
                    return;
                }

                const resolvedUrl = resolveMediaUrl(attachment.url);
                if (!resolvedUrl) {
                    if (isMounted) { setError(true); setLoading(false); }
                    return;
                }

                const token = getAuthToken();
                const backendAuthHeaders = (targetUrl: string): RequestInit | undefined => {
                    const isBackendProxy =
                        !targetUrl.includes('backblazeb2.com') &&
                        (targetUrl.startsWith('/api-proxy/') ||
                            targetUrl.startsWith('/b2/') ||
                            targetUrl.startsWith('/uploads/') ||
                            (getApiUrl() && targetUrl.startsWith(getApiUrl())));
                    return isBackendProxy && token
                        ? { headers: { Authorization: `Bearer ${token}` } }
                        : undefined;
                };

                let response = await fetch(resolvedUrl, backendAuthHeaders(resolvedUrl));
                if (!response.ok && attachment.key) {
                    const refreshUrl = resolveMediaUrl(`/b2/${attachment.key}`);
                    response = await fetch(refreshUrl, backendAuthHeaders(refreshUrl));
                }
                if (!response.ok) {
                    throw new Error(`HTTP ${response.status}`);
                }

                const contentType = response.headers.get('content-type') || '';
                if (contentType.includes('text/html')) {
                    throw new Error('Unexpected HTML response');
                }

                const blob = await response.blob();
                const savedUrl = await saveFileLocal(blob, attachment.id);
                if (isMounted) { setSrc(savedUrl); setLoading(false); }
            } catch (e) {
                if (isMounted) {
                    const fallback = resolveMediaUrl(attachment.url);
                    const isBackendProxy =
                        !fallback.includes('backblazeb2.com') &&
                        (fallback.startsWith('/api-proxy/') ||
                            fallback.startsWith('/b2/') ||
                            fallback.startsWith('/uploads/') ||
                            (getApiUrl() && fallback.startsWith(getApiUrl())));
                    if (isBackendProxy || !fallback) {
                        setError(true);
                    } else {
                        setSrc(fallback);
                    }
                    setLoading(false);
                }
            }
        };

        loadMedia();
        return () => { isMounted = false; };
    }, [attachment.url, attachment.id, retryCount]);

    if (loading) {
        return (
            <div className={`flex items-center justify-center bg-gray-100 ${className || ''}`}
                 style={{ minHeight: '4rem', minWidth: '4rem' }}>
                <Loader2 size={20} className="text-gray-400 animate-spin" />
            </div>
        );
    }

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
