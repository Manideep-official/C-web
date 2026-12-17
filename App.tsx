import React, { useState, useEffect, useRef } from 'react';
import Auth from './components/Auth';
import { StudentDashboard } from './components/StudentDashboard';
import { FacultyPortal } from './components/FacultyPortal';
import { User, UserRole, Certificate, AuthState, AppNotification, Attachment } from './types';
import { loadState, saveState, clearState, getBlobLocal, isRemoteUrl, isLocalUrl, saveFileLocal } from './services/persistence';
import { api, getApiUrl, getAuthToken, clearAuthToken, ALLOW_ADMIN_UI } from './services/api';

const FacultyDashboard = ALLOW_ADMIN_UI
  ? React.lazy(() => import('./components/FacultyDashboard'))
  : null;
import { signOutFirebase } from './services/firebase';
import {
  connectWebSocket,
  onSyncUpdate,
  onDeltaUpdate,
  onCertDeleted,
  onWSConnect,
  onWSDisconnect,
  disconnectWebSocket
} from './services/socket';
import { StatusBar, Style } from '@capacitor/status-bar';
import { Capacitor } from '@capacitor/core';
import { LaunchSplash } from './components/LaunchSplash';
import { AppNoticeHost } from './components/AppNoticeHost';
import { showNotice } from './services/notify';

const mergeCertificates = (localCerts: Certificate[], serverCerts: Certificate[]): Certificate[] => {
  const localMap = new Map<string, Certificate>();
  localCerts.forEach(c => localMap.set(c.id, c));

  const merged: Certificate[] = [];
  const processedIds = new Set<string>();

  serverCerts.forEach(serverCert => {
    processedIds.add(serverCert.id);
    const localCert = localMap.get(serverCert.id);

    if (!localCert) {
      merged.push(serverCert);
      return;
    }

    const mergedAttachments: Attachment[] = (serverCert.attachments || []).map(serverAtt => {
      const localAtt = (localCert.attachments || []).find(la => la.id === serverAtt.id);
      if (isRemoteUrl(serverAtt.url)) return serverAtt;
      if (localAtt && isRemoteUrl(localAtt.url)) return { ...serverAtt, url: localAtt.url };
      if (localAtt && isLocalUrl(localAtt.url)) return { ...serverAtt, url: localAtt.url };
      return serverAtt;
    });

    merged.push({
      ...serverCert,
      attachments: mergedAttachments
    });
  });

  // Keep local-only pending offline certs that haven't uploaded yet
  localCerts.forEach(localCert => {
    if (!processedIds.has(localCert.id) && !localCert.isDeleted && localCert.attachments?.some(a => isLocalUrl(a.url))) {
      merged.push(localCert);
    }
  });

  return merged;
};

const mergeUsers = (prevUsers: User[], incomingUsers: User[]): User[] => {
  const userMap = new Map(prevUsers.map(u => [u.id, u]));
  incomingUsers.forEach(u => userMap.set(u.id, u));
  return Array.from(userMap.values());
};

const App: React.FC = () => {
  const [users, setUsers] = useState<User[]>([]);
  const [certificates, setCertificates] = useState<Certificate[]>([]);
  const [isDataLoaded, setIsDataLoaded] = useState(false);
  const [splashMinDone, setSplashMinDone] = useState(false);
  const [splashHidden, setSplashHidden] = useState(false);
  const [isForceSyncing, setIsForceSyncing] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setSplashMinDone(true), 1100);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    if (isDataLoaded && splashMinDone) {
      const t = setTimeout(() => setSplashHidden(true), 320);
      return () => clearTimeout(t);
    }
  }, [isDataLoaded, splashMinDone]);

  const [authState, setAuthState] = useState<AuthState>({
    isAuthenticated: false,
    user: null,
  });

  const [notifications, setNotifications] = useState<AppNotification[]>([]);

  const certsRef = useRef<Certificate[]>([]);
  const usersRef = useRef<User[]>([]);
  const authStateRef = useRef<AuthState>(authState);
  certsRef.current = certificates;
  usersRef.current = users;
  authStateRef.current = authState;

  // 1. Authenticated WebSocket real-time sync
  useEffect(() => {
    if (!isDataLoaded || !authState.isAuthenticated || !getAuthToken()) {
      disconnectWebSocket();
      setWsConnected(false);
      return;
    }

    onSyncUpdate((serverData) => {
      if (!serverData) return;
      if (serverData.certificates) {
        setCertificates(prev => mergeCertificates(prev, serverData.certificates));
      }
      if (serverData.users) {
        setUsers(serverData.users);
      }
    });

    onDeltaUpdate((deltaData) => {
      if (!deltaData) return;

      if (deltaData.certificates && deltaData.certificates.length > 0) {
        const newRemoteCerts = deltaData.certificates.filter((rc: Certificate) =>
          !certsRef.current.some(lc => lc.id === rc.id)
        );
        if (newRemoteCerts.length > 0) {
          const newNotifs: AppNotification[] = newRemoteCerts.map((cert: Certificate) => {
            const student =
              deltaData.users?.find((u: User) => u.id === cert.studentId) ||
              usersRef.current.find((u: User) => u.id === cert.studentId);
            return {
              id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
              message: `${student?.name || 'A student'} uploaded: "${cert.title}"`,
              timestamp: new Date().toISOString(),
              read: false,
              studentId: cert.studentId
            };
          });
          setNotifications(prev => [...newNotifs, ...prev]);
        }

        setCertificates(prev => mergeCertificates(prev, deltaData.certificates));
      }

      if (deltaData.users && deltaData.users.length > 0) {
        setUsers(prev => mergeUsers(prev, deltaData.users));
      }
    });

    onCertDeleted((deletedId) => {
      setCertificates(prev => prev.filter(c => c.id !== deletedId));
    });

    onWSConnect(() => setWsConnected(true));
    onWSDisconnect(() => setWsConnected(false));

    connectWebSocket();

    return () => {
      disconnectWebSocket();
    };
  }, [isDataLoaded, authState.isAuthenticated]);

  // 2. Online reconnect handler
  useEffect(() => {
    const handleOnline = async () => {
      if (!isDataLoaded || !authStateRef.current.isAuthenticated || !getAuthToken()) return;
      const serverData = await api.fetchBootstrap();
      if (serverData) {
        setUsers(serverData.users);
        setCertificates(prev => mergeCertificates(prev, serverData.certificates));
      }
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [isDataLoaded]);

  // 3. Initial local hydration & server bootstrap
  useEffect(() => {
    if (Capacitor.isNativePlatform()) {
      try {
        StatusBar.setStyle({ style: Style.Dark });
        StatusBar.setBackgroundColor({ color: '#EC691F' });
        StatusBar.setOverlaysWebView({ overlay: true });
      } catch (e) {
        console.warn('Capacitor plugin warn', e);
      }
    }

    const initData = async () => {
      const data = await loadState();
      setUsers(data.users);
      setCertificates(data.certificates);
      setNotifications(data.notifications || []);

      const hasToken = Boolean(getAuthToken());
      if (data.authState?.isAuthenticated && hasToken) {
        setAuthState(data.authState);
      } else {
        setAuthState({ isAuthenticated: false, user: null });
      }

      if (navigator.onLine && hasToken) {
        const serverData = await api.fetchBootstrap();
        if (serverData) {
          setUsers(serverData.users);
          setCertificates(mergeCertificates(data.certificates, serverData.certificates));
        }
      }

      setIsDataLoaded(true);
    };
    initData();
  }, []);

  // 4. Persist state to IndexedDB
  useEffect(() => {
    if (isDataLoaded) {
      saveState({ users, certificates, notifications, authState });
    }
  }, [users, certificates, notifications, isDataLoaded, authState]);

  // 5. Background upload queue for offline certificates & attachments -> Cloudflare R2 + PostgreSQL
  useEffect(() => {
    if (!isDataLoaded || !authState.isAuthenticated || !navigator.onLine || !getAuthToken()) return;

    const uploadPendingFiles = async () => {
      let filesUploaded = 0;
      let lastFileName = '';
      const currentUserId = authStateRef.current.user?.id;

      for (const cert of certsRef.current) {
        if (cert.isDeleted) continue;
        if (authStateRef.current.user?.role !== UserRole.ADMIN && cert.studentId !== currentUserId) {
          continue;
        }
        const hasPendingLocal = (cert.attachments || []).some(att => isLocalUrl(att.url));
        if (!hasPendingLocal) continue;

        let updated = false;
        const newAttachments = await Promise.all(
          cert.attachments.map(async (att) => {
            if (!isLocalUrl(att.url)) return att;
            const idbId = att.url.startsWith('idb://') ? att.url.replace('idb://', '') : att.id;
            const blob = await getBlobLocal(idbId);
            if (!blob) return att;

            try {
              const file = new File([blob], att.fileName || `upload_${att.id}`, { type: att.mimeType || blob.type || 'image/jpeg' });
              const result = await api.uploadFile(file, () => {}, cert.categorySlug || cert.type || cert.category || 'general');
              if (result && isRemoteUrl(result.url)) {
                updated = true;
                filesUploaded++;
                lastFileName = cert.title;
                return { ...att, url: result.url, key: result.key };
              }
            } catch (e) {
              console.warn('Background B2 upload failed for', att.id, e);
            }
            return att;
          })
        );

        if (updated) {
          const updatedCert: Certificate = { ...cert, attachments: newAttachments };
          setCertificates(prev => prev.map(c => (c.id === cert.id ? updatedCert : c)));

          if (!newAttachments.some(a => isLocalUrl(a.url))) {
            try {
              const saved = await api.updateCertificate(cert.id, updatedCert);
              setCertificates(prev => prev.map(c => (c.id === saved.id ? saved : c)));
            } catch (_) {
              try {
                const created = await api.createCertificate(updatedCert);
                setCertificates(prev => prev.map(c => (c.id === created.id ? created : c)));
              } catch (err) {
                console.warn('Background DB persist failed for', cert.id, err);
              }
            }
          }
        }
      }

      if (filesUploaded > 0) {
        const msg =
          filesUploaded === 1
            ? `Successfully uploaded: "${lastFileName}"`
            : `Successfully uploaded ${filesUploaded} pending certificates`;
        setNotifications(prev => [
          {
            id: `sync_notif_${Date.now()}`,
            message: msg,
            timestamp: new Date().toISOString(),
            read: false,
            studentId: currentUserId || ''
          },
          ...prev
        ]);
      }
    };

    const interval = setInterval(uploadPendingFiles, 15000);
    const initialTimeout = setTimeout(uploadPendingFiles, 2500);
    return () => {
      clearInterval(interval);
      clearTimeout(initialTimeout);
    };
  }, [isDataLoaded, authState.isAuthenticated]);

  const handleLogin = async (user: User) => {
    setUsers(prev => mergeUsers(prev, [user]));
    setAuthState({
      isAuthenticated: true,
      user
    });

    if (navigator.onLine && getAuthToken()) {
      const serverData = await api.fetchBootstrap();
      if (serverData) {
        setUsers(serverData.users);
        setCertificates(prev => mergeCertificates(prev, serverData.certificates));
      }
      connectWebSocket();
    }
  };

  const handleLogout = async () => {
    clearAuthToken();
    signOutFirebase();
    disconnectWebSocket();
    await clearState();
    setUsers([]);
    setCertificates([]);
    setNotifications([]);
    setAuthState({
      isAuthenticated: false,
      user: null
    });
  };

  const handleUploadCertificate = async (newCert: Certificate) => {
    setCertificates(prev => [newCert, ...prev]);
    const student = users.find(u => u.id === newCert.studentId);
    setNotifications(prev => [
      {
        id: Date.now().toString(),
        message: `${student ? student.name : 'You'} uploaded: "${newCert.title}"`,
        timestamp: new Date().toISOString(),
        read: false,
        studentId: newCert.studentId
      },
      ...prev
    ]);

    const hasPendingLocal = newCert.attachments.some(a => isLocalUrl(a.url));
    if (navigator.onLine && getAuthToken() && !hasPendingLocal) {
      try {
        const saved = await api.createCertificate(newCert);
        setCertificates(prev => prev.map(c => (c.id === newCert.id || c.id === saved.id ? saved : c)));
      } catch (e: any) {
        showNotice(e?.message || 'Failed to save certificate to server.', { tone: 'error' });
      }
    }
  };

  const handleEditCertificate = async (updatedCert: Certificate) => {
    const previous = certsRef.current.find(c => c.id === updatedCert.id);
    setCertificates(prev => prev.map(c => (c.id === updatedCert.id ? updatedCert : c)));

    if (!navigator.onLine || !getAuthToken()) return;

    try {
      const isAdmin = authStateRef.current.user?.role === UserRole.ADMIN;
      if (isAdmin && previous && previous.verified !== updatedCert.verified) {
        const saved = await api.verifyCertificate(updatedCert.id, updatedCert.verified);
        setCertificates(prev => prev.map(c => (c.id === saved.id ? saved : c)));
        return;
      }

      if (!updatedCert.attachments.some(a => isLocalUrl(a.url))) {
        const saved = await api.updateCertificate(updatedCert.id, updatedCert);
        setCertificates(prev => prev.map(c => (c.id === saved.id ? saved : c)));
      }
    } catch (e: any) {
      console.error('Failed to update certificate:', e);
      showNotice(e?.message || 'Failed to update certificate on server.', { tone: 'error' });
    }
  };

  const handleDeleteCertificate = async (certId: string) => {
    setCertificates(prev => prev.filter(c => c.id !== certId));

    if (navigator.onLine && getAuthToken()) {
      try {
        await api.deleteCertificate(certId);
      } catch (e: any) {
        console.error('Failed to delete certificate:', e);
        showNotice(e?.message || 'Failed to delete certificate on server.', { tone: 'error' });
      }
    }
  };

  const handleUpdateProfile = async (updatedData: Partial<User>) => {
    if (!authState.user) return;
    const optimisticUser = { ...authState.user, ...updatedData };
    setAuthState(prev => ({ ...prev, user: optimisticUser }));
    setUsers(prev => prev.map(u => (u.id === optimisticUser.id ? optimisticUser : u)));

    if (navigator.onLine && getAuthToken()) {
      try {
        const saved = await api.updateMyProfile(updatedData);
        setAuthState(prev => ({ ...prev, user: saved }));
        setUsers(prev => prev.map(u => (u.id === saved.id ? saved : u)));
      } catch (e: any) {
        console.error('Failed to update profile:', e);
      }
    }
  };

  const handleAdminUpdateUser = async (userId: string, updatedData: Partial<User>) => {
    setUsers(prev => prev.map(u => (u.id === userId ? { ...u, ...updatedData } : u)));
    if (navigator.onLine && getAuthToken()) {
      try {
        const saved = await api.adminUpdateUser(userId, updatedData);
        setUsers(prev => prev.map(u => (u.id === saved.id ? saved : u)));
      } catch (e: any) {
        console.error('Failed to update user:', e);
        showNotice(e?.message || 'Failed to update student profile.', { tone: 'error' });
      }
    }
  };

  const handleMarkNotificationsRead = () => {
    setNotifications(prev => prev.map(n => ({ ...n, read: true })));
  };

  const handleForceSync = async (targetStudentId?: string) => {
    setIsForceSyncing(true);
    try {
      const serverData = await api.fetchBootstrap();
      if (!serverData) {
        throw new Error('Server unreachable or session expired.');
      }

      setUsers(serverData.users);
      setCertificates(prevLocal => mergeCertificates(prevLocal, serverData.certificates));
      window.dispatchEvent(new Event('force_sync_media'));

      const cacheTargetId = targetStudentId || authState.user?.id;
      if (cacheTargetId) {
        const targetCerts = serverData.certificates.filter((c: Certificate) => c.studentId === cacheTargetId);
        const token = getAuthToken();
        const apiBase = getApiUrl();
        for (const cert of targetCerts) {
          for (const att of cert.attachments || []) {
            if (isRemoteUrl(att.url)) {
              try {
                const isBackendMedia =
                  !att.url.includes('backblazeb2.com') &&
                  (att.url.startsWith('/b2/') ||
                    att.url.startsWith('/uploads/') ||
                    (apiBase && att.url.startsWith(apiBase)));
                const res = await fetch(
                  att.url,
                  isBackendMedia && token ? { headers: { Authorization: `Bearer ${token}` } } : undefined
                );
                if (res.ok) {
                  const blob = await res.blob();
                  await saveFileLocal(blob, att.id);
                }
              } catch (_) {}
            }
          }
        }
      }
    } catch (e) {
      console.error('Force sync failed:', e);
      showNotice('Failed to reach server. Please check your connection or login again.', { tone: 'error' });
    } finally {
      setIsForceSyncing(false);
    }
  };

  const handleBulkImport = async (newUsers: User[], newCerts: Certificate[]) => {
    try {
      let savedUsers = newUsers;
      let savedCerts = newCerts;

      if (navigator.onLine && getAuthToken()) {
        const res = await api.bulkImport(newUsers, newCerts);
        savedUsers = res.users;
        savedCerts = res.certificates;
      }

      setUsers(prev => mergeUsers(prev, savedUsers));
      setCertificates(prev => mergeCertificates(prev, savedCerts));

      const bulkNotifs: AppNotification[] = savedCerts.map(cert => {
        const student = savedUsers.find(u => u.id === cert.studentId) || users.find(u => u.id === cert.studentId);
        return {
          id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          message: `Bulk Import: ${student?.name || 'Student'} - ${cert.title}`,
          timestamp: new Date().toISOString(),
          read: false,
          studentId: cert.studentId
        };
      });
      setNotifications(prev => [...bulkNotifs, ...prev]);

      showNotice(`Bulk Import Successful!\nProcessed ${savedUsers.length} users, added ${savedCerts.length} records.`, {
        title: 'Import Complete',
        tone: 'success',
      });
    } catch (e: any) {
      showNotice(e?.message || 'Bulk import failed.', { tone: 'error' });
    }
  };

  if (!isDataLoaded) {
    return (
      <>
        <LaunchSplash />
        <AppNoticeHost />
      </>
    );
  }

  const splashOverlay = !splashHidden ? (
    <LaunchSplash fadingOut={isDataLoaded && splashMinDone} />
  ) : null;

  if (!authState.isAuthenticated || !authState.user) {
    return (
      <>
        {splashOverlay}
        <AppNoticeHost />
        <Auth onLogin={handleLogin} existingUsers={users} />
      </>
    );
  }

  return (
    <div className="font-sans">
      {splashOverlay}
      <AppNoticeHost />
      {authState.user.role === UserRole.STUDENT ? (
        <StudentDashboard
          user={authState.user}
          allUsers={users}
          certificates={certificates}
          onUpload={handleUploadCertificate}
          onEdit={handleEditCertificate}
          onDelete={handleDeleteCertificate}
          onUpdateProfile={handleUpdateProfile}
          onLogout={handleLogout}
          onForceSync={handleForceSync}
          isSyncing={isForceSyncing}
        />
      ) : authState.user.role === UserRole.FACULTY ? (
        <FacultyPortal
          user={authState.user}
          certificates={certificates}
          onUpload={handleUploadCertificate}
          onEdit={handleEditCertificate}
          onDelete={handleDeleteCertificate}
          onUpdateProfile={handleUpdateProfile}
          onLogout={handleLogout}
          onForceSync={handleForceSync}
          isSyncing={isForceSyncing}
        />
      ) : ALLOW_ADMIN_UI && FacultyDashboard ? (
        <React.Suspense
          fallback={
            <div className="min-h-screen-safe flex items-center justify-center bg-zinc-50 text-sm font-medium text-zinc-500">
              Loading Admin Console...
            </div>
          }
        >
          <FacultyDashboard
            user={authState.user}
            users={users}
            onUpdateUser={handleAdminUpdateUser}
            certificates={certificates}
            onUpdateCertificate={handleEditCertificate}
            onLogout={handleLogout}
            notifications={notifications}
            onMarkNotificationsRead={handleMarkNotificationsRead}
            onBulkImport={handleBulkImport}
            onForceSync={handleForceSync}
            isSyncing={isForceSyncing}
          />
        </React.Suspense>
      ) : (
        <Auth onLogin={handleLogin} existingUsers={users} />
      )}
    </div>
  );
};

export default App;
