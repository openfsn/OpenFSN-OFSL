#!/usr/bin/env node
// @aiep ofsl-tooling-plan-0052-v3-header-only-cpp-sdk-api-v2-and-native-closure#feature/version-3-0-0-and-test-migration
// OFSL v3.0.0 全量 59 原生包静态清零、纯 C11、C++20 禁用异常与 Windows 四 CRT 矩阵验收脚本。

import { runReleaseProcess } from '../release/lib/release-utils.mjs';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveCmakeTools } from '../cmake/resolve-cmake-tools.mjs';
import { resolveNativeArtifactTarget } from '../native/native-artifact-specs.mjs';
import { resolveNativeCmakeToolchain } from '../native/native-cmake-toolchain.mjs';
import { resolveNativeTools } from '../native/resolve-native-tools.mjs';
import { stripCommentsAndStrings } from './check-no-direct-stdout.mjs';
import { stripCommentsOnly, validateApiV2 } from './verify-v3-native-api-check.mjs';

export { stripCommentsOnly };

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const EXPECTED_NATIVE_PACKAGE_COUNT = 59;
export const EXPECTED_FUNCTIONAL_PACKAGE_COUNT = 58;
export const NETWORK_RUNTIME_PACKAGE = 'ofsl-network-runtime';
export const MAX_API_FILE_BYTES = 40 * 1024;
export const SEVEN_NETWORK_CONSUMER_PACKAGES = Object.freeze([
  'ofsl-network-http', 'ofsl-network-quic', 'ofsl-network-server', 'ofsl-network-websocket',
  'ofsl-network_dns', 'ofsl-network_tcp', 'ofsl-network_udp',
]);
export const WINDOWS_CRT_MATRIX = Object.freeze([
  { id: 'mt-release', label: 'Release /MT', buildType: 'Release', runtimeLibrary: 'MultiThreaded', expectDll: 0, expectDebug: 0 },
  { id: 'md-release', label: 'Release /MD', buildType: 'Release', runtimeLibrary: 'MultiThreadedDLL', expectDll: 1, expectDebug: 0 },
  { id: 'mtd-debug', label: 'Debug /MTd', buildType: 'Debug', runtimeLibrary: 'MultiThreadedDebug', expectDll: 0, expectDebug: 1 },
  { id: 'mdd-debug', label: 'Debug /MDd', buildType: 'Debug', runtimeLibrary: 'MultiThreadedDebugDLL', expectDll: 1, expectDebug: 1 },
]);

const HEADER_EXTS = new Set(['.h', '.hpp', '.inl']);
const FORBIDDEN_PATTERNS = Object.freeze([
  ['OFSLError', /\bOFSLError\b/u], ['throw', /\bthrow\b/u], ['try', /\btry\b/u], ['catch', /\bcatch\b/u],
  ...['runtime_error', 'exception', 'string', 'string_view', 'vector', 'map', 'set', 'optional', 'variant', 'shared_ptr', 'unique_ptr', 'function', 'span']
    .map((id) => [`std::${id}`, new RegExp(`\\bstd\\s*::\\s*${id}\\b`, 'u')]),
]);
const DEF_CONC = Math.min(6, Math.max(2, cpus().length));
const CMAKE_MS = 180_000;
const RUN_MS = 30_000;
const cmPath = (p) => p.replaceAll('\\', '/');

export function readRepoVersion(root = repoRoot) {
  const v = JSON.parse(readFileSync(resolve(root, 'openfsn.package.json'), 'utf8')).version;
  if (typeof v !== 'string' || !v.trim()) throw new Error('openfsn.package.json 缺少有效 version');
  return v.trim();
}

export function resolveDefaultDistRoot({ root = repoRoot, version = readRepoVersion(root), platform = process.platform, arch = process.arch } = {}) {
  return resolve(root, 'dist', resolveNativeArtifactTarget(platform, arch).outputTarget, version, 'openfsn_modules', 'openfsn');
}

export function parseCliArgs(argv = process.argv.slice(2), { root = repoRoot } = {}) {
  const o = { distRoot: null, version: null, platform: process.platform, skipCrtMatrix: false, json: false, concurrency: DEF_CONC, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '-h' || a === '--help') o.help = true;
    else if (a === '--skip-crt-matrix') o.skipCrtMatrix = true;
    else if (a === '--json') o.json = true;
    else if (['--dist-root', '--version', '--platform', '--concurrency'].includes(a)) {
      if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) throw new Error(`参数 ${a} 缺少取值`);
      const v = argv[++i];
      if (a === '--dist-root') o.distRoot = resolve(v);
      else if (a === '--version') o.version = v.trim();
      else if (a === '--platform') o.platform = v.trim();
      else { const n = Number.parseInt(v, 10); if (!Number.isInteger(n) || n < 1 || n > 16) throw new Error('--concurrency 需为 1..16'); o.concurrency = n; }
    } else throw new Error(`不支持的命令行参数：${a}`);
  }
  if (!['win32', 'linux'].includes(o.platform)) throw new Error(`--platform 仅支持 win32 或 linux：${o.platform}`);
  const version = o.version ?? readRepoVersion(root);
  return { ...o, version, distRoot: o.distRoot ?? resolveDefaultDistRoot({ root, version, platform: o.platform }) };
}

export const formatHelpText = () => '用法：node scripts/quality/verify-v3-native-packages.mjs [--dist-root <dir>] [--version <ver>] [--platform win32|linux] [--skip-crt-matrix] [--concurrency <1..16>] [--json]';

function walkFiles(dir, prefix = '', out = []) {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const absPath = join(dir, e.name), relPath = prefix ? `${prefix}/${e.name}` : e.name, st = lstatSync(absPath);
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) walkFiles(absPath, relPath, out);
    else if (st.isFile()) out.push({ absPath, relPath, size: st.size });
  }
  return out;
}

const lineAt = (s, off) => { let l = 1; for (let i = 0; i < off; i += 1) if (s[i] === '\n') l += 1; return l; };
const hasFile = (root, p) => {
  const rel = relative(root, p);
  if (rel.startsWith('..') || isAbsolute(rel)) return false;
  try { const st = lstatSync(p); return !st.isSymbolicLink() && st.isFile(); } catch { return false; }
};
const mkWork = (workRoot, sub, name) => {
  const workDir = resolve(workRoot, sub, name), srcDir = resolve(workDir, 'src'), buildDir = resolve(workDir, 'build');
  mkdirSync(srcDir, { recursive: true });
  return { workDir, srcDir, buildDir };
};

function discoverPackages(distRoot) {
  if (!existsSync(distRoot) || !statSync(distRoot).isDirectory()) throw new Error(`原生交付目录不存在：${distRoot}`);
  return readdirSync(distRoot, { withFileTypes: true })
    .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(({ name: dirName }) => {
      const pkgDir = resolve(distRoot, dirName), mp = resolve(pkgDir, 'openfsn.package.json');
      const isNetworkRuntime = dirName === NETWORK_RUNTIME_PACKAGE;
      if (!existsSync(mp)) return { dirName, pkgDir, manifest: null, isNetworkRuntime };
      const manifest = JSON.parse(readFileSync(mp, 'utf8'));
      const cmakeConfig = manifest.sdks?.cmake?.config ?? '';
      const targets = manifest.sdks?.cmake?.targets ?? [];
      const pt = manifest.profile ? `OFSL::${manifest.profile}` : null;
      return {
        dirName, pkgDir, manifest, isNetworkRuntime, cmakeConfig, targets,
        configName: cmakeConfig.replace(/Config\.cmake$/u, ''),
        primaryTarget: (pt && targets.includes(pt)) ? pt : (targets.find((t) => t.startsWith('OFSL::')) ?? targets[0] ?? null),
        cHeaders: manifest.sdks?.c?.headers ?? [],
        publicCppEntryHeaders: (manifest.sdks?.cpp?.headers ?? []).filter((h) => /^include\/[^/]+\.hpp$/u.test(h)).map((h) => h.slice(8)),
        dependencies: Object.keys(manifest.dependencies ?? {}).sort(),
      };
    });
}

function resolveInclude(target, headerAbs, pkg, distRoot) {
  const inc = resolve(pkg.pkgDir, 'include');
  if (hasFile(inc, resolve(dirname(headerAbs), target)) || hasFile(inc, resolve(inc, target))) return true;
  return pkg.dependencies.some((d) => { const di = resolve(distRoot, d.replace(/^@openfsn\//u, ''), 'include'); return hasFile(di, resolve(di, target)); });
}

export function runGate1StaticAndMetadata({ distRoot, version }) {
  const t0 = Date.now(), failures = [], packages = discoverPackages(distRoot);
  const byName = new Map(packages.map((p) => [p.dirName, p])), functional = packages.filter((p) => !p.isNetworkRuntime);
  if (packages.length !== EXPECTED_NATIVE_PACKAGE_COUNT) failures.push(`[门禁1/包数] 期望恰好 ${EXPECTED_NATIVE_PACKAGE_COUNT} 个原生包，实际 ${packages.length}`);
  if (!byName.has(NETWORK_RUNTIME_PACKAGE)) failures.push(`[门禁1/包清单] 缺少共享运行时包 ${NETWORK_RUNTIME_PACKAGE}`);
  if (functional.length !== EXPECTED_FUNCTIONAL_PACKAGE_COUNT) failures.push(`[门禁1/包数] 期望 ${EXPECTED_FUNCTIONAL_PACKAGE_COUNT} 功能包，实际 ${functional.length}`);
  const m = { packageCount: packages.length, functionalPackageCount: functional.length, staticWrapperLibCount: 0, ofslErrorHeaderCount: 0, sourcesJsonCount: 0, scannedHeaderCount: 0, forbiddenTokenHits: 0, danglingIncludeHits: 0, verifiedApiPackages: 0, totalApiSymbols: 0, verifiedNetworkConsumers: SEVEN_NETWORK_CONSUMER_PACKAGES.length };
  for (const pkg of packages) {
    const fail = (tag, msg) => failures.push(`[门禁1/${tag}] ${pkg.dirName}: ${msg}`);
    if (!pkg.manifest) { fail('元数据', '缺 openfsn.package.json'); continue; }
    if (pkg.manifest.version !== version) fail('版本', `${pkg.manifest.version} != ${version}`);
    if (!pkg.cmakeConfig || !pkg.configName || !existsSync(resolve(pkg.pkgDir, pkg.cmakeConfig))) fail('CMake', `缺 ${pkg.cmakeConfig || 'CMake配置'}`);
    for (const f of walkFiles(pkg.pkgDir)) {
      const b = basename(f.relPath), bl = b.toLowerCase();
      if (/_cpp_sdk_static\.(?:lib|a)$/iu.test(b)) { m.staticWrapperLibCount += 1; fail('清零', `禁止的静态包装库 ${f.relPath}`); }
      if (bl === 'ofslerror.hpp') { m.ofslErrorHeaderCount += 1; fail('清零', `残留 ${f.relPath}`); }
      if (bl.endsWith('.sources.json')) { m.sourcesJsonCount += 1; fail('清零', `残留 ${f.relPath}`); }
      if (/^OFSL[A-Za-z0-9]*Config\.cmake$/u.test(b) && /cpp_sdk_static/u.test(readFileSync(f.absPath, 'utf8'))) fail('CMake', `${f.relPath} 含 cpp_sdk_static`);
    }
    for (const f of walkFiles(resolve(pkg.pkgDir, 'include')).filter((x) => HEADER_EXTS.has(extname(x.relPath).toLowerCase()))) {
      m.scannedHeaderCount += 1;
      const raw = readFileSync(f.absPath, 'utf8'), noC = stripCommentsOnly(raw), noCS = stripCommentsAndStrings(raw, true);
      const cj = /\bofstd_canonical_json\.h\b/u.exec(noC);
      if (cj) { m.forbiddenTokenHits += 1; fail('头文件', `include/${f.relPath}:${lineAt(noC, cj.index)} 命中 ofstd_canonical_json.h`); }
      for (const [label, re] of FORBIDDEN_PATTERNS) { const hit = re.exec(noCS); if (hit) { m.forbiddenTokenHits += 1; fail('头文件', `include/${f.relPath}:${lineAt(noCS, hit.index)} 命中禁止标识符 ${label}`); } }
      for (const inc of noC.matchAll(/^\s*#\s*include\s*"([^"]+)"/gmu)) { if (!resolveInclude(inc[1], f.absPath, pkg, distRoot)) { m.danglingIncludeHits += 1; fail('头文件', `include/${f.relPath}:${lineAt(noC, inc.index)} 悬空缺失本地包含 "${inc[1]}"`); } }
    }
    if (!pkg.isNetworkRuntime) { m.totalApiSymbols += validateApiV2(pkg, fail, { walkFiles, maxApiFileBytes: MAX_API_FILE_BYTES }); m.verifiedApiPackages += 1; }
  }
  for (const name of SEVEN_NETWORK_CONSUMER_PACKAGES) {
    const pkg = byName.get(name);
    if (!pkg?.manifest) { failures.push(`[门禁1/网络闭包] 缺少 ${name}`); continue; }
    for (const dep of ['@openfsn/ofsl-network_capability', '@openfsn/ofsl-network-runtime']) if (!pkg.dependencies.includes(dep)) failures.push(`[门禁1/网络闭包] ${name}: dependencies 缺少 ${dep}`);
    const cp = resolve(pkg.pkgDir, pkg.cmakeConfig);
    if (existsSync(cp)) {
      const cfg = readFileSync(cp, 'utf8');
      if (!/find_dependency\s*\(\s*OFSLNetwork\s+/u.test(cfg)) failures.push(`[门禁1/网络闭包] ${name}/${pkg.cmakeConfig}: 缺少 find_dependency(OFSLNetwork ...)`);
      if (/cpp_sdk_static/u.test(cfg)) failures.push(`[门禁1/网络闭包] ${name}/${pkg.cmakeConfig}: 含 cpp_sdk_static`);
    }
  }
  return { gate: 'gate1-static-and-metadata', passed: !failures.length, durationMs: Date.now() - t0, packages, metrics: m, failures };
}

export function resolveVerificationToolchain({ platform }) {
  const { cmake, ninja } = resolveCmakeTools();
  if (platform === 'win32') {
    const tc = resolveNativeCmakeToolchain({ vcvars: resolveNativeTools().vcvars, cwd: repoRoot });
    return { platform, cmake, ninja, generator: ninja ? 'Ninja' : 'NMake Makefiles', cCompiler: tc.compiler, cxxCompiler: tc.compiler, env: tc.executionEnvironment, toolchainKey: tc.key };
  }
  const which = (b) => { const r = runReleaseProcess('which', [b], { env: process.env, timeout: 10_000 }); return !r.error && r.status === 0 ? r.stdout.trim().split(/\r?\n/u).find(Boolean) : null; };
  const gcc = which('gcc'), gxx = which('g++');
  if (!gcc || !gxx) throw new Error('Linux 验收要求本机存在 gcc 与 g++');
  return { platform, cmake, ninja, generator: ninja ? 'Ninja' : 'Unix Makefiles', cCompiler: gcc, cxxCompiler: gxx, env: { ...process.env }, toolchainKey: `gcc:${gcc}` };
}

function runProc(cmd, args, { cwd, env, timeoutMs = CMAKE_MS } = {}) {
  const r = runReleaseProcess(cmd, args, { cwd, env, timeout: timeoutMs, windowsHide: true, maxBuffer: 32 * 1024 * 1024 });
  const timedOut = r.error?.code === 'ETIMEDOUT';
  return Promise.resolve({
    status: r.status ?? -1,
    error: timedOut ? new Error(`超时>${timeoutMs}ms`) : (r.error ?? null),
    timedOut,
    stdout: r.stdout ?? '',
    stderr: r.stderr ?? '',
  });
}

async function runPool(items, conc, fn) {
  const res = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(conc, items.length) }, async () => { while (i < items.length) { const k = i; i += 1; res[k] = await fn(items[k], k); } }));
  return res;
}

function runtimeEnv(tc, distRoot, pkgs = []) {
  if (tc.platform === 'win32') return tc.env;
  const dirs = new Set();
  for (const p of pkgs) {
    const b = resolve(p.pkgDir, 'bin'); if (existsSync(b)) dirs.add(b);
    for (const d of p.dependencies ?? []) { const db = resolve(distRoot, d.replace(/^@openfsn\//u, ''), 'bin'); if (existsSync(db)) dirs.add(db); }
  }
  const rt = resolve(distRoot, NETWORK_RUNTIME_PACKAGE, 'bin'); if (existsSync(rt)) dirs.add(rt);
  return { ...tc.env, LD_LIBRARY_PATH: [...dirs, ...(tc.env.LD_LIBRARY_PATH ? [tc.env.LD_LIBRARY_PATH] : [])].join(':') };
}

function fmtFail(prefix, step, r) {
  const tail = `${r.stdout}\n${r.stderr}`.trim().split(/\r?\n/u).slice(-12).join('\n');
  return `${prefix} [${step}] 失败（${r.timedOut ? '超时' : (r.error?.message ?? `exit=${r.status}`)}）${tail ? `\n${tail}` : ''}`;
}

async function cfgBuildRun({ tc, workDir, srcDir, buildDir, extraArgs = [], exes = [], runEnv = tc.env, label, buildMs = CMAKE_MS }) {
  const args = ['-S', srcDir, '-B', buildDir, '-G', tc.generator, ...(tc.ninja ? [`-DCMAKE_MAKE_PROGRAM=${cmPath(tc.ninja)}`] : []), `-DCMAKE_C_COMPILER=${cmPath(tc.cCompiler)}`, `-DCMAKE_CXX_COMPILER=${cmPath(tc.cxxCompiler)}`, '-DOFSL_LINKAGE=shared', ...extraArgs];
  const cfg = await runProc(tc.cmake, args, { cwd: workDir, env: tc.env });
  if (cfg.status !== 0) return fmtFail(label, 'configure', cfg);
  if (!exes.length) return null;
  const bld = await runProc(tc.cmake, ['--build', buildDir], { cwd: workDir, env: tc.env, timeoutMs: buildMs });
  if (bld.status !== 0) return fmtFail(label, 'build', bld);
  for (const exe of exes) {
    const run = await runProc(exe.path, [], { cwd: dirname(exe.path), env: runEnv, timeoutMs: RUN_MS });
    if (run.status !== 0) return fmtFail(`${label}${exe.tag ? `/${exe.tag}` : ''}`, 'run', run);
  }
  return null;
}

const NOEXC = '#if defined(_MSC_VER)&&defined(_CPPUNWIND)\n#error "MSVC须/EHs-c-"\n#endif\n#if !defined(_MSC_VER)&&defined(__EXCEPTIONS)\n#error "GCC须-fno-exceptions"\n#endif';
const WIN_H = '#if defined(_WIN32)\n#ifndef WIN32_LEAN_AND_MEAN\n#define WIN32_LEAN_AND_MEAN\n#endif\n#ifndef NOMINMAX\n#define NOMINMAX\n#endif\n#include <windows.h>\n#endif';
const CTX_H = 'struct ScopedCtx{using CreateFn=ofsn_status_t(*)(const uint8_t*,uint64_t,ofsn_context_t**);using DestroyFn=ofsn_status_t(*)(ofsn_context_t*);ofsn_context_t* raw=nullptr;DestroyFn destroyFn=&ofsn_context_destroy;bool init(const char* j,const char* dll=nullptr)noexcept{CreateFn createFn=&ofsn_context_create_from_json;\n#if defined(_WIN32)\nif(dll){HMODULE mod=GetModuleHandleA(dll);if(!mod)return false;createFn=reinterpret_cast<CreateFn>(GetProcAddress(mod,"ofsn_context_create_from_json"));destroyFn=reinterpret_cast<DestroyFn>(GetProcAddress(mod,"ofsn_context_destroy"));if(!createFn||!destroyFn)return false;}\n#else\n(void)dll;\n#endif\nreturn createFn(reinterpret_cast<const uint8_t*>(j),static_cast<uint64_t>(strlen(j)),&raw)==OFSN_OK&&raw;}~ScopedCtx()noexcept{if(raw&&destroyFn)(void)destroyFn(raw);}};';
const EP_H = 'inline ::openfsn::network_capability::IPEndpoint loEp(uint16_t p)noexcept{::openfsn::network_capability::IPEndpoint e{};e.address.family=::openfsn::network_capability::IPFamily::IPV4;e.address.value="127.0.0.1";e.port=p;return e;}';
const cppHelpers = (c) => [c.includes('ScopedCtx') ? CTX_H : '', c.includes('loEp(') ? EP_H : ''].filter(Boolean).join('\n');

const SPECIAL_SMOKE = Object.freeze({
  ofstd: '{auto v=foundation::Version::get();if(!v.ok()||!v->outVersion||foundation::Status::name(OFSN_OK)!=StringView("OFSN_OK"))return 31;Bytes r;if(!r.resize(16U)||!foundation::SecureRandom::fill(r).ok())return 32;}',
  'ofsl-config': '{auto c=config::Config::create();if(!c.ok())return 35;auto h=c->has("v3.smoke.missing");if(!h.ok()||h.value())return 36;c->dispose();}',
  'ofsl-language': '{auto l=language::Language::create();if(!l.ok())return 37;l->dispose();}',
  'ofsl-network_capability': '{ScopedCtx c;if(!c.init("[\\"network.capability.read\\"]","ofsl_network_capability.dll"))return 41;auto r=network_capability::Network::info(OfslContext(c.raw));if(!r.ok()||r->empty())return 42;}',
  'ofsl-network_cidr': '{auto r=network_cidr::CIDR::cidrContains("10.0.0.0/8","10.1.2.3");if(!r.ok()||!r.value())return 43;}',
  'ofsl-network-tls': '{if(!network_tls::TLS::validateRedirectTarget("https://example.com/",Array<String>{},false).ok())return 44;}',
  'ofsl-network-http': '{if(!network_http::HTTPURL::parse("https://example.com/v3?ok=1").ok()||!network_http::HTTPMime::lookupByExtension("json").ok())return 45;}',
  'ofsl-network_dns': '{ScopedCtx c;if(!c.init("[\\"network.dns.resolve\\"]","ofsl_network_dns.dll"))return 47;auto r=network_dns::DNS::resolve(OfslContext(c.raw),"127.0.0.1",nullopt);if(!r.ok()||r->empty())return 48;}',
  'ofsl-network_udp': '{ScopedCtx c;if(!c.init("[\\"network.udp.bind\\"]","ofsl_network_udp.dll"))return 49;auto sock=network_udp::UDP::bind(OfslContext(c.raw),loEp(0U),nullopt);if(!sock.ok())return 50;sock->dispose();}',
  'ofsl-network-server': '{ScopedCtx c;if(!c.init("[\\"network.server.listen\\"]","ofsl_network_server.dll"))return 51;network_server::NetworkListenOptions o{};o.protocol=network_server::NetworkServerProtocol::TCP;o.endpoint=loEp(0U);auto l=network_server::Server::listen(OfslContext(c.raw),o);if(!l.ok())return 52;l->dispose();}',
  'ofsl-network_tcp': '{auto r=network_tcp::TCP::connect(OfslContext{},loEp(1U),nullopt);if(r.ok()||r.code()!=OFSN_ERR_PERMISSION_DENIED)return 53;}',
  'ofsl-network-quic': '{network_quic::QuicConnectOptions o{};auto r=network_quic::QUIC::connect(OfslContext{},loEp(443U),o);if(r.ok()||r.code()!=OFSN_ERR_PERMISSION_DENIED)return 54;}',
  'ofsl-network-websocket': '{auto r=network_websocket::WebSocket::connect(OfslContext{},"wss://example.com/",nullopt);if(r.ok()||r.code()!=OFSN_ERR_PERMISSION_DENIED)return 55;}',
});

function singlePkgCmake(lang, pkg, version) {
  const isC = lang === 'C';
  return `cmake_minimum_required(VERSION 3.21)\nproject(smoke ${lang})\nset(CMAKE_${lang}_STANDARD ${isC ? 11 : 20})\nset(CMAKE_${lang}_STANDARD_REQUIRED ON)\nset(CMAKE_${lang}_EXTENSIONS OFF)\n${isC ? '' : 'if(MSVC)\n  string(REGEX REPLACE "/EH[a-z-]+" "" CMAKE_CXX_FLAGS "${CMAKE_CXX_FLAGS}")\nendif()\n'}find_package(${pkg.configName} ${version} EXACT REQUIRED CONFIG)\nadd_executable(app ${isC ? 'main.c' : 'main.cpp'})\ntarget_link_libraries(app PRIVATE ${pkg.primaryTarget})\nif(MSVC)\n  target_compile_options(app PRIVATE ${isC ? '/TC /std:c11' : '/std:c++20 /EHs-c-'} /W4 /WX /utf-8)\nelse()\n  target_compile_options(app PRIVATE ${isC ? '-std=c11' : '-std=c++20 -fno-exceptions'} -Wall -Wextra -Werror)\nendif()\nofsl_copy_runtime_dependencies(app)\n`;
}

function runGateMatrix(gate, packages, concurrency, totalKey, fn) {
  const t0 = Date.now();
  return runPool(packages, concurrency, fn).then((res) => {
    const failures = res.filter((r) => !r.passed).map((r) => r.error);
    return { gate, passed: !failures.length, durationMs: Date.now() - t0, metrics: { [totalKey]: packages.length, passedPackages: res.filter((r) => r.passed).length }, failures };
  });
}

export async function runGate2C11Smoke({ distRoot, version, packages, toolchain, workRoot, concurrency = DEF_CONC }) {
  return runGateMatrix('gate2-c11-smoke', packages, concurrency, 'totalPackages', async (pkg) => {
    const { workDir, srcDir, buildDir } = mkWork(workRoot, 'gate2-c11', pkg.dirName), label = `[门禁2/C11] ${pkg.dirName}`;
    if (pkg.isNetworkRuntime) {
      const assets = pkg.manifest?.sdks?.native?.assets ?? [];
      if (!assets.length || assets.some((a) => !existsSync(resolve(pkg.pkgDir, a.path)) || !statSync(resolve(pkg.pkgDir, a.path)).size)) {
        return { passed: false, error: `${label}: 共享运行库缺失或为空` };
      }
      writeFileSync(resolve(srcDir, 'CMakeLists.txt'), `cmake_minimum_required(VERSION 3.21)\nproject(net_rt C)\nfind_package(OFSLNetworkRuntime ${version} EXACT REQUIRED CONFIG)\nif(NOT TARGET OFSL::network_runtime)\n  message(FATAL_ERROR "缺 OFSL::network_runtime")\nendif()\nget_target_property(_loc ofsl_network_native_runtime IMPORTED_LOCATION)\nif(NOT _loc OR NOT EXISTS "\${_loc}")\n  message(FATAL_ERROR "运行库不存在：\${_loc}")\nendif()\n`, 'utf8');
      const err = await cfgBuildRun({ tc: toolchain, workDir, srcDir, buildDir, extraArgs: [`-DCMAKE_PREFIX_PATH=${cmPath(pkg.pkgDir)}`], label });
      return { passed: !err, error: err };
    }
    const inc = new Set(['ofsn_status.h', 'ofsn_alloc.h', ...pkg.cHeaders.map((h) => h.replace(/^include\//u, ''))]);
    const abi = inc.has('ofsn_abi.h') ? 'ofsn_version_t v=0U;if(ofsn_version_get(&v)!=OFSN_OK||!v)return 13;' : '';
    writeFileSync(resolve(srcDir, 'main.c'), `#include <stddef.h>\n#include <stdint.h>\n#include <string.h>\n${[...inc].map((h) => `#include "${h}"`).join('\n')}\nint main(void){const char* n=ofsn_status_name_get(OFSN_OK);if(!n||strcmp(n,"OFSN_OK")!=0)return 11;void* m=ofsn_alloc(16U);if(!m)return 12;memset(m,0x5A,16U);ofsn_free(m);${abi}return 0;}\n`, 'utf8');
    writeFileSync(resolve(srcDir, 'CMakeLists.txt'), singlePkgCmake('C', pkg, version), 'utf8');
    const err = await cfgBuildRun({ tc: toolchain, workDir, srcDir, buildDir, extraArgs: ['-DCMAKE_BUILD_TYPE=Release', `-DCMAKE_PREFIX_PATH=${cmPath(pkg.pkgDir)}`], exes: [{ path: resolve(buildDir, toolchain.platform === 'win32' ? 'app.exe' : 'app') }], runEnv: runtimeEnv(toolchain, distRoot, [pkg]), label });
    return { passed: !err, error: err };
  });
}

export async function runGate3Cpp20NoExceptionSmoke({ distRoot, version, packages, toolchain, workRoot, concurrency = DEF_CONC }) {
  const functional = packages.filter((p) => !p.isNetworkRuntime);
  return runGateMatrix('gate3-cpp20-no-exception-smoke', functional, concurrency, 'totalFunctionalPackages', async (pkg) => {
    const { workDir, srcDir, buildDir } = mkWork(workRoot, 'gate3-cpp20-noexc', pkg.dirName);
    const inc = [...pkg.cHeaders.map((h) => h.replace(/^include\//u, '')), ...new Set(['ofsn_cpp_sdk_base.hpp', ...pkg.publicCppEntryHeaders])];
    const sp = SPECIAL_SMOKE[pkg.dirName] ?? '';
    writeFileSync(resolve(srcDir, 'main.cpp'), `${NOEXC}\n#include <string.h>\n${inc.map((h) => `#include "${h}"`).join('\n')}\n${sp.includes('ScopedCtx') ? `${WIN_H}\n` : ''}${cppHelpers(sp)}\nint main()noexcept{using namespace ::openfsn;String s("ofsl-v3-noexc");Bytes b{0x4FU,0x46U,0x53U,0x4CU};if(!s.valid()||s!="ofsl-v3-noexc"||!b.valid()||b.size()!=4U)return 21;auto ok=Result<int>::success(7),er=Result<int>::failure("smoke",OFSN_ERR_INVALID_ARG);if(!ok.ok()||ok.value()!=7||er.ok()||er.code()!=OFSN_ERR_INVALID_ARG)return 23;const char* sn=ofsn_status_name_get(OFSN_OK);if(!sn||strcmp(sn,"OFSN_OK")!=0)return 25;void* m=ofsn_alloc(24U);if(!m)return 26;ofsn_free(m);${sp}return 0;}\n`, 'utf8');
    writeFileSync(resolve(srcDir, 'CMakeLists.txt'), singlePkgCmake('CXX', pkg, version), 'utf8');
    const err = await cfgBuildRun({ tc: toolchain, workDir, srcDir, buildDir, extraArgs: ['-DCMAKE_BUILD_TYPE=Release', `-DCMAKE_PREFIX_PATH=${cmPath(pkg.pkgDir)}`], exes: [{ path: resolve(buildDir, toolchain.platform === 'win32' ? 'app.exe' : 'app') }], runEnv: runtimeEnv(toolchain, distRoot, [pkg]), label: `[门禁3/C++20无异常] ${pkg.dirName}` });
    return { passed: !err, error: err };
  });
}

// 按 CMake 导入目标互斥性分组（主组 ofstd+44包+network-runtime，次组 13 个 ofstd 独立单元包）。
function partitionGroups(packages) {
  const ordered = [...packages.filter((p) => p.dirName === 'ofstd'), ...packages.filter((p) => p.isNetworkRuntime), ...packages.filter((p) => p.dirName !== 'ofstd' && !p.isNetworkRuntime)];
  const groups = [];
  for (const pkg of ordered) {
    const g = groups.find((x) => pkg.targets.every((t) => !x.targets.has(t)));
    if (g) { g.packages.push(pkg); for (const t of pkg.targets) g.targets.add(t); }
    else groups.push({ packages: [pkg], targets: new Set(pkg.targets) });
  }
  return groups;
}

function writeCrtGroup(groupDir, targetName, pkgs, version, crt, isPrimary) {
  mkdirSync(groupDir, { recursive: true });
  const functional = pkgs.filter((p) => !p.isNetworkRuntime);
  const sources = ['main.cpp'], decls = [], calls = [];
  for (const pkg of functional) {
    const sid = pkg.dirName.replace(/[^A-Za-z0-9_]/gu, '_'), fn = `smoke_${sid}`, tu = `tu_${sid}.cpp`;
    const headers = [...new Set(['ofsn_cpp_sdk_base.hpp', ...pkg.publicCppEntryHeaders])];
    const sp = SPECIAL_SMOKE[pkg.dirName] ?? '', helpers = cppHelpers(sp);
    writeFileSync(resolve(groupDir, tu), `${NOEXC}\n#include <string.h>\n${headers.map((h) => `#include "${h}"`).join('\n')}\n${sp.includes('ScopedCtx') ? `${WIN_H}\n` : ''}${helpers ? `namespace { ${helpers} }` : ''}\nint ${fn}()noexcept{using namespace ::openfsn;String s("crt-ok");Bytes b{1U,2U,3U};if(!s.valid()||!b.valid()||s!="crt-ok"||b.size()!=3U)return 101;${sp}return 0;}\n`, 'utf8');
    sources.push(tu); decls.push(`int ${fn}()noexcept;`); calls.push(`  if(int rc=${fn}();rc!=0)return rc;`);
  }
  const loopback = isPrimary
    ? '  {ScopedCtx scSrv;ScopedCtx scTcp;if(!scSrv.init("[\\"network.server.listen\\",\\"network.server.read\\"]","ofsl_network_server.dll")||!scTcp.init("[\\"network.tcp.connect\\"]","ofsl_network_tcp.dll"))return 81;OfslContext srvCtx(scSrv.raw);OfslContext tcpCtx(scTcp.raw);network_server::NetworkListenOptions o{};o.protocol=network_server::NetworkServerProtocol::TCP;o.endpoint=loEp(0U);auto l=network_server::Server::listen(srvCtx,o);if(!l.ok())return 82;auto li=l->info(srvCtx);if(!li.ok()||!li->endpoint.port)return 83;network_tcp::TCPConnectOptions co{};co.rejectPrivateIp=false;auto c=network_tcp::TCP::connect(tcpCtx,li->endpoint,Optional<network_tcp::TCPConnectOptions>(co));if(!c.ok())return 84;c->dispose();l->dispose();}\n  {auto jv=json::JSON::validate(ByteSpan(StringView("{\\"v\\":3}")),8U,64U,1024U);if(!jv.ok()||!jv.value()||!uri::URI::normalize("https://EXAMPLE.COM/a/../b").ok())return 85;}'
    : '';
  writeFileSync(resolve(groupDir, 'main.cpp'), `#if !defined(_MT)||${crt.expectDll ? '!defined(_DLL)' : 'defined(_DLL)'}||${crt.expectDebug ? '!defined(_DEBUG)' : 'defined(_DEBUG)'}\n#error "CRT 宏不匹配 ${crt.label}"\n#endif\n${NOEXC}\n#include <string.h>\n#include "ofsn_cpp_sdk_base.hpp"\n${isPrimary ? `#include "Server.hpp"\n#include "TCP.hpp"\n#include "JSON.hpp"\n#include "URI.hpp"\n${WIN_H}\n${CTX_H}\n${EP_H}` : ''}\n${decls.join('\n')}\nint main()noexcept{\n  using namespace ::openfsn;\n${calls.join('\n')}\n${loopback}\n  return 0;\n}\n`, 'utf8');
  const rtCheck = pkgs.some((p) => p.isNetworkRuntime) ? 'if(NOT TARGET OFSL::network_runtime)\n  message(FATAL_ERROR "缺少 OFSL::network_runtime")\nendif()\n' : '';
  writeFileSync(resolve(groupDir, 'CMakeLists.txt'), `${pkgs.map((p) => `find_package(${p.configName} ${version} EXACT REQUIRED CONFIG HINTS "${cmPath(p.pkgDir)}")`).join('\n')}\n${rtCheck}add_executable(${targetName} ${sources.join(' ')})\ntarget_link_libraries(${targetName} PRIVATE ${functional.map((p) => p.primaryTarget).join(' ')})\ntarget_compile_options(${targetName} PRIVATE /std:c++20 /EHs-c- /W4 /WX /utf-8)\nofsl_copy_runtime_dependencies(${targetName})\n`, 'utf8');
}

export async function runGate4WindowsCrtMatrix({ version, platform, packages, toolchain, workRoot, skipCrtMatrix = false }) {
  const t0 = Date.now();
  if (platform !== 'win32' || skipCrtMatrix) {
    return { gate: 'gate4-windows-crt-matrix', passed: true, status: 'skipped', reason: platform !== 'win32' ? `非 Windows（${platform}）自动跳过` : '已指定 --skip-crt-matrix', durationMs: Date.now() - t0, variants: [], failures: [] };
  }
  const groups = partitionGroups(packages), failures = [], variants = [];
  for (const crt of WINDOWS_CRT_MATRIX) {
    const v0 = Date.now(), { workDir, srcDir, buildDir } = mkWork(workRoot, 'gate4-win-crt', crt.id);
    const subs = groups.map((g, idx) => {
      const sub = idx === 0 ? 'combined_all' : `group_${idx}`, tgt = `crt_${crt.id.replace('-', '_')}_${sub}`;
      writeCrtGroup(resolve(srcDir, sub), tgt, g.packages, version, crt, idx === 0);
      return { sub, tgt, count: g.packages.length };
    });
    writeFileSync(resolve(srcDir, 'CMakeLists.txt'), `cmake_minimum_required(VERSION 3.21)\ncmake_policy(SET CMP0091 NEW)\nproject(win_crt CXX)\nset(CMAKE_CXX_STANDARD 20)\nset(CMAKE_CXX_STANDARD_REQUIRED ON)\nset(CMAKE_CXX_EXTENSIONS OFF)\nstring(REGEX REPLACE "/EH[a-z-]+" "" CMAKE_CXX_FLAGS "\${CMAKE_CXX_FLAGS}")\n${subs.map((s) => `add_subdirectory(${s.sub})`).join('\n')}\n`, 'utf8');
    const err = await cfgBuildRun({ tc: toolchain, workDir, srcDir, buildDir, extraArgs: [`-DCMAKE_BUILD_TYPE=${crt.buildType}`, `-DCMAKE_MSVC_RUNTIME_LIBRARY=${crt.runtimeLibrary}`], exes: subs.map((s) => ({ tag: s.sub, path: resolve(buildDir, s.sub, `${s.tgt}.exe`) })), label: `[门禁4/Win CRT ${crt.label}]`, buildMs: 300_000 });
    if (err) failures.push(err);
    variants.push({ id: crt.id, label: crt.label, passed: !err, linkedPackages: packages.length, groupSizes: subs.map((s) => s.count), durationMs: Date.now() - v0, ...(err ? { error: err } : {}) });
  }
  return { gate: 'gate4-windows-crt-matrix', passed: failures.length === 0, status: failures.length === 0 ? 'passed' : 'failed', durationMs: Date.now() - t0, variants, failures };
}

export async function verifyV3NativePackages({ distRoot = resolveDefaultDistRoot(), version = readRepoVersion(), platform = process.platform, skipCrtMatrix = false, concurrency = DEF_CONC, root = repoRoot } = {}) {
  const t0 = Date.now(), baseDir = resolve(root, 'temp', 'v3-native-smoke');
  mkdirSync(baseDir, { recursive: true });
  const readme = resolve(baseDir, 'README.md');
  if (!existsSync(readme)) writeFileSync(readme, '# OFSL v3 原生包验收临时构建目录\n\n归属：Plan0052 验收脚本，运行结束自动清理。\n', 'utf8');
  const workRoot = mkdtempSync(resolve(baseDir, 'run-'));
  try {
    const g1 = runGate1StaticAndMetadata({ distRoot, version }), tc = resolveVerificationToolchain({ platform });
    const g2 = await runGate2C11Smoke({ distRoot, version, packages: g1.packages, toolchain: tc, workRoot, concurrency });
    const g3 = await runGate3Cpp20NoExceptionSmoke({ distRoot, version, packages: g1.packages, toolchain: tc, workRoot, concurrency });
    const g4 = await runGate4WindowsCrtMatrix({ version, platform, packages: g1.packages, toolchain: tc, workRoot, skipCrtMatrix });
    const failures = [...g1.failures, ...g2.failures, ...g3.failures, ...g4.failures], { packages: _, ...gate1 } = g1;
    return { schemaVersion: 1, passed: !failures.length, version, platform, distRoot, toolchain: { generator: tc.generator, toolchainKey: tc.toolchainKey, cCompiler: tc.cCompiler, cxxCompiler: tc.cxxCompiler }, durationMs: Date.now() - t0, gates: { gate1, gate2: g2, gate3: g3, gate4: g4 }, failureCount: failures.length, failures };
  } finally {
    rmSync(workRoot, { recursive: true, force: true });
    try { if (readdirSync(baseDir).every((n) => n === 'README.md')) rmSync(baseDir, { recursive: true, force: true }); } catch {}
  }
}

function formatReport(r) {
  const { gate1: g1, gate2: g2, gate3: g3, gate4: g4 } = r.gates, st = (g) => (g.passed ? 'PASS' : 'FAIL'), sec = (ms) => `${(ms / 1000).toFixed(1)}s`;
  const lines = [
    `OFSL v3 原生包验收：${st(r)}（v${r.version}，${r.platform}，${sec(r.durationMs)}） | ${r.distRoot}`,
    `  [门禁1] ${st(g1)} 包=${g1.metrics.packageCount} 头=${g1.metrics.scannedHeaderCount} 禁词=${g1.metrics.forbiddenTokenHits} 悬空=${g1.metrics.danglingIncludeHits} API=${g1.metrics.verifiedApiPackages}(${g1.metrics.totalApiSymbols})`,
    `  [门禁2] ${st(g2)} C11=${g2.metrics.passedPackages}/${g2.metrics.totalPackages} (${sec(g2.durationMs)})`,
    `  [门禁3] ${st(g3)} C++20无异常=${g3.metrics.passedPackages}/${g3.metrics.totalFunctionalPackages} (${sec(g3.durationMs)})`,
    `  [门禁4] ${g4.status === 'skipped' ? `SKIP (${g4.reason})` : st(g4)} WinCRT=${g4.variants.filter((v) => v.passed).length}/${g4.variants.length} (${sec(g4.durationMs)})`,
  ];
  if (r.failures.length) lines.push('', `失败（${r.failures.length}）：`, ...r.failures.slice(0, 40).map((f) => `- ${f}`), ...(r.failures.length > 40 ? [`...省略 ${r.failures.length - 40} 项`] : []));
  return `${lines.join('\n')}\n`;
}

async function main() {
  let opts;
  try { opts = parseCliArgs(process.argv.slice(2)); } catch (e) { process.stderr.write(`参数错误：${e?.message ?? e}\n${formatHelpText()}\n`); process.exitCode = 2; return; }
  if (opts.help) { process.stdout.write(`${formatHelpText()}\n`); return; }
  try { const r = await verifyV3NativePackages(opts); process.stdout.write(opts.json ? `${JSON.stringify(r, null, 2)}\n` : formatReport(r)); if (!r.passed) process.exitCode = 1; }
  catch (e) { process.stderr.write(`验收中断：${e?.message ?? e}\n`); process.exitCode = 1; }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) await main();
