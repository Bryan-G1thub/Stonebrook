import { cert, getApps, initializeApp, type App } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";

type ServiceAccountFields = {
  project_id: string;
  client_email: string;
  private_key: string;
};

function readServiceAccount(): ServiceAccountFields | null {
  const json = process.env.FIREBASE_ADMIN_JSON?.trim();
  if (json) {
    try {
      let parsed: unknown = JSON.parse(json);
      // Accidental double-encoding in Vercel
      if (typeof parsed === "string") parsed = JSON.parse(parsed);
      const obj = parsed as Record<string, unknown>;
      const projectId = String(obj.project_id || "");
      const clientEmail = String(obj.client_email || "");
      let privateKey = String(obj.private_key || "");
      privateKey = privateKey.replace(/\\n/g, "\n");
      if (projectId && clientEmail && privateKey) {
        return {
          project_id: projectId,
          client_email: clientEmail,
          private_key: privateKey,
        };
      }
    } catch {
      return null;
    }
  }

  const projectId = process.env.FIREBASE_ADMIN_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_ADMIN_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_ADMIN_PRIVATE_KEY?.replace(
    /\\n/g,
    "\n",
  );
  if (projectId && clientEmail && privateKey) {
    return {
      project_id: projectId,
      client_email: clientEmail,
      private_key: privateKey,
    };
  }
  return null;
}

export function adminConfigured() {
  return readServiceAccount() !== null;
}

function adminApp(): App {
  const existing = getApps()[0];
  if (existing) return existing;
  const account = readServiceAccount();
  if (!account) {
    throw new Error(
      "Firebase Admin is not configured. Check FIREBASE_ADMIN_JSON (must be valid JSON).",
    );
  }
  return initializeApp({
    credential: cert({
      projectId: account.project_id,
      clientEmail: account.client_email,
      privateKey: account.private_key,
    }),
  });
}

export function adminDb(): Firestore {
  return getFirestore(adminApp());
}

export async function verifyFirebaseIdToken(idToken: string) {
  // Lazy-load auth so OAuth callback / status don't pull jose (ESM) via jwks-rsa.
  const { getAuth } = await import("firebase-admin/auth");
  return getAuth(adminApp()).verifyIdToken(idToken);
}
