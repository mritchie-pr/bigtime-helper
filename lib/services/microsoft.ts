import type { ServiceStatus } from "@/lib/status";

// Placeholder: the MSAL sign-in and token cache are the next milestone.
export async function checkMicrosoft(): Promise<ServiceStatus> {
  const base = { id: "microsoft", label: "Microsoft (Outlook)" } as const;
  if (!process.env.MS_CLIENT_ID || !process.env.MS_TENANT_ID) {
    return {
      ...base,
      ok: false,
      reason: "not-configured",
      message: "MS_CLIENT_ID / MS_TENANT_ID are not set in .env.local.",
      fix: "Copy .env.example to .env.local and fill in the Entra app IDs.",
    };
  }
  return {
    ...base,
    ok: false,
    reason: "not-logged-in",
    message: "Microsoft sign-in is not implemented yet.",
  };
}
