
import React, { useState, useEffect, useCallback, useRef } from 'react';
import Auth from './components/Auth';
import { StudentDashboard } from './components/StudentDashboard';
import FacultyDashboard from './components/FacultyDashboard';
import { User, UserRole, Certificate, AuthState, AppNotification, Attachment } from './types';
import { loadState, saveState, getBlobLocal, isRemoteUrl, isLocalUrl, saveFileLocal } from './services/persistence';
import { api } from './services/api';
import { connectWebSocket, onSyncUpdate, onDeltaUpdate, onWSConnect, onWSDisconnect, isWSConnected, disconnectWebSocket } from './services/socket';
import { StatusBar, Style } from '@capacitor/status-bar';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';

/**
 * Merges synced server certificates with local certificates,
 * preserving the best URL for each attachment:
 * - Remote (http/https) URLs are always preferred
 * - If server has a remote URL, use it
 * - If local has a remote URL but server has local/blob, keep local's remote URL
 * - If both are local, keep local's URL (it has the IndexedDB reference)
 */
const mergeCertificates = (localCerts: Certificate[], serverCerts: Certificate[]): Certificate[] => {
  const localMap = new Map<string, Certificate>();
  localCerts.forEach(c => localMap.set(c.id, c));

  const merged: Certificate[] = [];
  const processedIds = new Set<string>();

  // Process all server certs, merging with local data
  serverCerts.forEach(serverCert => {
    processedIds.add(serverCert.id);
    const localCert = localMap.get(serverCert.id);

    if (!localCert) {
      // New cert from server — use as-is
      merged.push(serverCert);
      return;
    }

    // Merge attachments: prefer remote URLs over local ones
    const mergedAttachments: Attachment[] = serverCert.attachments.map(serverAtt => {
      const localAtt = localCert.attachments.find(la => la.id === serverAtt.id);

      if (isRemoteUrl(serverAtt.url)) {
        // Server has a good remote URL — always use it
        return serverAtt;
      }

      if (localAtt && isRemoteUrl(localAtt.url)) {
        // Local has a remote URL but server doesn't — keep local's remote URL
        return { ...serverAtt, url: localAtt.url };
      }

      if (localAtt && (localAtt.url.startsWith('blob:') || localAtt.url.startsWith('idb://'))) {
        // Both are local — keep local's reference (it has the IDB reference)
        return { ...serverAtt, url: localAtt.url };
      }

      // Fallback: use whatever the server has
      return serverAtt;
    });

    // Use server's metadata (verified status, etc.) but merged attachment URLs
    merged.push({
      ...serverCert,
      attachments: mergedAttachments
    });
  });

  // Add any local-only certs not on the server yet
  localCerts.forEach(localCert => {
    if (!processedIds.has(localCert.id)) {
      merged.push(localCert);
    }
  });

  return merged;
};

const App: React.FC = () => {
  const [users, setUsers] = useState<User[]>([]);
  const [certificates, setCertificates] = useState<Certificate[]>([]);
  const [isDataLoaded, setIsDataLoaded] = useState(false);
  const [isForceSyncing, setIsForceSyncing] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  
  const [authState, setAuthState] = useState<AuthState>({
    isAuthenticated: false,
    user: null, 
  });

  const [notifications, setNotifications] = useState<AppNotification[]>([]);

  // Refs to track latest state in async callbacks without causing re-renders
  const certsRef = useRef<Certificate[]>([]);
  const usersRef = useRef<User[]>([]);
  const authStateRef = useRef<AuthState>(authState);
  certsRef.current = certificates;
  usersRef.current = users;
  authStateRef.current = authState;

  // ============================================================
  //  🔌 WebSocket — Real-Time Sync (replaces all HTTP polling)
  // ============================================================
  useEffect(() => {
    if (!isDataLoaded) return;

    // Set up WebSocket callbacks BEFORE connecting
    onSyncUpdate((serverData) => {
      if (!serverData) return;

      // Merge server data with local (preserving local blob URLs)
      if (serverData.certificates) {
        const merged = mergeCertificates(certsRef.current, serverData.certificates);
        setCertificates(merged);
      }

      if (serverData.users) {
        setUsers(serverData.users);
      }
    });

    onDeltaUpdate((deltaData) => {
      if (!deltaData) return;

      // Merge delta certs
      if (deltaData.certificates && deltaData.certificates.length > 0) {
        const merged = mergeCertificates(certsRef.current, deltaData.certificates);
        
        // Detect new certificates for notifications
        const newRemoteCerts = deltaData.certificates.filter((rc: Certificate) =>
          !certsRef.current.some(lc => lc.id === rc.id)
        );

        if (newRemoteCerts.length > 0) {
          const newNotifs: AppNotification[] = newRemoteCerts.map((cert: Certificate) => {
            const student = deltaData.users?.find((u: User) => u.id === cert.studentId) || usersRef.current.find((u: User) => u.id === cert.studentId);
            return {
              id: `notif_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
              message: `${student?.name || 'A student'} uploaded: "${cert.title}"`,
              timestamp: new Date().toISOString(),
              read: false,
              studentId: cert.studentId
            };
          });
          setNotifications(prev => [...newNotifs, ...prev]);
        }

        setCertificates(merged);
      }

      // Merge delta users
      if (deltaData.users && deltaData.users.length > 0) {
        setUsers(prev => {
             const userMap = new Map(prev.map(u => [u.id, u]));
             deltaData.users.forEach((u: User) => userMap.set(u.id, u));
             return Array.from(userMap.values());
        });
      }
    });

    onWSConnect(() => {
      setWsConnected(true);
      console.log('✅ [App] WebSocket connected — real-time sync active');
    });

    onWSDisconnect(() => {
      setWsConnected(false);
      console.log('📴 [App] WebSocket disconnected — working offline');
    });

    // Connect!
    connectWebSocket();

    return () => {
      disconnectWebSocket();
    };
  }, [isDataLoaded]);

  // --- Online/Offline Awareness: Instant re-sync when internet comes back ---
  useEffect(() => {
    const handleOnline = () => {
      console.log('🌐 Internet reconnected — triggering sync...');
      if (!isDataLoaded) return;
      // WebSocket will auto-reconnect, but also do one HTTP sync for safety
      const certsForSync = sanitizeCertsForSync(certsRef.current);
      api.syncData(usersRef.current, certsForSync, authStateRef.current.user?.role).then(syncedData => {
        if (syncedData) {
          const merged = mergeCertificates(certsRef.current, syncedData.certificates);
          setCertificates(merged);
          setUsers(syncedData.users);
          console.log('✅ Re-sync after reconnect complete');
        }
      }).catch(() => console.warn('Re-sync after reconnect failed, WebSocket will handle it'));
    };
    const handleOffline = () => {
      console.log('📴 Internet disconnected — working offline');
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [isDataLoaded]);

  // 1. Load Data & Initial Sync on Mount
  useEffect(() => {
    if (Capacitor.isNativePlatform()) {
        try {
            StatusBar.setStyle({ style: Style.Light });
            StatusBar.setOverlaysWebView({ overlay: true });
        } catch(e) { console.warn('Capacitor plugin warn', e); }
    }

    const initData = async () => {
        const data = await loadState();
        setUsers(data.users);
        setCertificates(data.certificates);
        setNotifications(data.notifications || []);
        if (data.authState) {
            setAuthState(data.authState);
        }
        
        // One HTTP sync on startup (WebSocket takes over after this)
        if (navigator.onLine) {
            try {
                const certsForSync = sanitizeCertsForSync(data.certificates);
                const syncedData = await api.syncData(data.users, certsForSync, data.authState?.user?.role);
                if (syncedData) {
                    console.log("Initial Sync Complete");
                    setUsers(syncedData.users);
                    const merged = mergeCertificates(data.certificates, syncedData.certificates);
                    setCertificates(merged);
                }
            } catch (e) {
                console.log("Offline or Server Down, using local data");
            }
        }
        
        setIsDataLoaded(true);
    };
    initData();
  }, []);

  // 2. Save Data to local storage on every change
  useEffect(() => {
    if (isDataLoaded) {
        saveState({ users, certificates, notifications, authState });
    }
  }, [users, certificates, notifications, isDataLoaded, authState]);

  // 3. Background File Upload Queue (unchanged — still needed for offline uploads)
  useEffect(() => {
    if (!isDataLoaded || !navigator.onLine) return;

    const uploadPendingFiles = async () => {
        let filesUploaded = 0;
        let lastFileName = '';

        for (const cert of certsRef.current) {
            let updated = false;
            const newAttachments = await Promise.all(cert.attachments.map(async (att) => {
                if (isLocalUrl(att.url)) {
                    const idbId = att.url.startsWith('idb://') ? att.url.replace('idb://', '') : att.id;
                    const blob = await getBlobLocal(idbId);
                    
                    if (blob) {
                        try {
                            const file = new File([blob], `upload_${att.id}`, { type: blob.type });
                            const result = await api.uploadFile(file, () => {});
                            if (result && isRemoteUrl(result.url)) {
                                updated = true;
                                filesUploaded++;
                                lastFileName = cert.title;
                                return { ...att, url: result.url };
                            }
                        } catch (e) {
                            console.warn("Background upload failed for", att.id, e);
                        }
                    }
                }
                return att;
            }));

            if (updated) {
                setCertificates(prev => prev.map(c => c.id === cert.id ? { ...c, attachments: newAttachments } : c));
            }
        }

        if (filesUploaded > 0) {
            const msg = filesUploaded === 1 
                ? `Successfully uploaded: "${lastFileName}"` 
                : `Successfully uploaded ${filesUploaded} pending certificates`;
            
            const newNotif: AppNotification = {
                id: `sync_notif_${Date.now()}`,
                message: msg,
                timestamp: new Date().toISOString(),
                read: false,
                studentId: authState.user?.id || ''
            };
            setNotifications(prev => [newNotif, ...prev]);
        }
    };

    // Run every 15 seconds if online
    const interval = setInterval(uploadPendingFiles, 15000);
    const initialTimeout = setTimeout(uploadPendingFiles, 3000);

    return () => {
      clearInterval(interval);
      clearTimeout(initialTimeout);
    };
  }, [isDataLoaded, authState.isAuthenticated]);

  // ============================================================
  //  NO MORE POLLING! WebSocket handles real-time updates.
  //  The old setInterval/setTimeout polling logic has been
  //  completely removed. This eliminates:
  //  - Thousands of unnecessary HTTP requests
  //  - Ngrok rate limiting (429 errors)
  //  - Server overload from 1000+ simultaneous pollers
  // ============================================================

  const handleLogin = async (user: User) => {
    if (!users.find(u => u.id === user.id)) {
        setUsers(prev => [...prev, user]);
    }
    
    setAuthState({
      isAuthenticated: true,
      user: user,
    });

    // Full sync immediately after login
    if (navigator.onLine) {
      try {
        console.log('🔄 Post-login full sync starting...');
        const certsForSync = sanitizeCertsForSync(certsRef.current);
        const syncedData = await api.syncData(usersRef.current, certsForSync, user.role);
        if (syncedData) {
          setUsers(syncedData.users);
          const merged = mergeCertificates(certsRef.current, syncedData.certificates);
          setCertificates(merged);
          console.log(`✅ Post-login sync complete: ${syncedData.users.length} users, ${syncedData.certificates.length} certs loaded.`);
        }
      } catch (e) {
        console.warn('Post-login sync failed, WebSocket will handle it');
      }
    }
  };

  const handleLogout = () => {
    setAuthState({
      isAuthenticated: false,
      user: null,
    });
  };

  const handleUploadCertificate = (newCert: Certificate) => {
    setCertificates((prev) => [newCert, ...prev]);
    const student = users.find(u => u.id === newCert.studentId);
    const newNotification: AppNotification = {
      id: Date.now().toString(),
      message: `${student ? student.name : 'You'} uploaded: "${newCert.title}"`,
      timestamp: new Date().toISOString(),
      read: false,
      studentId: newCert.studentId
    };
    setNotifications(prev => [newNotification, ...prev]);
  };

  const handleEditCertificate = (updatedCert: Certificate) => {
    const newCerts = certificates.map(c => c.id === updatedCert.id ? updatedCert : c);
    setCertificates(newCerts);
    saveState({ users, certificates: newCerts, notifications, authState });

    // Sync edit to server
    if (navigator.onLine) {
      api.syncData(users, sanitizeCertsForSync([updatedCert]), authState.user?.role).then(syncedData => {
        if (syncedData) {
          setCertificates(mergeCertificates(newCerts, syncedData.certificates));
        }
      });
    }
  };

  const handleDeleteCertificate = (certId: string) => {
    const newCerts = certificates.map(c => c.id === certId ? { ...c, isDeleted: true } : c);
    setCertificates(newCerts);
    saveState({ users, certificates: newCerts, notifications, authState });

    // Sync deletion to server
    if (navigator.onLine) {
        const deletedCert = newCerts.find(c => c.id === certId);
        if (deletedCert) {
            api.syncData(users, sanitizeCertsForSync([deletedCert]), authState.user?.role).then(syncedData => {
                if (syncedData) {
                    setCertificates(mergeCertificates(newCerts, syncedData.certificates));
                }
            });
        }
    }
  };

  const handleUpdateProfile = (updatedData: Partial<User>) => {
    if (!authState.user) return;
    const updatedUser = { ...authState.user, ...updatedData };
    setAuthState(prev => ({ ...prev, user: updatedUser }));
    setUsers(prev => prev.map(u => u.id === updatedUser.id ? updatedUser : u));
  };

  const handleAdminUpdateUser = (userId: string, updatedData: Partial<User>) => {
    setUsers(prev => prev.map(u => u.id === userId ? { ...u, ...updatedData } : u));
  };

  const handleMarkNotificationsRead = () => {
    setNotifications(prev => prev.map(n => ({ ...n, read: true })));
  };

  const handleForceSync = async (targetStudentId?: string) => {
    setIsForceSyncing(true);
    try {
      const serverData = await api.syncData(users, certificates, authState.user?.role);
      if (serverData && serverData.users) {
         setUsers(serverData.users);
      }
      if (serverData && serverData.certificates) {
         setCertificates(prevLocal => mergeCertificates(prevLocal, serverData.certificates));
         
         // Trigger CachedMedia to retry loading any broken images
         window.dispatchEvent(new Event('force_sync_media'));
         
         // Aggressive pre-caching for offline access
         const cacheTargetId = targetStudentId || authState.user?.id;
         if (cacheTargetId) {
             const targetCerts = serverData.certificates.filter((c: Certificate) => c.studentId === cacheTargetId);
             for (const cert of targetCerts) {
                 if (!cert.attachments) continue;
                 for (const att of cert.attachments) {
                     if (isRemoteUrl(att.url)) {
                         try {
                             const res = await fetch(att.url, {
                                 headers: {
                                     'ngrok-skip-browser-warning': 'true'
                                 }
                             });
                             if (res.ok) {
                                 const blob = await res.blob();
                                 await saveFileLocal(blob, att.id);
                             }
                         } catch (err) {
                             console.warn("Failed to pre-cache attachment", att.id, err);
                         }
                     }
                 }
             }
         }
      }
    } catch (e) {
      console.error("Force sync failed:", e);
      alert("Failed to reach server. Please check your connection or try again later.");
    } finally {
      setIsForceSyncing(false);
    }
  };

  const handleBulkImport = (newUsers: User[], newCerts: Certificate[]) => {
    // 1. Update/Merge Users
    setUsers(prevUsers => {
        const userMap = new Map<string, User>();
        prevUsers.forEach(u => userMap.set(u.rollNumber, u));
        
        newUsers.forEach(u => {
             const existingUser = userMap.get(u.rollNumber);
             if (existingUser) {
                 userMap.set(u.rollNumber, { ...existingUser, ...u, id: existingUser.id });
             } else {
                 userMap.set(u.rollNumber, u);
             }
        });
        return Array.from(userMap.values());
    });
    
    // 2. Add Certificates
    setCertificates(prev => [...prev, ...newCerts]);
    
    // 3. Generate Notifications
    const bulkNotifs: AppNotification[] = newCerts.map(cert => {
        const student = newUsers.find(u => u.id === cert.studentId) || users.find(u => u.id === cert.studentId);
        return {
            id: `notif_${Date.now()}_${Math.random().toString(36).substr(2,5)}`,
            message: `Bulk Import: ${student?.name} - ${cert.title}`,
            timestamp: new Date().toISOString(),
            read: false,
            studentId: cert.studentId
        };
    });
    setNotifications(prev => [...bulkNotifs, ...prev]);

    alert(`Bulk Import Successful!\n\nProcessed ${newUsers.length} Students\nAdded ${newCerts.length} Certificates`);
  };

  if (!isDataLoaded) return <div className="h-screen flex items-center justify-center">Loading...</div>;

  if (!authState.isAuthenticated || !authState.user) {
    return <Auth onLogin={handleLogin} existingUsers={users} />;
  }

  return (
    <div className="font-sans">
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
      ) : (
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
      )}
    </div>
  );
};

/**
 * Sanitize certificates before sending to the server:
 * - Convert blob: URLs to idb:// (they're meaningless to the server)
 * - Keep remote URLs as-is
 */
function sanitizeCertsForSync(certificates: Certificate[]): Certificate[] {
  return certificates.map(cert => ({
    ...cert,
    attachments: cert.attachments.map(att => {
      if (att.url.startsWith('blob:')) {
        return { ...att, url: `idb://${att.id}` };
      }
      return att;
    })
  }));
}

export default App;
