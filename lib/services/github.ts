import { run } from "@/lib/exec";
import type { ServiceStatus } from "@/lib/status";

export async function checkGithub(): Promise<ServiceStatus> {
  const base = { id: "github", label: "GitHub" } as const;
  const auth = await run("gh", ["auth", "status"]);
  if (!auth.ok) {
    const missing = /ENOENT|not found/i.test(auth.stderr);
    return {
      ...base,
      ok: false,
      reason: missing ? "not-configured" : "not-logged-in",
      message: missing ? "The gh CLI is not installed." : "gh is not logged in.",
      fix: missing ? "brew install gh" : "gh auth login",
    };
  }
  const who = await run("gh", ["api", "user", "--jq", ".login"]);
  if (!who.ok) {
    const rateLimited = /rate limit/i.test(who.stderr);
    return {
      ...base,
      ok: false,
      reason: rateLimited ? "error" : "network",
      message: rateLimited ? "GitHub rate limit reached." : "Could not reach the GitHub API.",
    };
  }
  const expected = process.env.GITHUB_LOGIN;
  if (expected && expected.toLowerCase() !== who.stdout.toLowerCase()) {
    return {
      ...base,
      ok: false,
      reason: "rejected",
      message: `Logged in as ${who.stdout}, but GITHUB_LOGIN is ${expected}.`,
      fix: "gh auth switch",
    };
  }
  return { ...base, ok: true, message: `Logged in as ${who.stdout}.` };
}
