import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { renderCppSdkHeaderPlans } from '../../scripts/generator/lib/cpp-sdk-sharding.mjs';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';
import { PRIMITIVE_TYPE_DESCRIPTORS } from '../../scripts/compiler/lib/type-registry.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const targetIds = ['ts', 'cpp_sdk'];
const primitiveScalarNames = PRIMITIVE_TYPE_DESCRIPTORS
  .filter((descriptor) => descriptor.wireClass === 'scalar')
  .map((descriptor) => descriptor.name);
const bridgeScalarNames = [...primitiveScalarNames, 'RoundingMode'];

test('synthetic scalar/enum/out IDL 应渲染 C header/glue 与 active 完整产物', () => {
  const { context, failures } = buildFixtureContext();
  const artifacts = renderFixtureArtifacts(context, failures);
  const cName = findFunction(context, 'decompose').cAbi.cName;

  assert.deepEqual(failures, []);
  assert.match(artifacts.cHeader, /typedef\s+int32_t\s+ofsn_scalarfixture_rounding_mode_t\s*;/);
  assert.match(artifacts.cHeader, /#define\s+OFSN_SCALARFIXTURE_ROUNDING_MODE_TRUNCATE\b[^\r\n]*\b1\b/);
  assert.match(artifacts.cHeader, /#define\s+OFSN_SCALARFIXTURE_ROUNDING_MODE_HALF_EVEN\b[^\r\n]*\b2\b/);
  assert.match(
    artifacts.cHeader,
    new RegExp(`ofsn_status_t\\s+${escapeRegex(cName)}\\(const ofsn_context_t\\* context, int64_t source, uint64_t limit, ofsn_scalarfixture_rounding_mode_t mode, float scale, double offset, int32_t\\* out_sign, uint64_t\\* out_magnitude\\);`),
  );
  assert.equal(cName, 'ofsn_scalarfixture_decompose_convert');
  assert.equal([...artifacts.cHeader.matchAll(new RegExp(`\\b${escapeRegex(cName)}\\s*\\(`, 'gu'))].length, 1,
    'requires 必须由唯一 canonical C symbol 承载');

  for (const [target, source] of Object.entries(artifacts.sdkSources)) {
    assert.match(source, /DecomposeResult/, `${target} 必须生成 DecomposeResult`);
    assert.equal(source.indexOf('sign') < source.indexOf('magnitude'), true, `${target} result 字段顺序必须稳定`);
  }
});

test('C++ SDK 使用普通 struct DTO 时必须保持主头与 Types sidecar 单向闭合', () => {
  const idl = JSON.parse(readFileSync(resolve(repoRoot, 'ofsl/idl/filesystem_io/filesystem_io.json'), 'utf8'));
  const failures = [];
  const context = buildEmitContext({
    idl,
    requestedModuleName: 'filesystem_io',
    sdkSurface: 'FilesystemIo',
    sdkTargetIds: ['cpp_sdk'],
    deliveryProfile: 'module',
    coreBinding: 'generated_core_anchor',
  }, failures);
  const header = renderCppSdkHeaderPlans({
    templatePath: 'generator/templates/cpp_sdk/sdk.hpp.ejs',
    relativeOutputPath: 'dist/cpp_sdk/filesystem_io/FilesystemIo.hpp',
    outputPath: resolve(repoRoot, 'dist/cpp_sdk/filesystem_io/FilesystemIo.hpp'),
  }, context, failures).map((item) => item.text).join('\n');
  const types = renderTemplate('generator/templates/cpp_sdk/dto.hpp.ejs', context, failures);

  assert.deepEqual(failures, [], '只选择 cpp_sdk 时不得运行或阻断于 Node owning-wrapper 校验');
  assert.match(types, /#include\s+"FilesystemIo\.hpp"/);
  assert.match(header, /struct\s+OpenRequest\s*\{/);
  assert.match(header,
    /static\s+::openfsn::Result<::openfsn::filesystem_io::FileHandle>\s+open\(const ::openfsn::OfslContext& context,\s+const ::openfsn::filesystem_io::file::OpenRequest& request\)\s+noexcept;/);
  assert.match(header, /ofsn_file_t\*\s+bindingNativeHandle\(\)\s+const\s+noexcept/);
  assert.doesNotMatch(header, /ofsn_filehandleref_t/);
});

test('V2 explicit out C glue 必须预检、暂存并在 Core 成功后提交', () => {
  const { context, failures } = buildFixtureContext();
  assert.deepEqual(failures, []);
  const body = findFunction(context, 'decompose').cAbi.glueBody;
  const coreCallIndex = body.indexOf('ofsl::scalarfixture::decompose(context, source, limit, mode, scale, offset, &candidate_out_sign, &candidate_out_magnitude);');
  const statusCheckIndex = body.indexOf('if (generated_core_status != OFSN_OK) return generated_core_status;');
  const signCommitIndex = body.indexOf('*out_sign = candidate_out_sign;');
  const magnitudeCommitIndex = body.indexOf('*out_magnitude = candidate_out_magnitude;');

  assert.match(
    body,
    /if\s*\(\s*out_sign\s*==\s*nullptr\s*\)\s*return\s+OFSN_ERR_NULL_PTR\s*;/,
  );
  assert.match(body, /if\s*\(\s*out_magnitude\s*==\s*nullptr\s*\)\s*return\s+OFSN_ERR_NULL_PTR\s*;/);
  assert.equal(coreCallIndex > 0, true);
  assert.equal(body.indexOf('out_sign == nullptr') < coreCallIndex, true);
  assert.equal(body.indexOf('out_magnitude == nullptr') < coreCallIndex, true);
  assert.match(body, /int32_t candidate_out_sign\{\};/);
  assert.match(body, /uint64_t candidate_out_magnitude\{\};/);
  assert.ok(statusCheckIndex > coreCallIndex, 'Core 状态必须在 caller out 提交前检查');
  assert.ok(signCommitIndex > statusCheckIndex, '错误状态不得提交 sign');
  assert.ok(magnitudeCommitIndex > statusCheckIndex, '错误状态不得提交 magnitude');
  assert.doesNotMatch(body, /decompose\([^;]*,\s*out_(?:sign|magnitude)(?:[,)]|\s)/s,
    'Core anchor 只能写入局部 candidate，不能提前触碰 caller out');
});

test('V2 explicit out NULL 与权限拒绝必须先于 Core anchor 和 caller out 提交', () => {
  const { context, failures } = buildFixtureContext();
  assert.deepEqual(failures, []);
  const body = findFunction(context, 'decompose').cAbi.glueBody;
  const nullCheck = body.indexOf('OFSN_ERR_NULL_PTR');
  const contextCheck = body.indexOf('if (context == nullptr)');
  const permissionCheck = body.indexOf('OFSN_ERR_PERMISSION_DENIED');
  const coreCall = body.indexOf('ofsl::scalarfixture::decompose(context,');
  const statusCheck = body.indexOf('if (generated_core_status != OFSN_OK) return generated_core_status;');
  const firstCommit = body.indexOf('*out_sign = candidate_out_sign;');

  assert.ok(nullCheck >= 0 && nullCheck < coreCall, '所有 out 指针必须在 Core 前 fail-fast');
  assert.ok(contextCheck >= 0 && contextCheck < permissionCheck && permissionCheck < coreCall,
    'context 与 permission 拒绝必须先于 Core anchor');
  assert.ok(firstCommit > statusCheck && statusCheck > coreCall,
    '只有权限通过且 Core 返回 OFSN_OK 后才能提交 caller out');
});

test('V2 explicit out 在 Core 错误时保留 caller sentinel，成功时一次提交全部值', (t) => {
  const compiler = findCompiler();
  if (!compiler) {
    t.skip('本机无可用 C++ 编译器');
    return;
  }

  const { context, failures } = buildFixtureContext();
  assert.deepEqual(failures, []);
  const fn = findFunction(context, 'decompose');
  const tempParent = resolve(repoRoot, 'temp');
  mkdirSync(tempParent, { recursive: true });
  const tempDir = mkdtempSync(join(tempParent, 'explicit-out-commit-'));
  const executablePath = resolve(tempDir, `probe${process.platform === 'win32' ? '.exe' : ''}`);
  const sourcePath = resolve(tempDir, 'probe.cpp');

  try {
    writeFileSync(sourcePath, buildExplicitOutHarness(fn.cAbi.glueBody), 'utf8');
    const args = compiler.kind === 'cl'
      ? ['/nologo', '/std:c++20', '/EHs-c-', '/D_HAS_EXCEPTIONS=0', sourcePath, `/Fe:${executablePath}`]
      : ['-std=c++20', '-fno-exceptions', '-Wall', '-Wextra', '-Werror', sourcePath, '-o', executablePath];
    const compilation = spawnSync(compiler.command, args, { cwd: repoRoot, encoding: 'utf8', shell: false });
    assert.equal(compilation.status, 0, [compilation.error?.message, compilation.stdout, compilation.stderr].filter(Boolean).join('\n'));

    const execution = spawnSync(executablePath, [], { cwd: repoRoot, encoding: 'utf8', shell: false });
    assert.equal(execution.status, 0, [execution.error?.message, execution.stdout, execution.stderr].filter(Boolean).join('\n'));
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('active SDK 必须隐藏 C out 参数并机械生成同序 named result', () => {
  const { context, failures } = buildFixtureContext();
  assert.deepEqual(failures, []);
  const fn = findFunction(context, 'decompose');

  assert.deepEqual(fn.cAbi.params.map((param) => param.name), ['source', 'limit', 'mode', 'scale', 'offset']);
  assert.deepEqual(fn.cAbi.explicitOutParams.map((param) => param.name), ['sign', 'magnitude']);
  assert.deepEqual(fn.cAbi.sdk.resultModel, {
    name: 'DecomposeResult',
    fields: [
      {
        name: 'sign',
        logicalType: { type: 'int32' },
        publicTypes: {
          ts: 'number', cpp_sdk: 'int32_t',
        },
      },
      {
        name: 'magnitude',
        logicalType: { type: 'uint64' },
        publicTypes: {
          ts: 'bigint', cpp_sdk: 'uint64_t',
        },
      },
    ],
  });

  const tsOwnerFunction = context.tsSdkOwnerParts
    .flatMap((part) => part.functions)
    .find((candidate) => candidate.name === fn.name);
  assert.ok(tsOwnerFunction, 'V2 TypeScript owner shard 必须保留 named result 方法投影');
  for (const paramList of [
    fn.cAbi.sdk.cppParamList,
  ]) {
    assert.doesNotMatch(paramList, /\b(?:sign|magnitude)\b/);
  }
  assert.doesNotMatch(tsOwnerFunction.sdkSignatureModel.tsParamList, /\b(?:sign|magnitude)\b/);
});

test('active enum bridge 必须只接受 IDL values 闭集并拒绝未知值', () => {
  const { context, failures } = buildFixtureContext();
  const artifacts = renderFixtureArtifacts(context, failures);
  assert.deepEqual(failures, []);
  const rejectPatterns = {
    ts: /RoundingMode[\s\S]*(?:throw\s+new\s+(?:RangeError|TypeError|Error)|OFSN_ERR_INVALID_ARG)/,
    cpp_sdk: /enum class RoundingMode : int32_t[\s\S]*TRUNCATE = 1[\s\S]*HALF_EVEN = 2/,
  };

  for (const [target, source] of Object.entries(artifacts.sdkSources)) {
    assert.match(source, /TRUNCATE/);
    assert.match(source, /HALF_EVEN/);
    assert.match(source, rejectPatterns[target], `${target} 必须保留 RoundingMode 闭集定义`);
  }
  assert.match(artifacts.cGlue, /OFSN_SCALARFIXTURE_ROUNDING_MODE_TRUNCATE[\s\S]*OFSN_SCALARFIXTURE_ROUNDING_MODE_HALF_EVEN[\s\S]*OFSN_ERR_INVALID_ARG/,
    'C ABI glue 必须在进入 Core 前拒绝未知 enum 值');
});

test('float32/float64 必须保持 C float/double 与 WASM 4/8 字节 slot', () => {
  const { context, failures } = buildFixtureContext();
  const artifacts = renderFixtureArtifacts(context, failures);
  assert.deepEqual(failures, []);

  const splitFloat = findFunction(context, 'splitFloat');
  assert.match(
    artifacts.cHeader,
    new RegExp(`${escapeRegex(findFunction(context, 'splitFloat').cAbi.cName)}\\(double value, float\\* out_low, double\\* out_high\\);`),
  );
  assert.match(splitFloat.cAbi.sdk.v2WasmBody,
    /outputs: \[\{ name: 'low', kind: 'float32', width: 32, signed: null, scalarWidth: 4 \}, \{ name: 'high', kind: 'float64', width: 64, signed: null, scalarWidth: 8 \}\]/,
    'V2 runtime output spec 必须保留 float32/float64 的 C carrier 与 4/8 字节宽度');
  assert.match(splitFloat.cAbi.sdk.v2WasmBody, /low: Number\(result\.low\),[\s\S]*high: Number\(result\.high\)/,
    'TypeScript 必须从 named C outputs 恢复浮点数值');
  assert.doesNotMatch(splitFloat.cAbi.sdk.v2WasmBody, /readU(?:32|64).*\b(?:low|high)\b/);
});

test('enum input 在 void、普通返回、optional 返回与显式 out 四条 C glue 路径统一拒绝未知值', () => {
  const { context, failures } = buildContextForIdl(createEnumBoundaryIdl());
  assert.deepEqual(failures, []);

  for (const name of ['acceptMode', 'roundMode', 'maybeRoundMode', 'splitMode']) {
    const body = findFunction(context, name).cAbi.glueBody;
    const coreIndex = body.indexOf(`ofsl::scalarfixture::${name}(`);
    const invalidIndex = body.indexOf('OFSN_ERR_INVALID_ARG');
    assert.equal(coreIndex > 0, true, `${name} 必须调用 Core`);
    assert.equal(invalidIndex > 0 && invalidIndex < coreIndex, true, `${name} 必须在 Core 前拒绝未知 enum input`);
    assert.match(body.slice(0, coreIndex), /mode\s*==\s*OFSN_SCALARFIXTURE_ROUNDING_MODE_TRUNCATE/);
    assert.match(body.slice(0, coreIndex), /mode\s*==\s*OFSN_SCALARFIXTURE_ROUNDING_MODE_HALF_EVEN/);
  }
});

test('V2 enum out 的 C glue 必须调用唯一 generatedCoreAnchor', () => {
  const { context, failures } = buildContextForIdl(createEnumBoundaryIdl());
  assert.deepEqual(failures, []);

  for (const name of ['roundMode', 'maybeRoundMode', 'splitMode']) {
    const fn = findFunction(context, name);
    assert.equal(fn.cAbi.cName, `ofsn_scalarfixture_${toSnake(name)}_convert`);
    assert.match(fn.cAbi.glueBody, new RegExp(`ofsl::scalarfixture::${name}\\(`));
    assert.doesNotMatch(fn.cAbi.glueBody, /_with_auth|authorizedCName|authCName/);
  }
});

test('enum Core anchor 错误或非法值时不得提交 caller out，合法值只提交一次', (t) => {
  const compiler = findCompiler();
  if (!compiler) {
    t.skip('本机无可用 C++ 编译器');
    return;
  }

  const { context, failures } = buildContextForIdl(createEnumBoundaryIdl());
  assert.deepEqual(failures, []);
  const fn = findFunction(context, 'roundMode');
  const tempParent = resolve(repoRoot, 'temp');
  mkdirSync(tempParent, { recursive: true });
  const tempDir = mkdtempSync(join(tempParent, 'enum-out-commit-'));
  const executablePath = resolve(tempDir, `probe${process.platform === 'win32' ? '.exe' : ''}`);
  const sourcePath = resolve(tempDir, 'probe.cpp');

  try {
    writeFileSync(sourcePath, buildEnumOutputHarness(fn.cAbi.glueBody), 'utf8');
    const args = compiler.kind === 'cl'
      ? ['/nologo', '/std:c++20', '/EHs-c-', '/D_HAS_EXCEPTIONS=0', sourcePath, `/Fe:${executablePath}`]
      : ['-std=c++20', '-fno-exceptions', '-Wall', '-Wextra', '-Werror', sourcePath, '-o', executablePath];
    const compilation = spawnSync(compiler.command, args, { cwd: repoRoot, encoding: 'utf8', shell: false });
    assert.equal(compilation.status, 0, [compilation.error?.message, compilation.stdout, compilation.stderr].filter(Boolean).join('\n'));

    const execution = spawnSync(executablePath, [], { cwd: repoRoot, encoding: 'utf8', shell: false });
    assert.equal(execution.status, 0, [execution.error?.message, execution.stdout, execution.stderr].filter(Boolean).join('\n'));
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('11 primitive scalar + enum 的普通 input/return 必须完整渲染 C ABI 与 active SDK，不得退化 unsupported', () => {
  const { context, failures } = buildContextForIdl(createScalarMatrixIdl());
  const artifacts = renderFixtureArtifacts(context, failures);
  assert.deepEqual(failures, []);
  assert.equal(context.functions.length, bridgeScalarNames.length);

  for (const typeName of bridgeScalarNames) {
    const fn = findFunction(context, scalarFunctionName(typeName));
    assert.equal(fn.cAbi.params.length, 1);
    assert.equal(fn.cAbi.params[0].abiKind, 'scalar');
    assert.equal(fn.cAbi.returns.abiKind, 'scalar');
    assert.match(artifacts.cHeader, new RegExp(`${escapeRegex(fn.cAbi.signature)}\\s*;`));
    if (primitiveScalarNames.includes(typeName)) {
      assert.match(fn.cAbi.glueBody, new RegExp(`return ofsl::scalarfixture::${fn.name}\\(value,\\s*out_value\\);`));
      assert.doesNotMatch(fn.cAbi.glueBody, /\*out_value\s*=/, 'V2 普通 scalar C glue 必须把 raw output slot 交给 Core anchor');
    } else {
      assert.match(fn.cAbi.glueBody, /ofsl::scalarfixture::echoRoundingMode\(/,
        'enum out 应由独立 sentinel harness 验证 staged commit，而非要求普通 scalar 直写 caller pointer');
    }
    for (const [target, body] of Object.entries(scalarTargetBodies(fn))) {
      assert.doesNotMatch(body, /(?:not supported|unsupported|NotImplementedError|LogicException)/i, `${target} 的 ${fn.name} 不能留 unsupported`);
    }
  }

  for (const [target, source] of Object.entries(artifacts.sdkSources)) {
    for (const typeName of bridgeScalarNames) {
      assert.match(source, new RegExp(scalarFunctionName(typeName)), `${target} 缺少 ${typeName} 普通 scalar 产物`);
    }
  }
});

test('active SDK 普通 scalar bridge 必须保留全部 input 与 output slot', () => {
  const { context, failures } = buildContextForIdl(createScalarMatrixIdl());
  assert.deepEqual(failures, []);

  for (const typeName of bridgeScalarNames) {
    const fn = findFunction(context, scalarFunctionName(typeName));
    const tsInput = typeName === 'RoundingMode' ? 'Number\\(value\\)' : 'value';
    assert.match(fn.cAbi.sdk.v2WasmBody,
      new RegExp(`callNoHandle\\('${escapeRegex(fn.cAbi.cName)}',\\s*\\[${tsInput}\\],\\s*\\{\\s*kind:\\s*'[^']+',\\s*optional:\\s*false\\s*\\}\\)`),
      'V2 TS/WASM 必须以 canonical cSymbol 和 scalar result spec 提交返回值');
    assert.match(fn.cAbi.sdk.cppBody, new RegExp(`${escapeRegex(fn.cAbi.cName)}[^;]*value[^;]*&ofsl_out_val_`, 's'));
  }
});

test('V2 optional scalar 必须保留 value/present slots 与 null/value 语义', () => {
  const { context, failures } = buildContextForIdl(createScalarMatrixIdl({ optional: true }));
  assert.deepEqual(failures, []);

  for (const typeName of bridgeScalarNames) {
    const fn = findFunction(context, scalarFunctionName(typeName, true));
    const tsInput = typeName === 'RoundingMode' ? 'Number\\(value\\)' : 'value';
    assert.equal(fn.cAbi.returns.isOptionalReturn, true);
    assert.equal(fn.cAbi.returns.cDecls.at(-1), 'int32_t* out_present');
    assert.match(fn.cAbi.signature, /out_value, int32_t\* out_present\)$/);
    const coreCall = fn.cAbi.glueBody.indexOf(`ofsl::scalarfixture::${fn.name}(`);
    for (const output of ['out_value', 'out_present']) {
      const guard = fn.cAbi.glueBody.indexOf(`${output} == nullptr`);
      assert.ok(guard >= 0 && guard < coreCall, `${fn.name} 必须在 Core 前检查 ${output}`);
    }
    if (typeName !== 'RoundingMode') {
      assert.match(fn.cAbi.glueBody, new RegExp(`return ofsl::scalarfixture::${fn.name}\\(value,\\s*out_value,\\s*out_present\\);`));
      assert.doesNotMatch(fn.cAbi.glueBody, /\*out_present\s*=|\*out_value\s*=/,
        'V2 普通 optional scalar C glue 必须将 value/present slots 原样交给 Core anchor');
    } else {
      assert.match(fn.cAbi.glueBody, /ofsl::scalarfixture::maybeRoundingMode\(/,
        'optional enum 输出的闭集/原子提交由 Core anchor semantic harness 锁定');
    }
    assert.match(fn.cAbi.sdk.v2WasmBody,
      new RegExp(`callNoHandle\\('${escapeRegex(fn.cAbi.cName)}',\\s*\\[${tsInput}\\],\\s*\\{\\s*kind:\\s*'[^']+',\\s*optional:\\s*true\\s*\\}\\)`),
      'V2 TypeScript 必须把 optional presence 投影到 canonical result spec');
    assert.match(fn.cAbi.sdk.cppBody, /ofsl_out_present_ == 0\) return R_::success\(::openfsn::nullopt\)/);
    assert.match(fn.cAbi.sdk.cppBody, /return R_::success\(::openfsn::Optional<[^>]+>\([^)]*ofsl_out_val_/);
    for (const body of Object.values(scalarTargetBodies(fn))) {
      assert.doesNotMatch(body, /not supported|unsupported|NotImplementedError|LogicException/i);
    }
  }
});

test('V2 TS/WASM scalar result spec 必须保持 C carrier 与 TypeScript 标量语义', () => {
  const { context, failures } = buildContextForIdl(createScalarMatrixIdl());
  assert.deepEqual(failures, []);
  const expected = {
    bool: { kind: 'bool', cType: 'int32_t', tsRead: /result as boolean/ },
    int8: { kind: 'int8', cType: 'int8_t', tsRead: /Number\(result\)/ },
    uint8: { kind: 'uint8', cType: 'uint8_t', tsRead: /Number\(result\)/ },
    int16: { kind: 'int16', cType: 'int16_t', tsRead: /Number\(result\)/ },
    uint16: { kind: 'uint16', cType: 'uint16_t', tsRead: /Number\(result\)/ },
    int32: { kind: 'int32', cType: 'int32_t', tsRead: /Number\(result\)/ },
    uint32: { kind: 'uint32', cType: 'uint32_t', tsRead: /Number\(result\)/ },
    int64: { kind: 'int64', cType: 'int64_t', tsRead: /result as bigint/ },
    uint64: { kind: 'uint64', cType: 'uint64_t', tsRead: /result as bigint/ },
    float32: { kind: 'float32', cType: 'float', tsRead: /Number\(result\)/ },
    float64: { kind: 'float64', cType: 'double', tsRead: /Number\(result\)/ },
    RoundingMode: { kind: 'int32', cType: 'ofsn_scalarfixture_rounding_mode_t', tsRead: /Number\(result\) as RoundingMode/ },
  };
  for (const [typeName, expectation] of Object.entries(expected)) {
    const fn = findFunction(context, scalarFunctionName(typeName));
    const tsInput = typeName === 'RoundingMode' ? 'Number\\(value\\)' : 'value';
    assert.deepEqual(fn.cAbi.returns.cDecls, [`${expectation.cType}* out_value`]);
    assert.match(fn.cAbi.sdk.v2WasmBody,
      new RegExp(`callNoHandle\\('${escapeRegex(fn.cAbi.cName)}',\\s*\\[${tsInput}\\],\\s*\\{\\s*kind:\\s*'${expectation.kind}',\\s*optional:\\s*false\\s*\\}\\)`));
    assert.match(fn.cAbi.sdk.v2WasmBody, expectation.tsRead, `${typeName} V2 result 必须保留对应 TS 标量投影`);
  }
});

test('生成 C header 应在项目 temp 内通过最小 C++ compile smoke', (t) => {
  const compiler = findCompiler();
  if (!compiler) {
    t.skip('本机无可用 C++ 编译器');
    return;
  }
  const { context, failures } = buildFixtureContext();
  const cHeader = renderTemplate('generator/templates/c_api/header.ejs', context, failures);
  assert.deepEqual(failures, []);
  const tempParent = resolve(repoRoot, 'temp');
  mkdirSync(tempParent, { recursive: true });
  const tempDir = mkdtempSync(join(tempParent, 'scalar-header-smoke-'));
  const headerPath = resolve(tempDir, 'ofsn_scalarfixture.h');
  const sourcePath = resolve(tempDir, 'probe.cpp');
  const objectPath = resolve(tempDir, process.platform === 'win32' ? 'probe.obj' : 'probe.o');

  try {
    writeFileSync(headerPath, `${cHeader.trim()}\n`, 'utf8');
    writeFileSync(sourcePath, buildHeaderProbeSource(), 'utf8');
    const args = compiler.kind === 'cl'
      ? ['/nologo', '/std:c++20', '/EHs-c-', '/D_HAS_EXCEPTIONS=0', '/c', `/I${tempDir}`, `/I${resolve(repoRoot, 'cpp/runtime')}`, sourcePath, `/Fo:${objectPath}`]
      : ['-std=c++20', '-fno-exceptions', '-Wall', '-Wextra', '-Werror', '-c', '-I', tempDir, '-I', resolve(repoRoot, 'cpp/runtime'), sourcePath, '-o', objectPath];
    const result = spawnSync(compiler.command, args, { cwd: repoRoot, encoding: 'utf8', shell: false });
    assert.equal(result.status, 0, [result.error?.message, result.stdout, result.stderr].filter(Boolean).join('\n'));
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

function buildFixtureContext() {
  const failures = [];
  const context = buildEmitContext({
    idl: createFixtureIdl(),
    requestedModuleName: 'scalarfixture',
    sdkSurface: 'ScalarFixture',
    sdkTargetIds: targetIds,
    coreBinding: 'generated_core_anchor',
    deliveryProfile: 'test_fixture',
  }, failures);
  return { context, failures };
}

function buildContextForIdl(idl) {
  const failures = [];
  const context = buildEmitContext({
    idl,
    requestedModuleName: 'scalarfixture',
    sdkSurface: 'ScalarFixture',
    sdkTargetIds: targetIds,
    coreBinding: 'generated_core_anchor',
    deliveryProfile: 'test_fixture',
  }, failures);
  return { context, failures };
}

function renderFixtureArtifacts(context, failures) {
  const render = (...paths) => paths.map((path) => renderTemplate(path, context, failures)).join('\n');
  const tsOwnerSources = context.tsSdkOwnerParts
    .map((part) => renderTemplate(
      'generator/templates/ts_sdk/sdk-owner.ejs',
      { ...context, tsSdkOwnerPart: part },
      failures,
    ))
    .join('\n');
  return {
    cHeader: render('generator/templates/c_api/header.ejs'),
    cGlue: render('generator/templates/cpp_core/c_api_glue.ejs'),
    sdkSources: {
      ts: [render('generator/templates/ts_sdk/dto.ejs'), tsOwnerSources, render('generator/templates/ts_sdk/sdk.ejs')].join('\n'),
      cpp_sdk: [
        render('generator/templates/cpp_sdk/dto.hpp.ejs'),
        ...renderCppSdkHeaderPlans({
          templatePath: 'generator/templates/cpp_sdk/sdk.hpp.ejs',
          relativeOutputPath: 'dist/cpp_sdk/scalarfixture/ScalarFixture.hpp',
          outputPath: resolve(repoRoot, 'dist/cpp_sdk/scalarfixture/ScalarFixture.hpp'),
        }, context, failures).map((item) => item.text),
      ].join('\n'),
    },
  };
}

function findFunction(context, name) {
  const fn = context.functions.find((item) => item.name === name);
  assert.ok(fn, `缺少 Generator function model: ${name}`);
  return fn;
}

function createFixtureIdl() {
  return {
    encoding: { composite: 'utf8_json' },
    errors: { values: [] },
    idlVersion: '2.0.0',
    module: 'scalarfixture',
    namespace: 'ofsl.scalarfixture',
    types: {
      RoundingMode: {
        kind: 'enum',
        action: 'move',
        exposure: 'value_type',
        publicOwner: 'scalarfixture.RoundingMode',
        values: [
          { name: 'TRUNCATE', value: 1 },
          { name: 'HALF_EVEN', value: 2 },
        ],
      },
    },
    services: {
      ScalarFixture: {
        lifecycle: { create: true, destroy: true },
        functions: {
          decompose: {
            ...v2FunctionMetadata('decompose'),
            params: [
              { name: 'source', type: { type: 'int64' } },
              { name: 'limit', type: { type: 'uint64' } },
              { name: 'mode', type: { type: 'RoundingMode' } },
              { name: 'scale', type: { type: 'float32' } },
              { name: 'offset', type: { type: 'float64' } },
              { name: 'sign', direction: 'out', type: { type: 'int32' } },
              { name: 'magnitude', direction: 'out', type: { type: 'uint64' } },
            ],
            returns: { type: 'void' },
            errors: [],
            attributes: { async: false, requires: ['scalarfixture.decompose'] },
          },
          splitFloat: {
            ...v2FunctionMetadata('splitFloat'),
            params: [
              { name: 'value', type: { type: 'float64' } },
              { name: 'low', direction: 'out', type: { type: 'float32' } },
              { name: 'high', direction: 'out', type: { type: 'float64' } },
            ],
            returns: { type: 'void' },
            errors: [],
            attributes: { async: false, requires: [] },
          },
        },
      },
    },
  };
}

function createScalarMatrixIdl(options = {}) {
  const functions = Object.fromEntries(bridgeScalarNames.map((typeName) => {
    const name = scalarFunctionName(typeName, options.optional === true);
    const valueType = { type: typeName };
    return [name, {
      ...v2FunctionMetadata(name),
      params: [{ name: 'value', type: valueType }],
      returns: options.optional === true
        ? { type: 'optional', item: valueType }
        : valueType,
      errors: [],
      attributes: { async: false, requires: [] },
    }];
  }));
  return createSyntheticIdl(functions);
}

function createEnumBoundaryIdl() {
  const scalar = (name, returns, outParams = []) => [name, {
    ...v2FunctionMetadata(name),
    params: [
      { name: 'mode', type: { type: 'RoundingMode' } },
      ...outParams,
    ],
    returns,
    errors: [],
    attributes: { async: false, requires: [] },
  }];
  return createSyntheticIdl(Object.fromEntries([
    scalar('acceptMode', { type: 'void' }),
    scalar('roundMode', { type: 'RoundingMode' }),
    scalar('maybeRoundMode', { type: 'optional', item: { type: 'RoundingMode' } }),
    scalar('splitMode', { type: 'void' }, [
      { name: 'rounded', direction: 'out', type: { type: 'RoundingMode' } },
      { name: 'magnitude', direction: 'out', type: { type: 'uint64' } },
    ]),
  ]));
}

function createSyntheticIdl(functions) {
  return {
    encoding: { composite: 'utf8_json' },
    errors: { values: [] },
    idlVersion: '2.0.0',
    module: 'scalarfixture',
    namespace: 'ofsl.scalarfixture',
    types: {
      RoundingMode: {
        kind: 'enum',
        action: 'move',
        exposure: 'value_type',
        publicOwner: 'scalarfixture.RoundingMode',
        values: [
          { name: 'TRUNCATE', value: 1 },
          { name: 'HALF_EVEN', value: 2 },
        ],
      },
    },
    services: {
      ScalarFixture: {
        lifecycle: { create: true, destroy: true },
        functions,
      },
    },
  };
}

function scalarFunctionName(typeName, optional = false) {
  return `${optional ? 'maybe' : 'echo'}${toPascal(typeName)}`;
}

function toPascal(value) {
  return String(value).replace(/(^|_)([a-z0-9])/g, (_, _prefix, char) => char.toUpperCase());
}

function toSnake(value) {
  return String(value).replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
}

function v2FunctionMetadata(name) {
  const subject = `scalarfixture_${toSnake(name)}`;
  return {
    action: 'move',
    exposure: 'portable_api',
    publicOwner: 'scalarfixture.ScalarFixture',
    publicSubject: subject,
    publicVerb: 'convert',
    publicMethod: name,
    cSymbol: `ofsn_${subject}_convert`,
    generatedCoreAnchor: `ofsl::scalarfixture::${name}`,
  };
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function scalarTargetBodies(fn) {
  return {
    ts: fn.cAbi.sdk.v2WasmBody,
    cpp_sdk: fn.cAbi.sdk.cppBody,
  };
}

function findCompiler() {
  const candidates = process.platform === 'win32'
    ? [
        { command: 'clang++', kind: 'clang++' },
        { command: 'g++', kind: 'g++' },
        { command: 'c++', kind: 'c++' },
        { command: 'cl', kind: 'cl' },
      ]
    : [
        { command: 'clang++', kind: 'clang++' },
        { command: 'g++', kind: 'g++' },
        { command: 'c++', kind: 'c++' },
      ];
  return candidates.find((candidate) => {
    const result = spawnSync(candidate.command, candidate.kind === 'cl' ? ['/nologo'] : ['--version'], {
      encoding: 'utf8',
      shell: false,
    });
    return result.error?.code !== 'ENOENT';
  }) ?? null;
}

function buildHeaderProbeSource() {
  return `#include "ofsn_scalarfixture.h"

#include <cstdint>
#include <type_traits>

static_assert(std::is_same_v<ofsn_scalarfixture_rounding_mode_t, std::int32_t>);
static_assert(OFSN_SCALARFIXTURE_ROUNDING_MODE_TRUNCATE == 1);
static_assert(OFSN_SCALARFIXTURE_ROUNDING_MODE_HALF_EVEN == 2);

using DecomposeFn = ofsn_status_t (*)(
    const ofsn_context_t*,
    std::int64_t,
    std::uint64_t,
    ofsn_scalarfixture_rounding_mode_t,
    float,
    double,
    std::int32_t*,
    std::uint64_t*);

  DecomposeFn decompose_fn = &ofsn_scalarfixture_decompose_convert;
`;
}

function buildEnumOutputHarness(glueBody) {
  return `#include <cstdint>

using ofsn_status_t = std::int32_t;
using ofsn_scalarfixture_rounding_mode_t = std::int32_t;
constexpr ofsn_status_t OFSN_OK = 0;
constexpr ofsn_status_t OFSN_ERR_INTERNAL = -999;
constexpr ofsn_status_t OFSN_ERR_INVALID_ARG = -2;
constexpr ofsn_status_t OFSN_ERR_NULL_PTR = -3;
constexpr ofsn_scalarfixture_rounding_mode_t OFSN_SCALARFIXTURE_ROUNDING_MODE_TRUNCATE = 1;
constexpr ofsn_scalarfixture_rounding_mode_t OFSN_SCALARFIXTURE_ROUNDING_MODE_HALF_EVEN = 2;

namespace ofsl::scalarfixture {
ofsn_status_t anchor_status = OFSN_OK;
ofsn_scalarfixture_rounding_mode_t anchor_value = OFSN_SCALARFIXTURE_ROUNDING_MODE_TRUNCATE;
ofsn_status_t roundMode(ofsn_scalarfixture_rounding_mode_t, ofsn_scalarfixture_rounding_mode_t* out_value) noexcept {
  *out_value = anchor_value;
  return anchor_status;
}
}

${glueBody}

int main() {
  ofsn_scalarfixture_rounding_mode_t output = 73;
  ofsl::scalarfixture::anchor_status = OFSN_OK;
  ofsl::scalarfixture::anchor_value = 99;
  auto status = ofsn_scalarfixture_round_mode_convert(OFSN_SCALARFIXTURE_ROUNDING_MODE_TRUNCATE, &output);
  if (status != OFSN_ERR_INTERNAL || output != 73) return 1;

  ofsl::scalarfixture::anchor_status = OFSN_ERR_INTERNAL;
  ofsl::scalarfixture::anchor_value = OFSN_SCALARFIXTURE_ROUNDING_MODE_HALF_EVEN;
  output = 73;
  status = ofsn_scalarfixture_round_mode_convert(OFSN_SCALARFIXTURE_ROUNDING_MODE_TRUNCATE, &output);
  if (status != OFSN_ERR_INTERNAL || output != 73) return 2;

  ofsl::scalarfixture::anchor_status = OFSN_OK;
  ofsl::scalarfixture::anchor_value = OFSN_SCALARFIXTURE_ROUNDING_MODE_HALF_EVEN;
  output = 73;
  status = ofsn_scalarfixture_round_mode_convert(OFSN_SCALARFIXTURE_ROUNDING_MODE_TRUNCATE, &output);
  if (status != OFSN_OK || output != OFSN_SCALARFIXTURE_ROUNDING_MODE_HALF_EVEN) return 3;
  return 0;
}
`;
}

function buildExplicitOutHarness(glueBody) {
  const fn = 'ofsn_scalarfixture_decompose_convert';
  return `#include <cmath>
#include <cstdint>

using ofsn_status_t = std::int32_t;
using ofsn_scalarfixture_rounding_mode_t = std::int32_t;
struct ofsn_context_t {};
constexpr ofsn_status_t OFSN_OK = 0;
constexpr ofsn_status_t OFSN_ERR_INVALID_ARG = -2;
constexpr ofsn_status_t OFSN_ERR_NULL_PTR = -3;
constexpr ofsn_status_t OFSN_ERR_PERMISSION_DENIED = -4;
constexpr ofsn_status_t OFSN_ERR_INTERNAL = -999;
constexpr ofsn_scalarfixture_rounding_mode_t OFSN_SCALARFIXTURE_ROUNDING_MODE_TRUNCATE = 1;
constexpr ofsn_scalarfixture_rounding_mode_t OFSN_SCALARFIXTURE_ROUNDING_MODE_HALF_EVEN = 2;

bool permission_allowed = true;
ofsn_status_t permission_status = OFSN_OK;
std::int32_t core_calls = 0;
constexpr std::uint32_t OFSN_AUTHORIZATION_ROUTE_LEGACY_LITERAL = 1;
[[maybe_unused]] constexpr std::uint32_t OFSN_AUTHORIZATION_ROUTE_MANAGED_R1 = 2;
ofsn_status_t ofsn_context_check_authorization_route_v1(const ofsn_context_t*, std::uint32_t) noexcept {
  return OFSN_OK;
}
std::int32_t ofsn_context_has_permission(const ofsn_context_t*, const char*, std::uint64_t, std::int32_t* allowed) noexcept {
  *allowed = permission_allowed ? 1 : 0;
  return permission_status;
}

namespace ofsl::scalarfixture {
ofsn_status_t anchor_status = OFSN_OK;
std::int32_t anchor_sign = 0;
std::uint64_t anchor_magnitude = 0;
ofsn_status_t decompose(const ofsn_context_t*, std::int64_t, std::uint64_t,
                        ofsn_scalarfixture_rounding_mode_t, float, double,
                        std::int32_t* sign, std::uint64_t* magnitude) noexcept {
  ++core_calls;
  *sign = anchor_sign;
  *magnitude = anchor_magnitude;
  return anchor_status;
}
}

${glueBody}

int main() {
  ofsn_context_t context{};
  std::int32_t sign = 73;
  std::uint64_t magnitude = 900;
  ofsl::scalarfixture::anchor_status = OFSN_ERR_INTERNAL;
  ofsl::scalarfixture::anchor_sign = -7;
  ofsl::scalarfixture::anchor_magnitude = 7;
  auto status = ${fn}(&context, 1, 2, OFSN_SCALARFIXTURE_ROUNDING_MODE_TRUNCATE, 1.0F, 2.0, &sign, &magnitude);
  if (status != OFSN_ERR_INTERNAL || sign != 73 || magnitude != 900) return 1;

  const auto calls_after_error = core_calls;
  status = ${fn}(&context, 1, 2, OFSN_SCALARFIXTURE_ROUNDING_MODE_TRUNCATE, 1.0F, 2.0, &sign, nullptr);
  if (status != OFSN_ERR_NULL_PTR || core_calls != calls_after_error || sign != 73 || magnitude != 900) return 2;

  permission_allowed = false;
  status = ${fn}(&context, 1, 2, OFSN_SCALARFIXTURE_ROUNDING_MODE_TRUNCATE, 1.0F, 2.0, &sign, &magnitude);
  if (status != OFSN_ERR_PERMISSION_DENIED || core_calls != calls_after_error || sign != 73 || magnitude != 900) return 3;

  permission_allowed = true;
  ofsl::scalarfixture::anchor_status = OFSN_OK;
  ofsl::scalarfixture::anchor_sign = -7;
  ofsl::scalarfixture::anchor_magnitude = 7;
  status = ${fn}(&context, 1, 2, OFSN_SCALARFIXTURE_ROUNDING_MODE_TRUNCATE, 1.0F, 2.0, &sign, &magnitude);
  if (status != OFSN_OK || sign != -7 || magnitude != 7) return 4;
  return 0;
}
`;
}
