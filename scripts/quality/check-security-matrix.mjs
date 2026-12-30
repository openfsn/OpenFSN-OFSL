#!/usr/bin/env node
// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave2-six-platform-acceptance
// 安全追踪矩阵门禁：按演进版本校验必绿 SEC-*（v2.20 23 项 + v2.21 SEC-28/35/36 + v2.22 SEC-03/05/13/30/31 + v2.23 SEC-09/11 + v2.24 SEC-29 + v2.25 SEC-17/19）与 17 个 FIX-01..17 100% 登记，
// 强 SSOT 对齐 ofsl/registry/modules.json 单元注册表并核验全部绑定测试文件真实存在且非占位空壳。
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertNoFailures, readRepositoryVersion, repoRoot } from '../lib/ofsl-contract-utils.mjs';

export const SECURITY_MATRIX_PATH = 'tests/security/security-matrix.json';
export const MODULES_REGISTRY_PATH = 'ofsl/registry/modules.json';

export const REQUIRED_V220_SEC_IDS = Object.freeze([
  'SEC-01', 'SEC-02', 'SEC-04', 'SEC-06', 'SEC-07', 'SEC-08', 'SEC-10', 'SEC-12',
  'SEC-14', 'SEC-15', 'SEC-16', 'SEC-18', 'SEC-20', 'SEC-21', 'SEC-22', 'SEC-23',
  'SEC-24', 'SEC-25', 'SEC-26', 'SEC-27', 'SEC-32', 'SEC-33', 'SEC-34',
]);

export const REQUIRED_V221_SEC_IDS = Object.freeze([
  'SEC-28', 'SEC-35', 'SEC-36',
]);

export const REQUIRED_V222_SEC_IDS = Object.freeze([
  'SEC-03', 'SEC-05', 'SEC-13', 'SEC-30', 'SEC-31',
]);

export const REQUIRED_V223_SEC_IDS = Object.freeze([
  'SEC-09', 'SEC-11',
]);

export const REQUIRED_V224_SEC_IDS = Object.freeze([
  'SEC-29',
]);

export const REQUIRED_V225_SEC_IDS = Object.freeze([
  'SEC-17', 'SEC-19',
]);

export const REQUIRED_V220_FIX_IDS = Object.freeze(
  Array.from({ length: 17 }, (_, i) => `FIX-${String(i + 1).padStart(2, '0')}`),
);

const SECURITY_BASELINE_ORDINAL = 2020;
const ALLOWED_PLATFORMS = new Set(['windows-x64', 'linux-x64', 'web']);

function parseVersionParts(versionText) {
  const match = /^v?(\d+)\.(\d+)(?:\.(\d+))?(?:[-+][0-9A-Za-z.-]+)?$/u.exec(String(versionText ?? '').trim());
  if (!match) return null;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = match[3] === undefined ? null : Number(match[3]);
  return { major, minor, patch, ordinal: major * 1000 + minor, majorMinor: `${major}.${minor}` };
}

function parseReleaseOrdinal(releaseVersion) {
  return parseVersionParts(releaseVersion)?.ordinal ?? null;
}

function buildAllowedMajorMinorVersions(repoVersionText) {
  const parts = parseVersionParts(repoVersionText);
  const versions = new Set();
  const maxMinor = parts && parts.major === 2 && parts.minor >= 20 ? parts.minor : 25;
  for (let minor = 20; minor <= maxMinor; minor += 1) {
    versions.add(`v2.${minor}`);
  }
  if (parts && parts.major > 2) {
    versions.add(`v${parts.major}.${parts.minor}`);
  }
  return versions;
}

// 动态随产品版本演进的主次版本集合，消除固定版本上限硬编码。
export const ALLOWED_VERSIONS = buildAllowedMajorMinorVersions(readRepositoryVersion({ sourceRoot: repoRoot }));

function isValidMatrixItemVersion(version, maxOrdinal) {
  if (typeof version !== 'string' || !/^v\d+\.\d+(?:\.\d+)?$/u.test(version)) return false;
  const parsed = parseVersionParts(version);
  if (!parsed) return false;
  if (parsed.ordinal < SECURITY_BASELINE_ORDINAL) return false;
  return maxOrdinal === null || parsed.ordinal <= maxOrdinal;
}

function validateEntry(entry, kind, allowedModules, seenIds, root, maxOrdinal, failures) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    failures.push(`${kind}: 条目必须是对象`);
    return;
  }
  const { id, version, title, modules, tests, platforms } = entry;
  if (typeof id !== 'string' || !id) {
    failures.push(`${kind}: 缺少合法 id`);
    return;
  }
  if (seenIds.has(id)) {
    failures.push(`${id}: 存在重复条目`);
  }
  seenIds.add(id);

  if (!isValidMatrixItemVersion(version, maxOrdinal)) {
    failures.push(`${id}: version 必须是 >= v2.20 且不超过当前产品版本的 vX.Y(.Z) 格式，实际为 ${String(version)}`);
  }
  if (typeof title !== 'string' || title.trim().length < 4) {
    failures.push(`${id}: title 过短或缺失`);
  }

  if (!Array.isArray(modules) || modules.length === 0) {
    failures.push(`${id}: modules 必须为非空数组`);
  } else {
    for (const mod of modules) {
      if (typeof mod !== 'string' || !allowedModules.has(mod)) {
        failures.push(`${id}: 模块 '${String(mod)}' 不在 ofsl/registry/modules.json 单元注册表内`);
      }
    }
  }

  if (!Array.isArray(platforms) || platforms.length === 0) {
    failures.push(`${id}: platforms 必须为非空数组`);
  } else {
    for (const plat of platforms) {
      if (!ALLOWED_PLATFORMS.has(plat)) {
        failures.push(`${id}: 不支持的平台 '${String(plat)}'`);
      }
    }
  }

  if (!Array.isArray(tests) || tests.length === 0) {
    failures.push(`${id}: tests 必须为非空数组`);
  } else {
    for (const testRel of tests) {
      if (typeof testRel !== 'string' || !testRel || isAbsolute(testRel) || testRel.includes('..') || testRel.includes('\\')) {
        failures.push(`${id}: 测试路径 '${String(testRel)}' 必须是规范仓库相对路径`);
        continue;
      }
      const absTest = resolve(root, testRel);
      if (!existsSync(absTest)) {
        failures.push(`${id}: 绑定测试文件不存在于磁盘：${testRel}`);
        continue;
      }
      const stat = lstatSync(absTest);
      if (!stat.isFile() || stat.isSymbolicLink()) {
        failures.push(`${id}: 绑定测试路径必须是普通文件（禁止目录/symlink）：${testRel}`);
        continue;
      }
      if (stat.size < 32) {
        failures.push(`${id}: 绑定测试文件疑似占位空壳（${stat.size} B）：${testRel}`);
      }
    }
  }
}

export function validateSecurityMatrix(root = repoRoot) {
  const failures = [];
  const registryPath = resolve(root, MODULES_REGISTRY_PATH);
  const matrixPath = resolve(root, SECURITY_MATRIX_PATH);
  if (!existsSync(registryPath)) {
    failures.push(`缺少模块注册表：${MODULES_REGISTRY_PATH}`);
    return { failures, secCount: 0, fixCount: 0, moduleCount: 0, requiredSecCount: 0, releaseVersion: '' };
  }
  if (!existsSync(matrixPath)) {
    failures.push(`缺少安全追踪矩阵：${SECURITY_MATRIX_PATH}`);
    return { failures, secCount: 0, fixCount: 0, moduleCount: 0, requiredSecCount: 0, releaseVersion: '' };
  }

  const registry = JSON.parse(readFileSync(registryPath, 'utf8'));
  const allowedModules = new Set(Object.keys(registry.modules ?? {}));
  if (allowedModules.size < 53) {
    failures.push(`modules.json 注册单元数不得少于 53，实际为 ${allowedModules.size}`);
  }

  const matrix = JSON.parse(readFileSync(matrixPath, 'utf8'));
  if (matrix.version !== 'ofsl.security-matrix.v1') {
    failures.push(`security-matrix.json version 必须为 ofsl.security-matrix.v1`);
  }
  const releaseVersion = String(matrix.releaseVersion ?? '');
  const releaseParts = parseVersionParts(releaseVersion);
  const releaseOrdinal = releaseParts?.ordinal ?? null;
  if (releaseOrdinal === null || releaseOrdinal < SECURITY_BASELINE_ORDINAL) {
    failures.push(`security-matrix.json releaseVersion 非法：${releaseVersion}`);
  }
  let repoVersion = null;
  let repoParts = null;
  if (existsSync(resolve(root, 'openfsn.package.json'))) {
    try {
      repoVersion = readRepositoryVersion({ sourceRoot: root });
      repoParts = parseVersionParts(repoVersion);
    } catch (error) {
      failures.push(`无法读取产品配置版本：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (releaseParts && repoParts) {
    if (releaseParts.majorMinor !== repoParts.majorMinor) {
      failures.push(`security-matrix.json releaseVersion (${releaseVersion}) 主次版本与 openfsn.package.json (${repoVersion}) 不一致`);
    } else if (releaseParts.patch !== null && releaseVersion !== repoVersion) {
      failures.push(`security-matrix.json releaseVersion (${releaseVersion}) 与 openfsn.package.json (${repoVersion}) 不一致`);
    }
  }
  const maxItemOrdinal = repoParts?.ordinal ?? releaseOrdinal;
  if (!Array.isArray(matrix.secItems) || !Array.isArray(matrix.fixItems)) {
    failures.push('security-matrix.json 必须包含 secItems 与 fixItems 数组');
    return { failures, secCount: 0, fixCount: 0, moduleCount: allowedModules.size, requiredSecCount: 0, releaseVersion };
  }

  const requiredSecIds = [...REQUIRED_V220_SEC_IDS];
  if (releaseOrdinal !== null && releaseOrdinal >= 2021) {
    requiredSecIds.push(...REQUIRED_V221_SEC_IDS);
  }
  if (releaseOrdinal !== null && releaseOrdinal >= 2022) {
    requiredSecIds.push(...REQUIRED_V222_SEC_IDS);
  }
  if (releaseOrdinal !== null && releaseOrdinal >= 2023) {
    requiredSecIds.push(...REQUIRED_V223_SEC_IDS);
  }
  if (releaseOrdinal !== null && releaseOrdinal >= 2024) {
    requiredSecIds.push(...REQUIRED_V224_SEC_IDS);
  }
  if (releaseOrdinal !== null && releaseOrdinal >= 2025) {
    requiredSecIds.push(...REQUIRED_V225_SEC_IDS);
  }

  const seenSec = new Set();
  const secById = new Map();
  for (const item of matrix.secItems) {
    validateEntry(item, 'secItems', allowedModules, seenSec, root, maxItemOrdinal, failures);
    if (item && typeof item.id === 'string' && item.id) {
      secById.set(item.id, item);
    }
  }
  for (const reqId of REQUIRED_V220_SEC_IDS) {
    if (!seenSec.has(reqId)) {
      failures.push(`缺失 v2.20 必绿安全项：${reqId}`);
    }
  }
  if (releaseOrdinal !== null && releaseOrdinal >= 2021) {
    for (const reqId of REQUIRED_V221_SEC_IDS) {
      if (!seenSec.has(reqId)) {
        failures.push(`缺失 v2.21 必绿安全项：${reqId}`);
      }
    }
  }
  if (releaseOrdinal !== null && releaseOrdinal >= 2022) {
    if (allowedModules.size < 64) {
      failures.push(`v2.22 modules.json 注册单元数不得少于 64，实际为 ${allowedModules.size}`);
    }
    for (const reqId of REQUIRED_V222_SEC_IDS) {
      if (!seenSec.has(reqId)) {
        failures.push(`缺失 v2.22 必绿安全项：${reqId}`);
      }
    }
    const requiredModuleCoverage = [
      ['SEC-03', ['archive']],
      ['SEC-04', ['network_tls', 'network_cidr']],
      ['SEC-05', ['network_http', 'network_tls']],
      ['SEC-13', ['archive', 'filesystem_meta', 'filesystem_glob']],
      ['SEC-14', ['archive']],
      ['SEC-15', ['numeric', 'collections', 'text_utils', 'filesystem_glob']],
      ['SEC-18', ['archive', 'text_utils']],
      ['SEC-26', ['crypto_otp', 'crypto_jose']],
      ['SEC-30', ['filesystem_mmap', 'terminal']],
      ['SEC-31', ['ipc']],
    ];
    for (const [secId, reqMods] of requiredModuleCoverage) {
      const entry = secById.get(secId);
      if (!entry || !Array.isArray(entry.modules)) continue;
      for (const mod of reqMods) {
        if (!entry.modules.includes(mod)) {
          failures.push(`v2.22 安全项 ${secId} 缺少必填模块映射：${mod}`);
        }
      }
    }
  }
  if (releaseOrdinal !== null && releaseOrdinal >= 2023) {
    if (allowedModules.size < 72) {
      failures.push(`v2.23 modules.json 注册单元数不得少于 72，实际为 ${allowedModules.size}`);
    }
    for (const reqId of REQUIRED_V223_SEC_IDS) {
      if (!seenSec.has(reqId)) {
        failures.push(`缺失 v2.23 必绿安全项：${reqId}`);
      }
    }
    const requiredV223ModuleCoverage = [
      ['SEC-04', ['format_csv']],
      ['SEC-09', ['format_xml', 'format_html']],
      ['SEC-11', ['intl']],
      ['SEC-13', ['format_xml', 'format_toml_ini']],
      ['SEC-14', ['compression_xz_bzip2']],
      ['SEC-18', ['format_xml', 'format_html', 'format_toml_ini', 'format_cbor', 'format_msgpack', 'intl']],
      ['SEC-36', ['hardware', 'hardware_attestation', 'device_identity']],
    ];
    for (const [secId, reqMods] of requiredV223ModuleCoverage) {
      const entry = secById.get(secId);
      if (!entry || !Array.isArray(entry.modules)) continue;
      for (const mod of reqMods) {
        if (!entry.modules.includes(mod)) {
          failures.push(`v2.23 安全项 ${secId} 缺少必填模块映射：${mod}`);
        }
      }
    }
  }
  if (releaseOrdinal !== null && releaseOrdinal >= 2024) {
    if (allowedModules.size < 79) {
      failures.push(`v2.24 modules.json 注册单元数不得少于 79，实际为 ${allowedModules.size}`);
    }
    for (const reqId of REQUIRED_V224_SEC_IDS) {
      if (!seenSec.has(reqId)) {
        failures.push(`缺失 v2.24 必绿安全项：${reqId}`);
      }
    }
    const requiredV224ModuleCoverage = [
      ['SEC-29', ['device_biometrics', 'hardware_keystore', 'app_deeplink', 'app_shell']],
      ['SEC-05', ['app_connectivity']],
      ['SEC-09', ['format_xml', 'format_html', 'app_deeplink']],
      ['SEC-18', ['app_deeplink']],
      ['SEC-28', ['hardware_peripherals', 'hardware_keystore', 'device_biometrics', 'app_permissions', 'app_lifecycle', 'app_deeplink', 'app_connectivity']],
      ['SEC-31', ['ipc', 'app_lifecycle', 'app_permissions', 'database']],
      ['SEC-35', ['hardware_peripherals', 'hardware_keystore', 'device_biometrics']],
    ];
    for (const [secId, reqMods] of requiredV224ModuleCoverage) {
      const entry = secById.get(secId);
      if (!entry || !Array.isArray(entry.modules)) continue;
      for (const mod of reqMods) {
        if (!entry.modules.includes(mod)) {
          failures.push(`v2.24 安全项 ${secId} 缺少必填模块映射：${mod}`);
        }
      }
    }
  }
  if (releaseOrdinal !== null && releaseOrdinal >= 2025) {
    if (allowedModules.size < 81) {
      failures.push(`v2.25 modules.json 注册单元数不得少于 81，实际为 ${allowedModules.size}`);
    }
    for (const reqId of REQUIRED_V225_SEC_IDS) {
      if (!seenSec.has(reqId)) {
        failures.push(`缺失 v2.25 必绿安全项：${reqId}`);
      }
    }
    const requiredV225ModuleCoverage = [
      ['SEC-04', ['observability']],
      ['SEC-15', ['observability']],
      ['SEC-17', ['foundation', 'network_server', 'cache']],
      ['SEC-19', ['foundation', 'collections']],
      ['SEC-28', ['cache']],
      ['SEC-35', ['cache', 'observability']],
    ];
    for (const [secId, reqMods] of requiredV225ModuleCoverage) {
      const entry = secById.get(secId);
      if (!entry || !Array.isArray(entry.modules)) continue;
      for (const mod of reqMods) {
        if (!entry.modules.includes(mod)) {
          failures.push(`v2.25 安全项 ${secId} 缺少必填模块映射：${mod}`);
        }
      }
    }
  }

  const seenFix = new Set();
  for (const item of matrix.fixItems) {
    validateEntry(item, 'fixItems', allowedModules, seenFix, root, maxItemOrdinal, failures);
  }
  for (const reqId of REQUIRED_V220_FIX_IDS) {
    if (!seenFix.has(reqId)) {
      failures.push(`缺失 v2.20 源码缺口清零项：${reqId}`);
    }
  }

  return {
    failures,
    secCount: seenSec.size,
    fixCount: seenFix.size,
    moduleCount: allowedModules.size,
    requiredSecCount: requiredSecIds.length,
    releaseVersion,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const res = validateSecurityMatrix(repoRoot);
  assertNoFailures(
    res.failures,
    `安全追踪矩阵门禁通过：v${res.releaseVersion} SEC=${res.secCount}/${res.requiredSecCount}，FIX=${res.fixCount}/${REQUIRED_V220_FIX_IDS.length}，对齐 ${res.moduleCount} 单元模块`,
  );
}
