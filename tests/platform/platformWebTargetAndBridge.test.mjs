// @aiep ofsl-platform-plan-0004-v2-15-app-capabilities#feature/plan0004-auth-and-negative-tsc
// Plan0004 P3.2：platform Web 负向 tsc 编译期报错、degraded 放行、WASM -5 兜底与 browser deferred bridge 端到端测试。
import assert from 'node:assert/strict';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

import { runGenerator } from '../../scripts/generator/generate-from-idl.mjs';
import { resolveModuleBinaryUnit } from '../../scripts/generator/load-sdk-targets.mjs';
import { readRepositoryVersion } from '../../scripts/lib/ofsl-contract-utils.mjs';
import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { compileTypeScriptProject, createTypeScriptCompilationBatch } from '../../scripts/sdk/typeScriptCompiler.mjs';
import { projectWebDeclarationTree } from '../../scripts/sdk/web-declaration-projection.mjs';
import { repoRoot } from '../config/testSupport.mjs';

const tempBase = resolve(repoRoot, 'temp');
const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

function writeText(filePath, content) {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, 'utf8');
}

function readUnitIdl(unit) {
  return JSON.parse(readFileSync(join(repoRoot, `ofsl/idl/${unit}/${unit}.json`), 'utf8'));
}

function stageRuntimePackage(nodeModulesRoot) {
  const srcRuntime = join(repoRoot, 'packages/ofsl-runtime');
  const dstRuntime = join(nodeModulesRoot, '@openfsn/ofsl-runtime');
  mkdirSync(dstRuntime, { recursive: true });
  cpSync(join(srcRuntime, 'package.json'), join(dstRuntime, 'package.json'));
  cpSync(join(srcRuntime, 'dist'), join(dstRuntime, 'dist'), { recursive: true });
}

function buildUnitThreeSlotPackage(workspace, unit, surface, packageName, minTransformedFiles, compilationBatch) {
  const unitIdl = readUnitIdl(unit);
  const genOutputRoot = join(workspace, `gen-out-${unit}`);
  const genRoot = join(genOutputRoot, 'gen');
  const genResult = runGenerator({
    moduleName: unit,
    outputRoot: genOutputRoot,
    generatedRoot: genRoot,
    outputTarget: 'web',
  });
  assert.deepEqual(genResult.failures, [], `${unit} IDL 生成失败：${genResult.failures.join('; ')}`);

  const generatedTsRoot = join(genRoot, 'ts', unit);
  const nodeModulesRoot = join(workspace, 'node_modules');
  const pkgRoot = join(nodeModulesRoot, packageName);
  const tsDir = join(pkgRoot, 'ts');
  const jsDir = join(pkgRoot, 'js');
  const defaultTypesDir = join(pkgRoot, 'types/default');
  const webTypesDir = join(pkgRoot, 'types/web');
  mkdirSync(tsDir, { recursive: true });
  mkdirSync(jsDir, { recursive: true });
  mkdirSync(defaultTypesDir, { recursive: true });

  cpSync(generatedTsRoot, tsDir, { recursive: true });

  // 使用仓库受管 compileTypeScriptProject 产出纯净 js/ 与 types/default/（含 .js 相对导入重写）。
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

  // 使用 projectWebDeclarationTree 从 types/default/ 确定性派生 types/web/。
  const projection = projectWebDeclarationTree({
    defaultTypesDir,
    webTypesDir,
    unitIdls: [unitIdl],
    rootUnit: unit,
  });
  assert.ok(
    projection.transformedFiles >= minTransformedFiles,
    `${unit} 至少 ${minTransformedFiles} 个 owner .d.ts 注入 Web 品牌约束，实际 ${projection.transformedFiles}`,
  );

  const makeExportsEntry = (stem) => ({
    'ofsl-web': { types: `./types/web/${stem}.d.ts`, default: `./js/${stem}.js` },
    browser: { types: `./types/web/${stem}.d.ts`, default: `./js/${stem}.js` },
    'openfsn-src': `./ts/${stem}.ts`,
    default: { types: `./types/default/${stem}.d.ts`, default: `./js/${stem}.js` },
  });

  writeText(
    join(pkgRoot, 'package.json'),
    `${JSON.stringify({
      name: packageName,
      version: unitIdl.idlVersion ?? readRepositoryVersion({ sourceRoot: repoRoot }),
      type: 'module',
      peerDependencies: { typescript: '>=5.8.3' },
      exports: {
        '.': makeExportsEntry(surface),
        [`./${surface}Types`]: makeExportsEntry(`${surface}Types`),
        './package.json': './package.json',
      },
    }, null, 2)}\n`,
  );

  return unitIdl;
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

function findUnitWasmArtifact(unitName) {
  const candidates = [];
  const binaryUnit = resolveModuleBinaryUnit(unitName, { rootDir: repoRoot });
  const wasmNames = [...new Set([binaryUnit, `ofsl_${unitName}`, unitName])];
  const defaultLayout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputTarget: 'web' });
  for (const wasmName of wasmNames) {
    candidates.push({
      wasmPath: resolve(defaultLayout.paths.generated, `wasm/${wasmName}/${wasmName}.wasm`),
      gluePath: resolve(defaultLayout.paths.generated, `wasm/${wasmName}/${wasmName}.js`),
    });
  }

  const repositoryVersion = readRepositoryVersion({ sourceRoot: repoRoot });
  const buildWebRoot = resolve(repoRoot, 'build/web');
  if (existsSync(buildWebRoot)) {
    for (const entry of readdirSync(buildWebRoot, { withFileTypes: true })) {
      if (entry.isDirectory() && (entry.name.startsWith(`${repositoryVersion}-`) || entry.name.startsWith(`dev-${repositoryVersion}`))) {
        for (const wasmName of wasmNames) {
          candidates.push({
            wasmPath: resolve(buildWebRoot, entry.name, `gen/wasm/${wasmName}/${wasmName}.wasm`),
            gluePath: resolve(buildWebRoot, entry.name, `gen/wasm/${wasmName}/${wasmName}.js`),
          });
        }
      }
    }
  }

  const pkgSubdir = unitName.replaceAll('_', '-');
  const appendDistCandidates = (targetList, slotName) => {
    const distPkgNames = [...new Set([`ofsl-${pkgSubdir}`, 'ofsl-platform', 'ofsl-secret-store', 'ofsl-app-shell'])];
    for (const distPkgName of distPkgNames) {
      const distWasmDir = resolve(repoRoot, `dist/web/${slotName}/openfsn_modules/openfsn/${distPkgName}/wasm`);
      for (const wasmName of wasmNames) {
        targetList.push({
          wasmPath: resolve(distWasmDir, `${wasmName}.wasm`),
          gluePath: resolve(distWasmDir, `${wasmName}.wasm.js`),
        });
        targetList.push({
          wasmPath: resolve(distWasmDir, `${wasmName}.wasm`),
          gluePath: resolve(distWasmDir, `${wasmName}.js`),
        });
      }
    }
  };
  appendDistCandidates(candidates, `dev-${repositoryVersion}`);

  const pickLatestExisting = (list) => list
    .filter((item) => existsSync(item.wasmPath) && existsSync(item.gluePath))
    .sort((left, right) => statSync(right.wasmPath).mtimeMs - statSync(left.wasmPath).mtimeMs)[0] ?? null;

  const devMatch = pickLatestExisting(candidates);
  if (devMatch) return devMatch;

  // 若开发态构建与 dev 槽尚未生成，则回退读取当前版本正式固定槽 dist/web/<version>/openfsn_modules/...
  const releaseFallbackCandidates = [];
  appendDistCandidates(releaseFallbackCandidates, repositoryVersion);
  return pickLatestExisting(releaseFallbackCandidates);
}

test('用例 1：platform 4 拆分域 Web unsupported 负向 tsc 编译期报错与 degraded 放行（TS 5.9.x 三槽）', (context) => {
  assert.match(ts.version, /^5\.9\./u, `必须锁定受管 TypeScript 5.9.x（实际：${ts.version}）`);

  mkdirSync(tempBase, { recursive: true });
  const workspace = mkdtempSync(join(tempBase, 'platform-web-tsc-'));
  writeText(join(workspace, 'README.md'), '归属：Plan0004/0012 platform Web 负向 tsc 临时验证目录，测试结束自动清理。\n');
  context.after(() => rmSync(workspace, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 }));

  stageRuntimePackage(join(workspace, 'node_modules'));
  const compilationBatch = createTypeScriptCompilationBatch({ typescriptApi: ts });
  const platformIdl = buildUnitThreeSlotPackage(workspace, 'platform', 'Platform', '@openfsn/ofsl-platform', 5, compilationBatch);
  const secretStoreIdl = buildUnitThreeSlotPackage(workspace, 'secret_store', 'SecretStore', '@openfsn/ofsl-secret-store', 1, compilationBatch);
  const appShellIdl = buildUnitThreeSlotPackage(workspace, 'app_shell', 'AppShell', '@openfsn/ofsl-app-shell', 1, compilationBatch);
  buildUnitThreeSlotPackage(workspace, 'hardware', 'Hardware', '@openfsn/ofsl-hardware', 2, compilationBatch);

  const expectedReasons = {
    environment: platformIdl.services.Platform.functions.environmentReadVariable.attributes.targetSupport.webReason,
    appDirectory: platformIdl.services.Platform.functions.appDirectoryResolve.attributes.targetSupport.webReason,
    processInfo: platformIdl.services.Platform.functions.processInfo.attributes.targetSupport.webReason,
    secretStore: secretStoreIdl.services.SecretStore.functions.secretStoreSet.attributes.targetSupport.webReason,
    shellOpen: appShellIdl.services.AppShell.functions.shellOpenUri.attributes.targetSupport.webReason,
  };

  writeText(join(workspace, 'package.json'), JSON.stringify({ name: 'platform-web-consumer', private: true, type: 'module' }));

  const unsupportedConsumer = join(workspace, 'consumer-unsupported.ts');
  writeText(unsupportedConsumer, [
    'import type { OfslContext } from "@openfsn/ofsl-runtime";',
    'import { AppDirectory, AppDirectoryKind, Environment, ProcessInfo } from "@openfsn/ofsl-platform";',
    'import { SecretStore } from "@openfsn/ofsl-secret-store";',
    'import { ShellOpen } from "@openfsn/ofsl-app-shell";',
    '',
    'export async function callUnsupported(ctx: OfslContext) {',
    '  await Environment.readVariable(ctx, "OFSL_APP_DEMO", null);',
    '  await AppDirectory.resolve(ctx, AppDirectoryKind.HOME, "demo.app", null);',
    '  await ProcessInfo.info(ctx, null);',
    '  await SecretStore.set(ctx, "demo.svc", "alice", new Uint8Array([1, 2, 3]));',
    '  await SecretStore.get(ctx, "demo.svc", "alice");',
    '  await SecretStore.delete(ctx, "demo.svc", "alice");',
    '  await ShellOpen.openUri(ctx, "https://openfsn.org");',
    '}',
    '',
  ].join('\n'));

  const allowedConsumer = join(workspace, 'consumer-allowed.ts');
  writeText(allowedConsumer, [
    'import type { OfslContext } from "@openfsn/ofsl-runtime";',
    'import { Runtime, System } from "@openfsn/ofsl-platform";',
    'import { Clipboard, Notification } from "@openfsn/ofsl-app-shell";',
    'import { RAM } from "@openfsn/ofsl-hardware";',
    '',
    'export async function callAllowedInWeb(ctx: OfslContext) {',
    '  await Clipboard.readText(ctx);',
    '  await Clipboard.writeText(ctx, "hello");',
    '  await Clipboard.readBytes(ctx);',
    '  await Clipboard.writeBytes(ctx, new Uint8Array([1, 2]));',
    '  await Clipboard.readTextAsync(ctx);',
    '  await Clipboard.writeTextAsync(ctx, "hello");',
    '  await Clipboard.readBytesAsync(ctx);',
    '  await Clipboard.writeBytesAsync(ctx, new Uint8Array([1, 2]));',
    '  await Notification.send(ctx, "title", "body", null);',
    '  await Notification.sendAsync(ctx, "title", "body", { subtitle: "sub", tag: "t", silent: true });',
    '  await System.info(ctx, null);',
    '  await Runtime.info(ctx, null);',
    '  await RAM.info(ctx, null);',
    '}',
    '',
  ].join('\n'));

  const fullConsumer = join(workspace, 'consumer-full.ts');
  writeText(fullConsumer, [
    'import type { OfslContext } from "@openfsn/ofsl-runtime";',
    'import { callUnsupported } from "./consumer-unsupported";',
    'import { callAllowedInWeb } from "./consumer-allowed";',
    '',
    'export async function callAllDomains(ctx: OfslContext) {',
    '  await callUnsupported(ctx);',
    '  await callAllowedInWeb(ctx);',
    '}',
    '',
  ].join('\n'));

  for (const condition of ['ofsl-web', 'browser']) {
    // 1. unsupported 调用必须全部报 TS2684 且携带对应 webReason
    const unsupportedDiags = runConsumerTypeCheck(unsupportedConsumer, [condition]);
    const ts2684 = unsupportedDiags.filter((diag) => diag.code === 2684);
    assert.equal(
      ts2684.length,
      7,
      `${condition} 下 7 处 unsupported 调用必须全部触发 TS2684（实际 ${ts2684.length}）：\n${formatDiagnostics(unsupportedDiags)}`,
    );
    assert.equal(
      unsupportedDiags.length,
      7,
      `${condition} 下不得出现 TS2684 之外的类型错误：\n${formatDiagnostics(unsupportedDiags)}`,
    );

    const texts = ts2684.map((diag) => ts.flattenDiagnosticMessageText(diag.messageText, '\n'));
    assert.ok(texts[0].includes(expectedReasons.environment), `Environment.readVariable 缺少 webReason：${texts[0]}`);
    assert.ok(texts[1].includes(expectedReasons.appDirectory), `AppDirectory.resolve 缺少 webReason：${texts[1]}`);
    assert.ok(texts[2].includes(expectedReasons.processInfo), `ProcessInfo.info 缺少 webReason：${texts[2]}`);
    assert.ok(texts[3].includes(expectedReasons.secretStore), `SecretStore.set 缺少 webReason：${texts[3]}`);
    assert.ok(texts[4].includes(expectedReasons.secretStore), `SecretStore.get 缺少 webReason：${texts[4]}`);
    assert.ok(texts[5].includes(expectedReasons.secretStore), `SecretStore.delete 缺少 webReason：${texts[5]}`);
    assert.ok(texts[6].includes(expectedReasons.shellOpen), `ShellOpen.openUri 缺少 webReason：${texts[6]}`);

    // 2. degraded / supported 调用必须 0 错误放行
    const allowedDiags = runConsumerTypeCheck(allowedConsumer, [condition]);
    assert.equal(
      allowedDiags.length,
      0,
      `${condition} 下 Clipboard/Notification/System/Runtime/RAM 必须 0 错误放行：\n${formatDiagnostics(allowedDiags)}`,
    );
  }

  // 3. 默认条件（[]）与源码条件（['openfsn-src']）下全部 6 域均 0 错误编译通过
  for (const conditions of [[], ['openfsn-src']]) {
    const label = conditions.length === 0 ? 'default' : conditions[0];
    const diags = runConsumerTypeCheck(fullConsumer, conditions);
    assert.equal(diags.length, 0, `${label} 条件下全部 6 域调用必须 0 错误：\n${formatDiagnostics(diags)}`);
  }
});

test('用例 2：真实 platform/secret_store/app_shell.wasm -5 兜底、managed fail-closed 与 browser deferred bridge 端到端闭环', { timeout: 60000 }, async () => {
  const platformArtifact = findUnitWasmArtifact('platform');
  const secretStoreArtifact = findUnitWasmArtifact('secret_store');
  const appShellArtifact = findUnitWasmArtifact('app_shell');
  assert.ok(
    platformArtifact && secretStoreArtifact && appShellArtifact,
    `未找到已构建的 ${readRepositoryVersion({ sourceRoot: repoRoot })} platform/secret_store/app_shell WASM，请先执行 Web WASM 构建`,
  );

  const runtimeMod = await import('@openfsn/ofsl-runtime');
  const { OfslWasmModule, OFSLError, createBrowserPlatformDeferredDispatcher } = runtimeMod;

  const loadWasmUnit = async (unitName, artifact) => {
    const factory = (await import(pathToFileURL(artifact.gluePath).href)).default;
    const rawWasm = await factory({ wasmBinary: readFileSync(artifact.wasmPath) });
    return { rawWasm, wasm: new OfslWasmModule(unitName, rawWasm) };
  };
  const { rawWasm: rawPlatformWasm, wasm: platformWasm } = await loadWasmUnit('platform', platformArtifact);
  const { rawWasm: rawSecretWasm, wasm: secretWasm } = await loadWasmUnit('secret_store', secretStoreArtifact);
  const { rawWasm: rawShellWasm, wasm: shellWasm } = await loadWasmUnit('app_shell', appShellArtifact);

  for (const symbol of ['_ofsn_process_info', '_ofsn_environment_variable_read', '_ofsn_app_directory_resolve']) {
    assert.equal(typeof rawPlatformWasm[symbol], 'function', `platform.wasm 必须导出 ${symbol}`);
  }
  for (const symbol of ['_ofsn_secret_entry_set', '_ofsn_secret_entry_get', '_ofsn_secret_entry_remove']) {
    assert.equal(typeof rawSecretWasm[symbol], 'function', `secret_store.wasm 必须导出 ${symbol}`);
  }
  for (const symbol of [
    '_ofsn_clipboard_text_get',
    '_ofsn_clipboard_text_get_operation_start',
    '_ofsn_clipboard_text_set_operation_start',
    '_ofsn_clipboard_bytes_get_operation_start',
    '_ofsn_clipboard_bytes_set_operation_start',
    '_ofsn_notification_post',
    '_ofsn_notification_post_operation_start',
    '_ofsn_shell_uri_open',
  ]) {
    assert.equal(typeof rawShellWasm[symbol], 'function', `app_shell.wasm 必须导出 ${symbol}`);
  }

  const emptyShellCtx = await shellWasm.createContext([]);
  const legacyShellCtx = await shellWasm.createContext([
    'app_shell.clipboard.read',
    'app_shell.clipboard.write',
    'app_shell.notification.send',
    'app_shell.shell.open',
  ]);

  const makeRawContext = (wasm, rawWasm, perms) => {
    const bytes = utf8Encoder.encode(JSON.stringify(perms));
    const ptr = wasm.mem.alloc(bytes.length || 1);
    const slot = wasm.mem.alloc(wasm.ptrSize);
    try {
      if (bytes.length) wasm.mem.write(ptr, bytes);
      const st = Number(rawWasm._ofsn_context_create_from_json(ptr, BigInt(bytes.length), slot));
      assert.equal(st, 0, `ofsn_context_create_from_json 失败：${st}`);
      return wasm.mem.readPtr(slot);
    } finally {
      wasm.mem.free(slot);
      wasm.mem.free(ptr);
    }
  };
  const rawPlatEmptyCtx = makeRawContext(platformWasm, rawPlatformWasm, []);
  const rawPlatFullCtx = makeRawContext(platformWasm, rawPlatformWasm, [
    'platform.environment.variable.read',
    'platform.process.read',
    'platform.directory.read',
  ]);
  const rawSecretFullCtx = makeRawContext(secretWasm, rawSecretWasm, [
    'secret_store.secret.read',
    'secret_store.secret.write',
  ]);
  const rawShellEmptyCtx = makeRawContext(shellWasm, rawShellWasm, []);
  const rawShellFullCtx = makeRawContext(shellWasm, rawShellWasm, [
    'app_shell.clipboard.read',
    'app_shell.clipboard.write',
    'app_shell.notification.send',
    'app_shell.shell.open',
  ]);

  const allocUtf8 = (mem, text) => {
    const bytes = utf8Encoder.encode(text);
    const ptr = mem.alloc(bytes.length || 1);
    if (bytes.length) mem.write(ptr, bytes);
    return { ptr, len: BigInt(bytes.length) };
  };

  try {
    // 2. ProcessInfo.info：缺权返 -9，有权返 -5
    const callProcessInfo = (ctxPtr) => platformWasm.call((mem) => {
      const q = allocUtf8(mem, 'null');
      const lenPtr = mem.alloc(8);
      return Number(rawPlatformWasm._ofsn_process_info(ctxPtr, q.ptr, q.len, 0, 0n, lenPtr));
    });
    assert.equal(callProcessInfo(rawPlatEmptyCtx), -9, 'ProcessInfo.info 缺权应返 -9');
    assert.equal(callProcessInfo(rawPlatFullCtx), -5, 'ProcessInfo.info WASM 有权应返 -5');

    // 3. AppDirectory.resolve 对 HOME(6)：缺权返 -9，有权返 -5
    const callAppDirHome = (ctxPtr) => platformWasm.call((mem) => {
      const id = allocUtf8(mem, 'demo.app');
      const q = allocUtf8(mem, 'null');
      const lenPtr = mem.alloc(8);
      return Number(rawPlatformWasm._ofsn_app_directory_resolve(ctxPtr, 6, id.ptr, id.len, q.ptr, q.len, 0, 0n, lenPtr));
    });
    assert.equal(callAppDirHome(rawPlatEmptyCtx), -9, 'AppDirectory.resolve(HOME) 缺权应返 -9');
    assert.equal(callAppDirHome(rawPlatFullCtx), -5, 'AppDirectory.resolve(HOME) WASM 有权应返 -5');

    // 4. Environment.readVariable 与 SecretStore.{set,get,delete}、ShellOpen.openUri 对 legacy_literal context 均 fail-closed 返 -9
    assert.equal(
      platformWasm.call((mem) => {
        const name = allocUtf8(mem, 'OFSL_APP_DEMO');
        const q = allocUtf8(mem, 'null');
        const lenPtr = mem.alloc(8);
        return Number(rawPlatformWasm._ofsn_environment_variable_read(rawPlatFullCtx, name.ptr, name.len, q.ptr, q.len, 0, 0n, lenPtr));
      }),
      -9,
      'Environment.readVariable 对带有权限的 legacy_literal context 必须 fail-closed 返 -9（P0-1）',
    );
    assert.equal(
      secretWasm.call((mem) => {
        const svc = allocUtf8(mem, 'demo.svc');
        const acct = allocUtf8(mem, 'alice');
        const sec = allocUtf8(mem, 'secret');
        return Number(rawSecretWasm._ofsn_secret_entry_set(rawSecretFullCtx, svc.ptr, svc.len, acct.ptr, acct.len, sec.ptr, sec.len));
      }),
      -9,
      'SecretStore.set 对 legacy_literal context 必须 fail-closed 返 -9',
    );
    assert.equal(
      secretWasm.call((mem) => {
        const svc = allocUtf8(mem, 'demo.svc');
        const acct = allocUtf8(mem, 'alice');
        const lenPtr = mem.alloc(8);
        const presentPtr = mem.alloc(4);
        return Number(rawSecretWasm._ofsn_secret_entry_get(rawSecretFullCtx, svc.ptr, svc.len, acct.ptr, acct.len, 0, 0n, lenPtr, presentPtr));
      }),
      -9,
      'SecretStore.get 对 legacy_literal context 必须 fail-closed 返 -9',
    );
    assert.equal(
      secretWasm.call((mem) => {
        const svc = allocUtf8(mem, 'demo.svc');
        const acct = allocUtf8(mem, 'alice');
        const outVal = mem.alloc(4);
        return Number(rawSecretWasm._ofsn_secret_entry_remove(rawSecretFullCtx, svc.ptr, svc.len, acct.ptr, acct.len, outVal));
      }),
      -9,
      'SecretStore.delete 对 legacy_literal context 必须 fail-closed 返 -9',
    );
    assert.equal(
      shellWasm.call((mem) => {
        const uri = allocUtf8(mem, 'https://openfsn.org');
        return Number(rawShellWasm._ofsn_shell_uri_open(rawShellFullCtx, uri.ptr, uri.len));
      }),
      -9,
      'ShellOpen.openUri 对 legacy_literal context 必须 fail-closed 返 -9',
    );

    // 5. 同步 ofsn_clipboard_text_get / ofsn_notification_post 在 WASM 下缺权返 -9、有权返 -5
    const callSyncClipboardGet = (ctxPtr) => shellWasm.call((mem) => {
      const lenPtr = mem.alloc(8);
      const presentPtr = mem.alloc(4);
      return Number(rawShellWasm._ofsn_clipboard_text_get(ctxPtr, 0, 0n, lenPtr, presentPtr));
    });
    assert.equal(callSyncClipboardGet(rawShellEmptyCtx), -9, '同步 ofsn_clipboard_text_get 缺权应返 -9');
    assert.equal(callSyncClipboardGet(rawShellFullCtx), -5, '同步 ofsn_clipboard_text_get 有权应返 -5');

    const callSyncNotificationPost = (ctxPtr) => shellWasm.call((mem) => {
      const title = allocUtf8(mem, 't');
      const body = allocUtf8(mem, 'b');
      const opts = allocUtf8(mem, 'null');
      const lenPtr = mem.alloc(8);
      return Number(rawShellWasm._ofsn_notification_post(ctxPtr, title.ptr, title.len, body.ptr, body.len, opts.ptr, opts.len, 0, 0n, lenPtr));
    });
    assert.equal(callSyncNotificationPost(rawShellEmptyCtx), -9, '同步 ofsn_notification_post 缺权应返 -9');
    assert.equal(callSyncNotificationPost(rawShellFullCtx), -5, '同步 ofsn_notification_post 有权应返 -5');

    // 6. 完整 deferred 浏览器桥接端到端闭环
    let storedText = '';
    let storedBytes = null;
    const postedNotifications = [];
    let throwClipboardError = false;
    let notificationPermission = 'granted';

    const mockHost = {
      clipboard: {
        writeText(text) {
          if (throwClipboardError) throw new Error('clipboard unavailable');
          storedText = text;
        },
        readText() {
          if (throwClipboardError) throw new Error('clipboard unavailable');
          return storedText;
        },
        writeBytes(data) {
          if (throwClipboardError) throw new Error('clipboard unavailable');
          storedBytes = new Uint8Array(data);
        },
        readBytes() {
          if (throwClipboardError) throw new Error('clipboard unavailable');
          return storedBytes;
        },
      },
      notification: {
        get permission() {
          return notificationPermission;
        },
        send(input) {
          postedNotifications.push(input);
          return { delivered: true, notificationId: 'web-notif-v215' };
        },
      },
    };

    const browserDispatcher = createBrowserPlatformDeferredDispatcher({ browserHost: mockHost });
    shellWasm.registerDeferredDispatcher(browserDispatcher);

    // (a) clipboard writeText -> readText
    const textWriteCarrier = await shellWasm.runDeferred({
      startExportName: 'ofsn_clipboard_text_set_operation_start',
      inputs: [legacyShellCtx, 0n, 0n, 0n, 0n, utf8Encoder.encode('Hello OFSL v2.15')],
    });
    assert.equal(textWriteCarrier.byteLength, 0);
    assert.equal(storedText, 'Hello OFSL v2.15');

    const textReadCarrier = await shellWasm.runDeferred({
      startExportName: 'ofsn_clipboard_text_get_operation_start',
      inputs: [legacyShellCtx, 0n, 0n, 0n, 0n],
    });
    assert.equal(textReadCarrier[0], 1, 'clipboard readText deferred carrier 必须标记 present=1');
    assert.equal(utf8Decoder.decode(textReadCarrier.subarray(1)), 'Hello OFSL v2.15');

    // (b) clipboard writeBytes -> readBytes
    const bytesPayload = new Uint8Array([1, 2, 3, 255]);
    const bytesWriteCarrier = await shellWasm.runDeferred({
      startExportName: 'ofsn_clipboard_bytes_set_operation_start',
      inputs: [legacyShellCtx, 0n, 0n, 0n, 0n, bytesPayload],
    });
    assert.equal(bytesWriteCarrier.byteLength, 0);
    assert.deepEqual([...storedBytes], [1, 2, 3, 255]);

    const bytesReadCarrier = await shellWasm.runDeferred({
      startExportName: 'ofsn_clipboard_bytes_get_operation_start',
      inputs: [legacyShellCtx, 0n, 0n, 0n, 0n],
    });
    assert.equal(bytesReadCarrier[0], 1, 'clipboard readBytes deferred carrier 必须标记 present=1');
    assert.deepEqual([...bytesReadCarrier.subarray(1)], [1, 2, 3, 255]);

    // (c) notification post
    const notifOptionsJson = '{"silent":true,"subtitle":"通知","tag":"v215"}';
    const notifCarrier = await shellWasm.runDeferred({
      startExportName: 'ofsn_notification_post_operation_start',
      inputs: [
        legacyShellCtx,
        0n,
        0n,
        0n,
        0n,
        utf8Encoder.encode('更新完成'),
        utf8Encoder.encode('OFSL v2.15.0'),
        utf8Encoder.encode(notifOptionsJson),
      ],
    });
    const notifResult = JSON.parse(utf8Decoder.decode(notifCarrier));
    assert.deepEqual(notifResult, {
      delivered: true,
      notificationId: 'web-notif-v215',
      source: 6,
    });
    assert.deepEqual(postedNotifications, [{
      title: '更新完成',
      body: 'OFSL v2.15.0',
      subtitle: '通知',
      tag: 'v215',
      silent: true,
    }]);

    // (d) 负向 1：超限 payload（title 257B / subtitle 257B / tag 129B -> -45001）与 P2-3 控制字符 / NUL 拦截（-> -2）
    await assert.rejects(
      shellWasm.runDeferred({
        startExportName: 'ofsn_notification_post_operation_start',
        inputs: [
          legacyShellCtx,
          0n,
          0n,
          0n,
          0n,
          new Uint8Array(257).fill(0x61),
          utf8Encoder.encode('body'),
          utf8Encoder.encode('null'),
        ],
      }),
      (err) => err instanceof OFSLError && err.code === -45001,
      'title 257B 必须返回 -45001 (PAYLOAD_TOO_LARGE)',
    );

    const longSubtitle = 's'.repeat(257);
    const longTag = 't'.repeat(129);
    await assert.rejects(
      shellWasm.runDeferred({
        startExportName: 'ofsn_notification_post_operation_start',
        inputs: [
          legacyShellCtx,
          0n,
          0n,
          0n,
          0n,
          utf8Encoder.encode('标题'),
          utf8Encoder.encode('正文'),
          utf8Encoder.encode(JSON.stringify({ subtitle: longSubtitle })),
        ],
      }),
      (err) => err instanceof OFSLError && err.code === -45001,
      'subtitle > 256B 必须返回 -45001 (PAYLOAD_TOO_LARGE)',
    );
    await assert.rejects(
      shellWasm.runDeferred({
        startExportName: 'ofsn_notification_post_operation_start',
        inputs: [
          legacyShellCtx,
          0n,
          0n,
          0n,
          0n,
          utf8Encoder.encode('标题'),
          utf8Encoder.encode('正文'),
          utf8Encoder.encode(JSON.stringify({ tag: longTag })),
        ],
      }),
      (err) => err instanceof OFSLError && err.code === -45001,
      'tag > 128B 必须返回 -45001 (PAYLOAD_TOO_LARGE)',
    );

    const invalidCtrlPayloads = [
      { label: 'title 含控制字符 \\x01', title: 'bad\x01title', body: 'ok', options: null },
      { label: 'title 含换行 \\n', title: 'bad\ntitle', body: 'ok', options: null },
      { label: 'subtitle 含控制字符 \\x01', title: 'ok', body: 'ok', options: { subtitle: 'bad\x01sub' } },
      { label: 'tag 含控制字符 \\n', title: 'ok', body: 'ok', options: { tag: 'bad\ntag' } },
      { label: 'body 含 NUL \\0', title: 'ok', body: 'bad\0body', options: null },
    ];
    for (const item of invalidCtrlPayloads) {
      await assert.rejects(
        shellWasm.runDeferred({
          startExportName: 'ofsn_notification_post_operation_start',
          inputs: [
            legacyShellCtx,
            0n,
            0n,
            0n,
            0n,
            utf8Encoder.encode(item.title),
            utf8Encoder.encode(item.body),
            utf8Encoder.encode(JSON.stringify(item.options)),
          ],
        }),
        (err) => err instanceof OFSLError && err.code === -2,
        `WASM runDeferred ${item.label} 必须返回 -2 (INVALID_ARG)`,
      );
      const directCtrlRes = await browserDispatcher(
        utf8Encoder.encode(JSON.stringify({
          op: 'notification.send',
          title: item.title,
          body: item.body,
          subtitle: item.options?.subtitle ?? null,
          tag: item.options?.tag ?? null,
          silent: null,
        })),
        {},
      );
      assert.equal(directCtrlRes.status, -2, `browserDispatcher 直调 ${item.label} 必须返回 -2`);
    }

    for (const oversized of [
      { label: 'subtitle > 256B', subtitle: longSubtitle, tag: null },
      { label: 'tag > 128B', subtitle: null, tag: longTag },
    ]) {
      const directSizeRes = await browserDispatcher(
        utf8Encoder.encode(JSON.stringify({
          op: 'notification.send',
          title: '标题',
          body: '正文',
          subtitle: oversized.subtitle,
          tag: oversized.tag,
          silent: null,
        })),
        {},
      );
      assert.equal(directSizeRes.status, -45001, `browserDispatcher 直调 ${oversized.label} 必须返回 -45001`);
    }

    // (e) 负向 2：拒绝通知权限（permission: 'denied' -> -45003）
    notificationPermission = 'denied';
    await assert.rejects(
      shellWasm.runDeferred({
        startExportName: 'ofsn_notification_post_operation_start',
        inputs: [
          legacyShellCtx,
          0n,
          0n,
          0n,
          0n,
          utf8Encoder.encode('标题'),
          utf8Encoder.encode('正文'),
          utf8Encoder.encode('null'),
        ],
      }),
      (err) => err instanceof OFSLError && err.code === -45003,
      'permission=denied 必须返回 -45003 (NOTIFICATION_UNAVAILABLE)',
    );
    notificationPermission = 'granted';

    // (f) 负向 3：剪贴板不可用（mockHost 抛异常 -> -45002）
    throwClipboardError = true;
    await assert.rejects(
      shellWasm.runDeferred({
        startExportName: 'ofsn_clipboard_text_get_operation_start',
        inputs: [legacyShellCtx, 0n, 0n, 0n, 0n],
      }),
      (err) => err instanceof OFSLError && err.code === -45002,
      '剪贴板抛异常必须返回 -45002 (CLIPBOARD_UNAVAILABLE)',
    );
    throwClipboardError = false;

    // (g) 负向 4：缺权 context（-9）
    await assert.rejects(
      shellWasm.runDeferred({
        startExportName: 'ofsn_clipboard_text_get_operation_start',
        inputs: [emptyShellCtx, 0n, 0n, 0n, 0n],
      }),
      (err) => err instanceof OFSLError && err.code === -9,
      'deferred clipboard 缺权 context 必须返回 -9',
    );
    await assert.rejects(
      shellWasm.runDeferred({
        startExportName: 'ofsn_notification_post_operation_start',
        inputs: [
          emptyShellCtx,
          0n,
          0n,
          0n,
          0n,
          utf8Encoder.encode('标题'),
          utf8Encoder.encode('正文'),
          utf8Encoder.encode('null'),
        ],
      }),
      (err) => err instanceof OFSLError && err.code === -9,
      'deferred notification 缺权 context 必须返回 -9',
    );
  } finally {
    rawPlatformWasm._ofsn_context_destroy(rawPlatFullCtx);
    rawPlatformWasm._ofsn_context_destroy(rawPlatEmptyCtx);
    rawSecretWasm._ofsn_context_destroy(rawSecretFullCtx);
    rawShellWasm._ofsn_context_destroy(rawShellFullCtx);
    rawShellWasm._ofsn_context_destroy(rawShellEmptyCtx);
    await legacyShellCtx.destroy();
    await emptyShellCtx.destroy();
    await platformWasm.teardown();
    await secretWasm.teardown();
    await shellWasm.teardown();
  }
});
