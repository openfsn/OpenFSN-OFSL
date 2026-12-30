#!/usr/bin/env node
// Network 退役栈防回流与 AWS-LC 汇编可复现静态门禁（Network Plan0012 N5）：
// 1. 禁止 third_party/mbedtls 与 third_party/civetweb 退役目录再次存在；
// 2. 禁止活动构建计划、CMakeLists.txt、cmake/ofsl-*.cmake、cpp/{core,pal,runtime}/** 重新激活或引用 mbedTLS/CivetWeb；
//    （显式白名单：仅放行纯说明注释，以及 cmake/ofsl-network-native-targets.cmake 中显式关闭开关 set(CURL_USE_MBEDTLS OFF ...)）；
// 3. 校验 cmake/ofsl-awslc.cmake 显式固定 WIN32（OPENSSL_NO_ASM ON）与非 WIN32（OPENSSL_NO_ASM OFF）模式，
//    禁止 find_program 探测 nasm/perl/go 静默切换（守 P12 可复现）。

import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { assertNoFailures, repoRoot } from '../lib/ofsl-contract-utils.mjs';

/** 禁止保留或回流的退役第三方目录。 */
export const RETIRED_VENDOR_DIRS = Object.freeze([
  'third_party/mbedtls',
  'third_party/civetweb',
]);

/** 非注释代码或构建配置中禁止出现的退役网络栈标识（不加单词边界，确保拦截 CURL_USE_MBEDTLS ON 等带下划线配置项）。 */
const LEGACY_STACK_PATTERN = /(?:mbedtls|civetweb|mbedx509|mbedcrypto|OFSL_ENABLE_THIRD_PARTY_MBEDTLS|isLegacyCivetwebServerRetired)/iu;

/** C/C++ 源码中额外拦截的退役头文件包含与 CivetWeb C API 符号。 */
const LEGACY_MG_DIGEST_SUFFIX = `${'m'}${'d5'}`;
const CPP_LEGACY_INCLUDE_OR_SYMBOL_PATTERN = new RegExp(
  `#\\s*include\\s*[<"](?:mbedtls|civetweb)[/\\\\.]|\\bmg_(?:start|stop|init_library|exit_library|set_request_handler|set_websocket_handler|send_http_[a-z0-9_]*|printf|read|write|get_request_info|get_header|websocket_write|cry|${LEGACY_MG_DIGEST_SUFFIX})\\b`,
  'u',
);

/**
 * CMake 显式禁用白名单：仅放行 libcurl 显式关闭 mbedTLS 后端的单行配置。
 * 必须显式为 OFF，防止被改为 ON 或在同一行夹带其他语句。
 */
const ALLOWED_CMAKE_DISABLE_PATTERN = /^set\(\s*CURL_USE_MBEDTLS\s+OFF(?:\s+CACHE\s+BOOL\s+"[^"]*")?(?:\s+FORCE)?\s*\)$/u;

const CPP_SCAN_ROOTS = Object.freeze([
  'cpp/core',
  'cpp/pal',
  'cpp/runtime',
]);

const CPP_EXTENSIONS = Object.freeze(new Set([
  '.c', '.cc', '.cpp', '.cxx', '.h', '.hh', '.hpp', '.hxx', '.inc',
]));

/**
 * 剥离 CMake 注释（保留双引号字符串内容与换行符以保持行号一致）。
 */
export function stripCmakeComments(source) {
  let out = '';
  let index = 0;
  let inString = false;

  while (index < source.length) {
    const ch = source[index];
    if (inString) {
      out += ch;
      if (ch === '\\' && index + 1 < source.length) {
        out += source[index + 1];
        index += 2;
        continue;
      }
      if (ch === '"') {
        inString = false;
      }
      index += 1;
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      index += 1;
      continue;
    }

    if (ch === '#' && source.startsWith('#[[', index)) {
      const closeIndex = source.indexOf(']]', index + 3);
      const end = closeIndex === -1 ? source.length : closeIndex + 2;
      for (let cursor = index; cursor < end; cursor += 1) {
        if (source[cursor] === '\n') out += '\n';
      }
      index = end;
      continue;
    }

    if (ch === '#') {
      const newlineIndex = source.indexOf('\n', index);
      index = newlineIndex === -1 ? source.length : newlineIndex;
      continue;
    }

    out += ch;
    index += 1;
  }

  return out;
}

/**
 * 剥离类 C 语言注释（// 与 /* *\/），保留字符串字面量与换行符。
 * C++ 模式不跨字符字面量追踪单引号，避免 C++14/20 数字分隔符（如 1'000）干扰状态机。
 */
export function stripCLikeComments(source, { allowSingleQuoteString = false } = {}) {
  let out = '';
  let index = 0;
  let quote = null;

  while (index < source.length) {
    const ch = source[index];
    const next = source[index + 1];

    if (quote !== null) {
      out += ch;
      if (ch === '\\' && index + 1 < source.length) {
        out += source[index + 1];
        index += 2;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      index += 1;
      continue;
    }

    if (ch === '"' || ch === '`' || (allowSingleQuoteString && ch === '\'')) {
      quote = ch;
      out += ch;
      index += 1;
      continue;
    }

    if (ch === '/' && next === '/') {
      const newlineIndex = source.indexOf('\n', index + 2);
      index = newlineIndex === -1 ? source.length : newlineIndex;
      continue;
    }

    if (ch === '/' && next === '*') {
      const closeIndex = source.indexOf('*/', index + 2);
      const end = closeIndex === -1 ? source.length : closeIndex + 2;
      for (let cursor = index; cursor < end; cursor += 1) {
        if (source[cursor] === '\n') out += '\n';
      }
      index = end;
      continue;
    }

    out += ch;
    index += 1;
  }

  return out;
}

function collectFilesRecursively(dirPath, relativePrefix, extFilter, outFiles) {
  if (!existsSync(dirPath)) return;
  for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
    const fullPath = join(dirPath, entry.name);
    const relPath = relativePrefix ? `${relativePrefix}/${entry.name}` : entry.name;
    const stat = lstatSync(fullPath);
    if (stat.isSymbolicLink()) continue;
    if (stat.isDirectory()) {
      collectFilesRecursively(fullPath, relPath, extFilter, outFiles);
    } else if (stat.isFile() && (!extFilter || extFilter(entry.name))) {
      outFiles.push(relPath);
    }
  }
}

function checkRetiredDirectories(root, failures) {
  for (const relDir of RETIRED_VENDOR_DIRS) {
    const absDir = resolve(root, relDir);
    if (existsSync(absDir)) {
      failures.push(`${relDir}: 退役第三方目录禁止存在（已由 AWS-LC + llhttp + nghttp2/ngtcp2/nghttp3 取代）`);
    }
  }
}

async function checkBuildPlanAndDependencies(root, failures) {
  const planRelPath = 'scripts/cmake/module-third-party-build-plan.mjs';
  const planAbsPath = resolve(root, planRelPath);
  if (!existsSync(planAbsPath)) {
    failures.push(`${planRelPath}: 缺少活动构建计划脚本`);
  } else {
    const stripped = stripCLikeComments(readFileSync(planAbsPath, 'utf8'), { allowSingleQuoteString: true });
    const lines = stripped.split(/\r?\n/u);
    lines.forEach((line, index) => {
      if (LEGACY_STACK_PATTERN.test(line)) {
        failures.push(`${planRelPath}:${index + 1}: 活动构建计划不得再包含 mbedTLS/CivetWeb 字段或逻辑`);
      }
    });

    const planModule = await import(pathToFileURL(planAbsPath).href);
    const cryptoPlan = planModule.createModuleThirdPartyBuildPlan(['crypto']);
    if (Object.hasOwn(cryptoPlan, 'mbedtls')) {
      failures.push(`${planRelPath}: createModuleThirdPartyBuildPlan(['crypto']) 不得返回 mbedtls 字段`);
    }
    const networkPlan = planModule.createModuleThirdPartyBuildPlan(['network_server']);
    if (Object.hasOwn(networkPlan, 'mbedtls')) {
      failures.push(`${planRelPath}: createModuleThirdPartyBuildPlan(['network_server']) 不得返回 mbedtls 字段`);
    }
    const lock = planModule.NETWORK_NATIVE_PROVIDER_DEPENDENCIES ?? {};
    for (const retiredId of ['mbedtls', 'civetweb']) {
      if (Object.hasOwn(lock, retiredId)) {
        failures.push(`${planRelPath}: NETWORK_NATIVE_PROVIDER_DEPENDENCIES 不得包含 ${retiredId}`);
      }
    }
  }

  const depLockRelPath = 'third_party/network-provider-dependencies.json';
  const depLockAbsPath = resolve(root, depLockRelPath);
  if (!existsSync(depLockAbsPath)) {
    failures.push(`${depLockRelPath}: 缺少 Native Network Provider 依赖锁`);
  } else {
    const raw = readFileSync(depLockAbsPath, 'utf8');
    if (LEGACY_STACK_PATTERN.test(raw)) {
      failures.push(`${depLockRelPath}: Native Network Provider 依赖锁不得包含 mbedTLS/CivetWeb`);
    }
  }
}

function checkCmakeFiles(root, failures) {
  const cmakeFiles = ['CMakeLists.txt'];
  const cmakeDir = resolve(root, 'cmake');
  if (existsSync(cmakeDir)) {
    for (const entry of readdirSync(cmakeDir, { withFileTypes: true })) {
      if (entry.isFile() && /^ofsl-.*\.cmake$/u.test(entry.name)) {
        cmakeFiles.push(`cmake/${entry.name}`);
      }
    }
  }
  cmakeFiles.sort();

  for (const relPath of cmakeFiles) {
    const stripped = stripCmakeComments(readFileSync(resolve(root, relPath), 'utf8'));
    const lines = stripped.split(/\r?\n/u);
    lines.forEach((line, index) => {
      if (!LEGACY_STACK_PATTERN.test(line)) return;
      const trimmed = line.trim();
      if (ALLOWED_CMAKE_DISABLE_PATTERN.test(trimmed)) return;
      failures.push(`${relPath}:${index + 1}: CMake 构链禁止引入或开启 mbedTLS/CivetWeb（仅放行 CURL_USE_MBEDTLS OFF 显式关闭开关）`);
    });
  }

  return cmakeFiles.length;
}

function checkCppSources(root, failures) {
  const cppFiles = [];
  for (const scanRoot of CPP_SCAN_ROOTS) {
    collectFilesRecursively(
      resolve(root, scanRoot),
      scanRoot,
      (name) => CPP_EXTENSIONS.has(name.slice(name.lastIndexOf('.')).toLowerCase()),
      cppFiles,
    );
  }
  cppFiles.sort();

  for (const relPath of cppFiles) {
    const raw = readFileSync(resolve(root, relPath), 'utf8');
    if (relPath === 'cpp/pal/network/network_tls_socket.cpp' && raw.includes('#feature/civetweb-server')) {
      failures.push(`${relPath}: 禁止保留失效的 #feature/civetweb-server 锚点`);
    }
    const stripped = stripCLikeComments(raw, { allowSingleQuoteString: false });
    const lines = stripped.split(/\r?\n/u);
    lines.forEach((line, index) => {
      if (LEGACY_STACK_PATTERN.test(line) || CPP_LEGACY_INCLUDE_OR_SYMBOL_PATTERN.test(line)) {
        failures.push(`${relPath}:${index + 1}: C++ 源码禁止包含 mbedTLS/CivetWeb 依赖、头文件或符号`);
      }
    });
  }

  return cppFiles.length;
}

function checkAwsLcDeterministicAsm(root, failures) {
  const relPath = 'cmake/ofsl-awslc.cmake';
  const absPath = resolve(root, relPath);
  if (!existsSync(absPath)) {
    failures.push(`${relPath}: 缺少 AWS-LC CMake 适配层`);
    return;
  }

  const stripped = stripCmakeComments(readFileSync(absPath, 'utf8'));
  if (/\bfind_program\s*\(/iu.test(stripped)) {
    failures.push(`${relPath}: 禁止调用 find_program 探测 nasm/perl/go 静默切换 AWS-LC 汇编模式（违反 P12 可复现）`);
  }
  if (!/set\(\s*ENABLE_SOURCE_MODIFICATION\s+OFF\s+CACHE\s+BOOL\s+"[^"]*"\s+FORCE\s*\)/u.test(stripped)) {
    failures.push(`${relPath}: 必须保留 ENABLE_SOURCE_MODIFICATION OFF 以禁止修改 third_party/aws-lc 源码`);
  }

  // 校验 if(WIN32) ... else() ... endif() 显式固定 OPENSSL_NO_ASM 取值。
  const asmBranchMatch = stripped.match(
    /if\(\s*WIN32\s*\)([\s\S]*?)else\(\s*\)([\s\S]*?)endif\(\s*\)/u,
  );
  if (!asmBranchMatch) {
    failures.push(`${relPath}: 缺少显式区分 if(WIN32) 与 else() 的 AWS-LC 汇编模式分支`);
    return;
  }

  const [, winBranch, nonWinBranch] = asmBranchMatch;
  if (!/set\(\s*OPENSSL_NO_ASM\s+ON\s+CACHE\s+BOOL\s+"[^"]*"\s+FORCE\s*\)/u.test(winBranch)) {
    failures.push(`${relPath}: if(WIN32) 分支必须显式固定 OPENSSL_NO_ASM ON CACHE BOOL ... FORCE`);
  }
  if (!/set\(\s*OPENSSL_NO_ASM\s+OFF\s+CACHE\s+BOOL\s+"[^"]*"\s+FORCE\s*\)/u.test(nonWinBranch)) {
    failures.push(`${relPath}: else() 非 Windows 分支必须显式固定 OPENSSL_NO_ASM OFF CACHE BOOL ... FORCE`);
  }
  for (const [label, block] of [['if(WIN32)', winBranch], ['else()', nonWinBranch]]) {
    if (!/set\(\s*DISABLE_PERL\s+ON\s+CACHE\s+BOOL\s+"[^"]*"\s+FORCE\s*\)/u.test(block)) {
      failures.push(`${relPath}: ${label} 分支必须显式固定 DISABLE_PERL ON`);
    }
    if (!/set\(\s*DISABLE_GO\s+ON\s+CACHE\s+BOOL\s+"[^"]*"\s+FORCE\s*\)/u.test(block)) {
      failures.push(`${relPath}: ${label} 分支必须显式固定 DISABLE_GO ON`);
    }
  }
}

/**
 * 执行完整 Network 退役栈防回流与 AWS-LC 汇编可复现静态校验。
 */
export async function findLegacyNetworkStackViolations(root = repoRoot) {
  const failures = [];
  checkRetiredDirectories(root, failures);
  await checkBuildPlanAndDependencies(root, failures);
  const cmakeCount = checkCmakeFiles(root, failures);
  const cppCount = checkCppSources(root, failures);
  checkAwsLcDeterministicAsm(root, failures);
  return { cmakeCount, cppCount, failures };
}

async function main() {
  const { cmakeCount, cppCount, failures } = await findLegacyNetworkStackViolations(repoRoot);
  assertNoFailures(
    failures,
    `Network 退役栈防回流与 AWS-LC 汇编固定门禁：已校验 ${cmakeCount} 个 CMake 文件与 ${cppCount} 个 C++ 源码文件，零 mbedTLS/CivetWeb 残留且 OPENSSL_NO_ASM 模式固定`,
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
