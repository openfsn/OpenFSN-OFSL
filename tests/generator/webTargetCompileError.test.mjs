// Web 编译期显式报错与四条件 exports 真实 tsc(5.9.x) 端到端测试（RFC-0040 / Plan0050 G4）。
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import ts from 'typescript';

import {
  buildUnsupportedMethodMap,
  projectWebDeclarationTree,
  transformDeclarationForWeb,
} from '../../scripts/sdk/web-declaration-projection.mjs';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { writePackageApiCatalog } from '../../scripts/sdk/package-api-catalog.mjs';
import { extractScriptConditionPaths } from '../../scripts/sdk/package-api-script-exports.mjs';
import { repoRoot } from '../config/testSupport.mjs';

const tempBase = resolve(repoRoot, 'temp');

function readIdl(moduleName) {
  return JSON.parse(readFileSync(join(repoRoot, `ofsl/idl/${moduleName}/${moduleName}.json`), 'utf8'));
}

function writeText(filePath, content) {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, 'utf8');
}

/**
 * 使用仓内真实 TypeScript 编译器将纯 ts/ 源码编译产出 js/ 与 types/default/，
 * 再通过 projectWebDeclarationTree 确定性派生 types/web/。
 */
function buildThreeSlotFixturePackage(pkgRoot, { packageName, rootEntry, unitSpecs, idls, rootUnit }) {
  const tsDir = join(pkgRoot, 'ts');
  const jsDir = join(pkgRoot, 'js');
  const defaultTypesDir = join(pkgRoot, 'types/default');
  const webTypesDir = join(pkgRoot, 'types/web');
  mkdirSync(tsDir, { recursive: true });
  mkdirSync(jsDir, { recursive: true });
  mkdirSync(defaultTypesDir, { recursive: true });

  const tsInputFiles = [];
  for (const [relPath, content] of unitSpecs.tsFiles) {
    const absPath = join(tsDir, ...relPath.split('/'));
    writeText(absPath, content);
    tsInputFiles.push(absPath);
  }

  // 编译纯 ts/ -> js/ + types/default/
  const compilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    declaration: true,
    strict: true,
    skipLibCheck: true,
    types: [],
    rootDir: tsDir,
    outDir: jsDir,
    declarationDir: defaultTypesDir,
  };
  const program = ts.createProgram(tsInputFiles, compilerOptions);
  const emitResult = program.emit();
  const preEmit = ts.getPreEmitDiagnostics(program).concat(emitResult.diagnostics);
  assert.equal(preEmit.length, 0, `纯 ts/ 编译失败：${preEmit.map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n')).join('; ')}`);

  // 补充 Assets.d.ts 与 support .d.ts 到 types/default/（验证 1:1 镜像无污染）
  writeText(join(jsDir, 'Assets.js'), 'export function resolveWasmAsset() { return null; }\n');
  writeText(join(defaultTypesDir, 'Assets.d.ts'), 'export declare function resolveWasmAsset(unit: string): { moduleUrl: URL } | null;\n');

  const projection = projectWebDeclarationTree({
    defaultTypesDir,
    webTypesDir,
    unitIdls: idls,
    rootUnit,
  });

  const exportsMap = {
    '.': {
      'ofsl-web': { types: `./types/web/${rootEntry}.d.ts`, default: `./js/${rootEntry}.js` },
      browser: { types: `./types/web/${rootEntry}.d.ts`, default: `./js/${rootEntry}.js` },
      'openfsn-src': `./ts/${rootEntry}.ts`,
      default: { types: `./types/default/${rootEntry}.d.ts`, default: `./js/${rootEntry}.js` },
    },
    './assets': {
      'ofsl-web': { types: './types/web/Assets.d.ts', default: './js/Assets.js' },
      browser: { types: './types/web/Assets.d.ts', default: './js/Assets.js' },
      default: { types: './types/default/Assets.d.ts', default: './js/Assets.js' },
    },
  };
  for (const sub of unitSpecs.subpaths ?? []) {
    exportsMap[sub.exportKey] = {
      'ofsl-web': { types: `./types/web/${sub.base}.d.ts`, default: `./js/${sub.base}.js` },
      browser: { types: `./types/web/${sub.base}.d.ts`, default: `./js/${sub.base}.js` },
      'openfsn-src': `./ts/${sub.base}.ts`,
      default: { types: `./types/default/${sub.base}.d.ts`, default: `./js/${sub.base}.js` },
    };
  }

  writeText(join(pkgRoot, 'package.json'), `${JSON.stringify({
    name: packageName,
    version: '2.11.0',
    type: 'module',
    peerDependencies: { typescript: '>=5.8.3' },
    exports: exportsMap,
  }, null, 2)}\n`);

  return projection;
}

function runConsumerTypeCheck(consumerDir, entryFile, customConditions) {
  const options = {
    target: ts.ScriptTarget.ES2022,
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

test('RFC-0040 Web 编译期报错：锁定 TS 5.9.x，覆盖有参/零参/解构/多单元子路径及 Parameters/ReturnType 保留', (context) => {
  assert.match(ts.version, /^5\.9\./u, `必须锁定受管 TypeScript 5.9.x（实际：${ts.version}）`);

  mkdirSync(tempBase, { recursive: true });
  const workspace = mkdtempSync(join(tempBase, 'web-compile-error-'));
  context.after(() => rmSync(workspace, { recursive: true, force: true }));

  const tcpIdl = readIdl('network_tcp');
  const capIdl = readIdl('network_capability');
  const expectedTcpReason = tcpIdl.services.NetworkTcp.attributes.targetSupport.webReason;

  // 1. 构建单模块包 @openfsn/ofsl-network_tcp（纯 ts/ 无 this 约束）
  const singlePkgRoot = join(workspace, 'node_modules/@openfsn/ofsl-network_tcp');
  const tcpOwnerSource = [
    'import type { TCPSocket } from "./TCPSocket";',
    'export interface IPAddressWire { family: number; value: string; }',
    'export interface IPEndpointWire { address: IPAddressWire; port: number; }',
    'export class TCP {',
    '  static async connect(endpoint: IPEndpointWire): Promise<TCPSocket> {',
    '    void endpoint;',
    '    throw new Error("runtime stub");',
    '  }',
    '}',
    '',
  ].join('\n');
  const tcpSocketSource = [
    'export interface TCPSocketInfo { state: number; }',
    'export class TCPSocket {',
    '  async read(maxBytes: number): Promise<Uint8Array> {',
    '    return new Uint8Array(maxBytes);',
    '  }',
    '  async info(): Promise<TCPSocketInfo> {',
    '    return { state: 1 };',
    '  }',
    '  async dispose(): Promise<void> {}',
    '}',
    '',
  ].join('\n');
  const tcpBarrelSource = [
    'export { TCP, type IPEndpointWire, type IPAddressWire } from "./owners/TCP";',
    'export { TCPSocket, type TCPSocketInfo } from "./owners/TCPSocket";',
    '',
  ].join('\n');

  const singleProj = buildThreeSlotFixturePackage(singlePkgRoot, {
    packageName: '@openfsn/ofsl-network_tcp',
    rootEntry: 'NetworkTcp',
    idls: [tcpIdl],
    rootUnit: 'network_tcp',
    unitSpecs: {
      tsFiles: [
        ['NetworkTcp.ts', tcpBarrelSource],
        ['owners/TCP.ts', tcpOwnerSource],
        ['owners/TCPSocket.ts', tcpSocketSource],
      ],
    },
  });
  assert.equal(singleProj.transformedFiles, 2, '仅 TCP.d.ts 与 TCPSocket.d.ts 注入品牌约束');

  // 无 unsupported 方法的 barrel 与 Assets.d.ts 不得被插入 OfslWebUnsupported 污染
  assert.equal(
    readFileSync(join(singlePkgRoot, 'types/web/NetworkTcp.d.ts'), 'utf8'),
    readFileSync(join(singlePkgRoot, 'types/default/NetworkTcp.d.ts'), 'utf8'),
  );
  assert.equal(
    readFileSync(join(singlePkgRoot, 'types/web/Assets.d.ts'), 'utf8'),
    readFileSync(join(singlePkgRoot, 'types/default/Assets.d.ts'), 'utf8'),
  );

  // 2. 构建组合多单元包 @openfsn/ofsl-network（含根 network_capability 与子路径 ./network_tcp）
  const composedPkgRoot = join(workspace, 'node_modules/@openfsn/ofsl-network');
  const composedProj = buildThreeSlotFixturePackage(composedPkgRoot, {
    packageName: '@openfsn/ofsl-network',
    rootEntry: 'Network',
    idls: [capIdl, tcpIdl],
    rootUnit: 'network_capability',
    unitSpecs: {
      tsFiles: [
        ['Network.ts', 'export { Network } from "./owners/Network";\n'],
        ['owners/Network.ts', 'export class Network { static async info(): Promise<string> { return "ok"; } }\n'],
        ['units/network_tcp/NetworkTcp.ts', tcpBarrelSource],
        ['units/network_tcp/owners/TCP.ts', tcpOwnerSource],
        ['units/network_tcp/owners/TCPSocket.ts', tcpSocketSource],
      ],
      subpaths: [
        { exportKey: './network_tcp', base: 'units/network_tcp/NetworkTcp' },
      ],
    },
  });
  assert.equal(composedProj.transformedFiles, 2, '组合包仅 network_tcp 两个 owner 声明注入约束');
  assert.equal(
    readFileSync(join(composedPkgRoot, 'types/web/owners/Network.d.ts'), 'utf8').includes('OfslWebUnsupported'),
    false,
    'supported/gateway 单元的 .d.ts 必须保持纯净镜像，不注入品牌声明',
  );

  // 3. 编写消费者测试代码：覆盖有参、零参、解构调用、多单元子路径、gateway 放行及工具类型保留
  const consumerFile = join(workspace, 'consumer.ts');
  writeText(consumerFile, [
    'import { TCP, TCPSocket, type IPEndpointWire } from "@openfsn/ofsl-network_tcp";',
    'import { Network } from "@openfsn/ofsl-network";',
    'import { TCP as SubTCP, TCPSocket as SubTCPSocket } from "@openfsn/ofsl-network/network_tcp";',
    '',
    'const endpoint: IPEndpointWire = { address: { family: 1, value: "127.0.0.1" }, port: 8080 };',
    'type ConnectParams = Parameters<typeof TCP.connect>;',
    'type ConnectReturn = ReturnType<typeof TCP.connect>;',
    '',
    'export async function exercise(',
    '  sock: TCPSocket,',
    '  subSock: SubTCPSocket,',
    '  paramsCheck: ConnectParams,',
    '  returnCheck: ConnectReturn,',
    ') {',
    '  const [ep]: [IPEndpointWire] = paramsCheck;',
    '  const sockPromise: Promise<TCPSocket> = returnCheck;',
    '  void sockPromise;',
    '',
    '  // gateway 能力在 Web 下允许编译通过',
    '  await Network.info();',
    '',
    '  // (1) 单模块有参调用',
    '  await TCP.connect(ep ?? endpoint);',
    '  // (2) 单模块零参实例调用',
    '  await sock.info();',
    '  // (3) 单模块解构调用',
    '  const { connect } = TCP;',
    '  await connect(endpoint);',
    '',
    '  // (4) 多单元子路径有参调用',
    '  await SubTCP.connect(endpoint);',
    '  // (5) 多单元子路径零参实例调用',
    '  await subSock.info();',
    '  // (6) 多单元子路径解构调用',
    '  const { connect: subConnect } = SubTCP;',
    '  await subConnect(endpoint);',
    '}',
    '',
  ].join('\n'));

  writeText(join(workspace, 'package.json'), JSON.stringify({ name: 'consumer-app', private: true, type: 'module' }));

  // 4. 在 ofsl-web 与 browser 条件下均须触发 6 处 TS2684 且携带完整 webReason，Parameters/ReturnType 不断裂
  for (const condition of ['ofsl-web', 'browser']) {
    const diagnostics = runConsumerTypeCheck(workspace, consumerFile, [condition]);
    const ts2684 = diagnostics.filter((diag) => diag.code === 2684);
    assert.equal(ts2684.length, 6, `${condition} 下必须精确触发 6 处 TS2684（实际 ${ts2684.length}）：${diagnostics.map((d) => `TS${d.code}:${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`).join('\n')}`);
    assert.equal(diagnostics.length, 6, `${condition} 下不得出现 TS2684 之外的类型错误（含 Parameters/ReturnType 归约失败）`);
    for (const diag of ts2684) {
      const text = ts.flattenDiagnosticMessageText(diag.messageText, '\n');
      assert.ok(text.includes(expectedTcpReason), `${condition} 诊断文本必须包含完整 webReason：${text}`);
      assert.ok(text.includes('不支持 Web 目标：'), `${condition} 诊断文本必须包含明确不支持提示：${text}`);
    }
  }

  // 5. default 条件与 openfsn-src 条件下 0 错误放行
  for (const conditions of [[], ['openfsn-src']]) {
    const label = conditions.length === 0 ? 'default' : conditions[0];
    const diagnostics = runConsumerTypeCheck(workspace, consumerFile, conditions);
    assert.equal(
      diagnostics.length,
      0,
      `${label} 条件下应 0 错误放行（实际 ${diagnostics.length}）：${diagnostics.map((d) => `TS${d.code}:${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`).join('\n')}`,
    );
  }
});

test('方法级 targetSupport 覆盖服务级（platform 仅 AppDirectory.resolve 注入品牌约束）', () => {
  const platformIdl = readIdl('platform');
  const map = buildUnsupportedMethodMap([platformIdl]);
  const appDirSource = [
    'export interface AppDirectoryRequest { kind: string; }',
    'export declare class AppDirectory {',
    '  static resolve(request: AppDirectoryRequest): Promise<string>;',
    '}',
    '',
  ].join('\n');
  const hardwareSource = [
    'export declare class Hardware {',
    '  static info(): Promise<string>;',
    '}',
    '',
  ].join('\n');

  const appDirRes = transformDeclarationForWeb(appDirSource, map, { unitName: 'platform' });
  assert.equal(appDirRes.changed, true);
  assert.equal(appDirRes.injectedMethods.length, 1);
  assert.match(appDirRes.code, /this: OfslWebUnsupported<"platform\.resolve 不支持 Web 目标：/u);
  assert.match(appDirRes.code, /export interface OfslWebUnsupported<Msg extends string>/u);

  const hardwareRes = transformDeclarationForWeb(hardwareSource, map, { unitName: 'platform' });
  assert.equal(hardwareRes.changed, false);
  assert.equal(hardwareRes.code, hardwareSource);
});

test('package-api-catalog 在四条件 exports 与 types/{default,web}/ 声明下透传 targetSupport', (context) => {
  mkdirSync(tempBase, { recursive: true });
  const workspace = mkdtempSync(join(tempBase, 'catalog-target-support-'));
  context.after(() => rmSync(workspace, { recursive: true, force: true }));

  const registry = JSON.parse(readFileSync(join(repoRoot, 'ofsl/registry/modules.json'), 'utf8'));
  const tcpMeta = registry.modules.network_tcp;
  const tcpIdl = readIdl('network_tcp');
  const failures = [];
  const emitContext = buildEmitContext({
    idl: tcpIdl,
    requestedModuleName: 'network_tcp',
    sdkSurface: tcpMeta.sdkSurface,
    sdkTargetIds: tcpMeta.sdkTargets,
    coreBinding: tcpMeta.coreBinding,
  }, failures);
  assert.deepEqual(failures, []);

  // 按 network_tcp 真实 owner 与方法构造最小纯净三槽结构
  const pkgRoot = join(workspace, 'pkg');
  const surface = tcpMeta.sdkSurface;
  const barrelExportsTs = [];
  const barrelExportsJs = [];
  const barrelExportsDts = [];
  for (const owner of emitContext.publicOwnerModels) {
    const cls = owner.className;
    const relMod = `./owners/${cls}`;
    barrelExportsTs.push(`export { ${cls} } from "${relMod}";`);
    barrelExportsJs.push(`export { ${cls} } from "${relMod}.js";`);
    barrelExportsDts.push(`export { ${cls} } from "${relMod}.js";`);
    const methods = (owner.functions ?? []).map((fn) => fn.method);
    const tsMembers = methods.map((m) => `  static ${m}(..._args: unknown[]): Promise<unknown> { throw new Error("stub"); }`);
    const jsMembers = methods.map((m) => `  static ${m}(..._args) { throw new Error("stub"); }`);
    const dtsMembers = methods.map((m) => `  static ${m}(...args: unknown[]): Promise<unknown>;`);
    writeText(join(pkgRoot, `ts/owners/${cls}.ts`), [`export class ${cls} {`, ...tsMembers, '}', ''].join('\n'));
    writeText(join(pkgRoot, `js/owners/${cls}.js`), [`export class ${cls} {`, ...jsMembers, '}', ''].join('\n'));
    writeText(join(pkgRoot, `types/default/owners/${cls}.d.ts`), [`export declare class ${cls} {`, ...dtsMembers, '}', ''].join('\n'));
  }
  writeText(join(pkgRoot, `ts/${surface}.ts`), `${barrelExportsTs.join('\n')}\n`);
  writeText(join(pkgRoot, `js/${surface}.js`), `${barrelExportsJs.join('\n')}\n`);
  writeText(join(pkgRoot, `types/default/${surface}.d.ts`), `${barrelExportsDts.join('\n')}\n`);

  projectWebDeclarationTree({
    defaultTypesDir: join(pkgRoot, 'types/default'),
    webTypesDir: join(pkgRoot, 'types/web'),
    unitIdls: [tcpIdl],
    rootUnit: 'network_tcp',
  });

  const pkgIdentity = { name: '@openfsn/ofsl-network-tcp-fixture', version: '2.11.0' };
  const exportsMap = {
    '.': {
      'ofsl-web': { types: `./types/web/${surface}.d.ts`, default: `./js/${surface}.js` },
      browser: { types: `./types/web/${surface}.d.ts`, default: `./js/${surface}.js` },
      'openfsn-src': `./ts/${surface}.ts`,
      default: { types: `./types/default/${surface}.d.ts`, default: `./js/${surface}.js` },
    },
    './api': './docs/api/base.api.json',
  };
  writeText(join(pkgRoot, 'package.json'), `${JSON.stringify({
    ...pkgIdentity,
    type: 'module',
    exports: exportsMap,
    files: ['docs/api', 'ts', 'js', 'types'],
  }, null, 2)}\n`);

  const condPaths = extractScriptConditionPaths(exportsMap['.']);
  assert.deepEqual(condPaths.webTypes, [`./types/web/${surface}.d.ts`]);
  assert.deepEqual(condPaths.defaultTypes, [`./types/default/${surface}.d.ts`]);
  assert.deepEqual(condPaths.srcEntries, [`./ts/${surface}.ts`]);
  assert.deepEqual(condPaths.jsEntries, [`./js/${surface}.js`]);

  const result = writePackageApiCatalog({
    packageRoot: pkgRoot,
    surfaceKind: 'package',
    packageIdentity: pkgIdentity,
    moduleName: 'network_tcp',
    sdkSurface: surface,
    emitContext,
    bindings: [
      { id: 'ts:default', language: 'typescript', format: 'declarations', entry: `types/default/${surface}.d.ts`, declaration: `types/default/${surface}.d.ts` },
      { id: 'ts:web', language: 'typescript', format: 'declarations', entry: `types/web/${surface}.d.ts`, declaration: `types/web/${surface}.d.ts` },
      { id: 'ts:src', language: 'typescript', format: 'source', entry: `ts/${surface}.ts`, declaration: `types/default/${surface}.d.ts` },
      { id: 'js', language: 'javascript', format: 'esm', entry: `js/${surface}.js`, declaration: `types/default/${surface}.d.ts`, declarations: [`types/default/${surface}.d.ts`, `types/web/${surface}.d.ts`] },
    ],
  });

  const connectSym = result.symbols.find((sym) => sym.kind === 'method' && sym.name === 'connect');
  assert.ok(connectSym);
  assert.deepEqual(connectSym.targetSupport, {
    android: 'supported',
    ios: 'supported',
    linux: 'supported',
    macos: 'supported',
    web: 'unsupported',
    webReason: tcpIdl.services.NetworkTcp.attributes.targetSupport.webReason,
    windows: 'supported',
  });
  const tcpClassSym = result.symbols.find((sym) => sym.kind === 'class' && sym.name === 'TCP');
  assert.ok(tcpClassSym);
  assert.equal(tcpClassSym.targetSupport?.web, 'unsupported');
});

test('filesystem v2.13 新增 web=unsupported 方法真实负向 tsc 编译报错（TS2684 + webReason）与放行核验', (context) => {
  assert.match(ts.version, /^5\.9\./u, `必须锁定受管 TypeScript 5.9.x（实际：${ts.version}）`);

  mkdirSync(tempBase, { recursive: true });
  const workspace = mkdtempSync(join(tempBase, 'web-compile-error-fs-'));
  context.after(() => rmSync(workspace, { recursive: true, force: true }));

  const fsIoIdl = readIdl('filesystem_io');
  const fsMetaIdl = readIdl('filesystem_meta');
  const fsWatchIdl = readIdl('filesystem_watch');
  const fsIoFuncs = fsIoIdl.services.FilesystemIo.functions;
  const fsMetaFuncs = fsMetaIdl.services.FilesystemMeta.functions;
  const fsWatchFuncs = fsWatchIdl.services.FilesystemWatch.functions;
  const expectedReasons = [
    fsIoFuncs.symlink.attributes.targetSupport.webReason,
    fsMetaFuncs.readlink.attributes.targetSupport.webReason,
    fsMetaFuncs.realpath.attributes.targetSupport.webReason,
    fsMetaFuncs.chmod.attributes.targetSupport.webReason,
    fsMetaFuncs.utimes.attributes.targetSupport.webReason,
    fsWatchFuncs.watchOpen.attributes.targetSupport.webReason,
  ];

  // 基于拆分后的 filesystem_{io,meta,watch} 真实 IDL 构建三槽组合包，覆盖全部 v2.13 新增 unsupported 方法与 Web 放行方法。
  const pkgRoot = join(workspace, 'node_modules/@openfsn/ofsl-filesystem');
  const projection = buildThreeSlotFixturePackage(pkgRoot, {
    packageName: '@openfsn/ofsl-filesystem',
    rootEntry: 'Filesystem',
    idls: [fsIoIdl, fsMetaIdl, fsWatchIdl],
    rootUnit: 'filesystem_io',
    unitSpecs: {
      tsFiles: [
        ['Filesystem.ts', [
          'export { Directory } from "./owners/Directory";',
          'export { Link, type SymlinkRequest } from "./owners/Link";',
          'export { Link as MetaLink, Metadata, Path, type ChmodRequest, type SyncPathRequest, type UtimesRequest } from "./units/filesystem_meta/FilesystemMeta";',
          'export { Watch, type WatchHandleRef, type WatchOpenRequest } from "./units/filesystem_watch/FilesystemWatch";',
          '',
        ].join('\n')],
        ['owners/Directory.ts', [
          'export class Directory {',
          '  static async list(path: string): Promise<string[]> { void path; return []; }',
          '}',
          '',
        ].join('\n')],
        ['owners/Link.ts', [
          'export interface SymlinkRequest { targetPath: string; linkPath: string; }',
          'export class Link {',
          '  static async symlink(owner: Uint8Array, request: SymlinkRequest): Promise<void> { void owner; void request; }',
          '}',
          '',
        ].join('\n')],
        ['units/filesystem_meta/FilesystemMeta.ts', [
          'export { Link } from "./owners/Link";',
          'export { Metadata, type ChmodRequest, type UtimesRequest } from "./owners/Metadata";',
          'export { Path, type SyncPathRequest } from "./owners/Path";',
          '',
        ].join('\n')],
        ['units/filesystem_meta/owners/Link.ts', [
          'export class Link {',
          '  static async readlink(owner: Uint8Array, request: { path: string }): Promise<string> { void owner; void request; return ""; }',
          '}',
          '',
        ].join('\n')],
        ['units/filesystem_meta/owners/Path.ts', [
          'export interface SyncPathRequest { path: string; }',
          'export class Path {',
          '  static async remove(path: string): Promise<void> { void path; }',
          '  static async realpath(owner: Uint8Array, request: SyncPathRequest): Promise<string> { void owner; void request; return ""; }',
          '}',
          '',
        ].join('\n')],
        ['units/filesystem_meta/owners/Metadata.ts', [
          'export interface ChmodRequest { path: string; mode: number; }',
          'export interface UtimesRequest { path: string; atimeMs: number; mtimeMs: number; }',
          'export class Metadata {',
          '  static async exists(path: string): Promise<boolean> { void path; return true; }',
          '  static async chmod(owner: Uint8Array, request: ChmodRequest): Promise<void> { void owner; void request; }',
          '  static async utimes(owner: Uint8Array, request: UtimesRequest): Promise<void> { void owner; void request; }',
          '}',
          '',
        ].join('\n')],
        ['units/filesystem_watch/FilesystemWatch.ts', [
          'export { Watch, type WatchHandleRef, type WatchOpenRequest } from "./owners/Watch";',
          '',
        ].join('\n')],
        ['units/filesystem_watch/owners/Watch.ts', [
          'export interface WatchOpenRequest { path: string; recursive: boolean; }',
          'export interface WatchHandleRef { handleId: number; }',
          'export class Watch {',
          '  static async open(owner: Uint8Array, request: WatchOpenRequest): Promise<WatchHandleRef> { void owner; void request; return { handleId: 1 }; }',
          '  static async poll(owner: Uint8Array, handle: WatchHandleRef): Promise<string[]> { void owner; void handle; return []; }',
          '  static async next(owner: Uint8Array, handle: WatchHandleRef, timeoutMs: number): Promise<string[]> { void owner; void handle; void timeoutMs; return []; }',
          '  static async close(handle: WatchHandleRef): Promise<void> { void handle; }',
          '}',
          '',
        ].join('\n')],
      ],
    },
  });

  assert.equal(projection.transformedFiles, 5, '仅 5 个含 unsupported 方法的 owner .d.ts 注入 Web 品牌约束');
  assert.equal(
    readFileSync(join(pkgRoot, 'types/web/owners/Directory.d.ts'), 'utf8').includes('OfslWebUnsupported'),
    false,
    '纯 Web 支持 owner Directory.d.ts 不得被注入品牌约束',
  );
  assert.equal(
    readFileSync(join(pkgRoot, 'types/web/Filesystem.d.ts'), 'utf8'),
    readFileSync(join(pkgRoot, 'types/default/Filesystem.d.ts'), 'utf8'),
  );

  const consumerFile = join(workspace, 'consumer.ts');
  writeText(consumerFile, [
    'import { Directory, Link, MetaLink, Metadata, Path, Watch } from "@openfsn/ofsl-filesystem";',
    '',
    'type SymlinkParams = Parameters<typeof Link.symlink>;',
    'type WatchOpenReturn = ReturnType<typeof Watch.open>;',
    '',
    'export async function exercise(paramsCheck: SymlinkParams, returnCheck: WatchOpenReturn) {',
    '  const owner = new Uint8Array([1]);',
    '  void paramsCheck;',
    '  void returnCheck;',
    '  // Web 沙箱受支持方法必须 0 错误放行',
    '  await Directory.list("/sandbox");',
    '  await Path.remove("/sandbox/a");',
    '  await Metadata.exists("/sandbox/a");',
    '',
    '  // 9 处 v2.13 新增 unsupported 方法在 Web 目标必须全部触发 TS2684',
    '  await Link.symlink(owner, { targetPath: "/a", linkPath: "/b" });',
    '  await MetaLink.readlink(owner, { path: "/b" });',
    '  await Path.realpath(owner, { path: "/b" });',
    '  await Metadata.chmod(owner, { path: "/a", mode: 0o644 });',
    '  await Metadata.utimes(owner, { path: "/a", atimeMs: 1, mtimeMs: 2 });',
    '  const watchHandle = await Watch.open(owner, { path: "/sandbox", recursive: false });',
    '  await Watch.poll(owner, watchHandle);',
    '  await Watch.next(owner, watchHandle, 100);',
    '  await Watch.close(watchHandle);',
    '}',
    '',
  ].join('\n'));
  writeText(join(workspace, 'package.json'), JSON.stringify({ name: 'fs-consumer', private: true, type: 'module' }));

  for (const condition of ['ofsl-web', 'browser']) {
    const diagnostics = runConsumerTypeCheck(workspace, consumerFile, [condition]);
    const ts2684 = diagnostics.filter((diag) => diag.code === 2684);
    const joined = ts2684.map((diag) => ts.flattenDiagnosticMessageText(diag.messageText, '\n')).join('\n');
    assert.equal(ts2684.length, 9, `${condition} 下必须精确触发 9 处 TS2684（实际 ${ts2684.length}）：${joined}`);
    assert.equal(diagnostics.length, 9, `${condition} 下不得产生 TS2684 之外的诊断错误`);
    for (const diag of ts2684) {
      const text = ts.flattenDiagnosticMessageText(diag.messageText, '\n');
      assert.ok(text.includes('不支持 Web 目标：'), `${condition} 诊断文本必须包含明确不支持提示：${text}`);
    }
    for (const reason of expectedReasons) {
      assert.ok(joined.includes(reason), `${condition} 诊断文本必须包含 filesystem webReason：${reason}`);
    }
  }

  for (const conditions of [[], ['openfsn-src']]) {
    const label = conditions.length === 0 ? 'default' : conditions[0];
    const diagnostics = runConsumerTypeCheck(workspace, consumerFile, conditions);
    assert.equal(
      diagnostics.length,
      0,
      `${label} 条件下应 0 错误放行（实际 ${diagnostics.length}）：${diagnostics.map((d) => `TS${d.code}:${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`).join('\n')}`,
    );
  }
});

test('network v2.13 新增 web=unsupported 方法真实负向 tsc 编译报错（http/server/dns/tcp）', (context) => {
  assert.match(ts.version, /^5\.9\./u, `必须锁定受管 TypeScript 5.9.x（实际：${ts.version}）`);

  mkdirSync(tempBase, { recursive: true });
  const workspace = mkdtempSync(join(tempBase, 'web-compile-error-net-'));
  context.after(() => rmSync(workspace, { recursive: true, force: true }));

  const capIdl = readIdl('network_capability');
  const httpIdl = readIdl('network_http');
  const serverIdl = readIdl('network_server');
  const dnsIdl = readIdl('network_dns');
  const tcpIdl = readIdl('network_tcp');

  const httpFuncs = httpIdl.services.NetworkHttp.functions;
  const serverFuncs = serverIdl.services.NetworkServer.functions;
  const dnsFuncs = dnsIdl.services.NetworkDns.functions;
  const tcpFuncs = tcpIdl.services.NetworkTcp.functions;
  const expectedReasons = [
    httpFuncs.executeWithProxy.attributes.targetSupport.webReason,
    httpFuncs.cookieJarCreate.attributes.targetSupport.webReason,
    httpFuncs.cookieJarSet.attributes.targetSupport.webReason,
    httpFuncs.cookieJarList.attributes.targetSupport.webReason,
    httpFuncs.cookieJarClear.attributes.targetSupport.webReason,
    httpFuncs.cookieJarExecute.attributes.targetSupport.webReason,
    httpFuncs.cookieJarDispose.attributes.targetSupport.webReason,
    serverFuncs.serveStaticProfile.attributes.targetSupport.webReason,
    dnsFuncs.resolve.attributes.targetSupport.webReason,
    dnsFuncs.resolveRecords.attributes.targetSupport.webReason,
    tcpFuncs.connectLocalProfile.attributes.targetSupport.webReason,
    tcpFuncs.configure.attributes.targetSupport.webReason,
  ];

  // 基于真实 network_* IDL 构建多单元组合三槽包，覆盖 v2.13 新增全部 unsupported 表面与放行表面。
  const pkgRoot = join(workspace, 'node_modules/@openfsn/ofsl-network');
  const projection = buildThreeSlotFixturePackage(pkgRoot, {
    packageName: '@openfsn/ofsl-network',
    rootEntry: 'Network',
    idls: [capIdl, httpIdl, serverIdl, dnsIdl, tcpIdl],
    rootUnit: 'network_capability',
    unitSpecs: {
      tsFiles: [
        ['Network.ts', 'export { Network } from "./owners/Network";\n'],
        ['owners/Network.ts', 'export class Network { static async info(): Promise<string> { return "ok"; } }\n'],
        ['units/network_http/HTTP.ts', [
          'export { HTTP } from "./owners/HTTP";',
          'export { HTTPCookieJar, type HTTPCookieJarRef } from "./owners/HTTPCookieJar";',
          '',
        ].join('\n')],
        ['units/network_http/owners/HTTP.ts', [
          'export class HTTP {',
          '  static async execute(url: string): Promise<string> { void url; return "ok"; }',
          '  static async executeWithProxy(url: string, proxyUrl: string): Promise<string> { void url; void proxyUrl; return "ok"; }',
          '}',
          '',
        ].join('\n')],
        ['units/network_http/owners/HTTPCookieJar.ts', [
          'export interface HTTPCookieJarRef { jarId: number; }',
          'export class HTTPCookieJar {',
          '  static async create(): Promise<HTTPCookieJarRef> { return { jarId: 1 }; }',
          '  static async setCookie(jar: HTTPCookieJarRef, url: string, cookie: string): Promise<void> { void jar; void url; void cookie; }',
          '  static async getCookies(jar: HTTPCookieJarRef, url: string): Promise<string[]> { void jar; void url; return []; }',
          '  static async clear(jar: HTTPCookieJarRef): Promise<void> { void jar; }',
          '  static async execute(jar: HTTPCookieJarRef, url: string): Promise<string> { void jar; void url; return "ok"; }',
          '  static async dispose(jar: HTTPCookieJarRef): Promise<void> { void jar; }',
          '}',
          '',
        ].join('\n')],
        ['units/network_server/Server.ts', 'export { NetworkListener } from "./owners/NetworkListener";\n'],
        ['units/network_server/owners/NetworkListener.ts', [
          'export class NetworkListener {',
          '  static async info(listenerId: number): Promise<string> { void listenerId; return "listening"; }',
          '  static async serveStaticProfile(listenerId: number, profile: string): Promise<void> { void listenerId; void profile; }',
          '}',
          '',
        ].join('\n')],
        ['units/network_dns/DNS.ts', 'export { DNS } from "./owners/DNS";\n'],
        ['units/network_dns/owners/DNS.ts', [
          'export class DNS {',
          '  static async resolve(hostname: string): Promise<string[]> { void hostname; return []; }',
          '  static async resolveRecords(hostname: string, recordType: string): Promise<string[]> { void hostname; void recordType; return []; }',
          '}',
          '',
        ].join('\n')],
        ['units/network_tcp/TCP.ts', [
          'export { TCP } from "./owners/TCP";',
          'export { TCPSocket } from "./owners/TCPSocket";',
          '',
        ].join('\n')],
        ['units/network_tcp/owners/TCP.ts', [
          'export class TCP {',
          '  static async connectLocalProfile(profile: string): Promise<number> { void profile; return 1; }',
          '}',
          '',
        ].join('\n')],
        ['units/network_tcp/owners/TCPSocket.ts', [
          'export class TCPSocket {',
          '  static async configure(socketId: number, keepAlive: boolean): Promise<void> { void socketId; void keepAlive; }',
          '}',
          '',
        ].join('\n')],
      ],
      subpaths: [
        { exportKey: './network_http', base: 'units/network_http/HTTP' },
        { exportKey: './network_server', base: 'units/network_server/Server' },
        { exportKey: './network_dns', base: 'units/network_dns/DNS' },
        { exportKey: './network_tcp', base: 'units/network_tcp/TCP' },
      ],
    },
  });

  assert.equal(projection.transformedFiles, 6, '仅 6 个含 unsupported 方法的 network owner .d.ts 注入 Web 品牌约束');
  assert.equal(
    readFileSync(join(pkgRoot, 'types/web/owners/Network.d.ts'), 'utf8').includes('OfslWebUnsupported'),
    false,
    '根单元 Network.d.ts 保持纯净镜像',
  );

  const consumerFile = join(workspace, 'consumer.ts');
  writeText(consumerFile, [
    'import { Network } from "@openfsn/ofsl-network";',
    'import { HTTP, HTTPCookieJar } from "@openfsn/ofsl-network/network_http";',
    'import { NetworkListener } from "@openfsn/ofsl-network/network_server";',
    'import { DNS } from "@openfsn/ofsl-network/network_dns";',
    'import { TCP, TCPSocket } from "@openfsn/ofsl-network/network_tcp";',
    '',
    'export async function exercise() {',
    '  // Web 放行能力必须 0 错误通过',
    '  await Network.info();',
    '  await HTTP.execute("https://example.test/");',
    '  await NetworkListener.info(1);',
    '',
    '  // 12 处 network v2.13 unsupported 方法在 Web 目标必须全部触发 TS2684',
    '  await HTTP.executeWithProxy("https://example.test/", "http://127.0.0.1:8080");',
    '  const jar = await HTTPCookieJar.create();',
    '  await HTTPCookieJar.setCookie(jar, "https://example.test/", "sid=1");',
    '  await HTTPCookieJar.getCookies(jar, "https://example.test/");',
    '  await HTTPCookieJar.clear(jar);',
    '  await HTTPCookieJar.execute(jar, "https://example.test/");',
    '  await HTTPCookieJar.dispose(jar);',
    '  await NetworkListener.serveStaticProfile(1, "public-assets");',
    '  await DNS.resolve("example.test");',
    '  await DNS.resolveRecords("example.test", "TXT");',
    '  const sock = await TCP.connectLocalProfile("ipc-local");',
    '  await TCPSocket.configure(sock, true);',
    '}',
    '',
  ].join('\n'));
  writeText(join(workspace, 'package.json'), JSON.stringify({ name: 'net-consumer', private: true, type: 'module' }));

  for (const condition of ['ofsl-web', 'browser']) {
    const diagnostics = runConsumerTypeCheck(workspace, consumerFile, [condition]);
    const ts2684 = diagnostics.filter((diag) => diag.code === 2684);
    const joined = ts2684.map((diag) => ts.flattenDiagnosticMessageText(diag.messageText, '\n')).join('\n');
    assert.equal(ts2684.length, 12, `${condition} 下必须精确触发 12 处 TS2684（实际 ${ts2684.length}）：${joined}`);
    assert.equal(diagnostics.length, 12, `${condition} 下不得产生 TS2684 之外的诊断错误`);
    for (const diag of ts2684) {
      const text = ts.flattenDiagnosticMessageText(diag.messageText, '\n');
      assert.ok(text.includes('不支持 Web 目标：'), `${condition} 诊断文本必须包含明确不支持提示：${text}`);
    }
    for (const reason of expectedReasons) {
      assert.ok(joined.includes(reason), `${condition} 诊断文本必须包含 network webReason：${reason}`);
    }
  }

  for (const conditions of [[], ['openfsn-src']]) {
    const label = conditions.length === 0 ? 'default' : conditions[0];
    const diagnostics = runConsumerTypeCheck(workspace, consumerFile, conditions);
    assert.equal(
      diagnostics.length,
      0,
      `${label} 条件下应 0 错误放行（实际 ${diagnostics.length}）：${diagnostics.map((d) => `TS${d.code}:${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`).join('\n')}`,
    );
  }
});
