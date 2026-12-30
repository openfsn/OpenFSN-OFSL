// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave2-security-p5-and-seal-222
// 标准库增量与归档 Web 类型槽（TS2684 编译期负测）及真实 WASM 产物 P5 同向量与 -9/-5 兜底闭环验收。
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { configureOfslRuntime, loadOfslWasm, OFSLError } from '@openfsn/ofsl-runtime';

import { runGenerator } from '../../scripts/generator/generate-from-idl.mjs';
import { resolveModuleBinaryUnit } from '../../scripts/generator/load-sdk-targets.mjs';
import { readRepositoryVersion } from '../../scripts/lib/ofsl-contract-utils.mjs';
import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { compileTypeScriptProject, createTypeScriptCompilationBatch } from '../../scripts/sdk/typeScriptCompiler.mjs';
import { projectWebDeclarationTree } from '../../scripts/sdk/web-declaration-projection.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const utf8Encoder = new TextEncoder();

const OFSN_ERR_NOT_SUPPORTED = -5;
const OFSN_ERR_PERMISSION_DENIED = -9;

function writeText(filePath, content) {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, 'utf8');
}

function loadUnitIdl(unitName) {
  return JSON.parse(readFileSync(resolve(repoRoot, `ofsl/idl/${unitName}/${unitName}.json`), 'utf8'));
}

function buildThreeSlotPackage(workspace, { moduleName, packageName, rootEntry, idl, compilationBatch }) {
  const genOutRoot = join(workspace, `gen-${moduleName}`);
  const genRoot = join(genOutRoot, 'gen');
  const genRes = runGenerator({
    moduleName,
    outputRoot: genOutRoot,
    generatedRoot: genRoot,
    outputTarget: 'web',
  });
  assert.deepEqual(genRes.failures, [], `${moduleName} Web IDL 生成失败：${genRes.failures.join('; ')}`);

  const pkgRoot = join(workspace, 'node_modules', packageName);
  const tsDir = join(pkgRoot, 'ts');
  const jsDir = join(pkgRoot, 'js');
  const defaultTypesDir = join(pkgRoot, 'types/default');
  const webTypesDir = join(pkgRoot, 'types/web');
  mkdirSync(tsDir, { recursive: true });
  mkdirSync(jsDir, { recursive: true });
  mkdirSync(defaultTypesDir, { recursive: true });

  cpSync(join(genRoot, 'ts', moduleName), tsDir, { recursive: true });
  compileTypeScriptProject({
    tsconfigPath: join(tsDir, 'tsconfig.json'),
    typescriptApi: ts,
    compilationBatch,
    compilerOptions: {
      rootDir: tsDir,
      outDir: jsDir,
      declarationDir: defaultTypesDir,
    },
  });

  const projection = projectWebDeclarationTree({
    defaultTypesDir,
    webTypesDir,
    unitIdls: [idl],
    rootUnit: moduleName,
  });

  const makeEntry = (stem) => ({
    'ofsl-web': { types: `./types/web/${stem}.d.ts`, default: `./js/${stem}.js` },
    browser: { types: `./types/web/${stem}.d.ts`, default: `./js/${stem}.js` },
    'openfsn-src': `./ts/${stem}.ts`,
    default: { types: `./types/default/${stem}.d.ts`, default: `./js/${stem}.js` },
  });

  writeText(
    join(pkgRoot, 'package.json'),
    `${JSON.stringify({
      name: packageName,
      version: idl.idlVersion ?? '2.1.0',
      type: 'module',
      peerDependencies: { typescript: '>=5.8.3' },
      exports: {
        '.': makeEntry(rootEntry),
        './package.json': './package.json',
      },
    }, null, 2)}\n`,
  );

  return { pkgRoot, projection };
}

function runConsumerTypeCheck(entryFile, customConditions) {
  const options = {
    target: ts.ScriptTarget.ES2022,
    lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts'],
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    types: [],
    customConditions,
  };
  const host = ts.createCompilerHost(options);
  const program = ts.createProgram([entryFile], options, host);
  return ts.getPreEmitDiagnostics(program);
}

function formatDiagnostics(diagnostics) {
  return diagnostics
    .map((diag) => `TS${diag.code}: ${ts.flattenDiagnosticMessageText(diag.messageText, ' ')}`)
    .join('\n');
}

function findBuiltWasmArtifact(unitName) {
  const binaryUnit = resolveModuleBinaryUnit(unitName, { rootDir: repoRoot });
  const wasmNames = [...new Set([binaryUnit, unitName])];
  const repositoryVersion = readRepositoryVersion({ sourceRoot: repoRoot });
  const candidates = [];

  // 优先查找 dist/web/dev-<version>/openfsn_modules/openfsn/**/wasm 中的正式打包产物
  const distOpenfsnDir = resolve(repoRoot, `dist/web/dev-${repositoryVersion}/openfsn_modules/openfsn`);
  if (existsSync(distOpenfsnDir)) {
    for (const pkgEntry of readdirSync(distOpenfsnDir, { withFileTypes: true })) {
      if (!pkgEntry.isDirectory()) continue;
      const wasmDir = resolve(distOpenfsnDir, pkgEntry.name, 'wasm');
      if (!existsSync(wasmDir)) continue;
      for (const wasmName of wasmNames) {
        candidates.push({
          binaryUnit,
          wasmPath: resolve(wasmDir, `${wasmName}.wasm`),
          gluePath: resolve(wasmDir, `${wasmName}.wasm.js`),
        });
        candidates.push({
          binaryUnit,
          wasmPath: resolve(wasmDir, `${wasmName}.wasm`),
          gluePath: resolve(wasmDir, `${wasmName}.js`),
        });
      }
    }
  }

  // 回退检查当前 layout 与 build/web/<version>-* 增量目录
  const defaultLayout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputTarget: 'web' });
  for (const wasmName of wasmNames) {
    candidates.push({
      binaryUnit,
      wasmPath: resolve(defaultLayout.paths.generated, `wasm/${wasmName}/${wasmName}.wasm`),
      gluePath: resolve(defaultLayout.paths.generated, `wasm/${wasmName}/${wasmName}.js`),
    });
  }

  const buildWebRoot = resolve(repoRoot, 'build/web');
  if (existsSync(buildWebRoot)) {
    for (const entry of readdirSync(buildWebRoot, { withFileTypes: true })) {
      if (entry.isDirectory() && (entry.name.startsWith(`${repositoryVersion}-`) || entry.name.startsWith(`dev-${repositoryVersion}`))) {
        for (const wasmName of wasmNames) {
          candidates.push({
            binaryUnit,
            wasmPath: resolve(buildWebRoot, entry.name, `gen/wasm/${wasmName}/${wasmName}.wasm`),
            gluePath: resolve(buildWebRoot, entry.name, `gen/wasm/${wasmName}/${wasmName}.js`),
          });
        }
      }
    }
  }

  const existing = candidates
    .filter((item) => existsSync(item.wasmPath) && existsSync(item.gluePath))
    .sort((left, right) => statSync(right.wasmPath).mtimeMs - statSync(left.wasmPath).mtimeMs);
  return existing[0] ?? null;
}

function compileUnitJsSdk(workspace, { unitName, entryFile, compilationBatch }) {
  const genOutRoot = join(workspace, `gen-js-${unitName}`);
  const genRoot = join(genOutRoot, 'gen');
  const genRes = runGenerator({
    moduleName: unitName,
    outputRoot: genOutRoot,
    generatedRoot: genRoot,
    outputTarget: 'web',
  });
  assert.deepEqual(genRes.failures, [], `${unitName} TS SDK 生成失败：${genRes.failures.join('; ')}`);

  const pkgDir = join(workspace, 'sdk', unitName);
  const tsDir = join(pkgDir, 'ts');
  const jsDir = join(pkgDir, 'js');
  const dtsDir = join(pkgDir, 'types');
  mkdirSync(tsDir, { recursive: true });
  mkdirSync(jsDir, { recursive: true });
  mkdirSync(dtsDir, { recursive: true });
  cpSync(join(genRoot, 'ts', unitName), tsDir, { recursive: true });

  // 不在 workspace 复制 @openfsn/ofsl-runtime，确保动态加载的公开 SDK 与测试共享同一 Runtime 单例。
  writeFileSync(join(pkgDir, 'package.json'), `${JSON.stringify({ type: 'module' }, null, 2)}\n`, 'utf8');
  compileTypeScriptProject({
    tsconfigPath: join(tsDir, 'tsconfig.json'),
    typescriptApi: ts,
    compilationBatch,
    compilerOptions: {
      rootDir: tsDir,
      outDir: jsDir,
      declarationDir: dtsDir,
    },
  });
  return resolve(jsDir, entryFile);
}

async function expectOfslErrorCode(promise, expectedCode, label) {
  await assert.rejects(
    promise,
    (err) => {
      assert.ok(err instanceof OFSLError, `${label} 必须抛出 OFSLError（实际：${String(err)}）`);
      assert.equal(err.code, expectedCode, `${label} 错误码不匹配（预期 ${expectedCode}，实际 ${err.code}：${err.message}）`);
      return true;
    },
    `${label} 未按预期拒绝`,
  );
}

async function expectOfslRejected(promise, label) {
  await assert.rejects(
    promise,
    (err) => {
      assert.ok(err instanceof OFSLError || err instanceof Error, `${label} 必须抛出错误`);
      return true;
    },
    `${label} 未按预期拒绝`,
  );
}

function buildRawTarWithPath(entryPath, payloadText) {
  const payload = utf8Encoder.encode(payloadText);
  const block = new Uint8Array(512);
  const pathBytes = utf8Encoder.encode(entryPath);
  block.set(pathBytes.subarray(0, Math.min(99, pathBytes.length)), 0);
  block.set(utf8Encoder.encode('0000644\0'), 100);
  block.set(utf8Encoder.encode('0000000\0'), 108);
  block.set(utf8Encoder.encode('0000000\0'), 116);
  block.set(utf8Encoder.encode(`${payload.length.toString(8).padStart(11, '0')}\0`), 124);
  block.set(utf8Encoder.encode('14524700000\0'), 136);
  block.fill(0x20, 148, 156);
  block[156] = 0x30;
  block.set(utf8Encoder.encode('ustar\0'), 257);
  block.set(utf8Encoder.encode('00'), 263);
  let sum = 0;
  for (let i = 0; i < 512; i += 1) sum += block[i];
  block.set(utf8Encoder.encode(`${sum.toString(8).padStart(6, '0')}\0 `), 148);
  const dataBlocks = Math.ceil(payload.length / 512) * 512;
  const out = new Uint8Array(512 + dataBlocks + 1024);
  out.set(block, 0);
  out.set(payload, 512);
  return out;
}

test('用例 1：7 组 Web unsupported 能力在 types/web/ 触发精确 TS2684 编译期报错，纯计算双槽 0 错误', {
  timeout: 300_000,
}, () => {
  assert.match(ts.version, /^5\.9\./u, `必须锁定受管 TypeScript 5.9.x（实际：${ts.version}）`);

  const workspace = mkRepoTempDir(repoRoot, ['stdlib-archive-wasm'], 'web-ts2684-contract');
  writeText(
    join(workspace, 'README.md'),
    '# 归属：stdlibAndArchiveWasmParity.test.mjs；用途：Web types/web/ TS2684 负向编译契约验证；结束自动清理。\n',
  );

  try {
    const srcRuntime = resolve(repoRoot, 'packages/ofsl-runtime');
    const dstRuntime = join(workspace, 'node_modules/@openfsn/ofsl-runtime');
    mkdirSync(dstRuntime, { recursive: true });
    cpSync(join(srcRuntime, 'package.json'), join(dstRuntime, 'package.json'));
    cpSync(join(srcRuntime, 'dist'), join(dstRuntime, 'dist'), { recursive: true });

    const batch = createTypeScriptCompilationBatch({ typescriptApi: ts });
    const webModules = [
      { moduleName: 'archive', packageName: '@openfsn/ofsl-archive', rootEntry: 'Archive', expectTransformed: true },
      { moduleName: 'filesystem_mmap', packageName: '@openfsn/ofsl-filesystem-mmap', rootEntry: 'FilesystemMmap', expectTransformed: true },
      { moduleName: 'filesystem_glob', packageName: '@openfsn/ofsl-filesystem-glob', rootEntry: 'FilesystemGlob', expectTransformed: true },
      { moduleName: 'filesystem_meta', packageName: '@openfsn/ofsl-filesystem-meta', rootEntry: 'FilesystemMeta', expectTransformed: true },
      { moduleName: 'ipc', packageName: '@openfsn/ofsl-ipc', rootEntry: 'Ipc', expectTransformed: true },
      { moduleName: 'terminal', packageName: '@openfsn/ofsl-terminal', rootEntry: 'Terminal', expectTransformed: true },
      { moduleName: 'network_tls', packageName: '@openfsn/ofsl-network-tls', rootEntry: 'TLS', expectTransformed: true },
      { moduleName: 'text_utils', packageName: '@openfsn/ofsl-text-utils', rootEntry: 'TextUtils', expectTransformed: false },
      { moduleName: 'crypto_otp', packageName: '@openfsn/ofsl-crypto-otp', rootEntry: 'CryptoOtp', expectTransformed: false },
      { moduleName: 'crypto_jose', packageName: '@openfsn/ofsl-crypto-jose', rootEntry: 'CryptoJose', expectTransformed: false },
      { moduleName: 'network_cidr', packageName: '@openfsn/ofsl-network-cidr', rootEntry: 'CIDR', expectTransformed: false },
    ];

    const idls = {};
    for (const spec of webModules) {
      const idl = loadUnitIdl(spec.moduleName);
      idls[spec.moduleName] = idl;
      const built = buildThreeSlotPackage(workspace, { ...spec, idl, compilationBatch: batch });
      if (spec.expectTransformed) {
        assert.ok(built.projection.transformedFiles >= 1, `${spec.moduleName} Web 投影必须注入 OfslWebUnsupported 约束`);
      } else {
        assert.equal(built.projection.transformedFiles, 0, `纯计算 ${spec.moduleName} 不得注入 OfslWebUnsupported 约束`);
      }
    }

    writeText(
      join(workspace, 'package.json'),
      JSON.stringify({ name: 'stdlib-web-ts2684-consumer', private: true, type: 'module' }),
    );

    // 1A. 7 组 Web unsupported 能力负向消费者（同时混入同模块 Web supported 放行调用）
    const unsupportedConsumer = join(workspace, 'consumer-web-unsupported.ts');
    writeText(unsupportedConsumer, [
      'import type { OfslContext } from "@openfsn/ofsl-runtime";',
      'import { Archive, ArchiveFormat } from "@openfsn/ofsl-archive";',
      'import { ReadOnlyMapping } from "@openfsn/ofsl-filesystem-mmap";',
      'import { Glob } from "@openfsn/ofsl-filesystem-glob";',
      'import { Directory } from "@openfsn/ofsl-filesystem-meta";',
      'import { IpcServer, IpcSharedMemory } from "@openfsn/ofsl-ipc";',
      'import { Terminal } from "@openfsn/ofsl-terminal";',
      'import { TLS } from "@openfsn/ofsl-network-tls";',
      '',
      'export async function callWebUnsupported(ctx: OfslContext) {',
      '  const limits = { maxEntryBytes: 67108864n, maxTotalBytes: 268435456n, maxEntries: 10000, maxInflationRatio: 100 };',
      '  // 以下 5 处为 Web supported，必须 0 错误放行',
      '  await Archive.listMemory(new Uint8Array(0), ArchiveFormat.ZIP, limits);',
      '  await Glob.globMatch("**/*.ts", "src/index.ts", true);',
      '  await Glob.globFilter("*.ts", ["a.ts", "b.js"], true);',
      '  await Terminal.sanitizeOutput("hello");',
      '  await TLS.validateRedirectTarget("https://example.com", [], false);',
      '  // 以下 9 处覆盖 7 组 Web unsupported 能力，必须精确触发 9 处 TS2684',
      '  await Archive.extractToDirectory(ctx, "/tmp/a.zip", "/tmp/out", ArchiveFormat.ZIP, limits);',
      '  await Archive.createFromDirectory(ctx, "/tmp/in", "/tmp/a.zip", ArchiveFormat.ZIP, 6, limits);',
      '  await ReadOnlyMapping.mmapOpenReadOnly(ctx, "/tmp/a.bin", 1024n);',
      '  await Glob.globScan(ctx, "/tmp/in", "**/*.ts", 8, 100);',
      '  await Directory.walkDir(ctx, "/tmp/in", 8, 100);',
      '  await IpcServer.listenEndpoint(ctx, "ofsl-test-ep");',
      '  await IpcSharedMemory.shmCreate(ctx, "ofsl-test-shm", 4096n);',
      '  await Terminal.writeSanitized(ctx, "hi");',
      '  await TLS.tlsConnect(ctx, {',
      '    host: "example.com", port: 443, serverName: "example.com", alpnProtocols: ["h2"],',
      '    caBundlePem: "", pinnedSha256List: [], blockedCidrs: [], allowPrivateIp: false,',
      '    startTlsBannerPrefix: "", timeoutMs: 3000,',
      '  });',
      '}',
      '',
    ].join('\n'));

    const expectedReasons = [
      idls.archive.services.Archive.functions.extractToDirectory.attributes.targetSupport.webReason,
      idls.archive.services.Archive.functions.createFromDirectory.attributes.targetSupport.webReason,
      idls.filesystem_mmap.services.FilesystemMmap.functions.mmapOpenReadOnly.attributes.targetSupport.webReason,
      idls.filesystem_glob.services.FilesystemGlob.functions.globScan.attributes.targetSupport.webReason,
      idls.filesystem_meta.services.FilesystemMeta.functions.walkDir.attributes.targetSupport.webReason,
      idls.ipc.services.Ipc.functions.listenEndpoint.attributes.targetSupport.webReason,
      idls.ipc.services.Ipc.functions.shmCreate.attributes.targetSupport.webReason,
      idls.terminal.services.Terminal.functions.writeSanitized.attributes.targetSupport.webReason,
      idls.network_tls.services.NetworkTls.functions.tlsConnect.attributes.targetSupport.webReason,
    ];

    for (const condition of ['ofsl-web', 'browser']) {
      const diags = runConsumerTypeCheck(unsupportedConsumer, [condition]);
      const ts2684 = diags.filter((d) => d.code === 2684);
      assert.equal(ts2684.length, 9, `${condition} 下 7 组能力须精确触发 9 处 TS2684（实际 ${ts2684.length}）：\n${formatDiagnostics(diags)}`);
      assert.equal(diags.length, 9, `${condition} 下不得存在 TS2684 以外的错误：\n${formatDiagnostics(diags)}`);
      const texts = ts2684.map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
      for (let i = 0; i < expectedReasons.length; i += 1) {
        assert.ok(texts[i].includes('不支持 Web 目标：'), `${condition} 第 ${i + 1} 处缺少不支持提示：${texts[i]}`);
        assert.ok(texts[i].includes(expectedReasons[i]), `${condition} 第 ${i + 1} 处缺少 webReason：${texts[i]}`);
      }
    }

    for (const conditions of [[], ['openfsn-src']]) {
      const label = conditions.length === 0 ? 'default' : conditions[0];
      const diags = runConsumerTypeCheck(unsupportedConsumer, conditions);
      assert.equal(diags.length, 0, `${label} 条件下 7 组能力须 0 错误通过：\n${formatDiagnostics(diags)}`);
    }

    // 1B. 纯计算模块在 default/openfsn-src/ofsl-web/browser 全槽 0 错误
    const pureConsumer = join(workspace, 'consumer-pure-dual-slot.ts');
    writeText(pureConsumer, [
      'import { TextUtils, SemVer, CliArgs } from "@openfsn/ofsl-text-utils";',
      'import { OTP, OtpHashAlgorithm } from "@openfsn/ofsl-crypto-otp";',
      'import { JOSE } from "@openfsn/ofsl-crypto-jose";',
      'import { CIDR } from "@openfsn/ofsl-network-cidr";',
      '',
      'export async function callPureStdlib() {',
      '  await TextUtils.formatTemplate("{0}", ["ok"], 64);',
      '  await SemVer.semverParse("2.22.0");',
      '  await CliArgs.parseArgs(["--flag"], "{}");',
      '  await OTP.totpGenerate(new Uint8Array(20), 59n, 30, 8, OtpHashAlgorithm.SHA1);',
      '  await JOSE.jwsSignCompact("HS256", "{}", new Uint8Array(4), new Uint8Array(32));',
      '  await CIDR.cidrContains("10.0.0.0/8", "10.1.2.3");',
      '}',
      '',
    ].join('\n'));

    for (const conditions of [[], ['openfsn-src'], ['ofsl-web'], ['browser']]) {
      const label = conditions.length === 0 ? 'default' : conditions[0];
      const diags = runConsumerTypeCheck(pureConsumer, conditions);
      assert.equal(diags.length, 0, `${label} 条件下纯计算模块须 0 错误通过：\n${formatDiagnostics(diags)}`);
    }
  } finally {
    cleanupRepoTempDir(repoRoot, workspace);
  }
});

test('用例 2：dist/web WASM 产物全模块 P5 同向量一致性 + 7 组 Web unsupported 缺权 -9 / 持权 -5 兜底', {
  timeout: 300_000,
}, async () => {
  const wasmUnits = [
    { unitName: 'archive', entryFile: 'Archive.js' },
    { unitName: 'numeric', entryFile: 'Numeric.js' },
    { unitName: 'collections', entryFile: 'Collections.js' },
    { unitName: 'text_utils', entryFile: 'TextUtils.js' },
    { unitName: 'text_codec', entryFile: 'TextCodec.js' },
    { unitName: 'binary', entryFile: 'Binary.js' },
    { unitName: 'time', entryFile: 'Time.js' },
    { unitName: 'crypto_otp', entryFile: 'CryptoOtp.js' },
    { unitName: 'crypto_jose', entryFile: 'CryptoJose.js' },
    { unitName: 'network_cidr', entryFile: 'CIDR.js' },
    { unitName: 'network_http', entryFile: 'HTTP.js' },
    { unitName: 'network_tls', entryFile: 'TLS.js' },
    { unitName: 'filesystem_glob', entryFile: 'FilesystemGlob.js' },
    { unitName: 'filesystem_meta', entryFile: 'FilesystemMeta.js' },
    { unitName: 'filesystem_mmap', entryFile: 'FilesystemMmap.js' },
    { unitName: 'terminal', entryFile: 'Terminal.js' },
    { unitName: 'ipc', entryFile: 'Ipc.js' },
  ];

  const repositoryVersion = readRepositoryVersion({ sourceRoot: repoRoot });
  const artifacts = {};
  const moduleFactories = {};
  for (const item of wasmUnits) {
    const art = findBuiltWasmArtifact(item.unitName);
    assert.ok(art, `未找到已构建的 ${item.unitName} WASM 产物（请先执行 Web 增量构建与打包至 dist/web/dev-${repositoryVersion}）`);
    artifacts[item.unitName] = art;
    const rawFactory = (await import(pathToFileURL(art.gluePath).href)).default;
    const wasmBytes = readFileSync(art.wasmPath);
    moduleFactories[item.unitName] = () => rawFactory({ wasmBinary: wasmBytes });
  }
  configureOfslRuntime({ moduleFactories });

  const workspace = mkRepoTempDir(repoRoot, ['stdlib-archive-wasm'], 'wasm-p5-parity');
  writeText(
    join(workspace, 'README.md'),
    '# 归属：stdlibAndArchiveWasmParity.test.mjs；用途：WASM P5 同向量验证；结束自动清理。\n',
  );

  const loadedHandles = [];
  try {
    // 为跨包类型依赖（如 network_http -> import type ... from '@openfsn/ofsl-network'）提供已打包类型声明，
    // 绝不复制 @openfsn/ofsl-runtime 以确保动态加载 SDK 与测试共享同一 Runtime 单例。
    const distNetworkPkg = resolve(repoRoot, `dist/web/dev-${repositoryVersion}/openfsn_modules/openfsn/ofsl-network`);
    if (existsSync(distNetworkPkg)) {
      const targetNetworkPkg = join(workspace, 'node_modules/@openfsn/ofsl-network');
      mkdirSync(targetNetworkPkg, { recursive: true });
      cpSync(join(distNetworkPkg, 'package.json'), join(targetNetworkPkg, 'package.json'));
      if (existsSync(join(distNetworkPkg, 'types'))) {
        cpSync(join(distNetworkPkg, 'types'), join(targetNetworkPkg, 'types'), { recursive: true });
      }
    }

    const batch = createTypeScriptCompilationBatch({ typescriptApi: ts });
    const sdks = {};
    const wasms = {};
    for (const item of wasmUnits) {
      const entryPath = compileUnitJsSdk(workspace, { ...item, compilationBatch: batch });
      sdks[item.unitName] = await import(pathToFileURL(entryPath).href);
      const handle = await loadOfslWasm(item.unitName, { binaryUnit: artifacts[item.unitName].binaryUnit });
      wasms[item.unitName] = handle;
      loadedHandles.push(handle);
    }

    // 1. archive: 6 格式内存 round-trip + Zip-Slip 拒止 + 2 MiB 全零炸弹拒止 + WASM 16 MiB 水位硬顶
    const { Archive, ArchiveFormat, ArchiveStream } = sdks.archive;
    const limits = { maxEntryBytes: 67108864n, maxTotalBytes: 268435456n, maxEntries: 10000, maxInflationRatio: 100 };
    const sampleEntries = [
      { path: 'dir/hello.txt', dataBase64: Buffer.from('hello-ofsl-wasm').toString('base64'), modifiedUnixSec: 1700000000n, isDirectory: false },
    ];
    for (const fmt of [
      ArchiveFormat.ZIP, ArchiveFormat.TAR, ArchiveFormat.TAR_GZ,
      ArchiveFormat.TAR_ZST, ArchiveFormat.TAR_BZ2, ArchiveFormat.TAR_XZ,
    ]) {
      const blob = await Archive.createMemory(sampleEntries, fmt, 3);
      const listed = await Archive.listMemory(blob, fmt, limits);
      assert.equal(listed.length, 1, `格式 ${fmt} listMemory 条目数必须为 1`);
      assert.equal(listed[0].path, 'dir/hello.txt');
      const extracted = await Archive.extractMemory(blob, fmt, limits);
      assert.equal(Buffer.from(extracted[0].dataBase64, 'base64').toString('utf8'), 'hello-ofsl-wasm');
    }
    await expectOfslRejected(Archive.listMemory(buildRawTarWithPath('../evil.txt', 'x'), ArchiveFormat.TAR, limits), 'WASM Zip-Slip 拒止');
    const bombEntries = [{ path: 'zeros.bin', dataBase64: 'A'.repeat(2796204), modifiedUnixSec: 1700000000n, isDirectory: false }];
    const bombGz = await Archive.createMemory(bombEntries, ArchiveFormat.TAR_GZ, 9);
    await expectOfslRejected(Archive.extractMemory(bombGz, ArchiveFormat.TAR_GZ, limits), 'WASM 2 MiB 全零 >100:1 炸弹拒止');
    await expectOfslRejected(ArchiveStream.streamOpen(ArchiveFormat.TAR, 17n * 1024n * 1024n, limits), 'WASM 超过 16 MiB 水位硬顶拒止');

    // 2. numeric Decimal
    const { Decimal, DecimalRoundingMode } = sdks.numeric;
    assert.equal(await Decimal.add('0.1', '0.2', 28, DecimalRoundingMode.HALF_EVEN), '0.3');
    assert.equal(await Decimal.quantize('2.5', 0, DecimalRoundingMode.HALF_EVEN), '2');
    await expectOfslRejected(Decimal.normalize('1.23', 1025, DecimalRoundingMode.HALF_EVEN), 'WASM Decimal prec=1025 拒止');

    // 3. collections OrderedMap + BitSet(67108865 拒止)
    const { OrderedMap, BitSet } = sdks.collections;
    let om = await OrderedMap.set([], 'b', '2');
    om = await OrderedMap.set(om, 'a', '1');
    assert.equal(await OrderedMap.get(om, 'a'), '1');
    let bs = await BitSet.create(128);
    bs = await BitSet.set(bs, 7, true);
    bs = await BitSet.set(bs, 65, true);
    assert.equal(await BitSet.count(bs), 2);
    await expectOfslRejected(BitSet.create(67108865), 'WASM BitSet 67108865 拒止');

    // 4. text_utils
    const { TextUtils, SemVer, CliArgs } = sdks.text_utils;
    assert.equal(await TextUtils.formatTemplate('hi {0}-{1:>5}', ['OFSL', '222'], 4096), 'hi OFSL-  222');
    await expectOfslRejected(TextUtils.formatTemplate('{0:4097}', ['x'], 4096), 'WASM formatTemplate 宽 4097 拒止');
    const hunks = await TextUtils.diffLines('a\nb\nc', 'a\nx\nc', 0n);
    assert.ok(hunks.some((h) => h.op === 'delete') && hunks.some((h) => h.op === 'insert'));
    assert.equal((await SemVer.semverParse('2.22.0-rc.1')).minor, 22);
    assert.equal(await SemVer.semverSatisfies('2.22.0', '^2.20.0'), true);
    const parsedArgs = await CliArgs.parseArgs(['-v', '--name=ofsl', 'pos1'], JSON.stringify({ flags: [{ name: 'verbose', short: 'v' }], options: [{ name: 'name', type: 'string' }] }));
    assert.ok(parsedArgs.positionals.includes('pos1'));

    // 5. text_codec Base32 / PercentCodec
    const { Base32, PercentCodec } = sdks.text_codec;
    assert.equal(await Base32.encode(utf8Encoder.encode('foobar'), false, true), 'MZXW6YTBOI======');
    await expectOfslRejected(Base32.decode('MZ======', false), 'WASM Base32 非零尾比特拒止');
    assert.equal(await PercentCodec.encode('a b/c~', true), 'a%20b%2Fc~');
    assert.equal(await PercentCodec.decode('a%20b%2Fc~'), 'a b/c~');

    // 6. binary Varint / BitReader / BitWriter
    const { Varint, BitReader, BitWriter } = sdks.binary;
    const uEnc = await Varint.encodeUnsigned(300n);
    assert.deepEqual([...uEnc], [0xac, 0x02]);
    assert.equal((await Varint.decodeUnsigned(uEnc, 0)).value, 300n);
    const sEnc = await Varint.encodeSigned(-2n);
    assert.equal((await Varint.decodeSigned(sEnc, 0)).value, -2n);
    await expectOfslRejected(Varint.decodeUnsigned(new Uint8Array([0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x02]), 0), 'WASM Varint 第 10 字节溢出拒止');
    const bitBuf = await BitWriter.writeUnsigned(new Uint8Array(2), 3, 5, 0x15n);
    assert.equal(await BitReader.readUnsigned(bitBuf, 3, 5), 0x15n);

    // 7. time Calendar + ISO Duration
    const { Calendar, Duration } = sdks.time;
    assert.equal(await Calendar.addMonths('2024-01-31T00:00:00Z', 1), '2024-02-29T00:00:00Z');
    assert.equal(await Calendar.addYears('2024-02-29T00:00:00Z', 1), '2025-02-28T00:00:00Z');
    const dur = await Duration.parseIso('P1Y2M3DT4H5M6S');
    assert.equal(dur.years, 1);
    assert.equal(dur.days, 3);
    assert.equal(await Duration.formatIso(dur), 'P1Y2M3DT4H5M6S');

    // 8. crypto_otp (RFC 4226 / 6238) + crypto_jose (HS256 + 安全红线负测)
    const { OTP, OtpHashAlgorithm } = sdks.crypto_otp;
    const sha1Secret = utf8Encoder.encode('12345678901234567890');
    const sha256Secret = utf8Encoder.encode('12345678901234567890123456789012');
    const sha512Secret = utf8Encoder.encode('1234567890123456789012345678901234567890123456789012345678901234');
    assert.equal(await OTP.hotpGenerate(sha1Secret, 0n, 6, OtpHashAlgorithm.SHA1), '755224');
    assert.equal(await OTP.totpGenerate(sha1Secret, 59n, 30, 8, OtpHashAlgorithm.SHA1), '94287082');
    assert.equal(await OTP.totpGenerate(sha256Secret, 59n, 30, 8, OtpHashAlgorithm.SHA256), '46119246');
    assert.equal(await OTP.totpGenerate(sha512Secret, 59n, 30, 8, OtpHashAlgorithm.SHA512), '90693936');

    const { JOSE } = sdks.crypto_jose;
    const hmacKey = utf8Encoder.encode('ofsl-jose-wasm-hmac-secret-key-32bytes!');
    const claims = JSON.stringify({ iss: 'https://issuer.test', aud: 'ofsl-app', sub: 'user-1', nbf: 1700000000, exp: 1700003600 });
    const jwt = await JOSE.jwsSignCompact('HS256', '{"typ":"JWT"}', utf8Encoder.encode(claims), hmacKey);
    const jwsRes = await JOSE.jwsVerifyCompact(jwt, ['HS256'], hmacKey);
    assert.equal(jwsRes.valid, true);
    const jwtRes = await JOSE.jwtVerifyCompact(jwt, hmacKey, {
      allowedAlgorithms: ['HS256'],
      nowUnixSec: 1700001000n,
      clockSkewSec: 30,
      expectedIssuer: 'https://issuer.test',
      expectedAudience: 'ofsl-app',
      expectedSubject: 'user-1',
    });
    assert.equal(jwtRes.valid, true);
    await expectOfslRejected(JOSE.jwsSignCompact('none', '{"alg":"none"}', utf8Encoder.encode(claims), hmacKey), 'WASM JOSE 禁 alg=none');
    await expectOfslRejected(JOSE.jwsSignCompact('HS256', '{"alg":"HS256","jku":"https://evil.example"}', utf8Encoder.encode(claims), hmacKey), 'WASM JOSE 禁 jku');
    await expectOfslRejected(JOSE.jwsVerifyCompact(jwt, ['RS256'], hmacKey), 'WASM JOSE 拒白名单外算法');

    // 9. network_cidr
    const { CIDR } = sdks.network_cidr;
    assert.equal(await CIDR.cidrContains('10.0.0.0/8', '10.2.3.4'), true);
    assert.equal(await CIDR.blockListMatch(['127.0.0.0/8', '::1/128'], '::ffff:127.0.0.1'), true);

    // 10. network_http MIME / multipart
    const { HTTPMime, HTTPMultipart } = sdks.network_http;
    assert.equal(await HTTPMime.lookupByExtension('app.wasm'), 'application/wasm');
    assert.notEqual(await HTTPMime.sniffBytes(utf8Encoder.encode('<script>alert(1)</script>')), 'text/html');
    assert.equal(await HTTPMime.validateContentType('text/plain\r\nX-Inject: 1'), false);
    const mpBytes = await HTTPMultipart.build([
      { name: 'field', filename: null, contentType: 'text/plain', headersJson: '{}', bodyBase64: Buffer.from('val123').toString('base64') },
    ], 'ofslWasmBnd');
    const mpParsed = await HTTPMultipart.parse(mpBytes, 'ofslWasmBnd', 16, 4096n);
    assert.equal(mpParsed.length, 1);
    assert.equal(Buffer.from(mpParsed[0].bodyBase64, 'base64').toString('utf8'), 'val123');

    // 11. filesystem_glob 线性复杂度 + 4097B 拒止
    const { Glob } = sdks.filesystem_glob;
    const t0 = performance.now();
    assert.equal(await Glob.globMatch('**/**/**/**/**/**/x', 'a/b/c/d/e/f/g/h/i/j/k/l/m/n/o/p/q/r/s/t/y', true), false);
    assert.ok(performance.now() - t0 < 200, 'WASM Glob ** 必须线性快速返回');
    await expectOfslRejected(Glob.globMatch('a'.repeat(4097), 'a', true), 'WASM Glob 4097B 拒止');

    // 12. terminal.sanitizeOutput
    const { Terminal } = sdks.terminal;
    const cleaned = await Terminal.sanitizeOutput('ok\x1b]52;c;ZGF0YQ==\x07\x1b]8;;https://evil\x07link\x1b]8;;\x07');
    assert.equal(cleaned.includes(']52;'), false);
    assert.equal(cleaned.includes(']8;;'), false);

    // 13. 7 组 Web unsupported 运行时兜底：缺权优先返回 -9，持权返回 -5
    const { Directory } = sdks.filesystem_meta;
    const { ReadOnlyMapping } = sdks.filesystem_mmap;
    const { IpcServer, IpcSharedMemory } = sdks.ipc;
    const { TLS } = sdks.network_tls;

    const checks = [
      {
        unit: 'archive',
        perms: ['archive.filesystem.read', 'archive.filesystem.write'],
        invoke: (ctx) => Archive.extractToDirectory(ctx, '/a.zip', '/out', ArchiveFormat.ZIP, limits),
        label: 'Archive.extractToDirectory',
      },
      {
        unit: 'filesystem_mmap',
        perms: ['filesystem_mmap.read'],
        invoke: (ctx) => ReadOnlyMapping.mmapOpenReadOnly(ctx, '/a.bin', 1024n),
        label: 'ReadOnlyMapping.mmapOpenReadOnly',
      },
      {
        unit: 'filesystem_glob',
        perms: ['filesystem_glob.read'],
        invoke: (ctx) => Glob.globScan(ctx, '/tmp/in', '*.ts', 4, 100),
        label: 'Glob.globScan',
      },
      {
        unit: 'filesystem_meta',
        perms: ['filesystem.read'],
        invoke: (ctx) => Directory.walkDir(ctx, '/tmp/in', 4, 100),
        label: 'Directory.walkDir',
      },
      {
        unit: 'ipc',
        perms: ['ipc.pipe.listen'],
        invoke: (ctx) => IpcServer.listenEndpoint(ctx, 'ofsl-wasm-ep'),
        label: 'IpcServer.listenEndpoint',
      },
      {
        unit: 'ipc',
        perms: ['ipc.shm.access'],
        invoke: (ctx) => IpcSharedMemory.shmCreate(ctx, 'ofsl-wasm-shm', 4096n),
        label: 'IpcSharedMemory.shmCreate',
      },
      {
        unit: 'terminal',
        perms: ['terminal.write'],
        invoke: (ctx) => Terminal.writeSanitized(ctx, 'hello'),
        label: 'Terminal.writeSanitized',
      },
      {
        unit: 'network_tls',
        perms: ['network.tls.connect'],
        invoke: (ctx) => TLS.tlsConnect(ctx, {
          host: 'example.com', port: 443, serverName: 'example.com', alpnProtocols: ['h2'],
          caBundlePem: '', pinnedSha256List: [], blockedCidrs: [], allowPrivateIp: false,
          startTlsBannerPrefix: '', timeoutMs: 3000,
        }),
        label: 'TLS.tlsConnect',
      },
    ];

    for (const c of checks) {
      const emptyCtx = await wasms[c.unit].createContext([]);
      const grantedCtx = await wasms[c.unit].createContext(c.perms);
      try {
        await expectOfslErrorCode(c.invoke(emptyCtx), OFSN_ERR_PERMISSION_DENIED, `${c.label} 缺权优先 -9`);
        await expectOfslErrorCode(c.invoke(grantedCtx), OFSN_ERR_NOT_SUPPORTED, `${c.label} 持权 Web -5 兜底`);
      } finally {
        await emptyCtx.destroy();
        await grantedCtx.destroy();
      }
    }
  } finally {
    for (const h of loadedHandles) {
      await h.teardown();
    }
    cleanupRepoTempDir(repoRoot, workspace);
  }
});
