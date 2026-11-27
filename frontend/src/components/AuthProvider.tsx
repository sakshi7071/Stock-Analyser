"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ApiError, apiRequest, AUTH_UNAUTHORIZED_EVENT, type User } from "@/lib/api";

type AuthStatus = "loading" | "authenticated" | "unauthenticated" | "error";

type AuthContextValue = {
  user: User | null;
  status: AuthStatus;
  beginSignIn: () => void;
  setAuthenticated: (user: User) => void;
  setUnauthenticated: () => void;
};

const AuthContext = createContext<AuthContextValue | null>(null);
const publicPaths = new Set(["/sign-in", "/sign-up"]);

function isPublicPath(pathname: string) {
  return publicPaths.has(pathname);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [status, setStatus] = useState<AuthStatus>("loading");
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const authCheck = useRef<AbortController | null>(null);
  const isPublic = isPublicPath(pathname);

  useEffect(() => {
    const handleUnauthorized = () => {
      setUser(null);
      setStatus("unauthenticated");
    };
    window.addEventListener(AUTH_UNAUTHORIZED_EVENT, handleUnauthorized);
    return () => window.removeEventListener(AUTH_UNAUTHORIZED_EVENT, handleUnauthorized);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    authCheck.current = controller;

    apiRequest<User>("/account/me", { signal: controller.signal })
      .then((currentUser) => {
        setUser(currentUser);
        setStatus("authenticated");
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        if (cause instanceof ApiError && cause.status === 401) {
          setUser(null);
          setStatus("unauthenticated");
          return;
        }
        setError(cause instanceof Error ? cause.message : "Unable to verify your sign-in.");
        setStatus("error");
      });

    return () => {
      controller.abort();
      if (authCheck.current === controller) authCheck.current = null;
    };
  }, [retry]);

  useEffect(() => {
    if (status === "authenticated" && isPublic) router.replace("/");
    if (status === "unauthenticated" && !isPublic) router.replace("/sign-in");
  }, [isPublic, router, status]);

  const value: AuthContextValue = {
    user,
    status,
    beginSignIn: () => {
      authCheck.current?.abort();
      authCheck.current = null;
      setUser(null);
      setStatus("unauthenticated");
    },
    setAuthenticated: (authenticatedUser) => {
      authCheck.current?.abort();
      authCheck.current = null;
      setUser(authenticatedUser);
      setError("");
      setStatus("authenticated");
    },
    setUnauthenticated: () => {
      authCheck.current?.abort();
      authCheck.current = null;
      setUser(null);
      setError("");
      setStatus("unauthenticated");
    },
  };

  if (!isPublic && status === "loading") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#f5f7fb] px-5">
        <p role="status" className="text-sm text-slate-500">Checking your sign-in…</p>
      </main>
    );
  }

  if (!isPublic && status === "error") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#f5f7fb] px-5">
        <section role="alert" className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-7 text-center shadow-sm">
          <h1 className="text-lg font-semibold text-slate-900">Unable to verify your sign-in</h1>
          <p className="mt-2 text-sm text-slate-500">{error}</p>
          <button
            type="button"
            onClick={() => {
              setError("");
              setStatus("loading");
              setRetry((current) => current + 1);
            }}
            className="mt-5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-blue-700"
          >
            Try again
          </button>
        </section>
      </main>
    );
  }

  if (!isPublic && status === "unauthenticated") return null;

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within AuthProvider.");
  return context;
}
