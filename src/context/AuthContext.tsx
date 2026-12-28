import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import { api, ApiError } from '../lib/api';
import type { ClinicRole, ClinicModule } from '../lib/role-config';
import { ROLE_CONFIG } from '../lib/role-config';
import toast from 'react-hot-toast';

export interface SafeUser {
  id: string;
  username: string;
  name: string; // added for UI compatibility
  role: ClinicRole;
  staffId?: string;
  staff?: {
    id: string;
    name: string;
    phone?: string;
    permissions?: ClinicModule[] | null;
  };
  permissions?: ClinicModule[];
}

export function computeEffectivePermissions(role: ClinicRole, staffPermissions?: ClinicModule[] | null): ClinicModule[] {
  const roleDefault = ROLE_CONFIG[role]?.permissions || [];
  if (staffPermissions !== null && staffPermissions !== undefined && Array.isArray(staffPermissions)) {
    const set = new Set<ClinicModule>(staffPermissions);

    // Invariant: Reports is strictly Head Doctor only
    if (role !== 'Head Doctor') {
      set.delete('Reports');
    }

    // Invariant: Lab is strictly hidden for Duty Doctor, Appointments is enabled
    if (role === 'Duty Doctor') {
      set.delete('Lab');
      set.add('Appointments');
    }

    if (role === 'Head Doctor') {
      set.add('Staff Management');
      set.add('Dashboard');
    }

    // Sub-modules linked to visible sidebar menu modules
    if (set.has('Queue')) {
      set.add('Doctor Workspace');
      set.add('Prescriptions');
    }
    if (set.has('Reception Desk')) {
      (['Appointments', 'Billing', 'Payments', 'Dispensing'] as ClinicModule[]).forEach(sub => {
        set.add(sub);
      });
    }

    return Array.from(set);
  }
  return roleDefault;
}

interface AuthContextType {
  currentUser: SafeUser | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  login: (username: string, password?: string) => Promise<{ success: boolean; error?: string; user?: SafeUser }>;
  logout: () => Promise<void>;
  refreshSession: () => Promise<void>;
  updateProfile: (data: { name: string; phone?: string }) => Promise<{ success: boolean; error?: string }>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<{ success: boolean; error?: string }>;
}

const AuthContext = createContext<AuthContextType | null>(null);

const IDLE_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes of user inactivity
const KEEP_ALIVE_INTERVAL_MS = 5 * 60 * 1000; // Refresh backend 30m session every 5m while active
const ACTIVITY_WRITE_THROTTLE_MS = 10 * 1000;
const ACTIVITY_STORAGE_KEY = 'dc_last_activity_at';

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [currentUser, setCurrentUser] = useState<SafeUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const currentUserRef = useRef<SafeUser | null>(null);
  const expiryToastCooldownRef = useRef<number>(0);
  const lastActivityRef = useRef<number>(0);
  const lastStorageWriteRef = useRef<number>(0);
  const lastKeepAliveRef = useRef<number>(0);
  const isLoggingOutIdleRef = useRef<boolean>(false);

  useEffect(() => {
    currentUserRef.current = currentUser;
  }, [currentUser]);

  // Automatically log out open tabs if backend reports 401 (expired or revoked JWT)
  useEffect(() => {
    const handleUnauthorized = () => {
      if (!currentUserRef.current) return;
      currentUserRef.current = null;
      setCurrentUser(null);
      const now = Date.now();
      if (now - expiryToastCooldownRef.current > 5000) {
        expiryToastCooldownRef.current = now;
        toast.error('Your session has expired. Please log in again.');
      }
    };

    window.addEventListener('dental:unauthorized', handleUnauthorized);
    return () => window.removeEventListener('dental:unauthorized', handleUnauthorized);
  }, []);

  const fetchAndSetSession = async (): Promise<boolean> => {
    try {
      const data = await api.get<{ user: SafeUser }>('/api/auth/me');
      const permissions = computeEffectivePermissions(data.user.role, data.user.staff?.permissions);
      const userWithUiName: SafeUser = {
        ...data.user,
        name: data.user.staff?.name || data.user.username,
        permissions
      };
      currentUserRef.current = userWithUiName;
      setCurrentUser(userWithUiName);
      return true;
    } catch {
      currentUserRef.current = null;
      setCurrentUser(null);
      return false;
    }
  };

  const refreshSession = async () => {
    await fetchAndSetSession();
  };

  // Restore session on mount
  useEffect(() => {
    async function restoreSession() {
      try {
        const storedActivityRaw = localStorage.getItem(ACTIVITY_STORAGE_KEY);
        const storedActivity = storedActivityRaw ? parseInt(storedActivityRaw, 10) : NaN;
        if (!isNaN(storedActivity) && Date.now() - storedActivity >= IDLE_TIMEOUT_MS) {
          await api.post('/api/auth/logout').catch(() => { });
          localStorage.removeItem(ACTIVITY_STORAGE_KEY);
          currentUserRef.current = null;
          setCurrentUser(null);
          return;
        }
        const ok = await fetchAndSetSession();
        if (ok) {
          const now = Date.now();
          lastActivityRef.current = now;
          lastKeepAliveRef.current = now;
          localStorage.setItem(ACTIVITY_STORAGE_KEY, String(now));
        } else {
          localStorage.removeItem(ACTIVITY_STORAGE_KEY);
        }
      } finally {
        setIsLoading(false);
      }
    }
    restoreSession();
  }, []);

  // Make sure no localStorage auth remains
  useEffect(() => {
    localStorage.removeItem('dc_v2_user');
  }, []);

  const logoutDueToIdle = async () => {
    if (!currentUserRef.current || isLoggingOutIdleRef.current) return;
    isLoggingOutIdleRef.current = true;
    try {
      await api.post('/api/auth/logout').catch(() => { });
    } finally {
      localStorage.removeItem(ACTIVITY_STORAGE_KEY);
      currentUserRef.current = null;
      setCurrentUser(null);
      isLoggingOutIdleRef.current = false;
      const now = Date.now();
      if (now - expiryToastCooldownRef.current > 5000) {
        expiryToastCooldownRef.current = now;
        toast.error('You have been logged out due to 30 minutes of inactivity.');
      }
    }
  };

  const activeUserId = currentUser?.id;

  // Enforce 30-minute idle auto-logout based on real user activity (ignoring background polling)
  useEffect(() => {
    if (!activeUserId) return;
    if (!lastActivityRef.current) lastActivityRef.current = Date.now();
    if (!lastKeepAliveRef.current) lastKeepAliveRef.current = Date.now();

    const getEffectiveLastActivity = () => {
      const storedRaw = localStorage.getItem(ACTIVITY_STORAGE_KEY);
      const stored = storedRaw ? parseInt(storedRaw, 10) : NaN;
      return !isNaN(stored) ? Math.max(lastActivityRef.current, stored) : lastActivityRef.current;
    };

    const checkIdleExpiry = (): boolean => {
      if (Date.now() - getEffectiveLastActivity() >= IDLE_TIMEOUT_MS) {
        void logoutDueToIdle();
        return true;
      }
      return false;
    };

    const handleUserActivity = () => {
      if (!currentUserRef.current) return;
      // If already idle >= 30m before this interaction, log out immediately
      if (checkIdleExpiry()) return;

      const now = Date.now();
      lastActivityRef.current = now;

      if (now - lastStorageWriteRef.current >= ACTIVITY_WRITE_THROTTLE_MS) {
        lastStorageWriteRef.current = now;
        try {
          localStorage.setItem(ACTIVITY_STORAGE_KEY, String(now));
        } catch {
          // Ignore storage quota errors
        }
      }

      if (now - lastKeepAliveRef.current >= KEEP_ALIVE_INTERVAL_MS) {
        lastKeepAliveRef.current = now;
        api.post('/api/auth/keep-alive').catch((err) => {
          if (!(err instanceof ApiError && err.status === 401)) {
            lastKeepAliveRef.current = now - KEEP_ALIVE_INTERVAL_MS;
          }
        });
      }
    };

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        checkIdleExpiry();
      }
    };

    const handleStorageSync = (e: StorageEvent) => {
      if (e.key === ACTIVITY_STORAGE_KEY) {
        if (e.newValue === null && currentUserRef.current) {
          currentUserRef.current = null;
          setCurrentUser(null);
        } else if (e.newValue) {
          const ts = parseInt(e.newValue, 10);
          if (!isNaN(ts) && ts > lastActivityRef.current) {
            lastActivityRef.current = ts;
          }
        }
      }
    };

    const activityEvents: (keyof WindowEventMap)[] = [
      'mousemove',
      'mousedown',
      'keydown',
      'scroll',
      'touchstart',
      'click'
    ];
    activityEvents.forEach((evt) => window.addEventListener(evt, handleUserActivity, { passive: true }));
    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('storage', handleStorageSync);

    const idleCheckTimer = setInterval(checkIdleExpiry, 15000);

    return () => {
      activityEvents.forEach((evt) => window.removeEventListener(evt, handleUserActivity));
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('storage', handleStorageSync);
      clearInterval(idleCheckTimer);
    };
  }, [activeUserId]);

  const login = async (username: string, password?: string) => {
    try {
      const data = await api.post<{ message: string, user: SafeUser }>('/api/auth/login', { username, password });
      const permissions = computeEffectivePermissions(data.user.role, data.user.staff?.permissions);
      const userWithUiName: SafeUser = {
        ...data.user,
        name: data.user.staff?.name || data.user.username,
        permissions
      };
      const now = Date.now();
      lastActivityRef.current = now;
      lastKeepAliveRef.current = now;
      lastStorageWriteRef.current = now;
      try {
        localStorage.setItem(ACTIVITY_STORAGE_KEY, String(now));
      } catch {
        // Ignore storage errors
      }
      setCurrentUser(userWithUiName);
      return { success: true, user: userWithUiName };
    } catch (err) {
      if (err instanceof ApiError) {
        return { success: false, error: err.message };
      }
      return { success: false, error: 'Network Error' };
    }
  };

  const logout = async () => {
    try {
      await api.post('/api/auth/logout');
    } catch (err) {
      console.error('Logout error', err);
    }
    try {
      localStorage.removeItem(ACTIVITY_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
    setCurrentUser(null);
  };

  const updateProfile = async (data: { name: string; phone?: string }) => {
    try {
      await api.put('/api/auth/profile', data);
      await refreshSession();
      return { success: true };
    } catch (err: any) {
      if (err instanceof ApiError) {
        return { success: false, error: err.message };
      }
      return { success: false, error: err.message || 'Failed to update profile' };
    }
  };

  const changePassword = async (currentPassword: string, newPassword: string) => {
    try {
      await api.put('/api/auth/change-password', { currentPassword, newPassword });
      return { success: true };
    } catch (err: any) {
      if (err instanceof ApiError) {
        return { success: false, error: err.message };
      }
      return { success: false, error: err.message || 'Failed to change password' };
    }
  };

  return (
    <AuthContext.Provider value={{
      currentUser,
      isAuthenticated: !!currentUser,
      isLoading,
      login,
      logout,
      refreshSession,
      updateProfile,
      changePassword
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
