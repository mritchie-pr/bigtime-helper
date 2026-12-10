/**
 * Pulls a ticket number out of a branch name or commit/PR text.
 * Patterns are generic on purpose: "23192-some-branch", "feature/23192-x", "owner/repo#23192 text", "#23192".
 */
export function extractTicket(...texts: (string | undefined)[]): string | undefined {
  for (const t of texts) {
    if (!t) continue;
    const hash = /#(\d{3,})/.exec(t);
    if (hash) return hash[1];
    const lead = /(?:^|\/)(\d{3,})(?:[-_]|$)/.exec(t);
    if (lead) return lead[1];
  }
  return undefined;
}
