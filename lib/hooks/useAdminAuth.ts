'use client';

import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';

// Session timeout in milliseconds (30 minutes)
const SESSION_TIMEOUT = 30 * 60 * 1000;
const SESSION_KEY = 'adminSession';

interface AdminSession {
  token: string;
  expiresAt: number;
}

export function useAdminAuth() {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const router = useRouter();

  const clearSession = useCallback(() => {
    sessionStorage.removeItem(SESSION_KEY);
    setIsAuthenticated(false);
  }, []);

  const checkAuth = useCallback(() => {
    try {
      const sessionData = sessionStorage.getItem(SESSION_KEY);
      if (!sessionData) {
        setIsAuthenticated(false);
        setIsLoading(false);
        return;
      }

      const session: AdminSession = JSON.parse(sessionData);

      // Check if session has expired
      if (Date.now() > session.expiresAt) {
        clearSession();
        setIsLoading(false);
        return;
      }

      setIsAuthenticated(true);
    } catch {
      clearSession();
    }
    setIsLoading(false);
  }, [clearSession]);

  useEffect(() => {
    checkAuth();

    // Set up periodic session check
    const interval = setInterval(checkAuth, 60000); // Check every minute
    return () => clearInterval(interval);
  }, [checkAuth]);

  const login = async (username: string, password: string): Promise<boolean> => {
    // Validate credentials against server by making a test request
    // This ensures credentials are verified server-side, not client-side
    const token = btoa(`${username}:${password}`);

    try {
      const response = await fetch('/api/admin/stats', {
        headers: {
          Authorization: `Basic ${token}`,
        },
      });

      if (response.ok) {
        // Store session in sessionStorage (not localStorage) with expiration
        const session: AdminSession = {
          token,
          expiresAt: Date.now() + SESSION_TIMEOUT,
        };
        sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
        setIsAuthenticated(true);
        return true;
      }
    } catch (error) {
      console.error('Login failed:', error);
    }

    return false;
  };

  const logout = useCallback(() => {
    clearSession();
    router.push('/admin/login');
  }, [clearSession, router]);

  const getAuthHeader = useCallback((): string | null => {
    try {
      const sessionData = sessionStorage.getItem(SESSION_KEY);
      if (!sessionData) return null;

      const session: AdminSession = JSON.parse(sessionData);

      // Check expiration
      if (Date.now() > session.expiresAt) {
        clearSession();
        return null;
      }

      // Extend session on activity
      session.expiresAt = Date.now() + SESSION_TIMEOUT;
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));

      return `Basic ${session.token}`;
    } catch {
      return null;
    }
  }, [clearSession]);

  const refreshSession = useCallback(() => {
    try {
      const sessionData = sessionStorage.getItem(SESSION_KEY);
      if (!sessionData) return;

      const session: AdminSession = JSON.parse(sessionData);
      session.expiresAt = Date.now() + SESSION_TIMEOUT;
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
    } catch {
      // Ignore refresh errors
    }
  }, []);

  return { isAuthenticated, isLoading, login, logout, getAuthHeader, refreshSession };
}
