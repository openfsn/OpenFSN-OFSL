import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

import { renderCppSdkHeaderPlans } from '../../scripts/generator/lib/cpp-sdk-sharding.mjs';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { buildV2CppOwnerJsonSupport } from '../../scripts/generator/lib/emit-context-sdk-v2-canonical-support.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';

const repoRoot = resolve(import.meta.dirname, '..', '..');
const registry = readJson('ofsl/registry/modules.json');
const consumerUnits = [
  'network_dns',
  'network_tcp',
  'network_udp',
  'network_http',
  'network_websocket',
  'network_server',
];

test('Network family sdk_only Wire 只保留物理 ABI，不进入 TS/C++ 公共投影', () => {
  for (const moduleName of consumerUnits) {
    const module = registry.modules[moduleName];
    const failures = [];
    const context = buildEmitContext({
      idl: readJson(module.idl),
      requestedModuleName: moduleName,
      sdkSurface: module.sdkSurface,
      sdkTargetIds: module.sdkTargets,
      deliveryProfile: 'module',
      coreBinding: module.coreBinding,
    }, failures);
    assert.deepEqual(failures, [], `${moduleName}: emit context failures`);

    const cppHeader = renderCppHeader(context, failures);
    const tsBarrel = renderTemplate('generator/templates/ts_sdk/sdk.ejs', context, failures);
    const tsOwners = context.tsSdkOwnerParts.map((part) => renderTemplate(
      'generator/templates/ts_sdk/sdk-owner.ejs',
      { ...context, tsSdkOwnerPart: part },
      failures,
    )).join('\n');
    assert.deepEqual(failures, [], `${moduleName}: template render failures`);

    const includeGuard = `OPENFSN_OFSL_${moduleName.toUpperCase()}_SDK_HPP`;
    assert.match(cppHeader, new RegExp(`#ifndef ${includeGuard}[\\s\\S]*#define ${includeGuard}[\\s\\S]*#endif // ${includeGuard}`, 'u'),
      `${moduleName}: C++ 公开头必须使用跨安装根稳定的 unit include guard`);
    assert.ok(context.publicOwnerModels.every((owner) => !owner.className.endsWith('Wire')),
      `${moduleName}: internal Wire owner must not be planned`);
    assert.doesNotMatch(`${cppHeader}\n${tsBarrel}`, /\b[A-Z][A-Za-z0-9]*Wire\b/u,
      `${moduleName}: C++ header and TS barrel must not expose physical Wire types`);
    const tsPublicDeclarations = tsOwners.split('\n')
      .filter((line) => /^(export (class|interface|type|enum)|\s*(readonly |static )?async |\s*readonly )/u.test(line))
      .join('\n');
    assert.doesNotMatch(tsPublicDeclarations, /\b[A-Z][A-Za-z0-9]*Wire\b/u,
      `${moduleName}: TS declarations must not expose physical Wire types`);
  }
});

test('IPFamily 保留显式公开类名并使用 owner namespace 下的同名 TS 源文件', () => {
  const module = registry.modules.network_capability;
  const failures = [];
  const context = buildEmitContext({
    idl: readJson(module.idl),
    requestedModuleName: 'network_capability',
    sdkSurface: module.sdkSurface,
    sdkTargetIds: module.sdkTargets,
    deliveryProfile: 'module',
    coreBinding: module.coreBinding,
  }, failures);
  const cppHeader = renderCppHeader(context, failures);
  const tsBarrel = renderTemplate('generator/templates/ts_sdk/sdk.ejs', context, failures);
  const part = context.tsSdkOwnerParts.find((candidate) => candidate.className === 'IPFamily');
  assert.ok(part, 'network_capability.IPFamily owner missing');
  const tsOwner = renderTemplate('generator/templates/ts_sdk/sdk-owner.ejs', {
    ...context,
    tsSdkOwnerPart: part,
  }, failures);

  assert.deepEqual(failures, []);
  assert.equal(part.owner, 'network_capability.IPFamily');
  assert.equal(part.relativePath, 'owners/IPFamily.ts');
  assert.match(tsBarrel, /export \{ IPFamily \} from '\.\/owners\/IPFamily\.js';/u);
  assert.match(tsOwner, /export enum IPFamily/u);
  assert.match(cppHeader, /enum class IPFamily\s*:/u);
});

test('TCP 公共 SDK 使用 capability owner 类型并生成跨包 type/include 依赖', () => {
  const moduleName = 'network_tcp';
  const module = registry.modules[moduleName];
  const failures = [];
  const context = buildEmitContext({
    idl: readJson(module.idl),
    requestedModuleName: moduleName,
    sdkSurface: module.sdkSurface,
    sdkTargetIds: module.sdkTargets,
    deliveryProfile: 'module',
    coreBinding: module.coreBinding,
  }, failures);
  const cppHeader = renderCppHeader(context, failures);
  const tcpOwner = context.tsSdkOwnerParts.find((part) => part.className === 'TCP');
  assert.ok(tcpOwner, 'network_tcp.TCP owner missing');
  const tsOwner = renderTemplate('generator/templates/ts_sdk/sdk-owner.ejs', {
    ...context,
    tsSdkOwnerPart: tcpOwner,
  }, failures);
  assert.deepEqual(failures, [], 'network_tcp projection failures');

  assert.match(cppHeader, /#include "NetworkTypes\.hpp"/u);
  assert.match(cppHeader, /::openfsn::network_capability::IPEndpoint/u);
  assert.match(tsOwner, /import type \{ IPEndpoint \} from '@openfsn\/ofsl-network';/u);
  assert.match(tsOwner, /endpoint: IPEndpoint/u);
  assert.match(tsOwner, /options: TCPConnectOptions \| null/u);
});

test('NetworkBytes 逻辑 alias 在 TS/C++ 公开面保持字节容器语义', () => {
  const module = registry.modules.network_capability;
  const failures = [];
  const context = buildEmitContext({
    idl: readJson(module.idl),
    requestedModuleName: 'network_capability',
    sdkSurface: module.sdkSurface,
    sdkTargetIds: module.sdkTargets,
    deliveryProfile: 'module',
    coreBinding: module.coreBinding,
  }, failures);
  const cppHeader = renderCppHeader(context, failures);
  const bytesOwner = context.tsSdkOwnerParts.find((part) => part.className === 'NetworkBytes');
  assert.ok(bytesOwner, 'network_capability.NetworkBytes owner missing');
  const tsOwner = renderTemplate('generator/templates/ts_sdk/sdk-owner.ejs', {
    ...context,
    tsSdkOwnerPart: bytesOwner,
  }, failures);
  assert.deepEqual(failures, []);
  assert.match(cppHeader, /using NetworkBytes = ::openfsn::Bytes;/u);
  assert.match(tsOwner, /export type NetworkBytes = Uint8Array;/u);
});

test('Server 嵌套 NetworkMessage union 编解码复用 capability 公开变体', () => {
  const module = registry.modules.network_server;
  const failures = [];
  const context = buildEmitContext({
    idl: readJson(module.idl),
    requestedModuleName: 'network_server',
    sdkSurface: module.sdkSurface,
    sdkTargetIds: module.sdkTargets,
    deliveryProfile: 'module',
    coreBinding: module.coreBinding,
  }, failures);

  assert.deepEqual(failures, []);
  const frameOwner = context.cppSdkDeclarationModels.find((item) => item.className === 'NetworkServerFrame');
  assert.ok(frameOwner, 'network_server 必须声明 NetworkServerFrame owner');
  const supportCode = buildV2CppOwnerJsonSupport(frameOwner, context);
  assert.match(supportCode, /::openfsn::network_capability::NetworkMessageText/u);
  assert.match(supportCode, /::openfsn::network_capability::NetworkMessageBinary/u);
  assert.doesNotMatch(supportCode, /::openfsn::network_server::NetworkMessageWire(?:Text|Binary)/u);
});

function readJson(path) {
  return JSON.parse(readFileSync(resolve(repoRoot, path), 'utf8'));
}

function renderCppHeader(context, failures) {
  return renderCppSdkHeaderPlans({
    templatePath: 'generator/templates/cpp_sdk/sdk.hpp.ejs',
    relativeOutputPath: `dist/cpp_sdk/${context.moduleName}/${context.sdkSurface}.hpp`,
    outputPath: resolve(repoRoot, `dist/cpp_sdk/${context.moduleName}/${context.sdkSurface}.hpp`),
  }, context, failures).map((item) => item.text).join('\n');
}
