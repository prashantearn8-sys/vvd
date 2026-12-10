/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { createContext, useContext, useEffect, useState, useCallback } from "react";
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from "firebase/auth";
import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  writeBatch,
  onSnapshot,
  serverTimestamp,
} from "firebase/firestore";
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from "../firebase";
import { useToast } from "./ToastContext";

// Validation constants synchronized verbatim with firebase-blueprint.json
export const UID_MAX_LENGTH = 128;
export const UID_PATTERN = /^[a-zA-Z0-9_\-]+$/;
export const DISPLAY_NAME_MIN_LENGTH = 1;
export const DISPLAY_NAME_MAX_LENGTH = 100;
export const PHOTO_URL_MAX_LENGTH = 500;
export const FAVORITE_TOOLS_MAX_LENGTH = 500;
export const EMAIL_MIN_LENGTH = 3;
export const EMAIL_MAX_LENGTH = 254;

export interface UserProfileData {
  uid: string;
  displayName: string;
  photoURL: string;
  favoriteTools: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UserPrivateInfoData {
  uid: string;
  email: string;
  updatedAt?: unknown;
}

interface AuthContextValue {
  user: User | null;
  profile: UserProfileData | null;
  privateInfo: UserPrivateInfoData | null;
  isAuthReady: boolean;
  isSigningIn: boolean;
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

function sanitizeDisplayName(raw: string | null | undefined): string {
  const cleaned = (raw || "Operator").trim().slice(0, DISPLAY_NAME_MAX_LENGTH);
  return cleaned.length >= DISPLAY_NAME_MIN_LENGTH ? cleaned : "Operator";
}

function sanitizePhotoURL(raw: string | null | undefined): string {
  return (raw || "").trim().slice(0, PHOTO_URL_MAX_LENGTH);
}

function sanitizeEmail(raw: string | null | undefined): string {
  return (raw || "").trim().slice(0, EMAIL_MAX_LENGTH);
}

function extractGooglePhotoURL(firebaseUser: User): string {
  const providerPhoto = firebaseUser.providerData?.find((p) => p?.photoURL)?.photoURL;
  return sanitizePhotoURL(firebaseUser.photoURL || providerPhoto);
}

function formatSignInError(error: unknown): string {
  const errCode = (error as { code?: string })?.code || "";
  switch (errCode) {
    case "auth/popup-blocked":
      return "Sign-in popup was blocked by your browser. Please allow popups for this site and try again.";
    case "auth/unauthorized-domain":
      return `This domain (${window.location.hostname}) is not authorized in Firebase Authentication settings.`;
    case "auth/operation-not-supported-in-this-environment":
      return "Google Sign-In popup is not supported in this browser environment. Try opening the app in a standard browser tab.";
    case "auth/network-request-failed":
      return "Network error during Google Sign-In. Check your internet connection and try again.";
    case "auth/internal-error":
      return "Google Sign-In encountered an internal error. Try allowing third-party cookies/popups or opening the app in a new tab.";
    default:
      return error instanceof Error ? error.message : "Google Sign-In could not be completed.";
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfileData | null>(null);
  const [privateInfo, setPrivateInfo] = useState<UserPrivateInfoData | null>(null);
  const [isAuthReady, setIsAuthReady] = useState<boolean>(false);
  const [isSigningIn, setIsSigningIn] = useState<boolean>(false);
  const { showToast: addToast } = useToast();

  // Ensure user documents exist in Firestore on sign-in
  const ensureUserRecords = useCallback(async (firebaseUser: User) => {
    const uid = firebaseUser.uid;
    if (!uid || uid.length > UID_MAX_LENGTH || !UID_PATTERN.test(uid)) {
      return;
    }

    const userDocPath = `users/${uid}`;
    const userDocRef = doc(db, "users", uid);
    const privateDocRef = doc(db, "users", uid, "private", "info");

    try {
      const existingSnap = await getDoc(userDocRef);
      const safePhotoURL = extractGooglePhotoURL(firebaseUser);

      if (!existingSnap.exists()) {
        if (!firebaseUser.emailVerified) {
          return;
        }
        const batch = writeBatch(db);
        const safeDisplayName = sanitizeDisplayName(
          firebaseUser.displayName || firebaseUser.email?.split("@")[0]
        );
        const safeEmail = sanitizeEmail(firebaseUser.email);

        batch.set(userDocRef, {
          uid,
          displayName: safeDisplayName,
          photoURL: safePhotoURL,
          favoriteTools: "",
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        if (safeEmail.length >= EMAIL_MIN_LENGTH) {
          batch.set(privateDocRef, {
            uid,
            email: safeEmail,
            updatedAt: serverTimestamp(),
          });
        }

        await batch.commit();
      } else {
        const existingData = existingSnap.data() as Partial<UserProfileData>;
        if (safePhotoURL && existingData.photoURL !== safePhotoURL) {
          await updateDoc(userDocRef, {
            photoURL: safePhotoURL,
            updatedAt: serverTimestamp(),
          });
        }

        const privSnap = await getDoc(privateDocRef);
        const safeEmail = sanitizeEmail(firebaseUser.email);
        if (!privSnap.exists() && firebaseUser.emailVerified && safeEmail.length >= EMAIL_MIN_LENGTH) {
          await setDoc(privateDocRef, {
            uid,
            email: safeEmail,
            updatedAt: serverTimestamp(),
          });
        }
      }
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.WRITE, userDocPath);
      } catch {
        // Logged by handleFirestoreError
      }
    }
  }, []);

  // Always subscribe to Firebase Auth state so IndexedDB sessions restore reliably
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      if (currentUser) {
        setUser(currentUser);
        setIsAuthReady(true);
        void ensureUserRecords(currentUser);
      } else {
        setUser(null);
        setProfile(null);
        setPrivateInfo(null);
        setIsAuthReady(true);
      }
    });

    return () => unsubscribe();
  }, [ensureUserRecords]);

  // Attach profile listener when authenticated
  useEffect(() => {
    if (!isAuthReady || !user) {
      setProfile(null);
      setPrivateInfo(null);
      return;
    }

    const uid = user.uid;
    if (!uid || uid.length > UID_MAX_LENGTH || !UID_PATTERN.test(uid)) {
      return;
    }

    const userDocPath = `users/${uid}`;
    const unsubProfile = onSnapshot(
      doc(db, "users", uid),
      (snap) => {
        if (snap.exists()) {
          setProfile(snap.data() as UserProfileData);
        }
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.GET, userDocPath);
        } catch {
          // Handled and logged
        }
      }
    );

    return () => unsubProfile();
  }, [isAuthReady, user]);

  // Attach private info listener only once parent profile document exists (prevents race condition with exists() rule)
  useEffect(() => {
    if (!isAuthReady || !user || !profile) {
      setPrivateInfo(null);
      return;
    }

    const uid = user.uid;
    if (!uid || uid.length > UID_MAX_LENGTH || !UID_PATTERN.test(uid)) {
      return;
    }

    const privateDocPath = `users/${uid}/private/info`;
    const unsubPrivate = onSnapshot(
      doc(db, "users", uid, "private", "info"),
      (snap) => {
        if (snap.exists()) {
          setPrivateInfo(snap.data() as UserPrivateInfoData);
        }
      },
      (error) => {
        try {
          handleFirestoreError(error, OperationType.GET, privateDocPath);
        } catch {
          // Handled and logged
        }
      }
    );

    return () => unsubPrivate();
  }, [isAuthReady, user, profile]);

  const signInWithGoogle = useCallback(async () => {
    if (isSigningIn) return;
    setIsSigningIn(true);
    try {
      // Call signInWithPopup synchronously with zero awaits beforehand so browsers preserve the user-gesture window
      const result = await signInWithPopup(auth, googleProvider);
      if (result.user) {
        setUser(result.user);
        setIsAuthReady(true);
        void ensureUserRecords(result.user);
        addToast(
          `Signed in as ${result.user.displayName || result.user.email || "Operator"}`,
          "success"
        );
      }
    } catch (error: unknown) {
      const errCode = (error as { code?: string })?.code || "";
      if (errCode !== "auth/popup-closed-by-user" && errCode !== "auth/cancelled-popup-request") {
        addToast(formatSignInError(error), "error");
      }
    } finally {
      setIsSigningIn(false);
    }
  }, [isSigningIn, addToast, ensureUserRecords]);

  const signOutUser = useCallback(async () => {
    try {
      await signOut(auth);
      setUser(null);
      setProfile(null);
      setPrivateInfo(null);
      addToast("Signed out of MONO-TRANSCODER", "info");
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "Failed to sign out.";
      addToast(message, "error");
    }
  }, [addToast]);

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        privateInfo,
        isAuthReady,
        isSigningIn,
        signInWithGoogle,
        signOutUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return ctx;
}
