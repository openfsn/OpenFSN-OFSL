#!/usr/bin/env node
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

import { runNetworkNative } from './native-cmake.mjs';
import { buildEmitContext } from '../../../scripts/generator/lib/emit-context.mjs';
import { renderTemplate } from '../../../scripts/generator/lib/template-renderer.mjs';

const moduleDir = resolve(dirname(fileURLToPath(import.meta.url)));
const repoRoot = resolve(moduleDir, '..', '..', '..');
const dslPath = resolve(repoRoot, 'ofsl', 'dsl', 'modules', 'network_dns', 'network_dns.ofsl.ts');
const coreHeaderPath = resolve(repoRoot, 'cpp', 'core', 'network_dns', 'network_dns_core.h');
const coreSourcePath = resolve(repoRoot, 'cpp', 'core', 'network_dns', 'network_dns_core.cpp');
const recordsAnchorSourcePath = resolve(repoRoot, 'cpp', 'core', 'network_dns', 'network_dns_records_anchor.cpp');
const dnsPalHeaderPath = resolve(repoRoot, 'cpp', 'pal', 'network', 'network_dns_provider.hpp');
const dnsPalSourcePath = resolve(repoRoot, 'cpp', 'pal', 'network', 'network_dns_provider.cpp');
const providerSourcePath = resolve(repoRoot, 'cpp', 'pal', 'network', 'network_provider.cpp');
const contextSourcePath = resolve(repoRoot, 'cpp', 'runtime', 'ofsn_context.cpp');

function outputOf(result) {
  return `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
}

function findVsVars64() {
  const programFilesX86 = process.env.ProgramFilesX86 ?? process.env['ProgramFiles(x86)'];
  const candidates = [
    programFilesX86 && join(programFilesX86, 'Microsoft Visual Studio', 'Installer', 'vswhere.exe'),
    process.env.ProgramFiles && join(process.env.ProgramFiles, 'Microsoft Visual Studio', 'Installer', 'vswhere.exe'),
  ].filter(Boolean);
  for (const vswhere of candidates) {
    if (!existsSync(vswhere)) continue;
    const result = spawnSync(vswhere, [
      '-latest',
      '-products',
      '*',
      '-requires',
      'Microsoft.VisualStudio.Component.VC.Tools.x86.x64',
      '-property',
      'installationPath',
    ], { encoding: 'utf8', windowsHide: true });
    if (result.status !== 0) continue;
    const installationPath = (result.stdout ?? '').trim().split(/\r?\n/).find(Boolean);
    if (!installationPath) continue;
    const vcvars = join(installationPath, 'VC', 'Auxiliary', 'Build', 'vcvars64.bat');
    if (existsSync(vcvars)) return vcvars;
  }
  return null;
}

test('network_dns DSL 冻结 DNS.resolve 的公开 owner、async、权限和私有 Wire 边界', () => {
  assert.ok(existsSync(dslPath), `缺少 network_dns DSL：${dslPath}`);
  const source = readFileSync(dslPath, 'utf8');
  assert.match(source, /export default abstract class NetworkDns\b/);
  assert.match(source, /@ofsl\.public_owner network_dns\.DNS\b/);
  assert.match(source, /@ofsl\.public_subject dns\b/);
  assert.match(source, /@ofsl\.public_verb resolve\b/);
  assert.match(source, /@ofsl\.public_method resolve\b/);
  assert.match(source, /@ofsl\.c_symbol ofsn_dns_resolve\b/);
  assert.match(source, /@ofsl\.c_symbol ofsn_dns_record_resolve\b/);
  assert.match(source, /@ofsl\.async true\b/);
  assert.match(source, /@ofsl\.requires network\.dns\.resolve\b/);
  assert.match(source, /abstract resolve\(hostname: string, options: DNSResolveOptions \| null\): IPAddressWire\[\]/);
  assert.match(source, /abstract resolveRecords\(hostname: string, recordType: DNSRecordType, options: DNSRecordQueryOptions \| null\): DNSRecord\[\]/);
  assert.match(source, /export interface IPAddressWire\b/);
  assert.match(source, /export interface NetworkOperationOptionsWire\b/);
  assert.match(source, /export interface NetworkProviderIdentityWire\b/);
  assert.doesNotMatch(source, /^\s*import\s/m, '物理 DSL 不得跨 unit import');
  assert.doesNotMatch(source, /@ofsl\.public_owner network_dns\.IPAddress\b/, 'DNS unit 不得重复公开 IPAddress');
  assert.doesNotMatch(source, /@ofsl\.public_owner network_dns\.NetworkDNS\b|Base64|base64/, '公开 façade 不得泄漏前缀别名或 Base64');
});

test('network_dns DSL 可由 V2 Compiler 独立发射 async IR/IDL', () => {
  const outputDir = resolve(repoRoot, 'temp', 'network-v2', 'dns-compile');
  mkdirSync(outputDir, { recursive: true });
  const result = spawnSync(process.execPath, [
    resolve(repoRoot, 'scripts', 'compiler', 'compile-dsl.mjs'),
    dslPath,
    '--profile',
    'v2',
    '--out-dir',
    outputDir,
  ], { cwd: repoRoot, encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, outputOf(result));

  const ir = JSON.parse(readFileSync(resolve(outputDir, 'ofsl', 'ir', 'network_dns', 'network_dns.ir.json'), 'utf8'));
  const idl = JSON.parse(readFileSync(resolve(outputDir, 'ofsl', 'idl', 'network_dns', 'network_dns.json'), 'utf8'));
  const irFunction = ir.services.NetworkDns.functions.resolve;
  const idlFunction = idl.services.NetworkDns.functions.resolve;
  assert.equal(irFunction.attributes.async, true);
  assert.equal(idlFunction.attributes.async, true);
  assert.deepEqual(idlFunction.attributes.requires, { all: ['network.dns.resolve'] });
  assert.equal(idlFunction.publicOwner, 'network_dns.DNS');
  assert.equal(idlFunction.publicVerb, 'resolve');
  assert.equal(idlFunction.generatedCoreAnchor, 'ofsl::network_dns::resolve');

  const recordsIdl = idl.services.NetworkDns.functions.resolveRecords;
  assert.equal(recordsIdl.attributes.async, true);
  assert.deepEqual(recordsIdl.attributes.requires, { all: ['network.dns.resolve'] });
  assert.equal(recordsIdl.publicOwner, 'network_dns.DNS');
  assert.equal(recordsIdl.publicVerb, 'resolve');
  assert.equal(recordsIdl.publicMethod, 'resolveRecords');
  assert.equal(recordsIdl.cSymbol, 'ofsn_dns_record_resolve');
  assert.equal(recordsIdl.generatedCoreAnchor, 'ofsl::network_dns::resolveRecords');
  assert.equal(recordsIdl.attributes.targetSupport?.web, 'unsupported');
});

test('network_dns Core/PAL 使用真实 Native DNS，严格校验并保持确定性', () => {
  for (const path of [coreHeaderPath, coreSourcePath, recordsAnchorSourcePath, dnsPalHeaderPath, dnsPalSourcePath]) {
    assert.ok(existsSync(path), `缺少 DNS lane 文件：${path}`);
  }
  const coreHeader = readFileSync(coreHeaderPath, 'utf8');
  const coreSource = readFileSync(coreSourcePath, 'utf8');
  const recordsAnchorSource = readFileSync(recordsAnchorSourcePath, 'utf8');
  assert.match(coreHeader, /class DNSCore final/);
  assert.match(coreHeader, /network_dns_provider\.hpp/);
  assert.doesNotMatch(coreHeader, /network_capability_core/, 'DNS Core 不得 include capability unit Core');
  assert.match(coreHeader, /ofstd_canonical_json_try\.h/, 'DNS Core 必须统一使用受管 Canonical JSON 编码器');
  for (const source of [coreSource, recordsAnchorSource]) {
    assert.doesNotMatch(source, /getaddrinfo|WSAStartup|WinSock|sockaddr|DnsQuery|res_nquery|res_query/, '宿主 DNS I/O 只能位于 PAL adapter');
    assert.match(source, /tryEncodeCanonicalJsonText/, 'DNS Core 禁止手工拼接 JSON 字符串');
    assert.match(source, /is_valid_utf8/, 'DNS Core 必须校验输出字符串 UTF-8 合法性');
  }

  const result = runNetworkNative('network_dns');
  assert.equal(result.build.status, 0, `CMake Native 构建失败：\n${outputOf(result.build)}`);
  assert.ok(result.run, 'CMake Native 未产生 cpp_test 运行结果');
  assert.equal(result.run.status, 0, `CMake harness 运行失败：\n${outputOf(result.run)}`);
  assert.match(result.run.stdout ?? '', /NETWORK_DNS_NATIVE_HARNESS_GREEN/, 'DNS harness 未报告 GREEN');
});

test('network_dns async C ABI start 按 cSymbol 区分 overload 并各自只调用一次 Core anchor', () => {
  const idlPath = resolve(repoRoot, 'temp', 'network-v2', 'dns-compile', 'ofsl', 'idl', 'network_dns', 'network_dns.json');
  assert.ok(existsSync(idlPath), '缺少前置 DSL temp compile 的 network_dns IDL');
  const idl = JSON.parse(readFileSync(idlPath, 'utf8'));
  const failures = [];
  const context = buildEmitContext({
    idl,
    requestedModuleName: 'network_dns',
    sdkSurface: 'DNS',
    sdkTargetIds: ['ts', 'cpp_sdk'],
    coreBinding: 'generated_core_anchor',
  }, failures);
  const glue = renderTemplate('generator/templates/cpp_core/c_api_glue.ejs', context, failures);
  assert.deepEqual(failures, []);
  const specs = [
    { method: 'resolve', symbol: 'ofsn_dns_resolve', anchor: 'ofsl::network_dns::resolve' },
    { method: 'resolveRecords', symbol: 'ofsn_dns_record_resolve', anchor: 'ofsl::network_dns::resolveRecords' },
  ];
  for (const spec of specs) {
    assert.equal(idl.services.NetworkDns.functions[spec.method].cSymbol, spec.symbol,
      `${spec.method} 必须保持既有 C ABI overload discriminator`);
    const otherAnchor = spec.method === 'resolve' ? 'ofsl::network_dns::resolveRecords' : 'ofsl::network_dns::resolve';
    const startBodies = generatedAbiFunctionBodies(glue, spec.symbol);
    assert.ok(startBodies.length > 0, `${spec.symbol} 必须生成 C ABI start 函数体`);
    const startCounts = startBodies.map((body) => countCoreAnchorCalls(body, spec.anchor));
    assert.ok(startCounts.every((count) => count <= 1), `${spec.symbol} start 不得因 B2S probe/copy 重复执行 Core anchor`);
    assert.equal(startCounts.filter((count) => count === 1).length, 1,
      `${spec.symbol} 的同步 fallback 必须恰好一次执行所选 Core anchor`);
    assert.ok(startBodies.some((body) => body.includes('ofsl_validation_schedule')),
      `${spec.symbol} asyncify start 必须调度 validation worker`);
    assert.ok(startBodies.some((body) => body.includes(`${spec.symbol}_native_async_run`)),
      `${spec.symbol} Native async start 必须调度对应 worker`);

    for (const workerSuffix of ['validation_run', 'native_async_run']) {
      const workerBodies = generatedAbiFunctionBodies(glue, `${spec.symbol}_${workerSuffix}`);
      assert.equal(workerBodies.length, 1, `${spec.symbol} 必须只生成一个 ${workerSuffix} worker`);
      assert.equal(countCoreAnchorCalls(workerBodies[0], spec.anchor), 1,
        `${spec.symbol}_${workerSuffix} 必须恰好一次执行所选 Core anchor`);
      assert.equal(countCoreAnchorCalls(workerBodies[0], otherAnchor), 0,
        `${spec.symbol}_${workerSuffix} 不得调用另一个 overload 的 Core anchor`);
    }
    for (const body of startBodies) {
      assert.equal(countCoreAnchorCalls(body, otherAnchor), 0,
        `${spec.symbol} 必须仅调用由 cSymbol 选中的 overload anchor`);
    }
  }
});

function generatedAbiFunctionBodies(source, symbol) {
  const signature = new RegExp(`\\b${escapeRegExp(symbol)}\\s*\\(`, 'gu');
  const bodies = [];
  for (const match of source.matchAll(signature)) {
    const openParen = source.indexOf('(', match.index);
    let parenDepth = 0;
    let closeParen = -1;
    for (let index = openParen; index < source.length; index += 1) {
      if (source[index] === '(') parenDepth += 1;
      else if (source[index] === ')') {
        parenDepth -= 1;
        if (parenDepth === 0) {
          closeParen = index;
          break;
        }
      }
    }
    if (closeParen < 0) continue;
    const bodyStart = source.indexOf('{', closeParen);
    const declarationEnd = source.indexOf(';', closeParen);
    if (bodyStart < 0 || (declarationEnd >= 0 && declarationEnd < bodyStart)) continue;
    bodies.push(source.slice(bodyStart + 1, matchingBraceEnd(source, bodyStart)));
  }
  return bodies;
}

function countCoreAnchorCalls(body, anchor) {
  return body.match(new RegExp(`${escapeRegExp(anchor)}\\s*\\(`, 'gu'))?.length ?? 0;
}

function matchingBraceEnd(source, openingBrace) {
  let depth = 0;
  let quote = null;
  let lineComment = false;
  let blockComment = false;
  for (let index = openingBrace; index < source.length; index += 1) {
    const current = source[index];
    const next = source[index + 1];
    if (lineComment) {
      if (current === '\n') lineComment = false;
      continue;
    }
    if (blockComment) {
      if (current === '*' && next === '/') { blockComment = false; index += 1; }
      continue;
    }
    if (quote !== null) {
      if (current === '\\') { index += 1; continue; }
      if (current === quote) quote = null;
      continue;
    }
    if (current === '/' && next === '/') { lineComment = true; index += 1; continue; }
    if (current === '/' && next === '*') { blockComment = true; index += 1; continue; }
    if (current === '"' || current === "'") { quote = current; continue; }
    if (current === '{') depth += 1;
    else if (current === '}' && --depth === 0) return index;
  }
  assert.fail('生成 C API 函数体大括号不匹配');
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}
