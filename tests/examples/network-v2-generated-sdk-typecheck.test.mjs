import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const typecheckRoot = resolve(root, 'temp/network-v2/generated-sdk-typecheck');
const tsc = resolve(root, 'node_modules/typescript/bin/tsc');
const registry = readJson('ofsl/registry/modules.json');

const lanes = [
  ['dns', '@openfsn/ofsl-network/DNS', 'dist/ts/network_dns/DNS.ts'],
  ['tcp', '@openfsn/ofsl-network/TCP', 'dist/ts/network_tcp/TCP.ts'],
  ['udp', '@openfsn/ofsl-network/UDP', 'dist/ts/network_udp/UDP.ts'],
  ['http', '@openfsn/ofsl-network-http', 'dist/ts/network_http/HTTP.ts'],
  ['websocket', '@openfsn/ofsl-network-websocket', 'dist/ts/network_websocket/WebSocket.ts'],
  ['server', '@openfsn/ofsl-network-server', 'dist/ts/network_server/Server.ts'],
];

const generatedNetworkSurfaces = [
  ['network_dns', 'DNS'],
  ['network_tcp', 'TCP'],
  ['network_udp', 'UDP'],
  ['network_http', 'HTTP'],
  ['network_websocket', 'WebSocket'],
  ['network_server', 'Server'],
];

function relativePath(target) {
  return relative(root, resolve(root, target)).replaceAll('\\', '/');
}

test('Network live Generator 的 TS/C++ 根公共面隐藏 sdk_only Wire 并投影 logical 类型', () => {
  for (const [moduleName, sdkSurface] of generatedNetworkSurfaces) {
    const module = registry.modules[moduleName];
    const failures = [];
    const context = buildEmitContext({
      idl: readJson(`ofsl/idl/${moduleName}/${moduleName}.json`),
      requestedModuleName: moduleName,
      sdkSurface,
      sdkTargetIds: module.sdkTargets,
      deliveryProfile: 'module',
      coreBinding: module.coreBinding,
    }, failures);
    const tsBarrel = renderTemplate('generator/templates/ts_sdk/sdk.ejs', context, failures);
    const tsOwners = context.tsSdkOwnerParts.map((part) => renderTemplate(
      'generator/templates/ts_sdk/sdk-owner.ejs',
      { ...context, tsSdkOwnerPart: part },
      failures,
    ));
    const cppHeader = renderTemplate('generator/templates/cpp_sdk/sdk.hpp.ejs', context, failures);
    assert.deepEqual(failures, [], `${moduleName}: live SDK projection failed`);

    const internalTypeNames = new Set(Object.entries(context.idl.types ?? {})
      .filter(([, type]) => type?.exposure === 'internal')
      .map(([name]) => name));
    assert.equal(
      context.publicOwnerModels.filter((owner) => internalTypeNames.has(owner.className)).length,
      0,
      `${moduleName}: internal types must not receive public owner parts`,
    );
    assert.doesNotMatch(tsBarrel, /export \{[^\n]*\b[A-Za-z][A-Za-z0-9]*Wire\b/u,
      `${moduleName}: TS root barrel must not export a Wire type`);
    assert.doesNotMatch(tsOwners.join('\n'), /export (?:class|interface|type|enum)\s+[A-Za-z][A-Za-z0-9]*Wire\b/u,
      `${moduleName}: TS public owner must not declare a Wire type`);
    assert.doesNotMatch(cppHeader, /\b(?:class|struct|enum class|using)\s+[A-Za-z][A-Za-z0-9]*Wire\b/u,
      `${moduleName}: C++ SDK root must not declare a Wire type`);

    const publicSignatures = context.publicOwnerModels.flatMap((owner) => owner.functions.map((fn) => ({
      owner: owner.owner,
      method: fn.method,
      signature: fn.sdkSignatureModel,
    })));
    for (const { owner, method, signature } of publicSignatures) {
      assert.doesNotMatch(
        [signature.cppParamList, signature.cppReturnType, signature.tsParamList, signature.tsReturnType].join(' '),
        /\b[A-Za-z][A-Za-z0-9]*Wire\b/u,
        `${moduleName}.${owner}.${method}: public method must use logical types`,
      );
    }
    for (const owner of context.publicOwnerModels) {
      for (const field of owner.fields ?? []) {
        assert.doesNotMatch(
          [field.publicTypes?.ts, field.publicTypes?.cpp_sdk, field.cppType].join(' '),
          /\b[A-Za-z][A-Za-z0-9]*Wire\b/u,
          `${moduleName}.${owner.owner}.${field.name}: public DTO field must use logical types`,
        );
      }
    }
  }
});

test('network_http owner declaration 只能经 Generator TypeScript source 与受管 declaration pipeline 产生', () => {
  const moduleName = 'network_http';
  const module = registry.modules[moduleName];
  const failures = [];
  const context = buildEmitContext({
    idl: readJson(`ofsl/idl/${moduleName}/${moduleName}.json`),
    requestedModuleName: moduleName,
    sdkSurface: module.sdkSurface,
    sdkTargetIds: module.sdkTargets,
    deliveryProfile: 'module',
    coreBinding: module.coreBinding,
  }, failures);
  const barrel = renderTemplate('generator/templates/ts_sdk/sdk.ejs', context, failures);
  const owners = context.tsSdkOwnerParts.map((part) => renderTemplate(
    'generator/templates/ts_sdk/sdk-owner.ejs',
    { ...context, tsSdkOwnerPart: part },
    failures,
  ));
  const tsconfig = renderTemplate('generator/templates/ts_sdk/tsconfig.json.ejs', context, failures);

  assert.deepEqual(failures, []);
  assert.ok(owners.length > 0, 'network_http 必须有 Generator owner TypeScript source');
  assert.match(barrel, /from ['"]\.\/owners\/\d{3}-[A-Za-z0-9_]+\.js['"]/u,
    'network_http barrel 必须引用由 owner TypeScript source 派生的 NodeNext runtime 文件');
  assert.match(tsconfig, /"declaration"\s*:\s*true/u,
    '受管 TypeScript 配置必须产出 .d.ts，禁止手工维护 dist declaration');
  assert.match(tsconfig, /"\*\*\/\*\.ts"/u,
    '受管 TypeScript 配置必须包含 owner source，保证 owner .d.ts 同源派生');
});

test('Network 示例必须由 live Generator TS source 通过 TypeScript API 检查', () => {
  assert.ok(readFileSync(tsc, 'utf8').length > 0, `缺少 TypeScript compiler：${tsc}`);
  const runRoot = resolve(typecheckRoot, `${Date.now()}-${process.pid}`);
  mkdirSync(runRoot, { recursive: true });
  for (const [lane, packageImport, generatedEntry] of lanes) {
    const packageRoot = lane === 'dns' || lane === 'tcp' || lane === 'udp'
      ? `examples/network-v2/packages/@openfsn/ofsl-network/${lane}`
      : `examples/network-v2/packages/@openfsn/ofsl-network-${lane}`;
    const tsconfigPath = resolve(runRoot, `${lane}.tsconfig.json`);
    const tsconfig = {
      compilerOptions: {
        target: 'ES2022',
        module: 'NodeNext',
        moduleResolution: 'NodeNext',
        strict: true,
        skipLibCheck: true,
        noEmit: true,
        baseUrl: root,
        paths: {
          '@openfsn/ofsl-runtime': [relativePath('packages/ofsl-runtime/dist/index.d.ts')],
          '@openfsn/ofsl-network': [relativePath('dist/ts/network_capability/Network.ts')],
          [packageImport]: [relativePath(generatedEntry)],
        },
      },
      files: [resolve(root, packageRoot, 'case.ts')],
    };
    writeFileSync(tsconfigPath, `${JSON.stringify(tsconfig, null, 2)}\n`, 'utf8');
    const result = spawnSync(process.execPath, [tsc, '-p', tsconfigPath], {
      cwd: root,
      encoding: 'utf8',
      windowsHide: true,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 16 * 1024 * 1024,
    });
    assert.equal(result.status, 0, `${lane} generated SDK typecheck 失败：\n${result.stdout}\n${result.stderr}`);
  }
});

test('C++ 示例调用必须绑定当前 Generator SDK header 的 namespace 与 auth-first 入口', () => {
  const nativeLanes = [
    ['dns', 'network_dns', 'DNS.hpp', 'DNS::resolve', 'network_dns::OfslContext'],
    ['tcp', 'network_tcp', 'TCP.hpp', 'TCP::connect', 'network_tcp::OfslContext'],
    ['udp', 'network_udp', 'UDP.hpp', 'UDP::bind', 'network_udp::OfslContext'],
    ['http', 'network_http', 'HTTP.hpp', 'HTTP::execute', 'network_http::OfslContext'],
    ['websocket', 'network_websocket', 'WebSocket.hpp', 'WebSocket::connect', 'network_websocket::OfslContext'],
    ['server', 'network_server', 'Server.hpp', 'Server::listen', 'network_server::OfslContext'],
  ];
  for (const [lane, unit, headerName, entryPoint, contextType] of nativeLanes) {
    const packageRoot = lane === 'dns' || lane === 'tcp' || lane === 'udp'
      ? `examples/network-v2/packages/@openfsn/ofsl-network/${lane}`
      : `examples/network-v2/packages/@openfsn/ofsl-network-${lane}`;
    const source = readFileSync(resolve(root, packageRoot, 'cpp/main.cpp'), 'utf8');
    const header = readFileSync(resolve(root, `dist/cpp_sdk/${unit}/${headerName}`), 'utf8');
    assert.match(header, new RegExp(`namespace openfsn::${unit}\\b`, 'u'), `${lane} namespace 漂移`);
    const methodName = entryPoint.slice(entryPoint.indexOf('::') + 2);
    assert.match(header, new RegExp(`${methodName}\\([\\s\\S]*?\\bauth\\b`, 'u'), `${lane} header 缺少 auth-first 入口`);
    assert.match(source, new RegExp(`openfsn::${contextType}\\(`, 'u'), `${lane} 示例未构造生成 SDK context`);
    assert.match(source, new RegExp(`openfsn::${unit}::${entryPoint}`, 'u'), `${lane} 示例未调用生成 SDK 入口`);
  }
});

function readJson(path) {
  return JSON.parse(readFileSync(resolve(root, path), 'utf8'));
}
