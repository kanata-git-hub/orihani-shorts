import React, { createContext, useContext, useEffect, useState } from 'react';
import { bindAccount } from '../accountSession';
import { watchApproval } from '../approval';
import { auth } from '../lib/firebase';
import { onAuthStateChanged, User, signInWithPopup, GoogleAuthProvider, signOut } from 'firebase/auth';

interface AuthContextType {
  user: User | null;
  isAdmin: boolean;
  isApproved: boolean;
  loading: boolean;
  login: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({} as AuthContextType);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [isApproved, setApproved] = useState(false);

  useEffect(() => {
    let stopApproval = () => {};
    let version = 0;
    const unsubscribe = onAuthStateChanged(auth, (u) => {
      stopApproval();
      const current = ++version;
      setApproved(false);
      if (!bindAccount(auth.app.options.projectId || '', u?.uid ?? null)) {
        // Drop the old React tree and its in-memory previews before the next
        // account can open this page. A reload creates a fresh storage binding.
        setUser(null);
        setLoading(true);
        window.location.reload();
        return;
      }
      setUser(u);
      setLoading(true);
      stopApproval = watchApproval(u, approved => {
        if (version !== current) return;
        setApproved(approved);
        setLoading(false);
      });
    });
    return () => { version++; stopApproval(); unsubscribe(); };
  }, []);

  const login = async () => {
    const provider = new GoogleAuthProvider();
    try {
      await signInWithPopup(auth, provider);
    } catch (error: any) {
      if (error.code === 'auth/unauthorized-domain') {
        alert("Firebase Console에 도메인을 추가해야 합니다.\n(Authentication > Settings > Authorized domains)");
      } else {
        console.error("Login failed:", error);
      }
    }
  };

  const logout = () => signOut(auth);

  const isAdmin = !!user?.emailVerified && user.email?.toLowerCase() === 'kanata840@gmail.com';

  return (
    <AuthContext.Provider value={{ user, isAdmin, isApproved, loading, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
