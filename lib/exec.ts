import { execFile } from "node:child_process";

export type ExecResult = { ok: boolean; stdout: string; stderr: string };

export function run(cmd: string, args: string[], timeoutMs = 15000): Promise<ExecResult> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs }, (err, stdout, stderr) => {
      resolve({ ok: !err, stdout: String(stdout).trim(), stderr: String(stderr).trim() });
    });
  });
}
