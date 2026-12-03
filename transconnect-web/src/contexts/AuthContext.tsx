'use client';
import React, { createContext, useContext, useEffect, useState } from 'react';
import { isAxiosError } from 'axios';
import { authApi, clearAuth0AccessToken, loadAuth0AccessToken } from '@/lib/api';

interface User {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  role: string;
}

type ProfileIdentity = { email: string; firstName: string; lastName: string };
type AuthResult = { user: User; token?: string; verificationRequired?: boolean };
type RegisterData = {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  password: string;
  role?: string;
};
type AuthErrorResponse = { code?: string; identity?: Partial<ProfileIdentity> };

interface AuthContextType {
  user: User | null;
  loading: boolean;
  profileSetupRequired: boolean;
  accountLinkingRequired: boolean;
  profileIdentity: ProfileIdentity | null;
  login: (email: string, password: string) => Promise<AuthResult>;
  register: (userData: RegisterData) => Promise<AuthResult>;
  completeProfile: (profile: { firstName: string; lastName: string; phone: string }) => Promise<void>;
  logout: () => void;
  isAuthenticated: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [profileSetupRequired, setProfileSetupRequired] = useState(false);
  const [accountLinkingRequired, setAccountLinkingRequired] = useState(false);
  const [profileIdentity, setProfileIdentity] = useState<ProfileIdentity | null>(null);

  useEffect(() => {
    let active = true;
    const initializeAuth = async () => {
      let auth0AccountLinkingRequired = false;
      try {
        try {
          const accessToken = await loadAuth0AccessToken();
          if (accessToken) {
            const session = await authApi.getSession();
            if (active) {
              setUser(session.user);
              setAccountLinkingRequired(false);
            }
            return;
          }
        } catch (error: unknown) {
          const response = isAxiosError<AuthErrorResponse>(error) ? error.response : undefined;
          if (response?.data?.code === 'PROFILE_SETUP_REQUIRED') {
            const identity = response.data.identity;
            if (active) {
              setProfileSetupRequired(true);
              setProfileIdentity({
                email: identity?.email || '',
                firstName: identity?.firstName || '',
                lastName: identity?.lastName || '',
              });
              if (window.location.pathname !== '/complete-profile') {
                window.location.replace('/complete-profile');
              }
            }
            return;
          }
          auth0AccountLinkingRequired = response?.data?.code === 'ACCOUNT_LINKING_REQUIRED';
          if (response?.status !== 401 && response?.status !== 403) {
            console.error('Unable to initialize the Auth0 session:', error);
          }
          clearAuth0AccessToken();
        }

        if (authApi.getToken()) {
          const session = await authApi.getSession();
          if (active) {
            setUser(session.user);
            setAccountLinkingRequired(false);
          }
        } else if (active) {
          setUser(null);
          setAccountLinkingRequired(auth0AccountLinkingRequired);
        }
      } catch (error) {
        console.error('Unable to initialize the TransConnect session:', error);
        authApi.logout();
        if (active) {
          setUser(null);
          setAccountLinkingRequired(auth0AccountLinkingRequired);
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    void initializeAuth();
    return () => {
      active = false;
    };
  }, []);

  const login = async (email: string, password: string): Promise<AuthResult> => {
    const result = await authApi.login(email, password);
    setUser(result.user);
    setAccountLinkingRequired(false);
    return result;
  };

  const register = async (userData: RegisterData): Promise<AuthResult> => {
    const result = await authApi.register(userData);
    setUser(result.user);
    setAccountLinkingRequired(false);
    return result;
  };

  const completeProfile = async (profile: { firstName: string; lastName: string; phone: string }) => {
    const result = await authApi.completeAuth0Profile(profile);
    setUser(result.user);
    setProfileSetupRequired(false);
    setAccountLinkingRequired(false);
    setProfileIdentity(null);
  };

  const logout = () => {
    authApi.logout();
    clearAuth0AccessToken();
    setUser(null);
    setProfileSetupRequired(false);
    setAccountLinkingRequired(false);
    setProfileIdentity(null);
    if (typeof window !== 'undefined') {
      window.location.assign('/auth/logout');
    }
  };

  const value = {
    user,
    loading,
    profileSetupRequired,
    accountLinkingRequired,
    profileIdentity,
    login,
    register,
    completeProfile,
    logout,
    isAuthenticated: !!user,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
