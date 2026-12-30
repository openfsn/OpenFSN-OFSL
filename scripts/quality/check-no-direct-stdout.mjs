#!/usr/bin/env node
// @aiep ofsl-plan-0017-v225-media-and-release-closure#feature/v225-wave1c-cache-observability
// 全仓零直接 stdout/stderr 输出质量门禁：
// 1. 递归扫描 cpp/{core,pal,runtime}/**/*.{c,cc,cpp,h,hpp,inc}，完整支持 C++14 数字分隔符与跨行全文匹配，
//    拦截裸 printf/vprintf/fprintf/vfprintf/puts/putchar/fputs/fputc/wprintf/fwprintf/perror、
//    std::[w]cout/cerr/clog 及裸 [w]cout/cerr/clog <<；
//    仅精确白名单放行 cpp/runtime/ofsn_debug.cpp 中唯一 1 处显式诊断门控 std::fprintf(stderr, ...)。
// 2. 递归扫描 packages/*/src/**/*.{ts,tsx,js,mjs}，完整支持 TS 模板字符串 ${...} 内嵌套字符串/注释，
//    拦截 console.(log|warn|error|info|debug|trace|dir|table)、console['log'] 索引访问及 process.stdout.write，
//    仅精确白名单放行 CLI 入口 packages/ofsl-consumer-kit/src/cli.ts 与 packages/ofsl-log-kit/src/cli.ts。

import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertNoFailures, repoRoot } from '../lib/ofsl-contract-utils.mjs';

export const CPP_SCAN_ROOTS = Object.freeze(['cpp/core', 'cpp/pal', 'cpp/runtime']);
export const CPP_EXTENSIONS = Object.freeze(new Set(['.c', '.cc', '.cpp', '.h', '.hpp', '.inc']));
export const TS_EXTENSIONS = Object.freeze(new Set(['.ts', '.tsx', '.js', '.mjs']));

export const ALLOWED_CPP_STDERR_FILE = 'cpp/runtime/ofsn_debug.cpp';
// 仅精确登记既有受控诊断/日志控制台 sink 的换行刷新调用（严禁扩展到任何业务/核心模块或新增 printf/fprintf）。
export const ALLOWED_CPP_SINK_NEWLINE_FPUTC = Object.freeze(new Map([
  ['cpp/runtime/ofsn_debug.cpp', { maxHits: 2, allowedStreams: new Set(['stderr', 'stream']) }],
  ['cpp/pal/logger/logger_pal_native.cpp', { maxHits: 2, allowedStreams: new Set(['stream']) }],
  ['cpp/pal/logger/logger_pal_wasm.cpp', { maxHits: 1, allowedStreams: new Set(['stream']) }],
]));
export const ALLOWED_TS_CLI_FILES = Object.freeze(new Set([
  'packages/ofsl-consumer-kit/src/cli.ts',
  'packages/ofsl-log-kit/src/cli.ts',
]));

const CONSOLE_BRACKET_KEYS = Object.freeze(new Set([
  'log', 'warn', 'error', 'info', 'debug', 'trace', 'dir', 'table',
]));

const CPP_FORBIDDEN_PATTERN = new RegExp(
  [
    String.raw`\b(?:std\s*::\s*)?(?:v?printf|v?fprintf|fputs|fputc|puts|putchar|wprintf|fwprintf|perror)\s*\(`,
    String.raw`\bstd\s*::\s*w?(?:cout|cerr|clog)\b`,
    String.raw`\bw?(?:cout|cerr|clog)\s*<<`,
  ].join('|'),
  'gu',
);

const TS_FORBIDDEN_PATTERN = new RegExp(
  [
    String.raw`\bconsole\s*(?:\.\s*(?:log|warn|error|info|debug|trace|dir|table)\b|\[\s*['"](?:log|warn|error|info|debug|trace|dir|table)['"]\s*\])`,
    String.raw`\bprocess\s*\.\s*stdout\s*\.\s*write\b`,
  ].join('|'),
  'gu',
);

function isIdentChar(ch) {
  return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') || ch === '_';
}

function isDigit(ch) {
  return ch >= '0' && ch <= '9';
}

function isHexDigit(ch) {
  return isDigit(ch) || (ch >= 'a' && ch <= 'f') || (ch >= 'A' && ch <= 'F');
}

function lastNonWhitespaceChar(text) {
  for (let k = text.length - 1; k >= 0; k -= 1) {
    const ch = text[k];
    if (ch !== ' ' && ch !== '\t' && ch !== '\r' && ch !== '\n') return ch;
  }
  return '';
}

function scanQuotedLiteral(source, startIndex, preserveBracketConsoleKey = false, outSoFar = '') {
  const len = source.length;
  const quote = source[startIndex];
  let i = startIndex + 1;
  let inner = '';
  let hasEscapeOrNewline = false;
  while (i < len) {
    const cur = source[i];
    if (cur === '\\' && i + 1 < len) {
      hasEscapeOrNewline = true;
      i += 2;
      continue;
    }
    if (cur === quote) {
      i += 1;
      break;
    }
    if (cur === '\n') hasEscapeOrNewline = true;
    else if (!hasEscapeOrNewline && inner.length <= 16) inner += cur;
    i += 1;
  }
  if (preserveBracketConsoleKey
      && !hasEscapeOrNewline
      && CONSOLE_BRACKET_KEYS.has(inner)
      && lastNonWhitespaceChar(outSoFar) === '[') {
    return { text: source.slice(startIndex, i), nextIndex: i };
  }
  let blank = '';
  for (let k = startIndex; k < i; k += 1) {
    blank += source[k] === '\n' ? '\n' : ' ';
  }
  return { text: blank, nextIndex: i };
}

function scanLineComment(source, startIndex) {
  const len = source.length;
  let i = startIndex + 2;
  let text = '  ';
  while (i < len && source[i] !== '\n') {
    text += ' ';
    i += 1;
  }
  return { text, nextIndex: i };
}

function scanBlockComment(source, startIndex) {
  const len = source.length;
  let i = startIndex + 2;
  let text = '  ';
  while (i < len) {
    if (source[i] === '*' && i + 1 < len && source[i + 1] === '/') {
      text += '  ';
      i += 2;
      break;
    }
    text += source[i] === '\n' ? '\n' : ' ';
    i += 1;
  }
  return { text, nextIndex: i };
}

// 递归剥离 JS/TS 模板字符串：清除纯文本片段，保留 ${...} 表达式并正确跳过其中嵌套的字符串/模板/注释。
function scanJsTemplateLiteral(source, startIndex) {
  const len = source.length;
  let i = startIndex + 1;
  let out = ' ';
  let exprDepth = 0;

  while (i < len) {
    const ch = source[i];
    const next = i + 1 < len ? source[i + 1] : '';

    if (exprDepth === 0) {
      if (ch === '\\' && i + 1 < len) {
        out += next === '\n' ? ' \n' : '  ';
        i += 2;
        continue;
      }
      if (ch === '$' && next === '{') {
        out += '  ';
        i += 2;
        exprDepth = 1;
        continue;
      }
      if (ch === '`') {
        out += ' ';
        i += 1;
        break;
      }
      out += ch === '\n' ? '\n' : ' ';
      i += 1;
      continue;
    }

    if (ch === '/' && next === '/') {
      const c = scanLineComment(source, i);
      out += c.text;
      i = c.nextIndex;
      continue;
    }
    if (ch === '/' && next === '*') {
      const c = scanBlockComment(source, i);
      out += c.text;
      i = c.nextIndex;
      continue;
    }
    if (ch === '"' || ch === '\'') {
      const q = scanQuotedLiteral(source, i, true, out);
      out += q.text;
      i = q.nextIndex;
      continue;
    }
    if (ch === '`') {
      const nested = scanJsTemplateLiteral(source, i);
      out += nested.text;
      i = nested.nextIndex;
      continue;
    }
    if (ch === '{') {
      exprDepth += 1;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '}') {
      exprDepth -= 1;
      out += exprDepth === 0 ? ' ' : ch;
      i += 1;
      continue;
    }
    out += ch;
    i += 1;
  }

  return { text: out, nextIndex: i };
}

// 消费 C++14 数字字面量（含单引号数字分隔符如 4'096U / 0x1'0000 / 0b1010'0101 / 1'000.5e-2），
// 确保数字分隔符绝不会误开启字符字面量并吞掉后续源码。
function scanCppNumericLiteral(source, startIndex) {
  const len = source.length;
  let i = startIndex;
  while (i < len) {
    const ch = source[i];
    if (isIdentChar(ch) || ch === '.') {
      if ((ch === 'e' || ch === 'E' || ch === 'p' || ch === 'P')
          && i + 1 < len && (source[i + 1] === '+' || source[i + 1] === '-')) {
        i += 2;
        continue;
      }
      i += 1;
      continue;
    }
    if (ch === '\'' && i + 1 < len && isHexDigit(source[i + 1])) {
      i += 2;
      continue;
    }
    break;
  }
  return { text: source.slice(startIndex, i), nextIndex: i };
}

// 剥离 C/C++/TS 源码中的注释与字符串字面量（保留换行符以维持精确行号偏移）。
export function stripCommentsAndStrings(source, isCpp = true) {
  let out = '';
  let i = 0;
  const len = source.length;
  while (i < len) {
    const ch = source[i];
    const next = i + 1 < len ? source[i + 1] : '';

    // 行注释
    if (ch === '/' && next === '/') {
      const c = scanLineComment(source, i);
      out += c.text;
      i = c.nextIndex;
      continue;
    }
    // 块注释
    if (ch === '/' && next === '*') {
      const c = scanBlockComment(source, i);
      out += c.text;
      i = c.nextIndex;
      continue;
    }
    // C++14 数字字面量（优先于 '\'' 字符字面量分支，拦截 4'096U / 0x1'0000 误识别）
    if (isCpp
        && ((isDigit(ch) && (i === 0 || !isIdentChar(source[i - 1])))
            || (ch === '.' && isDigit(next) && (i === 0 || !isIdentChar(source[i - 1]))))) {
      const num = scanCppNumericLiteral(source, i);
      out += num.text;
      i = num.nextIndex;
      continue;
    }
    // C++ 原始字符串字面量 R"delim(...)delim"
    if (isCpp && ch === 'R' && next === '"') {
      let dEnd = i + 2;
      while (dEnd < len && source[dEnd] !== '(' && source[dEnd] !== '\n' && dEnd - (i + 2) <= 16) {
        dEnd += 1;
      }
      if (dEnd < len && source[dEnd] === '(') {
        const delim = source.slice(i + 2, dEnd);
        const closeToken = `)${delim}"`;
        const closeIdx = source.indexOf(closeToken, dEnd + 1);
        const endPos = closeIdx === -1 ? len : closeIdx + closeToken.length;
        for (let k = i; k < endPos; k += 1) {
          out += source[k] === '\n' ? '\n' : ' ';
        }
        i = endPos;
        continue;
      }
    }
    // 普通双引号或单引号字符串/字符字面量
    if (ch === '"' || ch === '\'') {
      const q = scanQuotedLiteral(source, i, !isCpp, out);
      out += q.text;
      i = q.nextIndex;
      continue;
    }
    // TS/JS 模板字符串字面量
    if (!isCpp && ch === '`') {
      const tpl = scanJsTemplateLiteral(source, i);
      out += tpl.text;
      i = tpl.nextIndex;
      continue;
    }

    out += ch;
    i += 1;
  }
  return out;
}

function buildLineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '\n') starts.push(i + 1);
  }
  return starts;
}

function offsetToLineNumber(lineStarts, offset) {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lineStarts[mid] <= offset) lo = mid + 1;
    else hi = mid - 1;
  }
  return hi + 1;
}

function normalizeMatchSnippet(token) {
  return token.replace(/\s+/gu, ' ').trim();
}

export function scanCppSourceText(relPath, rawSource) {
  const failures = [];
  const stripped = stripCommentsAndStrings(rawSource, true);
  const lineStarts = buildLineStarts(stripped);
  let allowedStderrHits = 0;
  let allowedFputcHits = 0;
  const fputcAllowRule = ALLOWED_CPP_SINK_NEWLINE_FPUTC.get(relPath) ?? null;

  CPP_FORBIDDEN_PATTERN.lastIndex = 0;
  let match;
  while ((match = CPP_FORBIDDEN_PATTERN.exec(stripped)) !== null) {
    const token = normalizeMatchSnippet(match[0]);
    const lineNo = offsetToLineNumber(lineStarts, match.index);
    const tailAfterCall = stripped.slice(match.index + match[0].length);

    // 精确白名单（N-2）：仅放行 cpp/runtime/ofsn_debug.cpp 中首实参确为 stderr 且全文件唯一 1 处的 std::fprintf(stderr, ...)
    if (relPath === ALLOWED_CPP_STDERR_FILE
        && /^std\s*::\s*fprintf\s*\($/u.test(match[0])
        && /^\s*stderr\s*,/u.test(tailAfterCall)) {
      allowedStderrHits += 1;
      if (allowedStderrHits === 1) {
        continue;
      }
      failures.push(`${relPath}:${lineNo}: 白名单文件仅允许存在唯一 1 处 std::fprintf(stderr, ...)，检测到第 ${allowedStderrHits} 处调用`);
      continue;
    }

    // 精确白名单：仅放行已登记受控 logger/debug 控制台 sink 中的 std::fputc('\n', stderr|stream) 换行刷新（受精确上限约束）
    if (fputcAllowRule !== null && /^std\s*::\s*fputc\s*\($/u.test(match[0])) {
      const rawTail = rawSource.slice(match.index + match[0].length);
      const newlineArgMatch = /^\s*'\\n'\s*,\s*(stderr|stream)\s*\)/u.exec(rawTail);
      if (newlineArgMatch && fputcAllowRule.allowedStreams.has(newlineArgMatch[1])) {
        allowedFputcHits += 1;
        if (allowedFputcHits <= fputcAllowRule.maxHits) {
          continue;
        }
        failures.push(`${relPath}:${lineNo}: 受控 sink 白名单最多允许 ${fputcAllowRule.maxHits} 处 std::fputc('\\n', ...)，检测到第 ${allowedFputcHits} 处调用`);
        continue;
      }
    }

    failures.push(`${relPath}:${lineNo}: 禁止在 C++ Core/PAL/Runtime 中直接调用标准输出（命中 ${token}）`);
  }

  return failures;
}

export function scanTsSourceText(relPath, rawSource) {
  if (ALLOWED_TS_CLI_FILES.has(relPath)) return [];
  const failures = [];
  const stripped = stripCommentsAndStrings(rawSource, false);
  const lineStarts = buildLineStarts(stripped);

  TS_FORBIDDEN_PATTERN.lastIndex = 0;
  let match;
  while ((match = TS_FORBIDDEN_PATTERN.exec(stripped)) !== null) {
    const token = normalizeMatchSnippet(match[0]);
    const lineNo = offsetToLineNumber(lineStarts, match.index);
    failures.push(`${relPath}:${lineNo}: 禁止在 packages/*/src 库源码中直接调用 console/stdout 输出（命中 ${token}）`);
  }

  return failures;
}

function collectFiles(absDir, relPrefix, allowedExts, outFiles) {
  if (!existsSync(absDir)) return;
  for (const entry of readdirSync(absDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const absPath = join(absDir, entry.name);
    const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    const stat = lstatSync(absPath);
    if (stat.isSymbolicLink()) continue;
    if (stat.isDirectory()) {
      if (['build', 'dist', 'node_modules', 'temp', 'third_party', '.git'].includes(entry.name)) continue;
      collectFiles(absPath, relPath, allowedExts, outFiles);
    } else if (stat.isFile() && allowedExts.has(extname(entry.name).toLowerCase())) {
      outFiles.push(relPath);
    }
  }
}

export function scanNoDirectStdout(root = repoRoot) {
  const failures = [];
  const cppFiles = [];
  for (const scanRoot of CPP_SCAN_ROOTS) {
    collectFiles(resolve(root, scanRoot), scanRoot, CPP_EXTENSIONS, cppFiles);
  }

  for (const relPath of cppFiles) {
    const raw = readFileSync(resolve(root, relPath), 'utf8');
    failures.push(...scanCppSourceText(relPath, raw));
  }

  const pkgRootDir = resolve(root, 'packages');
  const tsFiles = [];
  if (existsSync(pkgRootDir)) {
    for (const pkgEntry of readdirSync(pkgRootDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!pkgEntry.isDirectory()) continue;
      const srcDir = resolve(pkgRootDir, pkgEntry.name, 'src');
      if (!existsSync(srcDir)) continue;
      collectFiles(srcDir, `packages/${pkgEntry.name}/src`, TS_EXTENSIONS, tsFiles);
    }
  }

  for (const relPath of tsFiles) {
    if (ALLOWED_TS_CLI_FILES.has(relPath)) continue;
    const raw = readFileSync(resolve(root, relPath), 'utf8');
    failures.push(...scanTsSourceText(relPath, raw));
  }

  return {
    cppScanned: cppFiles.length,
    tsScanned: tsFiles.length,
    failures,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const result = scanNoDirectStdout(repoRoot);
  assertNoFailures(
    result.failures,
    `零直接 stdout/console 输出门禁通过：已扫描 ${result.cppScanned} 个 C++ 源码文件与 ${result.tsScanned} 个 TS 包源码文件（仅放行登记白名单）`,
  );
}
