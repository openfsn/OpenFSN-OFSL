// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1a-target-support-diagnostics
// C++ SDK 6 维编译期目标平台诊断测试：验证仅 unsupported 生成宏、SUPPRESS 消警告与 STRICT 升编译错误。
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';

import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { renderCppSdkHeaderPlans } from '../../scripts/generator/lib/cpp-sdk-sharding.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';
import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';
import { runNativeSyntaxCheck } from '../../scripts/native/run-with-vcvars.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');
const tempBase = resolve(repoRoot, 'temp');

function createDiagnosticFixtureIdl() {
  return {
    idlVersion: '2.1.0',
    module: 'diag_fixture',
    namespace: 'ofsl.diag_fixture',
    permissionDefinitions: [],
    types: {},
    errors: { values: [] },
    services: {
      DiagFixture: {
        lifecycle: { create: false, destroy: false },
        attributes: { targetSupport: { web: 'supported' } },
        functions: {
          winOnlyUnsupported: {
            action: 'add',
            exposure: 'portable_api',
            publicOwner: 'diag_fixture.DiagApi',
            publicSubject: 'diag',
            publicVerb: 'open',
            cSymbol: 'ofsn_diag_open',
            publicMethod: 'winUnsupported',
            generatedCoreAnchor: 'ofsl::diag_fixture::winOnlyUnsupported',
            params: [],
            returns: { type: 'uint32' },
            errors: [],
            attributes: {
              async: false,
              requires: { all: [] },
              thread_safe: true,
              targetSupport: {
                windows: 'unsupported',
                windowsReason: 'Windows 不支持此调用',
                web: 'supported',
              },
            },
          },
          iosOnlyUnsupported: {
            action: 'add',
            exposure: 'portable_api',
            publicOwner: 'diag_fixture.DiagApi',
            publicSubject: 'diag',
            publicVerb: 'close',
            cSymbol: 'ofsn_diag_close',
            publicMethod: 'iosUnsupported',
            generatedCoreAnchor: 'ofsl::diag_fixture::iosOnlyUnsupported',
            params: [],
            returns: { type: 'uint32' },
            errors: [],
            attributes: {
              async: false,
              requires: { all: [] },
              thread_safe: true,
              targetSupport: {
                ios: 'unsupported',
                iosReason: 'iOS 沙箱禁止后台调用',
                web: 'supported',
              },
            },
          },
          degradedAndGateway: {
            action: 'add',
            exposure: 'portable_api',
            publicOwner: 'diag_fixture.DiagApi',
            publicSubject: 'diag',
            publicVerb: 'query',
            cSymbol: 'ofsn_diag_query',
            publicMethod: 'degradedMethod',
            generatedCoreAnchor: 'ofsl::diag_fixture::degradedAndGateway',
            params: [],
            returns: { type: 'uint32' },
            errors: [],
            attributes: {
              async: false,
              requires: { all: [] },
              thread_safe: true,
              targetSupport: {
                linux: 'degraded',
                linuxReason: 'Linux 使用降级路径',
                web: 'gateway',
                webReason: 'Web 需经网关',
              },
            },
          },
        },
      },
    },
    encoding: { composite: 'utf8_json' },
  };
}

test('C++ SDK 模板仅对 unsupported 生成条件诊断宏，degraded 与 gateway 严禁加 deprecated', () => {
  const failures = [];
  const context = buildEmitContext({
    idl: createDiagnosticFixtureIdl(),
    requestedModuleName: 'diag_fixture',
    sdkSurface: 'DiagFixture',
    sdkTargetIds: ['cpp_sdk'],
    deliveryProfile: 'test_fixture',
    coreBinding: 'generated_core_anchor',
  }, failures);
  assert.deepEqual(failures, []);

  const headerPlans = renderCppSdkHeaderPlans({
    templatePath: 'generator/templates/cpp_sdk/sdk.hpp.ejs',
    relativeOutputPath: 'dist/cpp_sdk/diag_fixture/DiagFixture.hpp',
    outputPath: resolve(tempBase, 'cpp-target-diag-render', 'DiagFixture.hpp'),
  }, context, failures);
  assert.deepEqual(failures, []);
  const headerText = headerPlans.map((plan) => plan.text).join('\n');
  assert.match(headerText, /OFSL_TARGET_PLATFORM/);
  assert.match(headerText, /OFSL_SUPPRESS_TARGET_WARNINGS/);
  assert.match(headerText, /OFSL_STRICT_TARGET_CHECK/);
  assert.match(headerText, /OFSL_PLATFORM_WINDOWS[\s\S]*OFSL_UNSUPPORTED_ON_TARGET\("unsupported on windows: Windows 不支持此调用"\)/);
  assert.match(headerText, /OFSL_PLATFORM_IOS[\s\S]*OFSL_UNSUPPORTED_ON_TARGET\("unsupported on ios: iOS 沙箱禁止后台调用"\)/);
  assert.doesNotMatch(headerText, /Linux 使用降级路径/);
  assert.doesNotMatch(headerText, /Web 需经网关/);
});

test('C++ 编译期诊断真实编译核验：默认警告、SUPPRESS 消告警、STRICT 升错误', { timeout: 120_000 }, () => {
  mkdirSync(tempBase, { recursive: true });
  const workspace = mkdtempSync(resolve(tempBase, 'cpp-target-diag-'));
  try {
    const failures = [];
    const context = buildEmitContext({
      idl: createDiagnosticFixtureIdl(),
      requestedModuleName: 'diag_fixture',
      sdkSurface: 'DiagFixture',
      sdkTargetIds: ['cpp_sdk'],
      deliveryProfile: 'test_fixture',
      coreBinding: 'generated_core_anchor',
    }, failures);
    assert.deepEqual(failures, []);

    const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputBaseRoot: workspace, mode: 'development' });
    const sdkRoot = resolve(layout.paths.generated, 'cpp_sdk', context.moduleName);
    const headerPlans = renderCppSdkHeaderPlans({
      templatePath: 'generator/templates/cpp_sdk/sdk.hpp.ejs',
      relativeOutputPath: 'dist/cpp_sdk/diag_fixture/DiagFixture.hpp',
      outputPath: resolve(sdkRoot, 'DiagFixture.hpp'),
    }, context, failures);
    const capiHeader = renderTemplate('generator/templates/c_api/header.ejs', context, failures);
    assert.deepEqual(failures, []);

    writeFileSync(resolve(workspace, 'ofsn_diag_fixture.h'), capiHeader, 'utf8');
    for (const plan of headerPlans) {
      mkdirSync(dirname(plan.outputPath), { recursive: true });
      writeFileSync(plan.outputPath, plan.text, 'utf8');
    }

    const callDegraded = resolve(workspace, 'call_degraded.cpp');
    writeFileSync(callDegraded, `#define OFSL_TARGET_PLATFORM OFSL_PLATFORM_WINDOWS
#include "DiagFixture.hpp"
::openfsn::Result<uint32_t> use_ok() noexcept { return openfsn::diag_fixture::DiagApi::degradedMethod(); }
`, 'utf8');

    const callWinDefault = resolve(workspace, 'call_win_default.cpp');
    writeFileSync(callWinDefault, `#define OFSL_TARGET_PLATFORM OFSL_PLATFORM_WINDOWS
#include "DiagFixture.hpp"
::openfsn::Result<uint32_t> use_win() noexcept { return openfsn::diag_fixture::DiagApi::winUnsupported(); }
`, 'utf8');

    const callWinSuppress = resolve(workspace, 'call_win_suppress.cpp');
    writeFileSync(callWinSuppress, `#define OFSL_TARGET_PLATFORM OFSL_PLATFORM_WINDOWS
#define OFSL_SUPPRESS_TARGET_WARNINGS 1
#include "DiagFixture.hpp"
::openfsn::Result<uint32_t> use_win_suppressed() noexcept { return openfsn::diag_fixture::DiagApi::winUnsupported(); }
`, 'utf8');

    const callWinStrict = resolve(workspace, 'call_win_strict.cpp');
    writeFileSync(callWinStrict, `#define OFSL_TARGET_PLATFORM OFSL_PLATFORM_WINDOWS
#define OFSL_STRICT_TARGET_CHECK 1
#include "DiagFixture.hpp"
::openfsn::Result<uint32_t> use_win_strict() noexcept { return openfsn::diag_fixture::DiagApi::winUnsupported(); }
`, 'utf8');

    const callIosStrict = resolve(workspace, 'call_ios_strict.cpp');
    writeFileSync(callIosStrict, `#define OFSL_TARGET_PLATFORM OFSL_PLATFORM_IOS
#define OFSL_STRICT_TARGET_CHECK 1
#include "DiagFixture.hpp"
::openfsn::Result<uint32_t> use_ios_strict() noexcept { return openfsn::diag_fixture::DiagApi::iosUnsupported(); }
`, 'utf8');

    const callSupportedUnderStrict = resolve(workspace, 'call_supported_strict.cpp');
    writeFileSync(callSupportedUnderStrict, `#define OFSL_TARGET_PLATFORM OFSL_PLATFORM_WINDOWS
#define OFSL_STRICT_TARGET_CHECK 1
#include "DiagFixture.hpp"
::openfsn::Result<uint32_t> use_ok_strict() noexcept { return openfsn::diag_fixture::DiagApi::degradedMethod(); }
`, 'utf8');

    const noExFlags = process.platform === 'win32' ? ['/EHs-c-', '/D_HAS_EXCEPTIONS=0'] : ['-fno-exceptions'];
    const results = runNativeSyntaxCheck({
      cwd: workspace,
      sources: [
        callDegraded,
        callWinDefault,
        callWinSuppress,
        callWinStrict,
        callIosStrict,
        callSupportedUnderStrict,
      ],
      includeDirectories: [workspace, resolve(repoRoot, 'cpp/runtime'), sdkRoot],
      extraArguments: [...noExFlags, process.platform === 'win32' ? '/W3' : '-Wdeprecated-declarations'],
    });
    assert.equal(results.length, 6);
    assert.equal(results[0].status, 0, `degraded/gateway 调用不得失败：${results[0].stdout}\n${results[0].stderr}`);
    const defaultDiag = `${results[1].stdout ?? ''}\n${results[1].stderr ?? ''}`;
    assert.equal(results[1].status, 0, `默认态 deprecated 仅作警告不阻断编译：${defaultDiag}`);
    assert.match(defaultDiag, /unsupported on windows/, `默认态必须输出 deprecated 诊断：${defaultDiag}`);

    const suppressDiag = `${results[2].stdout ?? ''}\n${results[2].stderr ?? ''}`;
    assert.equal(results[2].status, 0, suppressDiag);
    assert.doesNotMatch(suppressDiag, /unsupported on windows/, 'OFSL_SUPPRESS_TARGET_WARNINGS 必须消除警告');

    const winStrictDiag = `${results[3].stdout ?? ''}\n${results[3].stderr ?? ''}`;
    assert.notEqual(results[3].status, 0, 'OFSL_STRICT_TARGET_CHECK 下调用 unsupported 必须报错');
    assert.match(winStrictDiag, /unsupported on windows/);

    const iosStrictDiag = `${results[4].stdout ?? ''}\n${results[4].stderr ?? ''}`;
    assert.notEqual(results[4].status, 0, 'OFSL_STRICT_TARGET_CHECK + iOS 覆写必须报错');
    assert.match(iosStrictDiag, /unsupported on ios/);

    assert.equal(results[5].status, 0, `STRICT 下调用 supported/degraded 方法必须放行：${results[5].stdout}\n${results[5].stderr}`);

    const defaultWarningLevelStrict = runNativeSyntaxCheck({
      cwd: workspace,
      sources: [callWinStrict],
      includeDirectories: [workspace, resolve(repoRoot, 'cpp/runtime'), sdkRoot],
    });
    const defaultStrictDiag = `${defaultWarningLevelStrict[0].stdout ?? ''}\n${defaultWarningLevelStrict[0].stderr ?? ''}`;
    assert.notEqual(defaultWarningLevelStrict[0].status, 0, '默认警告级别下 OFSL_STRICT_TARGET_CHECK 也必须报错');
    assert.match(defaultStrictDiag, /unsupported on windows/);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});
