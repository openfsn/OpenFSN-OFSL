#!/usr/bin/env node
// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1c-security-baseline-and-fixes
// 强 SSOT SBOM 生成器：动态解析仓根 THIRD_PARTY_NOTICES 的 Summary Table 与各节，
// 校验 third_party/<dir> 真实存在并计算许可清单确定性 SHA-256，输出 CycloneDX 1.5 JSON。
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readRepositoryVersion } from '../lib/ofsl-contract-utils.mjs';

const DEFAULT_REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const EXCLUDED_TEST_SERVICES = new Set(['mariadb-server']);
const LICENSE_FILE_PATTERN = /^(?:LICENSE|COPYING|COPYRIGHT|NOTICE)(?:\.[A-Za-z0-9_.-]+)?$/iu;

function sha256Buffer(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function deterministicUuidV4FromHex(hex64) {
  const bytes = Buffer.from(hex64.slice(0, 32), 'hex');
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const h = bytes.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

function cleanBackticks(text) {
  return text.replace(/`/gu, '').trim();
}

function toPurlSlug(name) {
  const cleaned = name
    .replace(/\([^)]*\)/gu, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '');
  return cleaned || 'unknown';
}

function parseSummaryTable(noticesText) {
  const sectionMatch = /##\s+Summary Table\s*\r?\n([\s\S]*?)(?:\r?\n---|\r?\n##\s+\d+\.)/u.exec(noticesText);
  if (!sectionMatch) {
    throw new Error('THIRD_PARTY_NOTICES 缺少 ## Summary Table 节');
  }
  const rows = [];
  for (const rawLine of sectionMatch[1].split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line.startsWith('|') || line.startsWith('|---') || line.startsWith('| Component')) continue;
    const cols = line.split('|').slice(1, -1).map((cell) => cell.trim());
    if (cols.length < 4) continue;
    const component = cleanBackticks(cols[0]);
    const versionCell = cleanBackticks(cols[1]);
    const license = cleanBackticks(cols[2]);
    const scope = cleanBackticks(cols[3]);
    const version = versionCell.replace(/\s*\([^)]*\)\s*$/u, '').trim() || versionCell;
    rows.push({ component, version, versionRaw: versionCell, license, scope });
  }
  if (rows.length === 0) {
    throw new Error('THIRD_PARTY_NOTICES ## Summary Table 未解析到任何组件行');
  }
  return rows;
}

function parseNumberedSections(noticesText) {
  const sections = [];
  const headingRegex = /^##\s+(\d+)\.\s+(.+?)\r?\n([\s\S]*?)(?=^##\s+\d+\.|(?![\s\S]))/gmu;
  let match;
  while ((match = headingRegex.exec(noticesText)) !== null) {
    const index = Number.parseInt(match[1], 10);
    const heading = match[2].trim();
    const body = match[3];
    const vendorMatch = /Vendor directory:\s*`?(third_party\/[a-z0-9_.-]+)\/?`?/iu.exec(body);
    if (!vendorMatch) {
      throw new Error(`THIRD_PARTY_NOTICES 第 ${index} 节 (${heading}) 缺少 Vendor directory 声明`);
    }
    const vendorDir = vendorMatch[1].replace(/\/+$/u, '');
    const dirName = vendorDir.slice('third_party/'.length);
    if (EXCLUDED_TEST_SERVICES.has(dirName)) continue;

    // 提取标题中的名称、版本与 SPDX（例如 "Botan — 3.7.1 (`BSD-2-Clause`)"）。
    const titleMatch = /^(.+?)\s+—\s+([^\s(`]+)\s+\(`([^`]+)`\)/u.exec(heading);
    const sectionName = titleMatch ? cleanBackticks(titleMatch[1]) : cleanBackticks(heading);
    const sectionVersion = titleMatch ? titleMatch[2].replace(/^v(?=\d)/u, '').trim() : '';
    const sectionSpdx = titleMatch ? titleMatch[3].trim() : '';

    const explicitRefs = [...body.matchAll(/`(third_party\/[^`\s)]+)`/gu)]
      .map((item) => item[1].replace(/\/+$/u, ''))
      .filter((ref) => ref !== vendorDir && !ref.endsWith('/'));

    sections.push({
      index,
      heading,
      name: sectionName,
      version: sectionVersion,
      license: sectionSpdx,
      vendorDir,
      dirName,
      explicitRefs: [...new Set(explicitRefs)].sort(),
    });
  }
  if (sections.length === 0) {
    throw new Error('THIRD_PARTY_NOTICES 未解析到任何生产组件编号节');
  }
  return sections;
}

function resolveComponentLicenseFiles(rootDir, vendorDir, explicitRefs) {
  const absVendor = resolve(rootDir, vendorDir);
  if (!existsSync(absVendor)) {
    throw new Error(`生产第三方目录不存在：${vendorDir}`);
  }
  const stat = lstatSync(absVendor);
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw new Error(`生产第三方路径必须是普通目录（禁止 symlink）：${vendorDir}`);
  }

  const candidateSet = new Set();
  for (const ref of explicitRefs) {
    const absRef = resolve(rootDir, ref);
    if (existsSync(absRef) && lstatSync(absRef).isFile()) {
      candidateSet.add(ref);
    }
  }
  for (const entry of readdirSync(absVendor, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    if (LICENSE_FILE_PATTERN.test(entry.name) || (vendorDir === 'third_party/sqlite3' && entry.name === 'sqlite3.h')) {
      candidateSet.add(`${vendorDir}/${entry.name}`);
    }
  }
  const files = [...candidateSet].sort();
  if (files.length === 0) {
    throw new Error(`生产第三方目录缺少可校验的许可/清单文件：${vendorDir}`);
  }
  return files.map((relPath) => {
    const absFile = resolve(rootDir, relPath);
    const info = lstatSync(absFile);
    if (!info.isFile() || info.isSymbolicLink()) {
      throw new Error(`第三方许可文件不得为 symlink：${relPath}`);
    }
    const content = readFileSync(absFile);
    return { path: relPath, sha256: sha256Buffer(content), sizeBytes: content.length };
  });
}

function matchSummaryRow(section, summaryRows) {
  const direct = summaryRows.find((row) => (
    row.component.toLowerCase() === section.name.toLowerCase()
    || section.name.toLowerCase().startsWith(row.component.toLowerCase())
    || row.component.toLowerCase().startsWith(section.name.toLowerCase())
  ));
  if (direct) return direct;
  return summaryRows.find((row) => row.versionRaw.includes(section.dirName)) ?? null;
}

export function parseThirdPartyNotices(rootDir = DEFAULT_REPO_ROOT) {
  const noticesPath = resolve(rootDir, 'THIRD_PARTY_NOTICES');
  if (!existsSync(noticesPath)) {
    throw new Error(`找不到仓根 THIRD_PARTY_NOTICES：${noticesPath}`);
  }
  const noticesBuffer = readFileSync(noticesPath);
  const noticesText = noticesBuffer.toString('utf8');
  const summaryRows = parseSummaryTable(noticesText);
  const sections = parseNumberedSections(noticesText);

  const components = sections.map((section) => {
    const summary = matchSummaryRow(section, summaryRows);
    const version = section.version || summary?.version || '0.0.0';
    const license = section.license || summary?.license;
    if (!license) {
      throw new Error(`组件 ${section.name} (${section.vendorDir}) 缺少 SPDX 许可声明`);
    }
    const files = resolveComponentLicenseFiles(rootDir, section.vendorDir, section.explicitRefs);
    const digestInput = files.map((item) => `${item.path}:${item.sha256}`).join('\n');
    const componentSha256 = sha256Buffer(Buffer.from(digestInput, 'utf8'));
    const slug = toPurlSlug(section.dirName);
    const purl = `pkg:generic/${slug}@${version}`;
    return {
      type: 'library',
      'bom-ref': purl,
      name: section.name,
      version,
      purl,
      licenses: [{ expression: license }],
      hashes: [{ alg: 'SHA-256', content: componentSha256 }],
      properties: [
        { name: 'ofsl:vendorDir', value: section.vendorDir },
        { name: 'ofsl:integrationScope', value: summary?.scope ?? section.heading },
        { name: 'ofsl:licenseFiles', value: files.map((item) => item.path).join(',') },
      ],
    };
  });

  // 确认测试服务目录即使存在于磁盘也不会进入生产 SBOM。
  for (const excluded of EXCLUDED_TEST_SERVICES) {
    if (components.some((item) => item.name.includes(excluded) || item.purl.includes(excluded))) {
      throw new Error(`测试服务组件 ${excluded} 禁止进入生产 SBOM`);
    }
  }

  return {
    noticesSha256: sha256Buffer(noticesBuffer),
    summaryCount: summaryRows.length,
    components,
  };
}

export function generateSbom(version = readRepositoryVersion({ sourceRoot: DEFAULT_REPO_ROOT }), {
  rootDir = DEFAULT_REPO_ROOT,
  outputRoot = rootDir,
} = {}) {
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/u.test(version)) {
    throw new Error(`SBOM 版本号不是有效 semver：${String(version)}`);
  }
  const resolvedRoot = resolve(rootDir);
  const resolvedOutputRoot = resolve(outputRoot);
  const parsed = parseThirdPartyNotices(resolvedRoot);
  const seedDigest = sha256Buffer(Buffer.from(JSON.stringify({
    version,
    noticesSha256: parsed.noticesSha256,
    components: parsed.components.map((item) => ({ purl: item.purl, hashes: item.hashes })),
  }), 'utf8'));

  const sbom = {
    bomFormat: 'CycloneDX',
    specVersion: '1.5',
    serialNumber: `urn:uuid:${deterministicUuidV4FromHex(seedDigest)}`,
    version: 1,
    metadata: {
      component: {
        type: 'library',
        'bom-ref': `pkg:generic/openfsn-ofsl@${version}`,
        name: 'openfsn-ofsl',
        version,
        purl: `pkg:generic/openfsn-ofsl@${version}`,
        licenses: [{ expression: 'Apache-2.0' }],
      },
      properties: [
        { name: 'ofsl:noticeSource', value: 'THIRD_PARTY_NOTICES' },
        { name: 'ofsl:noticeSha256', value: parsed.noticesSha256 },
        { name: 'ofsl:excludedTestServices', value: [...EXCLUDED_TEST_SERVICES].join(',') },
      ],
    },
    components: parsed.components,
  };

  const relPath = `reports/release/${version}/sbom.cdx.json`;
  const absOut = resolve(resolvedOutputRoot, relPath);
  mkdirSync(dirname(absOut), { recursive: true });
  const serialized = `${JSON.stringify(sbom, null, 2)}\n`;
  writeFileSync(absOut, serialized, 'utf8');
  const sha256 = sha256Buffer(Buffer.from(serialized, 'utf8'));
  return {
    path: relative(resolvedOutputRoot, absOut).replaceAll('\\', '/'),
    fullPath: absOut,
    sha256,
    componentCount: parsed.components.length,
    sbom,
  };
}

function parseCliArgs(args) {
  let version = null;
  let outputRoot = DEFAULT_REPO_ROOT;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--output-root') {
      outputRoot = resolve(DEFAULT_REPO_ROOT, args[i + 1] ?? '');
      i += 1;
    } else if (arg.startsWith('--output-root=')) {
      outputRoot = resolve(DEFAULT_REPO_ROOT, arg.slice('--output-root='.length));
    } else if (!arg.startsWith('--') && version === null) {
      version = arg;
    }
  }
  return { version: version ?? readRepositoryVersion({ sourceRoot: DEFAULT_REPO_ROOT }), outputRoot };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const { version, outputRoot } = parseCliArgs(process.argv.slice(2));
  const result = generateSbom(version, { rootDir: DEFAULT_REPO_ROOT, outputRoot });
  console.log(`[generate:sbom] wrote ${result.path} (components=${result.componentCount}, sha256=${result.sha256.slice(0, 12)})`);
}
