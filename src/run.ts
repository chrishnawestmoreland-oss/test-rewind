import { spawn } from "node:child_process";
import { redact } from "./redact.js";

export interface RunResult {
  /** Process exit code (null when killed / failed to start). */
  code: number | null;
  signal: string | null;
  stdout: string;
  stderr: string;
  /** Combined output, redacted, truncated. */
  output: string;
  timedOut: boolean;
  /** Spawn-level failure (e.g. command not found). */
  spawnError?: string;
}

const MAX_OUTPUT = 200_000;

/**
 * Run a shell command in `cwd` with a timeout. Output is captured, redacted
 * and truncated; nothing is printed live.
 */
export function runCommand(
  command: string,
  cwd: string,
  timeoutSeconds: number,
): Promise<RunResult> {
  return new Promise((resolve) => {
    // Node's test runner propagates NODE_TEST_* variables to child processes,
    // which makes a nested `node --test` refuse to run ("run() is being
    // called recursively"). Strip them so the suite runs as a top-level run.
    const env: Record<string, string | undefined> = { ...process.env };
    for (const key of Object.keys(env)) {
      if (key.startsWith("NODE_TEST_")) delete env[key];
    }
    const child = spawn(command, [], { cwd, shell: "/bin/sh", timeout: timeoutSeconds * 1000, env });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let spawnError: string | undefined;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), 5000);
    }, timeoutSeconds * 1000);
    // Unref so a finished run never hangs the process on the timer.
    timer.unref();
    child.stdout?.on("data", (d: Buffer) => {
      if (stdout.length < MAX_OUTPUT) stdout += d.toString("utf8");
    });
    child.stderr?.on("data", (d: Buffer) => {
      if (stderr.length < MAX_OUTPUT) stderr += d.toString("utf8");
    });
    child.on("error", (e: Error) => {
      spawnError = e.message;
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      const output = redact(`${stdout}\n${stderr}`.slice(0, MAX_OUTPUT));
      resolve({
        code,
        signal: signal ? String(signal) : null,
        stdout: redact(stdout),
        stderr: redact(stderr),
        output,
        timedOut,
        spawnError,
      });
    });
  });
}
