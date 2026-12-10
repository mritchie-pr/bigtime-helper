export type ServiceId = "github" | "microsoft" | "bigtime";

export type ServiceStatus = {
  id: ServiceId;
  label: string;
  ok: boolean;
  /** Short machine-readable reason when not ok. */
  reason?: "not-configured" | "not-logged-in" | "rejected" | "expired" | "network" | "no-consent" | "error";
  /** Human-readable detail. Never includes tokens or passwords. */
  message: string;
  /** Command or action the user should take, if any. */
  fix?: string;
  /** A button the UI should offer, handled by the app itself. */
  action?: "sign-in";
};
