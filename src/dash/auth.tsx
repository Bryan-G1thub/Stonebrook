"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  type User,
} from "firebase/auth";
import {
  inventoryAuth,
  isFirebaseConfigured,
} from "@/turbo-inventory/firebase";
import { ThemeToggle } from "@/dash/theme";

type DashAuthValue = {
  user: User | null;
  ready: boolean;
  configError: string | null;
  signOutUser: () => Promise<void>;
};

const DashAuthContext = createContext<DashAuthValue | null>(null);

export function useDashAuth() {
  const value = useContext(DashAuthContext);
  if (!value) throw new Error("useDashAuth must be used inside DashAuthProvider");
  return value;
}

export function DashAuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [configError, setConfigError] = useState<string | null>(null);

  useEffect(() => {
    if (!isFirebaseConfigured()) {
      setConfigError("Firebase is not configured on this server.");
      setReady(true);
      return;
    }
    return onAuthStateChanged(inventoryAuth(), (next) => {
      setUser(next);
      setReady(true);
    });
  }, []);

  const value: DashAuthValue = {
    user,
    ready,
    configError,
    signOutUser: () => signOut(inventoryAuth()),
  };

  return (
    <DashAuthContext.Provider value={value}>{children}</DashAuthContext.Provider>
  );
}

function signInMessage(error: unknown) {
  const code =
    typeof error === "object" && error && "code" in error
      ? String(error.code)
      : "";
  if (
    code === "auth/invalid-credential" ||
    code === "auth/wrong-password" ||
    code === "auth/user-not-found" ||
    code === "auth/invalid-email"
  ) {
    return "That email or password doesn't match the Firebase user.";
  }
  if (code === "auth/too-many-requests") {
    return "Too many tries. Wait a minute and try again.";
  }
  if (code === "auth/network-request-failed") {
    return "Can't reach Firebase right now.";
  }
  return "Sign-in failed.";
}

export function DashSignIn() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    setPending(true);
    try {
      await signInWithEmailAndPassword(inventoryAuth(), email.trim(), password);
    } catch (caught) {
      setError(signInMessage(caught));
      setPending(false);
    }
  };

  return (
    <main className="min-h-dvh bg-zinc-50 text-zinc-900">
      <form
        onSubmit={submit}
        className="mx-auto flex min-h-dvh max-w-lg flex-col px-4 pt-[max(1.5rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]"
      >
        <div className="flex items-start justify-between gap-3">
          <p className="text-xs font-medium tracking-[0.16em] text-zinc-400 uppercase">
            Turbo
          </p>
          <ThemeToggle />
        </div>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">Sign in</h1>
        <p className="mt-2 text-sm text-zinc-500">
          Same login as inventory.
        </p>

        <label className="mt-8 block text-sm text-zinc-500" htmlFor="dash-email">
          Email
        </label>
        <input
          id="dash-email"
          type="email"
          autoComplete="email"
          inputMode="email"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-3 text-base outline-none focus:border-zinc-900"
        />

        <label className="mt-5 block text-sm text-zinc-500" htmlFor="dash-password">
          Password
        </label>
        <input
          id="dash-password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-3 text-base outline-none focus:border-zinc-900"
        />

        {error && <p className="mt-4 text-sm text-red-600">{error}</p>}

        <button
          type="submit"
          disabled={pending}
          className="mt-auto rounded-2xl bg-zinc-900 py-4 text-base font-medium text-white disabled:bg-zinc-300"
        >
          {pending ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </main>
  );
}

export function DashAuthGate({ children }: { children: ReactNode }) {
  const { user, ready, configError } = useDashAuth();

  if (!ready) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-zinc-50 text-sm text-zinc-400">
        Loading…
      </main>
    );
  }

  if (configError) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-lg flex-col justify-center bg-zinc-50 px-4 text-zinc-900">
        <h1 className="text-xl font-semibold">Dash is offline</h1>
        <p className="mt-3 text-sm leading-6 text-zinc-600">{configError}</p>
      </main>
    );
  }

  if (!user) return <DashSignIn />;
  return <>{children}</>;
}
