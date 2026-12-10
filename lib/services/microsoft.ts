import path from "node:path";
import { mkdir } from "node:fs/promises";
import {
  PublicClientApplication,
  LogLevel,
  type AccountInfo,
  type Configuration,
} from "@azure/msal-node";
import {
  DataProtectionScope,
  PersistenceCreator,
  PersistenceCachePlugin,
} from "@azure/msal-node-extensions";
import { run } from "@/lib/exec";
import type { ServiceStatus } from "@/lib/status";

export const GRAPH_SCOPES = ["Calendars.Read", "User.Read", "offline_access"];

type Pending = { startedAt: number; error?: string };
const g = globalThis as unknown as { __msal?: Promise<PublicClientApplication>; __msPending?: Pending | null };

function configured() {
  return Boolean(process.env.MS_CLIENT_ID && process.env.MS_TENANT_ID);
}

async function getApp(): Promise<PublicClientApplication> {
  if (!g.__msal) {
    g.__msal = (async () => {
      const dir = path.join(process.cwd(), "data");
      await mkdir(dir, { recursive: true });
      // The serialized token cache lives in the macOS Keychain; this file is only a change marker.
      const persistence = await PersistenceCreator.createPersistence({
        cachePath: path.join(dir, "msal-cache.marker"),
        dataProtectionScope: DataProtectionScope.CurrentUser,
        serviceName: "bigtime-helper-msal",
        accountName: "token-cache",
        usePlaintextFileOnLinux: false,
      });
      const config: Configuration = {
        auth: {
          clientId: process.env.MS_CLIENT_ID!,
          authority: `https://login.microsoftonline.com/${process.env.MS_TENANT_ID}`,
        },
        cache: { cachePlugin: new PersistenceCachePlugin(persistence) },
        system: { loggerOptions: { logLevel: LogLevel.Error, piiLoggingEnabled: false, loggerCallback: () => {} } },
      };
      return new PublicClientApplication(config);
    })();
  }
  return g.__msal;
}

async function currentAccount(app: PublicClientApplication): Promise<AccountInfo | undefined> {
  const accounts = await app.getTokenCache().getAllAccounts();
  return accounts[0];
}

/** Returns a Graph access token, refreshing silently. Throws if sign-in is needed. */
export async function getGraphToken(): Promise<string> {
  if (!configured()) throw new Error("Microsoft is not configured.");
  const app = await getApp();
  const account = await currentAccount(app);
  if (!account) throw new Error("Not signed in to Microsoft.");
  const res = await app.acquireTokenSilent({ account, scopes: GRAPH_SCOPES });
  return res.accessToken;
}

/**
 * Starts MSAL's loopback interactive sign-in. The user finishes it in their own browser on
 * Microsoft's page; this app never sees the password. Resolves immediately; poll the status.
 */
export async function startSignIn(): Promise<{ started: boolean }> {
  if (!configured()) return { started: false };
  if (g.__msPending && Date.now() - g.__msPending.startedAt < 5 * 60_000 && !g.__msPending.error) {
    return { started: true }; // already in progress
  }
  const pending: Pending = { startedAt: Date.now() };
  g.__msPending = pending;
  const app = await getApp();
  void app
    .acquireTokenInteractive({
      scopes: GRAPH_SCOPES,
      openBrowser: async (url) => {
        await run("open", [url]);
      },
      successTemplate: "<h3>Signed in. You can close this tab and return to the BigTime helper.</h3>",
      errorTemplate: "<h3>Sign-in failed: {{error}}. Close this tab and try again.</h3>",
    })
    .then(() => {
      g.__msPending = null;
    })
    .catch((e: unknown) => {
      pending.error = e instanceof Error ? e.message.slice(0, 200) : "Sign-in failed.";
    });
  return { started: true };
}

export async function signOut(): Promise<void> {
  if (!configured()) return;
  const app = await getApp();
  const account = await currentAccount(app);
  if (account) await app.getTokenCache().removeAccount(account);
  g.__msPending = null;
}

export async function checkMicrosoft(): Promise<ServiceStatus> {
  const base = { id: "microsoft", label: "Microsoft (Outlook)" } as const;
  if (!configured()) {
    return {
      ...base,
      ok: false,
      reason: "not-configured",
      message: "MS_CLIENT_ID / MS_TENANT_ID are not set in .env.local.",
      fix: "Copy .env.example to .env.local and fill in the Entra app IDs.",
    };
  }
  if (process.env.MOCK_MICROSOFT === "1") {
    return { ...base, ok: true, message: "Signed in (MOCK: no real calendar data)." };
  }
  const pending = g.__msPending;
  if (pending && !pending.error && Date.now() - pending.startedAt < 5 * 60_000) {
    return { ...base, ok: false, reason: "not-logged-in", message: "Waiting for you to finish signing in in your browser…" };
  }
  try {
    await getGraphToken();
    const app = await getApp();
    const acct = await currentAccount(app);
    return { ...base, ok: true, message: `Signed in${acct ? ` as ${acct.username}` : ""}.` };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (pending?.error) {
      return { ...base, ok: false, reason: "error", message: `Sign-in failed: ${pending.error}`, action: "sign-in" };
    }
    if (/consent|AADSTS65001|AADSTS90094|admin/i.test(msg)) {
      return { ...base, ok: false, reason: "no-consent", message: "Consent is missing or needs an admin.", action: "sign-in" };
    }
    if (/interaction_required|invalid_grant|expired|Not signed in/i.test(msg)) {
      return { ...base, ok: false, reason: "expired", message: "Not signed in (or the session expired).", action: "sign-in" };
    }
    if (/ENOTFOUND|ECONN|network|fetch/i.test(msg)) {
      return { ...base, ok: false, reason: "network", message: "Could not reach Microsoft." };
    }
    return { ...base, ok: false, reason: "error", message: "Could not check Microsoft sign-in.", action: "sign-in" };
  }
}
