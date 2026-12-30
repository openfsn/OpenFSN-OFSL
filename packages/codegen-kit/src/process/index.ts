// 受控子进程 JSON 通信封装（强制 shell: false）。

import { spawnSync } from 'node:child_process';

const DEFAULT_MAX_BUFFER = 16 * 1024 * 1024;

export interface RunSubprocessJsonOptions {
  command: string;
  args?: readonly (string | number | boolean)[];
  cwd?: string;
  input?: unknown;
  maxBuffer?: number;
  env?: NodeJS.ProcessEnv;
}

export interface RunSubprocessJsonResult<T = Record<string, unknown>> {
  status: number | null;
  payload: T;
  stdout: string;
  stderr: string;
  shell: false;
  command: string;
  args: string[];
}

export function runSubprocessJson<T extends Record<string, unknown> = Record<string, unknown>>(
  options: RunSubprocessJsonOptions,
): RunSubprocessJsonResult<T> {
  const command = String(options.command);
  const args = [...(options.args ?? [])].map(String);
  const input = options.input === undefined ? undefined : `${JSON.stringify(options.input)}\n`;
  const result = spawnSync(command, args, {
    cwd: options.cwd,
    input,
    encoding: 'utf8',
    shell: false,
    maxBuffer: options.maxBuffer ?? DEFAULT_MAX_BUFFER,
    env: options.env,
  });
  const stdout = result.stdout ?? '';
  const stderr = result.stderr ?? '';
  if (result.status !== 0 && !stdout.trim()) {
    throw new Error(`subprocess failed (${result.status}): ${stderr.trim()}`);
  }
  const line = stdout.trim().split(/\r?\n/).filter(Boolean).pop();
  if (!line) {
    throw new Error(`subprocess produced no JSON output: ${stderr.trim()}`);
  }
  let payload: T & { ok?: boolean; error?: unknown };
  try {
    payload = JSON.parse(line) as T & { ok?: boolean; error?: unknown };
  } catch {
    throw new Error(`subprocess output is not JSON: ${line}`);
  }
  if (payload.ok === false) {
    const errObj = payload.error as { message?: unknown } | undefined;
    const detail = (errObj && typeof errObj === 'object' ? errObj.message : payload.error) ?? 'unknown error';
    throw new Error(`subprocess returned error: ${String(detail)}`);
  }
  return {
    status: result.status,
    payload,
    stdout,
    stderr,
    shell: false,
    command,
    args,
  };
}

export function createWindowsArgvWrapper(
  command: string,
  args: readonly (string | number | boolean)[] = [],
): { command: string; args: string[] } {
  return {
    command: process.env.ComSpec ?? 'cmd.exe',
    args: ['/d', '/s', '/c', String(command), ...args.map(String)],
  };
}
