import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import test from 'node:test';

import {
  decodeOfslCanonicalJson,
  encodeOfslCanonicalJson,
} from '@openfsn/ofsl-runtime/canonicalJson';
import { readJson } from '../../scripts/lib/ofsl-contract-utils.mjs';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';
import { runNativeFixture } from '../../scripts/native/run-with-vcvars.mjs';
import { sha256OfCanonicalJson } from '../../scripts/release/lib/release-utils.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';
import {
  extractCurrentInventory,
  rebindTargetSourceCoordinates,
  repoRoot,
  resolveTargetSourceRow,
  toSpecRow,
  validateTargetCoverage,
} from '../migration/v2/inventoryModel.mjs';
import { buildSourceTargetExpectation, readCurrentSourceApprovalDigest } from '../migration/v2/sourceTargetExpectation.mjs';

const SHARED_CODEC_PATH = resolve(repoRoot, 'cpp/core/ofstd/ofstd_canonical_json.h');
const CPP_CORE_GLUE_TEMPLATE = 'generator/templates/cpp_core/c_api_glue.ejs';
const EXPECTED_RETIRED_HISTORICAL_ROW_IDS = Object.freeze([
  'collections:method:Collections.listAppend', 'collections:method:Collections.listClear',
  'collections:method:Collections.listCreate', 'collections:method:Collections.listDestroy',
  'collections:method:Collections.listGet', 'collections:method:Collections.listGetSize',
  'collections:method:Collections.listInsert', 'collections:method:Collections.listRemove',
  'collections:method:Collections.listSet', 'collections:method:Collections.mapClear',
  'collections:method:Collections.mapCreate', 'collections:method:Collections.mapDestroy',
  'collections:method:Collections.mapGet', 'collections:method:Collections.mapGetSize',
  'collections:method:Collections.mapPut', 'collections:method:Collections.mapRemove',
  'collections:method:Collections.setAdd', 'collections:method:Collections.setClear',
  'collections:method:Collections.setContains', 'collections:method:Collections.setCreate',
  'collections:method:Collections.setDestroy', 'collections:method:Collections.setGetSize',
  'collections:method:Collections.setRemove', 'collections:method:Collections.valueDestroy',
  'collections:type:Map', 'collections:type:Set',
  'crypto:container:Crypto',
  'crypto:method:Crypto.aes128CbcDecrypt', 'crypto:method:Crypto.aes128CbcEncrypt',
  'crypto:method:Crypto.aes128CcmDecrypt', 'crypto:method:Crypto.aes128CcmEncrypt',
  'crypto:method:Crypto.aes128CtrCrypt', 'crypto:method:Crypto.aes128GcmDecrypt',
  'crypto:method:Crypto.aes128GcmEncrypt', 'crypto:method:Crypto.aes192CbcDecrypt',
  'crypto:method:Crypto.aes192CbcEncrypt', 'crypto:method:Crypto.aes192GcmDecrypt',
  'crypto:method:Crypto.aes192GcmEncrypt', 'crypto:method:Crypto.aes256CbcDecrypt',
  'crypto:method:Crypto.aes256CbcEncrypt', 'crypto:method:Crypto.aes256CcmDecrypt',
  'crypto:method:Crypto.aes256CcmEncrypt', 'crypto:method:Crypto.aes256CtrCrypt',
  'crypto:method:Crypto.aes256GcmDecrypt', 'crypto:method:Crypto.aes256GcmEncrypt',
  'crypto:method:Crypto.argon2idDerive', 'crypto:method:Crypto.chacha20Crypt',
  'crypto:method:Crypto.chacha20Poly1305Decrypt', 'crypto:method:Crypto.chacha20Poly1305Encrypt',
  'crypto:method:Crypto.cmacAes128', 'crypto:method:Crypto.cmacAes256',
  'crypto:method:Crypto.constantTimeEqual', 'crypto:method:Crypto.decrypt',
  'crypto:method:Crypto.ecGenerateKeyPair', 'crypto:method:Crypto.ecdhDeriveSharedSecret',
  'crypto:method:Crypto.ecdsaSign', 'crypto:method:Crypto.ecdsaVerify',
  'crypto:method:Crypto.eciesDecrypt', 'crypto:method:Crypto.eciesEncrypt',
  'crypto:method:Crypto.ed25519GenerateKeyPair', 'crypto:method:Crypto.ed25519PublicFromPrivate',
  'crypto:method:Crypto.ed25519Sign', 'crypto:method:Crypto.ed25519Verify',
  'crypto:method:Crypto.encrypt', 'crypto:method:Crypto.fipsSha3224',
  'crypto:method:Crypto.fipsSha3256', 'crypto:method:Crypto.fipsSha3384',
  'crypto:method:Crypto.fipsSha3512', 'crypto:method:Crypto.hkdfSha256',
  'crypto:method:Crypto.hkdfSha512', 'crypto:method:Crypto.hmacSha256',
  'crypto:method:Crypto.hmacSha512', 'crypto:method:Crypto.keccak256',
  'crypto:method:Crypto.md5Legacy', 'crypto:method:Crypto.pbkdf2Sha256',
  'crypto:method:Crypto.pbkdf2Sha512', 'crypto:method:Crypto.poly1305Mac',
  'crypto:method:Crypto.randomBytes', 'crypto:method:Crypto.ripemd160Legacy',
  'crypto:method:Crypto.rsaGenerateKeyPair', 'crypto:method:Crypto.rsaOaepDecrypt',
  'crypto:method:Crypto.rsaOaepEncrypt', 'crypto:method:Crypto.rsaPkcs1v15Decrypt',
  'crypto:method:Crypto.rsaPkcs1v15Encrypt', 'crypto:method:Crypto.rsaPkcs1v15Sign',
  'crypto:method:Crypto.rsaPkcs1v15Verify', 'crypto:method:Crypto.rsaPssSign',
  'crypto:method:Crypto.rsaPssVerify', 'crypto:method:Crypto.sha1Legacy',
  'crypto:method:Crypto.sha224', 'crypto:method:Crypto.sha256',
  'crypto:method:Crypto.sha384', 'crypto:method:Crypto.sha512',
  'crypto:method:Crypto.x25519DeriveSharedSecret', 'crypto:method:Crypto.x25519GenerateKeyPair',
  'execution:method:Execution.channelClose', 'execution:method:Execution.channelCreate',
  'execution:method:Execution.channelDestroy', 'execution:method:Execution.channelPut',
  'execution:method:Execution.channelTake', 'execution:type:Channel',
  'execution:type:ChannelTakeResult',
  'filesystem:container:Filesystem',
  'filesystem:method:Filesystem.close', 'filesystem:method:Filesystem.copy',
  'filesystem:method:Filesystem.exists', 'filesystem:method:Filesystem.listDirectory',
  'filesystem:method:Filesystem.move', 'filesystem:method:Filesystem.open',
  'filesystem:method:Filesystem.read', 'filesystem:method:Filesystem.readFile',
  'filesystem:method:Filesystem.remove', 'filesystem:method:Filesystem.stat',
  'filesystem:method:Filesystem.writeFile',
  'filesystem:type:CopyRequest', 'filesystem:type:DirectoryEntry',
  'filesystem:type:FileHandleRef', 'filesystem:type:FileStat',
  'filesystem:type:MoveOptions', 'filesystem:type:MoveRequest',
  'filesystem:type:OpenFileRequest', 'filesystem:type:PathRequest',
  'filesystem:type:ReadFileOptions', 'filesystem:type:ReadFileRequest',
  'filesystem:type:WriteFileRequest',
  'logger:method:Logger.logWrite',
  'memory:container:Memory',
  'memory:method:Memory.bufferAppend', 'memory:method:Memory.bufferAssign',
  'memory:method:Memory.bufferClear', 'memory:method:Memory.bufferCreate',
  'memory:method:Memory.bufferCreateCopy', 'memory:method:Memory.bufferDestroy',
  'memory:method:Memory.bufferErase', 'memory:method:Memory.bufferGetCapacity',
  'memory:method:Memory.bufferGetMaxSize', 'memory:method:Memory.bufferGetSize',
  'memory:method:Memory.bufferInsert', 'memory:method:Memory.bufferRead',
  'memory:method:Memory.bufferReserve', 'memory:method:Memory.bufferResize',
  'memory:method:Memory.bytesCompare', 'memory:method:Memory.bytesCopy',
  'memory:method:Memory.bytesEqual', 'memory:method:Memory.bytesFill',
  'memory:method:Memory.bytesFind', 'memory:method:Memory.bytesMove',
  'memory:method:Memory.bytesSecureZero', 'memory:method:Memory.encodingDecode',
  'memory:method:Memory.encodingEncode', 'memory:method:Memory.utf8Compare',
  'memory:method:Memory.utf8DecodeNext', 'memory:method:Memory.utf8EncodeCodePoint',
  'memory:method:Memory.utf8GetCodePointCount', 'memory:method:Memory.utf8IsAscii',
  'memory:method:Memory.utf8Validate',
  'memory:type:Buffer', 'memory:type:Encoding', 'memory:type:Utf8',
]);
const ACTIVE_STANDALONE_PROFILES = Object.freeze([
  'crypto_primitives',
  'crypto_symmetric',
  'crypto_asymmetric',
  'crypto_stream',
  'filesystem_io',
  'filesystem_meta',
  'filesystem_watch',
  'filesystem_lock',
  'logger',
]);

test('Plan0037：v2 composite 必须由唯一 C++ typed canonical adapter 在 C ABI 与 Core 间转换', () => {
  const registry = readJson('ofsl/registry/modules.json');
  const sdkTargets = readJson('ofsl/registry/sdk-targets.json');
  const activeUnits = [...new Set([
    ...(registry.sdkCompositions?.ofstd?.contractUnits ?? []),
    ...ACTIVE_STANDALONE_PROFILES,
  ])].sort();
  const compositeUnits = activeUnits.map((moduleName) => describeCompositeUnit(registry, moduleName))
    .filter((unit) => unit.idl.idlVersion?.startsWith('2.') && unit.boundaryTypes.size !== 0);

  assert.deepEqual(
    sdkTargets.templateGroups?.core_cpp?.slice(0, 3),
    [
      'generator/templates/cpp_core/c_api_glue.ejs',
      'generator/templates/cpp_core/canonical_adapter.cpp.ejs',
      'generator/templates/cpp_core/impl.skeleton.ejs',
    ],
    'typed adapter 必须扩展既有 core_cpp template group，不得替换既有 C ABI/Core 生成路径',
  );
  assert.deepEqual(
    Object.keys(sdkTargets.templateGroups ?? {}).filter((name) => /canonical.*(?:codec|adapter)|(?:codec|adapter).*canonical/i.test(name)),
    [],
    'typed canonical adapter 不得新增第二个 template group/Generator owner',
  );
  assert.deepEqual(
    compositeUnits.map((unit) => unit.moduleName),
    [
      'binary',
      'collections',
      'crypto_asymmetric',
      'execution',
      'filesystem_io',
      'filesystem_lock',
      'filesystem_meta',
      'filesystem_watch',
      'logger',
      'synchronization',
      'text_utils',
      'time',
    ],
    'active v2 composite unit 集合漂移时必须显式更新统一 adapter 门禁',
  );

  const owner = readOwnedOfstdHeaderClosure(SHARED_CODEC_PATH);
  assert.match(owner, /(?:class|struct)\s+CanonicalJsonValue\b/,
    '首个根因：唯一 C++ canonical JSON owner 只有 validator，缺少通用 owned typed value');
  assert.match(owner, /(?:class|struct)\s+CanonicalJsonTypeDescriptor\b/,
    '唯一 owner 必须用 descriptor 表达 struct/array/map/optional 与精确 scalar 类型');
  assert.match(owner, /\bdecodeCanonicalJsonValue\s*\(/,
    '唯一 owner 必须提供 descriptor-driven typed decode');
  assert.match(owner, /\bencodeCanonicalJsonValue\s*\(/,
    '唯一 owner 必须提供 descriptor-driven typed encode');

  for (const unit of compositeUnits) {
    const failures = [];
    const context = buildEmitContext({
      idl: unit.idl,
      requestedModuleName: unit.moduleName,
      sdkSurface: registry.modules[unit.moduleName].sdkSurface,
      sdkTargetIds: [],
      deliveryProfile: 'test_fixture',
      coreBinding: registry.modules[unit.moduleName].coreBinding,
    }, failures);
    assert.deepEqual(failures, [], `${unit.moduleName} typed adapter emit context 必须可构造`);
    const expectedSyncFunctions = expectedSyncFunctionsFromIdl(unit.idl);
    assert.deepEqual(context.syncFunctions.map((fn) => fn.name).sort(),
      expectedSyncFunctions.map((fn) => fn.name).sort(),
    `${unit.moduleName} Generator syncFunctions 必须与原 IDL async/asyncPublicMethod 规则一致`);
    const syncDirectBoundaryTypes = collectDirectNamedBoundaryTypesFromFunctions(expectedSyncFunctions, unit.idl.types ?? {});
    const glue = renderTemplate(CPP_CORE_GLUE_TEMPLATE, context, failures);
    assert.deepEqual(failures, [], `${unit.moduleName} typed adapter glue 必须可渲染`);
    const generatedCore = sdkTargets.templateGroups.core_cpp
      .map((template) => renderTemplate(template, context, failures)).join('\n');
    assert.deepEqual(failures, [], `${unit.moduleName} core_cpp template group 必须可整组渲染`);
    assert.match(generatedCore, /ofstd_canonical_json\.h/,
      `${unit.moduleName} generated typed adapter 必须 include 唯一 canonical codec owner`);
    assert.match(generatedCore, /ofsl::ofstd::decodeCanonicalJsonValue\s*\(/,
      `${unit.moduleName} generated adapter 必须委托共享 owner decode`);
    if (unit.hasCompositeOutput) {
      assert.match(generatedCore, /ofsl::ofstd::encodeCanonicalJsonValue\s*\(/,
        `${unit.moduleName} generated adapter 必须委托共享 owner encode`);
    }
    for (const typeName of unit.boundaryTypes) {
      assert.match(generatedCore, new RegExp(`\\bk${escapeRegExp(typeName)}CanonicalJsonDescriptor\\b`),
        `${unit.moduleName}.${typeName} 必须由 Generator 机械发射 descriptor`);
      if (registry.modules[unit.moduleName].coreBinding === 'generated_core_anchor'
        && syncDirectBoundaryTypes.has(typeName)) {
        assert.match(generatedCore, new RegExp(`\\bgeneratedCanonicalDecode${escapeRegExp(typeName)}\\s*\\(`),
          `${unit.moduleName}.${typeName} sync raw anchor 必须由唯一 generated bridge decode`);
        assert.match(generatedCore, new RegExp(`\\bgeneratedCanonicalEncode${escapeRegExp(typeName)}\\s*\\(`),
          `${unit.moduleName}.${typeName} sync raw anchor 必须由唯一 generated bridge encode`);
      }
    }
    const expectedAsyncInputs = collectExpectedAsyncDirectStructInputs(unit.idl);
    for (const expected of expectedAsyncInputs) {
      const fn = context.functions.find((candidate) => candidate.name === expected.functionName);
      assert.ok(fn, `${unit.moduleName}.${expected.functionName} 必须仍存在于 Generator context`);
      assert.equal(fn.isAsyncOperation, true, `${unit.moduleName}.${expected.functionName} 必须保留 async operation model`);
      assert.ok(fn.operationModel, `${unit.moduleName}.${expected.functionName} 必须保留原 operation model`);
      assert.equal(fn.generatedCoreAnchor, expected.generatedCoreAnchor,
        `${unit.moduleName}.${expected.functionName} 必须保留 IDL 声明的 Core anchor`);
      const param = fn.cAbi.params.find((candidate) => candidate.name === expected.parameterName);
      assert.ok(param, `${unit.moduleName}.${expected.functionName}.${expected.parameterName} 必须保留 C ABI 输入`);
      assert.equal(param.logicalType?.type, expected.typeName,
        `${unit.moduleName}.${expected.functionName}.${expected.parameterName} 必须保留 IDL direct struct 类型`);
      assert.equal(param.abiKind, 'utf8_json',
        `${unit.moduleName}.${expected.functionName}.${expected.parameterName} 必须保留 UTF-8 JSON carrier`);
      assert.equal(typeof param.cppCanonicalValidationDescriptor, 'string',
        `${unit.moduleName}.${expected.functionName}.${expected.parameterName} 必须生成 canonical descriptor`);
      assert.ok(param.cppCanonicalValidationDescriptor.length > 0,
        `${unit.moduleName}.${expected.functionName}.${expected.parameterName} canonical descriptor 不得为空`);
      const budget = expected.canonicalInputMaxBytes;
      assert.ok(Number.isSafeInteger(budget) && budget > 0,
        `${unit.moduleName}.${expected.functionName}.${expected.parameterName} 原始 IDL 必须声明正的 canonical byte budget`);
      assert.equal(param.cppCanonicalInputMaxBytes, budget,
        `${unit.moduleName}.${expected.functionName}.${expected.parameterName} context 必须保留原始 IDL budget`);

      const operationSection = context.operationGlueSections.find((section) => section.name === expected.functionName);
      assert.ok(operationSection, `${unit.moduleName}.${expected.functionName} 必须发射独立 async operation glue`);
      assert.ok(glue.includes(operationSection.text),
        `${unit.moduleName}.${expected.functionName} operation glue 必须进入 C API 模板输出`);
      assert.ok(generatedCore.includes(operationSection.text),
        `${unit.moduleName}.${expected.functionName} operation glue 必须进入 core_cpp 生成组`);
      assert.ok(operationSection.text.includes(`${param.cName}_len > ${budget}ULL`),
        `${unit.moduleName}.${expected.functionName}.${expected.parameterName} glue 必须执行精确输入字节上限`);
      assert.ok(operationSection.text.includes(`ofsl::ofstd::JsonBudget{${budget}ULL, ${budget}ULL, 64, 65'536}`),
        `${unit.moduleName}.${expected.functionName}.${expected.parameterName} glue 必须把原 budget 传给 JsonBudget`);
      assert.match(operationSection.text, new RegExp(
        `${escapeRegExp(param.cName)}_typed\\s*=\\s*ofsl::ofstd::decodeCanonicalJsonValue\\([\\s\\S]{0,600}${escapeRegExp(param.cppCanonicalValidationDescriptor)}`,
      ), `${unit.moduleName}.${expected.functionName}.${expected.parameterName} async input 必须经其原 descriptor operation-model 解码`);
      const anchorCall = `${expected.generatedCoreAnchor}(`;
      const anchorOffset = operationSection.text.indexOf(anchorCall);
      assert.notEqual(anchorOffset, -1, `${unit.moduleName}.${expected.functionName} async operation 必须保留 Core anchor 调用`);
      const anchorArguments = operationSection.text.slice(anchorOffset, anchorOffset + 512);
      assert.ok(anchorArguments.includes(`${param.cName}_typed`)
        && anchorArguments.includes(`${param.cName}_len`),
      `${unit.moduleName}.${expected.functionName}.${expected.parameterName} async decoded value 与长度必须传给对应 Core anchor`);
    }
    if (unit.moduleName === 'filesystem_io') {
      assert.deepEqual(expectedAsyncInputs
        .map((entry) => `${entry.functionName}.${entry.parameterName}:${entry.typeName}`).sort(), [
        'asyncRead.request:AsyncReadRequest',
        'asyncWrite.request:AsyncWriteRequest',
        'readFileAsync.request:AsyncReadRequest',
        'writeFileAsync.request:AsyncWriteRequest',
      ].sort(), 'filesystem_io 四个 async direct struct 输入必须保持原 descriptor operation-model 覆盖');
    }
    if (registry.modules[unit.moduleName].coreBinding === 'generated_core_anchor') {
      for (const fn of readFunctions(unit.idl).filter((candidate) => candidate.generatedCoreAnchor)) {
        assert.match(glue, new RegExp(`${escapeRegExp(fn.generatedCoreAnchor)}\\(`),
          `${unit.moduleName}.${fn.name} 必须继续由冻结 raw C carrier 调用 generatedCoreAnchor`);
      }
    }
  }

  const collections = compositeUnits.find((unit) => unit.moduleName === 'collections');
  const collectionsGlue = renderUnitGlue(registry, collections);
  const listSortBody = functionBody(collectionsGlue, 'ofsn_collections_list_sort');
  assert.match(listSortBody, /ofsl::collections::listSort\(list, list_len,[\s\S]*out_buf, out_cap, out_len\)/,
    'C ABI glue 必须保留 raw carrier 并原样调用冻结 generatedCoreAnchor');
  const listSortAnchor = anchorDeclaration(collectionsGlue, 'listSort');
  assert.match(listSortAnchor, /const uint8_t\* list[\s\S]*uint8_t\* out_buf[\s\S]*uint64_t out_cap[\s\S]*uint64_t\* out_len/,
    'generatedCoreAnchor 必须保留受保护的 raw C carrier/two-phase 签名');

  const collectionsCore = readUnitCoreSource('collections');
  const listSortAnchorBody = cppFunctionBody(collectionsCore, 'listSort', 'generatedCanonicalDecodeList');
  const decodeAt = listSortAnchorBody.indexOf('generatedCanonicalDecodeList(');
  const coreAt = listSortAnchorBody.indexOf('.listSort(');
  const encodeAt = listSortAnchorBody.indexOf('generatedCanonicalEncodeList(');
  assert.ok(decodeAt !== -1 && coreAt > decodeAt && encodeAt > coreAt,
    'raw Collections anchor 必须按 generated/shared decode → named typed Core → generated/shared encode 顺序执行');

  const filesystemMeta = compositeUnits.find((unit) => unit.moduleName === 'filesystem_meta');
  const filesystemMetaGlue = renderUnitGlue(registry, filesystemMeta);
  assert.match(
    filesystemMetaGlue,
    /generatedCanonicalEncodeListDirectoryResult\s*\(\s*const std::vector<DirectoryEntry>&/,
    'filesystem_meta.listDirectory 匿名 array 结果必须生成可供 Core anchor 复用的 typed canonical bridge',
  );

  const logger = compositeUnits.find((unit) => unit.moduleName === 'logger');
  const loggerGlue = renderUnitGlue(registry, logger);
  assert.doesNotMatch(loggerGlue, /\*input\.context\.size\(\)/,
    'optional map raising 不得因缺少括号而把解引用错误绑定到 size 返回值');
  assert.match(loggerGlue, /(?:\(\*input\.context\)|\(value\))\.size\(\)/,
    'optional map raising 必须先取得已解包的 map，再访问 size');

  for (const unit of compositeUnits) {
    for (const path of listFiles(resolve(repoRoot, `cpp/core/${unit.moduleName}`))) {
      if (!/\.(?:cpp|cc|cxx|h|hpp)$/.test(path)) continue;
      const source = readFileSync(path, 'utf8');
      assert.doesNotMatch(source, /\b(?:parseJson\w*|serializeJson\w*|quoteJson\w*|encodeJson\w*|decodeJson\w*)\s*\(/,
        `${unit.moduleName} Core 不得实现 unit-specific JSON parser/serializer：${relativePath(path)}`);
      assert.equal(hasJsonTokenLiteral(source), false,
        `${unit.moduleName} Core 不得维护 JSON token literal：${relativePath(path)}`);
    }
  }

  const targetRows = readTargetRows();
  const { frozenRows: frozenCurrentRows, retiredRows } = assertApprovedInventoryAdditions(targetRows, extractCurrentInventory().rows);
  const collectionsMethods = targetRows.filter((row) => row.contractUnit === 'collections' && row.kind === 'method');
  assert.deepEqual({
    current: frozenCurrentRows.length,
    retired: retiredRows.length,
    target: targetRows.length,
    collectionsRetain: collectionsMethods.filter((row) => row.action === 'move').length,
    collectionsDelete: collectionsMethods.filter((row) => row.action === 'delete').length,
    generatedCoreAnchor: readJson('reports/migrations/v2/target-readback.json').generatedCoreAnchor?.count,
  }, {
    current: 192,
    retired: 159,
    target: 351,
    collectionsRetain: 19,
    collectionsDelete: 24,
    generatedCoreAnchor: 235,
  }, 'typed adapter 修正不得改变冻结契约计数（RFC-0046 退役 Logger.logWrite，RFC-0053 退役 158 项拆分迁移声明）');

  assertCppNegativeExponentOracleParity();
});

function assertApprovedInventoryAdditions(targetRows, currentRows, expectation = buildSourceTargetExpectation()) {
  assert.equal(sha256OfCanonicalJson(currentRows.map(toSpecRow)), expectation.materializedCurrentRowsDigest,
    'typed adapter inventory 必须绑定已批准的完整当前源码，拒绝未审新增和 owner 漂移');
  const retiredIdList = readCurrentSourceApprovalDigest().retiredHistoricalRowIds;
  assert.deepEqual([...retiredIdList].sort(), [...EXPECTED_RETIRED_HISTORICAL_ROW_IDS].sort(),
    '仅允许退役 RFC-0046 Logger.logWrite 与 RFC-0053 已批准 158 项历史声明（共 159 项）');
  const retiredIds = new Set(retiredIdList);
  const retiredRows = targetRows.filter((row) => retiredIds.has(row.rowId));
  assert.equal(retiredRows.length, retiredIds.size, '所有已退役历史声明必须存在于冻结 351 targetRows');
  for (const row of retiredRows) {
    assert.equal(resolveTargetSourceRow(row, currentRows), null, `已退役声明不得再映射到 live source：${row.rowId}`);
  }
  const activeTargetRows = targetRows.filter((row) => !retiredIds.has(row.rowId));
  const frozenIds = new Set(activeTargetRows.map((row) => resolveTargetSourceRow(row, currentRows)?.rowId));
  const frozenRows = currentRows.filter((row) => frozenIds.has(row.rowId));
  const historicalCoverage = rebindTargetSourceCoordinates(activeTargetRows, frozenRows);
  validateTargetCoverage(historicalCoverage.rows, frozenRows);

  // 历史只重绑四个源码坐标，增量及公开语义继续由唯一 current-source-approval 审核。
  const approvedIds = expectation.rows.filter((row) => !row.reviewProvenance.isHistorical)
    .map((row) => row.rowId).sort();
  const additions = currentRows.filter((row) => !frozenIds.has(row.rowId));
  assert.deepEqual(additions.map((row) => row.rowId).sort(), approvedIds,
    '冻结 351 项以外只能包含 current-source-approval 已批准的源码增量');
  return { frozenRows, retiredRows };
}

test('typed adapter inventory 拒绝未审新增与已批准增量的 owner 漂移', () => {
  const targetRows = readTargetRows();
  const currentRows = extractCurrentInventory().rows;
  const expectation = buildSourceTargetExpectation();
  const addedRow = currentRows.find((row) => row.rowId === 'crypto_stream:method:CryptoStream.aeadStreamCreate');
  assert.ok(addedRow, '负例必须命中真实已批准增量');
  const unapproved = [...currentRows, { ...addedRow, rowId: 'crypto_stream:method:CryptoStream.unapprovedStreamCreate' }];
  const ownerDrift = currentRows.map((row) => row === addedRow
    ? { ...row, publicOwner: 'crypto_stream.UnapprovedStream' }
    : row);
  for (const rows of [unapproved, ownerDrift]) {
    assert.throws(() => assertApprovedInventoryAdditions(targetRows, rows, expectation),
      /inventory 必须绑定已批准的完整当前源码/);
  }
});

function describeCompositeUnit(registry, moduleName) {
  const idl = readJson(registry.modules[moduleName].idl);
  const boundaryTypes = new Set();
  const directNamedBoundaryTypes = new Set();
  let hasCompositeOutput = false;
  for (const service of Object.values(idl.services ?? {})) {
    for (const fn of Object.values(service.functions ?? {})) {
      if (fn.action === 'delete') continue;
      for (const param of fn.params ?? []) {
        collectDirectNamedBoundaryType(param.type, idl.types ?? {}, directNamedBoundaryTypes);
        collectBoundaryTypes(param.type, idl.types ?? {}, boundaryTypes);
      }
      const outputTypes = new Set();
      collectDirectNamedBoundaryType(fn.returns, idl.types ?? {}, directNamedBoundaryTypes);
      collectBoundaryTypes(fn.returns, idl.types ?? {}, outputTypes);
      if (outputTypes.size !== 0) hasCompositeOutput = true;
      for (const typeName of outputTypes) boundaryTypes.add(typeName);
    }
  }
  return { moduleName, idl, boundaryTypes, directNamedBoundaryTypes, hasCompositeOutput };
}

function collectDirectNamedBoundaryType(type, types, output) {
  if (type && typeof type === 'object' && types[type.type]?.kind === 'struct') output.add(type.type);
}

function collectDirectNamedBoundaryTypesFromFunctions(functions, types) {
  const output = new Set();
  for (const fn of functions) {
    for (const param of fn.params ?? []) {
      collectDirectNamedBoundaryType(param.type, types, output);
    }
    collectDirectNamedBoundaryType(fn.returns, types, output);
  }
  return output;
}

function expectedSyncFunctionsFromIdl(idl) {
  return readFunctions(idl).filter((fn) => fn.attributes?.async !== true
    || typeof fn.asyncPublicMethod === 'string');
}

function collectExpectedAsyncDirectStructInputs(idl) {
  const output = [];
  for (const service of Object.values(idl.services ?? {})) {
    for (const [functionName, fn] of Object.entries(service.functions ?? {})) {
      if (fn.action === 'delete' || fn.attributes?.async !== true
        || typeof fn.generatedCoreAnchor !== 'string') continue;
      for (const param of fn.params ?? []) {
        const typeName = param.type?.type;
        if (idl.types?.[typeName]?.kind !== 'struct') continue;
        output.push({
          functionName,
          parameterName: param.name,
          typeName,
          generatedCoreAnchor: fn.generatedCoreAnchor,
          canonicalInputMaxBytes: fn.attributes?.canonical_input_max_bytes,
        });
      }
    }
  }
  return output;
}

function readFunctions(idl) {
  return Object.values(idl.services ?? {}).flatMap((service) => Object.entries(service.functions ?? {})
    .filter(([, fn]) => fn.action !== 'delete')
    .map(([name, fn]) => ({ name, ...fn })));
}

function collectBoundaryTypes(type, types, output, seen = new Set()) {
  if (!type || typeof type !== 'object') return;
  if (['array', 'set', 'map', 'optional'].includes(type.type)) {
    for (const key of ['items', 'item', 'key', 'value']) {
      collectBoundaryTypes(type[key], types, output, seen);
    }
    return;
  }
  const definition = types[type.type];
  if (!definition || seen.has(type.type)) return;
  seen.add(type.type);
  if (definition.kind === 'struct') output.add(type.type);
  for (const field of definition.fields ?? []) collectBoundaryTypes(field.type, types, output, seen);
}

function renderUnitGlue(registry, unit) {
  const failures = [];
  const context = buildEmitContext({
    idl: unit.idl,
    requestedModuleName: unit.moduleName,
    sdkSurface: registry.modules[unit.moduleName].sdkSurface,
    sdkTargetIds: [],
    deliveryProfile: 'test_fixture',
    coreBinding: registry.modules[unit.moduleName].coreBinding,
  }, failures);
  assert.deepEqual(failures, []);
  const glue = renderTemplate(CPP_CORE_GLUE_TEMPLATE, context, failures);
  assert.deepEqual(failures, []);
  return glue;
}

function functionBody(source, cName) {
  const start = source.indexOf(`ofsn_status_t ${cName}(`);
  assert.notEqual(start, -1, `缺少 ${cName}`);
  const next = source.indexOf('\nofsn_status_t ', start + 1);
  return source.slice(start, next === -1 ? source.length : next);
}

function anchorDeclaration(source, name) {
  const match = source.match(new RegExp(`ofsn_status_t\\s+${escapeRegExp(name)}\\s*\\([^;]+;`));
  assert.ok(match, `缺少 Core-facing anchor declaration：${name}`);
  return match[0];
}

function listFiles(directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = resolve(directory, name);
    return statSync(path).isDirectory() ? listFiles(path) : [path];
  });
}

function readOwnedOfstdHeaderClosure(entryPath) {
  const ownerRoot = resolve(repoRoot, 'cpp/core/ofstd');
  const pending = [resolve(entryPath)];
  const visited = new Set();
  const sources = [];
  const maxHeaders = 32;

  while (pending.length > 0) {
    const currentPath = pending.shift();
    const relation = relative(ownerRoot, currentPath);
    if (relation.startsWith('..') || relation.includes(':') || !/\.(?:h|hpp)$/u.test(currentPath)) {
      continue;
    }
    if (visited.has(currentPath)) continue;
    assert.ok(visited.size < maxHeaders,
      `canonical JSON owner include 闭包超过 ${maxHeaders} 个受管头文件，必须显式收敛`);
    visited.add(currentPath);
    const source = readFileSync(currentPath, 'utf8');
    sources.push(source);
    for (const match of source.matchAll(/^\s*#include\s+"([^"]+)"/gmu)) {
      const includedPath = resolve(currentPath, '..', match[1]);
      const includedRelation = relative(ownerRoot, includedPath);
      if (!includedRelation.startsWith('..') && !includedRelation.includes(':')) {
        pending.push(includedPath);
      }
    }
  }

  assert.ok(sources.length > 0, 'canonical JSON owner include 闭包不得为空');
  return sources.join('\n');
}

function readUnitCoreSource(moduleName) {
  return listFiles(resolve(repoRoot, `cpp/core/${moduleName}`))
    .filter((path) => /\.(?:cpp|cc|cxx|h|hpp)$/.test(path))
    .map((path) => readFileSync(path, 'utf8')).join('\n');
}

function cppFunctionBody(source, name, requiredSnippet) {
  const matcher = new RegExp(`\\b${escapeRegExp(name)}\\s*\\(`, 'g');
  for (const match of source.matchAll(matcher)) {
    const open = source.indexOf('{', match.index);
    const semicolon = source.indexOf(';', match.index);
    if (open === -1 || (semicolon !== -1 && semicolon < open)) continue;
    let depth = 0;
    for (let index = open; index < source.length; index += 1) {
      if (source[index] === '{') depth += 1;
      if (source[index] === '}') depth -= 1;
      if (depth === 0) {
        const body = source.slice(match.index, index + 1);
        if (body.includes(requiredSnippet)) return body;
        break;
      }
    }
  }
  assert.fail(`缺少包含 ${requiredSnippet} 的 ${name} 实现`);
}

function hasJsonTokenLiteral(source) {
  return source.split(/\r?\n/).some((line) => {
    const code = line.replace(/\/\/.*$/, '');
    return ['{\\"', '[\\"', '\\":', ',\\"', '\\"}'].some((token) => code.includes(token));
  });
}

function readTargetRows() {
  const directory = resolve(repoRoot, 'tests/migration/v2/target-decisions');
  return readdirSync(directory).filter((name) => name.endsWith('.jsonl')).sort()
    .flatMap((name) => readFileSync(resolve(directory, name), 'utf8').split('\n').filter(Boolean).map(JSON.parse));
}

function relativePath(path) {
  return path.slice(repoRoot.length + 1).replaceAll('\\', '/');
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function assertCppNegativeExponentOracleParity() {
  const vectors = [
    { type: 'float32', canonical: '1e-45' },
    { type: 'float64', canonical: '1e-7' },
  ];
  const expected = vectors.map(({ type, canonical }) => {
    const typeRef = { type };
    const options = { profile: 'v2' };
    const decoded = decodeOfslCanonicalJson(typeRef, canonical, options);
    return encodeOfslCanonicalJson(typeRef, decoded, options);
  });
  assert.deepEqual(expected, vectors.map((vector) => vector.canonical),
    'TS runtime oracle 必须确认两个负指数拼写为 canonical');

  const tempDir = mkRepoTempDir(repoRoot, ['tests', 'v2-cpp-canonical-typed-adapter'], 'negative-exponent');
  const source = resolve(tempDir, 'negative_exponent.cpp');
  const executable = resolve(tempDir, process.platform === 'win32'
    ? 'negative_exponent.exe'
    : 'negative_exponent');
  writeFileSync(source, `
#include "cpp/core/ofstd/ofstd_canonical_json.h"

#include <exception>
#include <iostream>
#include <string>

namespace {
std::string roundTrip(const char* input, const ofsl::ofstd::CanonicalJsonTypeDescriptor& descriptor) {
  const std::string text(input);
  const ofsl::ofstd::ByteStorage carrier(text.begin(), text.end());
  const auto typed = ofsl::ofstd::decodeCanonicalJsonValue(carrier, descriptor);
  const auto encoded = ofsl::ofstd::encodeCanonicalJsonValue(typed, descriptor);
  return {encoded.begin(), encoded.end()};
}
}  // namespace

int main() {
  try {
    std::cout << roundTrip("1e-45", ofsl::ofstd::kCanonicalJsonFloat32Descriptor) << '\\n';
    std::cout << roundTrip("1e-7", ofsl::ofstd::kCanonicalJsonFloat64Descriptor) << '\\n';
    return 0;
  } catch (const std::exception& error) {
    std::cerr << error.what() << '\\n';
    return 1;
  }
}
  `, 'utf8');

  try {
    const result = runNativeFixture({
      cwd: tempDir,
      sources: [source, resolve(repoRoot, 'cpp/runtime/ofsn_runtime.cpp')],
      includeDirectories: [repoRoot],
      output: executable,
      label: 'C++ typed adapter 负指数 oracle',
      compileTimeout: 60_000,
      runTimeout: 30_000,
    });
    assert.equal(result.compile.status, 0, subprocessFailure('C++ typed adapter 编译失败', result.compile));
    assert.ok(result.run, 'C++ typed adapter 编译成功后必须执行产物');
    assert.equal(result.run.status, 0, subprocessFailure('C++ typed adapter runtime 失败', result.run));
    assert.deepEqual(result.run.stdout.trim().split(/\r?\n/), expected,
      'C++ typed adapter 的 float32/float64 负指数 canonical 拼写必须与 TS runtime oracle 一致');
  } finally {
    cleanupRepoTempDir(repoRoot, tempDir);
  }
}

function subprocessFailure(label, result) {
  return [label, result.error?.message, result.stdout, result.stderr].filter(Boolean).join('\n');
}
