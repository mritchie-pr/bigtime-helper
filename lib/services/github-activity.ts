import { run } from "@/lib/exec";
import { checkGithub } from "@/lib/services/github";
import { extractTicket } from "@/lib/derive/ticket";
import type { Approval, Commit, TicketCreated } from "@/lib/derive/derive";
import { addDays, toLocal } from "@/lib/localtime";

const API = "https://api.github.com";
const ZERO = /^0+$/;

export type GithubActivity = { commits: Commit[]; approvals: Approval[]; tickets: TicketCreated[]; anchorCommitAt?: string; warnings: string[] };

// Token comes from the gh CLI and stays in memory.
let tokenCache: string | undefined;
async function token(): Promise<string> {
  if (!tokenCache) {
    const r = await run("gh", ["auth", "token"]);
    if (!r.ok || !r.stdout) throw new Error("gh is not logged in.");
    tokenCache = r.stdout;
  }
  return tokenCache;
}

type Page<T> = { data: T; next?: string };

async function gh<T>(pathOrUrl: string): Promise<Page<T>> {
  const url = pathOrUrl.startsWith("http") ? pathOrUrl : `${API}/${pathOrUrl}`;
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${await token()}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    },
    cache: "no-store",
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`GitHub ${res.status} for ${url.replace(API, "").split("?")[0]}`);
  const link = res.headers.get("link") ?? "";
  const next = /<([^>]+)>;\s*rel="next"/.exec(link)?.[1];
  return { data: (await res.json()) as T, next };
}

async function pool<T, R>(items: T[], size: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (i < items.length) {
        const idx = i++;
        out[idx] = await fn(items[idx]);
      }
    }),
  );
  return out;
}

type Push = { timestamp: string; ref: string; before: string; after: string };
type CompareCommit = {
  sha: string;
  parents: unknown[];
  author: { login: string } | null;
  commit: { message: string; author: { date: string } };
};

async function discoverRepos(login: string, orgs: string[]): Promise<string[]> {
  const set = new Set<string>();
  let url: string | undefined = `users/${login}/events?per_page=100`;
  for (let page = 0; url && page < 3; page++) {
    const res: Page<{ repo: { name: string }; type: string }[]> = await gh(url);
    const { data, next } = res;
    for (const e of data) if (!orgs.length || orgs.some((o) => e.repo.name.startsWith(`${o}/`))) set.add(e.repo.name);
    url = next;
  }
  return [...set];
}

export async function fetchGithubActivity(rangeStart: string, rangeEnd: string): Promise<GithubActivity> {
  const warnings: string[] = [];
  // GitHub is optional: without a valid connection there are simply no GitHub events.
  if (!(await checkGithub()).ok) return { commits: [], approvals: [], tickets: [], warnings };
  const login = process.env.GITHUB_LOGIN || (await gh<{ login: string }>("user")).data.login;
  const orgs = (process.env.GITHUB_ORGS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const configured = (process.env.GITHUB_REPOS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const repos = configured.length ? configured : await discoverRepos(login, orgs);
  const lookback = addDays(rangeStart, -14); // reach back for the anchor commit

  // --- pushes -> commits ---
  const commitsBySha = new Map<string, Commit>();
  await pool(repos, 4, async (repo) => {
    try {
      const { data: meta } = await gh<{ default_branch: string }>(`repos/${repo}`);
      const pushes: Push[] = [];
      let url: string | undefined = `repos/${repo}/activity?actor=${login}&activity_type=push&per_page=100`;
      for (let page = 0; url && page < 6; page++) {
        const res: Page<Push[]> = await gh(url);
        const { data, next } = res;
        pushes.push(...data);
        if (data.length && toLocal(data[data.length - 1].timestamp).slice(0, 10) < lookback) break;
        url = next;
      }
      const recent = pushes
        .filter((p) => toLocal(p.timestamp).slice(0, 10) >= lookback && p.ref.startsWith("refs/heads/"))
        .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
      for (const p of recent) {
        const branch = p.ref.replace("refs/heads/", "");
        const base = ZERO.test(p.before) ? meta.default_branch : p.before;
        try {
          const { data } = await gh<{ commits: CompareCommit[] }>(`repos/${repo}/compare/${base}...${p.after}?per_page=100`);
          for (const c of data.commits) {
            if (c.author?.login?.toLowerCase() !== login.toLowerCase()) continue;
            if (c.parents.length > 1) continue; // merge commits mark activity, not work
            if (commitsBySha.has(c.sha)) continue;
            const message = c.commit.message.split("\n")[0];
            commitsBySha.set(c.sha, {
              id: c.sha,
              repo,
              branch,
              at: toLocal(c.commit.author.date),
              message,
              ticket: extractTicket(message, branch),
            });
          }
        } catch (e) {
          warnings.push(`${repo} ${branch}: ${(e as Error).message}`);
        }
      }
    } catch (e) {
      warnings.push(`${repo}: ${(e as Error).message}`);
    }
  });
  const all = [...commitsBySha.values()];
  const inRange = all.filter((c) => c.at.slice(0, 10) >= rangeStart && c.at.slice(0, 10) <= rangeEnd);

  // --- tickets I created (issues I opened) ---
  const allTickets: TicketCreated[] = [];
  for (const org of orgs.length ? orgs : [undefined]) {
    const q = `is:issue author:${login} created:>=${lookback}${org ? ` org:${org}` : ""}`;
    let url: string | undefined = `search/issues?q=${encodeURIComponent(q)}&per_page=100`;
    try {
      for (let page = 0; url && page < 3; page++) {
        const res: Page<{ items: { number: number; title: string; repository_url: string; created_at: string }[] }> = await gh(url);
        const { data, next } = res;
        for (const it of data.items) {
          const repo = it.repository_url.replace(`${API}/repos/`, "");
          allTickets.push({ id: `${repo}#${it.number}`, repo, number: it.number, title: it.title, at: toLocal(it.created_at) });
        }
        url = next;
      }
    } catch (e) {
      warnings.push(`Tickets${org ? ` (${org})` : ""}: ${(e as Error).message}`);
    }
  }
  const tickets = allTickets.filter((t) => t.at.slice(0, 10) >= rangeStart && t.at.slice(0, 10) <= rangeEnd);

  // The last activity (commit or ticket) before the range is the anchor the first event measures from.
  const before = [...all.map((c) => c.at), ...allTickets.map((t) => t.at)].filter((at) => at.slice(0, 10) < rangeStart).sort();
  const anchorCommitAt = before.length ? before[before.length - 1] : undefined;

  // --- approvals ---
  const approvals: Approval[] = [];
  const candidates = new Map<string, { repo: string; number: number; title: string }>();
  for (const org of orgs.length ? orgs : [undefined]) {
    const q = `is:pr reviewed-by:${login} updated:>=${lookback}${org ? ` org:${org}` : ""}`;
    let url: string | undefined = `search/issues?q=${encodeURIComponent(q)}&per_page=100`;
    for (let page = 0; url && page < 3; page++) {
      const res: Page<{ items: { number: number; title: string; repository_url: string }[] }> = await gh(url);
      const { data, next } = res;
      for (const it of data.items) {
        const repo = it.repository_url.replace(`${API}/repos/`, "");
        candidates.set(`${repo}#${it.number}`, { repo, number: it.number, title: it.title });
      }
      url = next;
    }
  }
  await pool([...candidates.values()], 6, async (pr) => {
    try {
      const { data } = await gh<{ user: { login: string } | null; state: string; submitted_at: string }[]>(
        `repos/${pr.repo}/pulls/${pr.number}/reviews?per_page=100`,
      );
      for (const r of data) {
        if (r.state !== "APPROVED" || r.user?.login?.toLowerCase() !== login.toLowerCase()) continue;
        const at = toLocal(r.submitted_at);
        if (at.slice(0, 10) < rangeStart || at.slice(0, 10) > rangeEnd) continue;
        approvals.push({ id: `${pr.repo}#${pr.number}@${r.submitted_at}`, repo: pr.repo, number: pr.number, title: pr.title, at });
      }
    } catch (e) {
      warnings.push(`${pr.repo}#${pr.number}: ${(e as Error).message}`);
    }
  });

  return { commits: inRange, approvals, tickets, anchorCommitAt, warnings };
}
