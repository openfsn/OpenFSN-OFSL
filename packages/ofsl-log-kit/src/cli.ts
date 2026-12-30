#!/usr/bin/env node
// @openfsn/ofsl-log-kit CLI 入口：提供 summary、trace、query、diff、bundle 子命令（零外部依赖）。

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  DIAGNOSTIC_BUNDLE_MAX_BYTES,
  DIAGNOSTIC_SUMMARY_MAX_BYTES,
  createDiagnosticBundle,
  loadDiagnosticBundle,
  validateDiagnosticBundle,
  type DiagnosticLevel,
} from './bundle.js';
import { diffDiagnostics } from './diff.js';
import { queryDiagnostics, traceDiagnostics } from './query.js';
import { formatDiagnosticSummaryJson, summarizeDiagnostics } from './summary.js';

interface ParsedCliArgs {
  flags: Record<string, string | boolean | string[]>;
}

function parseArgs(tokens: readonly string[]): ParsedCliArgs {
  const flags: Record<string, string | boolean | string[]> = {};
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (!token.startsWith('--')) continue;
    const raw = token.slice(2);
    const eqIndex = raw.indexOf('=');
    const key = eqIndex >= 0 ? raw.slice(0, eqIndex) : raw;
    let value: string | boolean;
    if (eqIndex >= 0) {
      value = raw.slice(eqIndex + 1);
    } else {
      const next = tokens[index + 1];
      if (next && !next.startsWith('--')) {
        value = next;
        index += 1;
      } else {
        value = true;
      }
    }
    const existing = flags[key];
    if (existing === undefined) {
      flags[key] = value;
    } else if (Array.isArray(existing)) {
      existing.push(String(value));
    } else {
      flags[key] = [String(existing), String(value)];
    }
  }
  return { flags };
}

function listFlag(flags: ParsedCliArgs['flags'], key: string): string[] {
  const value = flags[key];
  if (value === undefined || value === true || value === false) return [];
  return Array.isArray(value) ? value : [value];
}

function stringFlag(flags: ParsedCliArgs['flags'], key: string): string | undefined {
  const items = listFlag(flags, key);
  return items.length > 0 ? items[0] : undefined;
}

function writeTextOutput(outPath: string | undefined, content: string): void {
  if (outPath) {
    const target = resolve(outPath);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content, 'utf8');
    return;
  }
  process.stdout.write(content);
}

/**
 * 执行 ofsl-log CLI 命令；供主入口与单测直接调用。
 */
export function runCli(argv: readonly string[] = process.argv.slice(2)): number {
  const [command, ...rest] = argv;
  const { flags } = parseArgs(rest);

  if (!command || command === '--help' || command === '-h' || flags.help) {
    process.stdout.write([
      'ofsl-log 命令列表:',
      '  summary --input <file...> [--out <diagnostic-summary.json>] [--max-bytes 8192]',
      '  trace   --input <file> [--trace-id <id>]',
      '  query   --input <file> [--level <lvl>] [--module <mod>] [--code <n>] [--trace-id <id>] [--search <text>] [--limit <n>]',
      '  diff    --base <file> --target <file>',
      '  bundle  --input <file...> [--out <bundle.json>] [--validate] [--max-bytes 10240]',
      '',
    ].join('\n'));
    return 0;
  }

  if (command === 'summary') {
    const inputs = listFlag(flags, 'input');
    if (inputs.length === 0) throw new Error('summary 缺少 --input 参数');
    const maxBytes = stringFlag(flags, 'max-bytes')
      ? Number(stringFlag(flags, 'max-bytes'))
      : DIAGNOSTIC_SUMMARY_MAX_BYTES;
    const bundles = inputs.map((file) => loadDiagnosticBundle(file));
    const summary = summarizeDiagnostics(bundles, { maxBytes });
    const json = formatDiagnosticSummaryJson(summary, maxBytes);
    writeTextOutput(stringFlag(flags, 'out'), json);
    return 0;
  }

  if (command === 'trace') {
    const input = stringFlag(flags, 'input');
    if (!input) throw new Error('trace 缺少 --input 参数');
    const bundle = loadDiagnosticBundle(input);
    const timelines = traceDiagnostics(bundle, { traceId: stringFlag(flags, 'trace-id') });
    writeTextOutput(stringFlag(flags, 'out'), `${JSON.stringify(timelines, null, 2)}\n`);
    return 0;
  }

  if (command === 'query') {
    const input = stringFlag(flags, 'input');
    if (!input) throw new Error('query 缺少 --input 参数');
    const bundle = loadDiagnosticBundle(input);
    const codeStr = stringFlag(flags, 'code');
    const limitStr = stringFlag(flags, 'limit');
    const levelStr = stringFlag(flags, 'level') as DiagnosticLevel | undefined;
    const result = queryDiagnostics(bundle, {
      level: levelStr,
      module: stringFlag(flags, 'module'),
      code: codeStr !== undefined ? Number(codeStr) : undefined,
      traceId: stringFlag(flags, 'trace-id'),
      search: stringFlag(flags, 'search'),
      limit: limitStr !== undefined ? Number(limitStr) : undefined,
    });
    writeTextOutput(stringFlag(flags, 'out'), `${JSON.stringify(result, null, 2)}\n`);
    return 0;
  }

  if (command === 'diff') {
    const baseFile = stringFlag(flags, 'base');
    const targetFile = stringFlag(flags, 'target');
    if (!baseFile || !targetFile) throw new Error('diff 需要 --base 与 --target 参数');
    const result = diffDiagnostics(loadDiagnosticBundle(baseFile), loadDiagnosticBundle(targetFile));
    writeTextOutput(stringFlag(flags, 'out'), `${JSON.stringify(result, null, 2)}\n`);
    return 0;
  }

  if (command === 'bundle') {
    const inputs = listFlag(flags, 'input');
    if (inputs.length === 0) throw new Error('bundle 缺少 --input 参数');
    const maxBytes = stringFlag(flags, 'max-bytes')
      ? Number(stringFlag(flags, 'max-bytes'))
      : DIAGNOSTIC_BUNDLE_MAX_BYTES;
    const loaded = inputs.map((file) => loadDiagnosticBundle(file, { maxBytes }));
    // 为末尾换行符预留 1 字节，且以紧凑 JSON 落盘确保不超过 maxBytes。
    const jsonBudget = maxBytes > 1 ? maxBytes - 1 : maxBytes;
    const merged = createDiagnosticBundle({
      bundleId: loaded[0].bundleId,
      instance: loaded[0].instance,
      events: loaded.flatMap((b) => b.events),
      faults: loaded.flatMap((b) => b.faults),
      spans: loaded.flatMap((b) => b.spans),
      truncated: loaded.some((b) => b.truncated),
    }, { maxBytes: jsonBudget });
    if (flags.validate) {
      const check = validateDiagnosticBundle(merged, { maxBytes });
      if (!check.ok) {
        throw new Error(`DiagnosticBundle 校验失败:\n${check.errors.join('\n')}`);
      }
    }
    const compact = `${JSON.stringify(merged)}\n`;
    if (Buffer.byteLength(compact, 'utf8') > maxBytes) {
      throw new RangeError(`DiagnosticBundle 落盘超出容量预算: ${Buffer.byteLength(compact, 'utf8')} > ${maxBytes} 字节`);
    }
    writeTextOutput(stringFlag(flags, 'out'), compact);
    return 0;
  }

  throw new Error(`未知命令: ${command}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const exitCode = runCli();
    if (exitCode !== 0) process.exit(exitCode);
  } catch (error) {
    console.error(`[ofsl-log] ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
