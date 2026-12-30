import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { readJson, readRepositoryVersion } from '../../scripts/lib/ofsl-contract-utils.mjs';
import { buildEmitContext } from '../../scripts/generator/lib/emit-context.mjs';
import { buildCppMatrixMainModel } from '../../scripts/generator/lib/emit-context-cpp-matrix.mjs';
import { CPP_MATRIX_MAIN_PART_LIMIT_BYTES, renderCppMatrixMainPlans } from '../../scripts/generator/lib/cpp-matrix-main-sharding.mjs';
import { expandTemplates } from '../../scripts/generator/lib/expand-templates.mjs';
import { planArtifacts } from '../../scripts/generator/lib/plan-artifacts.mjs';
import { renderTemplate } from '../../scripts/generator/lib/template-renderer.mjs';

function buildPlatformContext(failures) {
  const registry = readJson('ofsl/registry/modules.json');
  const idl = readJson('ofsl/idl/platform/platform.json');
  return buildEmitContext({
    idl,
    requestedModuleName: 'platform',
    sdkSurface: registry.modules.platform.sdkSurface,
    sdkTargetIds: ['cpp_sdk'],
    deliveryProfile: 'module',
    coreBinding: registry.modules.platform.coreBinding,
  }, failures);
}

function matrixTemplate(failures, outputRoot = '.') {
  const plans = planArtifacts(expandTemplates({
    moduleName: 'platform',
    sdkSurface: 'Platform',
    sdkTargetIds: ['cpp_sdk'],
    deliveryProfile: 'module',
    failures,
  }), outputRoot, failures);
  return plans.find(({ templatePath }) => templatePath.endsWith('/MatrixMain.cpp.ejs'));
}

test('active cpp_sdk v2 canonical JSON value API emits a shared MatrixMain driver', () => {
  const failures = [];
  const plan = matrixTemplate(failures);
  assert.deepEqual(failures, []);
  assert.ok(plan, 'cpp_sdk must register the shared MatrixMain template');

  const context = buildPlatformContext(failures);
  assert.deepEqual(failures, []);
  const source = renderTemplate(plan.templatePath, context, failures);
  assert.deepEqual(failures, []);
  assert.match(source, /json_line_driver\.h/);
  assert.match(source, /ofsn_runtime_info\(/);
  assert.doesNotMatch(source, /_with_auth/);
  assert.match(source, /invokeTwoPhase/);
});

test('MatrixMain headers resolve through target include paths for default and isolated output roots', () => {
  const failures = [];
  const defaultPlan = matrixTemplate(failures, `dist/windows-x64/dev-${readRepositoryVersion()}`);
  const isolatedPlan = matrixTemplate(failures, 'temp/config-uri-candidates-20261205/shared-intake');
  assert.deepEqual(failures, []);
  assert.ok(defaultPlan && isolatedPlan);
  assert.equal(defaultPlan.relativeOutputPath, isolatedPlan.relativeOutputPath);
  assert.notEqual(defaultPlan.outputPath, isolatedPlan.outputPath);

  const context = buildPlatformContext(failures);
  const defaultSource = renderTemplate(defaultPlan.templatePath, context, failures);
  const isolatedSource = renderTemplate(isolatedPlan.templatePath, context, failures);
  assert.deepEqual(failures, []);
  assert.equal(defaultSource, isolatedSource);
  assert.match(defaultSource, /#include "json_line_driver\.h"/);
  assert.match(defaultSource, /#include "ofsn_platform\.h"/);
  assert.doesNotMatch(defaultSource, /#include "\.\.\/\.\.\/\.\.\/(?:tests\/framework\/native|cpp\/c_api)/);
  assert.match(
    readFileSync('cmake/ofsl-native-module.cmake', 'utf8'),
    /target_include_directories\(\$\{_module_cpp_test_target\} PRIVATE "\$\{OFSL_ROOT\}\/tests\/framework\/native"\)/,
  );
});

test('independent v2 canonical JSON auth fixture uses context, two phases, and one shared loop', () => {
  const failures = [];
  const model = buildCppMatrixMainModel({
    moduleName: 'matrix_fixture',
    isV2: true,
    functions: [{
      name: 'readValue',
      isAsyncOperation: false,
      cAbi: {
        cName: 'ofsn_matrix_fixture_read_value',
        requiresAuth: true,
        params: [{ name: 'query', abiKind: 'utf8_json' }],
        explicitOutParams: [],
        returns: { abiKind: 'utf8_json' },
      },
    }, {
      name: 'readOtherValue',
      isAsyncOperation: false,
      cAbi: {
        cName: 'ofsn_matrix_fixture_read_other_value',
        requiresAuth: true,
        params: [{ name: 'query', abiKind: 'utf8_json' }],
        explicitOutParams: [],
        returns: { abiKind: 'utf8_json' },
      },
    }],
  });
  const source = renderTemplate('generator/templates/cpp_sdk/MatrixMain.cpp.ejs', {
    idl: { module: 'matrix_fixture' },
    moduleName: 'matrix_fixture',
    cppMatrixMain: model,
  }, failures);
  assert.deepEqual(failures, []);
  assert.equal(model.supported, true);
  assert.match(source, /ContextHandle::fromRequest/);
  assert.match(source, /ofsn_matrix_fixture_read_value\(\s*context\.native\(\),/s);
  assert.doesNotMatch(source, /_with_auth/);
  assert.match(source, /invokeTwoPhase/);
  assert.equal((source.match(/std::getline\(/g) ?? []).length, 1);
});

test('independent v2 canonical JSON fixture supports multiple JSON carriers in IDL order', () => {
  const failures = [];
  const model = buildCppMatrixMainModel({
    moduleName: 'matrix_fixture',
    isV2: true,
    functions: [{
      name: 'readPair',
      isAsyncOperation: false,
      cAbi: {
        cName: 'ofsn_matrix_fixture_read_pair',
        requiresAuth: true,
        params: [
          { name: 'first', abiKind: 'utf8_json' },
          { name: 'second', abiKind: 'utf8_json' },
        ],
        explicitOutParams: [],
        returns: { abiKind: 'utf8_json' },
      },
    }],
  });
  const source = renderTemplate('generator/templates/cpp_sdk/MatrixMain.cpp.ejs', {
    idl: { module: 'matrix_fixture' },
    moduleName: 'matrix_fixture',
    cppMatrixMain: model,
  }, failures);
  assert.deepEqual(failures, []);
  assert.equal(model.supported, true);
  assert.equal(model.methods[0].supported, true);
  assert.deepEqual(model.methods[0].inputParams.map((input) => input.nameLiteral), ['"first"', '"second"']);
  assert.match(source, /const auto input0Document = jsonline::toJson\(request\.arg\("first"\)\);/);
  assert.match(source, /const auto input1Document = jsonline::toJson\(request\.arg\("second"\)\);/);
  const firstCarrier = source.indexOf('input0.empty() ? nullptr : input0.data()');
  const secondCarrier = source.indexOf('input1.empty() ? nullptr : input1.data()');
  assert.ok(firstCarrier >= 0, 'first JSON carrier must be passed to the C ABI');
  assert.ok(secondCarrier > firstCarrier, 'JSON carriers must be passed in IDL order');
  assert.match(source, /ofsn_matrix_fixture_read_pair\(\s*context\.native\(\),\s*input0\.empty\(\) \? nullptr : input0\.data\(\),\s*static_cast<std::uint64_t>\(input0\.size\(\)\),\s*input1\.empty\(\) \? nullptr : input1\.data\(\),/s);
  assert.doesNotMatch(source, /_with_auth/);
});

test('unsupported C++ matrix shape emits a fail-closed driver in an independent fixture', () => {
  const failures = [];
  const model = buildCppMatrixMainModel({
    moduleName: 'matrix_fixture',
    isV2: true,
    functions: [{
      name: 'scalarValue',
      isAsyncOperation: false,
      cAbi: {
        cName: 'ofsn_matrix_fixture_scalar_value',
        params: [{ abiKind: 'scalar' }],
        explicitOutParams: [],
        returns: { abiKind: 'scalar' },
      },
    }],
  });
  const source = renderTemplate('generator/templates/cpp_sdk/MatrixMain.cpp.ejs', {
    idl: { module: 'matrix_fixture' },
    moduleName: 'matrix_fixture',
    cppMatrixMain: model,
  }, failures);
  assert.deepEqual(failures, []);
  assert.equal(model.supported, false);
  assert.match(source, /OFSN_ERR_NOT_SUPPORTED/);
  assert.doesNotMatch(source, /ofsn_matrix_fixture_scalar_value\(/);
});

test('one unsupported C++ matrix method does not disable supported methods', () => {
  const failures = [];
  const model = buildCppMatrixMainModel({
    moduleName: 'matrix_fixture',
    isV2: true,
    functions: [{
      name: 'readValue',
      isAsyncOperation: false,
      cAbi: {
        cName: 'ofsn_matrix_fixture_read_value',
        requiresAuth: true,
        params: [{ name: 'query', abiKind: 'utf8_json' }],
        explicitOutParams: [],
        returns: { abiKind: 'utf8_json' },
      },
    }, {
      name: 'scalarValue',
      isAsyncOperation: false,
      cAbi: {
        cName: 'ofsn_matrix_fixture_scalar_value',
        params: [{ name: 'value', abiKind: 'scalar' }],
        explicitOutParams: [],
        returns: { abiKind: 'scalar' },
      },
    }],
  });
  const source = renderTemplate('generator/templates/cpp_sdk/MatrixMain.cpp.ejs', {
    idl: { module: 'matrix_fixture' },
    moduleName: 'matrix_fixture',
    cppMatrixMain: model,
  }, failures);
  assert.deepEqual(failures, []);
  assert.equal(model.supported, true);
  assert.deepEqual(model.methods.map((method) => method.supported), [true, false]);
  assert.match(source, /ofsn_matrix_fixture_read_value\(/);
  assert.doesNotMatch(source, /ofsn_matrix_fixture_scalar_value\(/);
  assert.match(source, /generated matrix driver does not support this C ABI shape/);
});

test('large v2 C++ MatrixMain splits dispatch at the 40,000-byte artifact limit', () => {
  const functions = Array.from({ length: 160 }, (_, index) => ({
    name: `readValue${String(index).padStart(3, '0')}`,
    isAsyncOperation: false,
    cAbi: {
      cName: `ofsn_matrix_fixture_read_value_${String(index).padStart(3, '0')}`,
      requiresAuth: true,
      params: [{ name: 'query', abiKind: 'utf8_json' }],
      explicitOutParams: [],
      returns: { abiKind: 'utf8_json' },
    },
  }));
  const model = buildCppMatrixMainModel({
    moduleName: 'matrix_fixture',
    isV2: true,
    functions,
  });
  const context = {
    idl: { module: 'matrix_fixture' },
    moduleName: 'matrix_fixture',
    isV2: true,
    cppMatrixMain: model,
  };
  const plan = {
    templatePath: 'generator/templates/cpp_sdk/MatrixMain.cpp.ejs',
    relativeOutputPath: 'dist/cpp_sdk/matrix_fixture/MatrixMain.cpp',
    outputPath: 'dist/cpp_sdk/matrix_fixture/MatrixMain.cpp',
  };
  const failures = [];
  const unsharded = renderTemplate(plan.templatePath, context, failures);
  assert.deepEqual(failures, []);
  assert.ok(Buffer.byteLength(unsharded, 'utf8') >= CPP_MATRIX_MAIN_PART_LIMIT_BYTES,
    'fixture must exceed the artifact limit before the sharding pass');

  const artifacts = renderCppMatrixMainPlans(plan, context, failures);
  assert.deepEqual(failures, []);
  assert.ok(artifacts.length > 2, 'oversized driver should emit an aggregate and dispatch parts');
  assert.ok(artifacts.every((artifact) => Buffer.byteLength(artifact.text, 'utf8') < CPP_MATRIX_MAIN_PART_LIMIT_BYTES),
    'aggregate and every part must remain below the artifact limit');

  const aggregate = artifacts.find((artifact) => artifact.relativeOutputPath.endsWith('/MatrixMain.cpp'));
  const dispatchParts = artifacts.filter((artifact) => /MatrixMain\.part-\d{3}\.inc$/u.test(artifact.relativeOutputPath));
  assert.ok(aggregate, 'sharding must preserve the canonical MatrixMain entry file');
  assert.ok(dispatchParts.length > 1, 'large dispatch must split across multiple parts');
  for (const [index] of dispatchParts.entries()) {
    const include = `#include "MatrixMain.part-${String(index).padStart(3, '0')}.inc"`;
    assert.ok(aggregate.text.includes(include), `aggregate must include dispatch part ${index}`);
  }
  const emittedSymbols = dispatchParts.flatMap((part) => [...part.text.matchAll(/ofsn_matrix_fixture_read_value_\d{3}\(/gu)]
    .map(([symbol]) => symbol.slice(0, -1)));
  assert.deepEqual(emittedSymbols.sort(), functions.map((fn) => fn.cAbi.cName).sort(),
    'each modeled C ABI method must appear exactly once across dispatch parts');
});

test('shared C++ MatrixMain dispatches typed scalar/struct/resource/void metadata without method special cases', () => {
  const failures = [];
  const functions = [
    {
      name: 'readUint64',
      isAsyncOperation: false,
      operationModel: null,
      cAbi: {
        cName: 'ofsn_transport_fixture_read_uint64',
        requiresAuth: false,
        params: [{
          name: 'value',
          abiKind: 'scalar',
          logicalType: { type: 'uint64' },
          scalarDescriptor: { name: 'uint64', cType: 'uint64_t' },
          cDecls: ['uint64_t value'],
        }],
        explicitOutParams: [],
        returns: {
          abiKind: 'scalar',
          logicalType: { type: 'uint64' },
          scalarDescriptor: { name: 'uint64', cType: 'uint64_t' },
          cDecls: ['uint64_t* out_value'],
        },
      },
    },
    {
      name: 'echoDocument',
      isAsyncOperation: false,
      operationModel: null,
      cAbi: {
        cName: 'ofsn_transport_fixture_echo_document',
        requiresAuth: false,
        params: [{
          name: 'document',
          abiKind: 'utf8_json',
          logicalType: { type: 'Document' },
          cDecls: ['const uint8_t* document', 'uint64_t document_len'],
        }],
        explicitOutParams: [],
        returns: { abiKind: 'utf8_json', logicalType: { type: 'Document' }, cDecls: ['uint8_t* out_buf', 'uint64_t out_cap', 'uint64_t* out_len'] },
      },
    },
    {
      name: 'createHandle',
      isAsyncOperation: false,
      operationModel: null,
      cAbi: {
        cName: 'ofsn_transport_fixture_create_handle',
        requiresAuth: false,
        params: [],
        explicitOutParams: [],
        returns: { abiKind: 'resource', resourceName: 'Handle', cDecls: ['ofsn_transport_fixture_handle_t** out_handle'] },
        resourceLifecycle: 'create',
        resourceLifecycleResourceName: 'Handle',
      },
    },
    {
      name: 'destroyHandle',
      isAsyncOperation: false,
      operationModel: null,
      cAbi: {
        cName: 'ofsn_transport_fixture_destroy_handle',
        requiresAuth: false,
        params: [{
          name: 'handle',
          abiKind: 'resource',
          resourceName: 'Handle',
          logicalType: { type: 'Handle' },
          cDecls: ['ofsn_transport_fixture_handle_t* handle'],
        }],
        explicitOutParams: [],
        returns: { abiKind: 'void', logicalType: { type: 'void' }, cDecls: [] },
        resourceLifecycle: 'destroy',
        resourceLifecycleResourceName: 'Handle',
      },
    },
    {
      name: 'ping',
      isAsyncOperation: false,
      operationModel: null,
      cAbi: {
        cName: 'ofsn_transport_fixture_ping',
        requiresAuth: false,
        params: [],
        explicitOutParams: [],
        returns: { abiKind: 'void', logicalType: { type: 'void' }, cDecls: [] },
      },
    },
  ];
  const model = buildCppMatrixMainModel({
    moduleName: 'transport_fixture',
    isV2: true,
    functions,
    resourceModels: [{
      name: 'Handle',
      cType: 'ofsn_transport_fixture_handle_t',
      destroyCName: 'ofsn_transport_fixture_destroy_handle',
      destroyAuthorizedCName: 'ofsn_transport_fixture_destroy_handle',
      lifecycle: { create: 'createHandle', destroy: 'destroyHandle' },
    }],
    namedTypeModels: {
      Document: {
        kind: 'struct',
        fields: [
          { name: 'counter', logicalType: { type: 'uint64' } },
          { name: 'label', logicalType: { type: 'string' } },
        ],
      },
      Handle: { kind: 'resource', lifecycle: { create: 'createHandle', destroy: 'destroyHandle' } },
    },
  });
  const source = renderTemplate('generator/templates/cpp_sdk/MatrixMain.cpp.ejs', {
    idl: { module: 'transport_fixture' },
    moduleName: 'transport_fixture',
    cppMatrixMain: model,
  }, failures);
  assert.deepEqual(failures, []);
  assert.equal(model.supported, true);
  assert.deepEqual(model.methods.map((method) => method.supported), [true, true, true, true, true]);
  assert.match(source, /ResourceStore/);
  assert.match(source, /resourceEnvelope/);
  assert.match(source, /asU64\(request\.arg\("value"\)\)/);
  assert.match(source, /toCanonicalJson\(request\.arg\("document"\)\)/);
  assert.match(source, /tagCanonicalJson\(/);
  assert.match(source, /successJson\(jsonline::JsonValue::null\(\)\)/);
  assert.match(source, /lookupOrNull<ofsn_transport_fixture_handle_t>\(request\.arg\("handle"\), "Handle"\)/);
  assert.match(source, /resources\.consume\(request\.arg\("handle"\), "Handle"\)/);
  assert.match(source, /resources\.insert\(outputHandle, "Handle"/);
  assert.match(source, /destroyHandle/);
});

test('shared C++ MatrixMain projects null resources to nullptr and preserves C ABI error ownership', () => {
  const failures = [];
  const model = buildCppMatrixMainModel({
    moduleName: 'transport_fixture',
    isV2: true,
    functions: [{
      name: 'destroyHandle',
      isAsyncOperation: false,
      operationModel: null,
      cAbi: {
        cName: 'ofsn_transport_fixture_destroy_handle',
        requiresAuth: false,
        params: [{
          name: 'handle',
          abiKind: 'resource',
          resourceName: 'Handle',
          logicalType: { type: 'Handle' },
          cDecls: ['ofsn_transport_fixture_handle_t* handle'],
        }],
        explicitOutParams: [],
        returns: { abiKind: 'void', logicalType: { type: 'void' }, cDecls: [] },
        resourceLifecycle: 'destroy',
        resourceLifecycleResourceName: 'Handle',
      },
    }],
    resourceModels: [{
      name: 'Handle',
      cType: 'ofsn_transport_fixture_handle_t',
      destroyCName: 'ofsn_transport_fixture_destroy_handle',
      lifecycle: { create: 'createHandle', destroy: 'destroyHandle' },
    }],
  });
  const source = renderTemplate('generator/templates/cpp_sdk/MatrixMain.cpp.ejs', {
    idl: { module: 'transport_fixture' },
    moduleName: 'transport_fixture',
    cppMatrixMain: model,
  }, failures);
  assert.deepEqual(failures, []);
  assert.equal(model.methods[0].supported, true);
  assert.match(source, /lookupOrNull<ofsn_transport_fixture_handle_t>\(request\.arg\("handle"\), "Handle"\)/);
  assert.match(source, /if \(status != OFSN_OK\) return jsonline::errorResponse\("transport_fixture", status\);/);
  assert.match(source, /resources\.consume\(request\.arg\("handle"\), "Handle"\);/);
  assert.match(readFileSync('tests/framework/native/json_line_driver.h', 'utf8'), /if \(value\.kind == JsonValue::Kind::null_value\) return nullptr;/);
  assert.match(readFileSync('tests/framework/native/json_line_driver.h', 'utf8'), /if \(value\.kind == JsonValue::Kind::null_value\) return;/);
});

test('shared C++ MatrixMain rejects explicit scalar out parameters until result serialization is defined', () => {
  const failures = [];
  const model = buildCppMatrixMainModel({
    moduleName: 'transport_fixture',
    isV2: true,
    functions: [{
      name: 'readWithOut',
      isAsyncOperation: false,
      cAbi: {
        cName: 'ofsn_transport_fixture_read_with_out',
        params: [{
          name: 'value',
          abiKind: 'scalar',
          logicalType: { type: 'uint8' },
          scalarDescriptor: { name: 'uint8', width: 8, signed: false, cType: 'uint8_t' },
        }],
        explicitOutParams: [{
          name: 'outValue',
          abiKind: 'scalar',
          logicalType: { type: 'uint16' },
          scalarDescriptor: { name: 'uint16', width: 16, signed: false, cType: 'uint16_t' },
        }],
        returns: { abiKind: 'void', logicalType: { type: 'void' } },
      },
    }],
  });
  const source = renderTemplate('generator/templates/cpp_sdk/MatrixMain.cpp.ejs', {
    idl: { module: 'transport_fixture' },
    moduleName: 'transport_fixture',
    cppMatrixMain: model,
  }, failures);
  assert.deepEqual(failures, []);
  assert.equal(model.supported, false);
  assert.doesNotMatch(source, /ofsn_transport_fixture_read_with_out\(/);
  assert.match(source, /OFSN_ERR_NOT_SUPPORTED/);
});

test('shared C++ MatrixMain forwards optional return presence after scalar and JSON output carriers', () => {
  const failures = [];
  const model = buildCppMatrixMainModel({
    moduleName: 'signature_fixture',
    isV2: true,
    functions: [{
      name: 'maybeDocument',
      isAsyncOperation: false,
      operationModel: null,
      cAbi: {
        cName: 'ofsn_signature_fixture_maybe_document',
        params: [],
        explicitOutParams: [],
        returns: {
          abiKind: 'utf8_json',
          logicalType: { type: 'optional', item: { type: 'Document' } },
          isOptionalReturn: true,
          cDecls: ['uint8_t* out_buf', 'uint64_t out_cap', 'uint64_t* out_len', 'int32_t* out_present'],
        },
      },
    }, {
      name: 'maybeIndex',
      isAsyncOperation: false,
      operationModel: null,
      cAbi: {
        cName: 'ofsn_signature_fixture_maybe_index',
        params: [],
        explicitOutParams: [],
        returns: {
          abiKind: 'scalar',
          logicalType: { type: 'optional', item: { type: 'uint64' } },
          scalarDescriptor: { name: 'uint64', width: 64, signed: false, cType: 'uint64_t' },
          isOptionalReturn: true,
          cDecls: ['uint64_t* out_value', 'int32_t* out_present'],
        },
      },
    }],
  });
  const source = renderTemplate('generator/templates/cpp_sdk/MatrixMain.cpp.ejs', {
    idl: { module: 'signature_fixture' },
    moduleName: 'signature_fixture',
    cppMatrixMain: model,
  }, failures);
  assert.deepEqual(failures, []);
  assert.deepEqual(model.methods.map((method) => method.supported), [true, true]);
  assert.match(source, /ofsn_signature_fixture_maybe_document\(\s+output,\s+capacity,\s+length,\s+&out_present\s+\)/s);
  assert.match(source, /std::int32_t out_present = 0;[\s\S]*ofsn_signature_fixture_maybe_index\([\s\S]*&output,[\s\S]*&out_present/s);
  assert.match(source, /if \(out_present != 0 && out_present != 1\) return jsonline::errorResponse\("signature_fixture", OFSN_ERR_INTERNAL\);/);
  assert.match(source, /if \(out_present == 0\) return jsonline::successJson\(jsonline::JsonValue::null\(\)\);/);
});

test('shared C++ MatrixMain derives checked narrow integer readers from scalar metadata', () => {
  const model = buildCppMatrixMainModel({
    moduleName: 'transport_fixture',
    isV2: true,
    functions: [{
      name: 'readNarrow',
      isAsyncOperation: false,
      cAbi: {
        cName: 'ofsn_transport_fixture_read_narrow',
        params: [
          { name: 'u8', abiKind: 'scalar', logicalType: { type: 'uint8' }, scalarDescriptor: { name: 'uint8', width: 8, signed: false, cType: 'uint8_t' } },
          { name: 'i16', abiKind: 'scalar', logicalType: { type: 'int16' }, scalarDescriptor: { name: 'int16', width: 16, signed: true, cType: 'int16_t' } },
        ],
        explicitOutParams: [],
        returns: { abiKind: 'void', logicalType: { type: 'void' } },
      },
    }],
  });
  const failures = [];
  const source = renderTemplate('generator/templates/cpp_sdk/MatrixMain.cpp.ejs', {
    idl: { module: 'transport_fixture' },
    moduleName: 'transport_fixture',
    cppMatrixMain: model,
  }, failures);
  assert.deepEqual(failures, []);
  assert.match(source, /asU8\(request\.arg\("u8"\)\)/);
  assert.match(source, /asI16\(request\.arg\("i16"\)\)/);
});

test('C++ Matrix canonical bytes use Base64URL and keep hex JSON-line transport intact', () => {
  const source = readFileSync('tests/framework/native/json_line_driver.h', 'utf8');
  assert.match(source, /0123456789\+\//);
  assert.match(source, /value\.size\(\) % 4 != 0/);
  assert.match(source, /: '='/);
  assert.match(source, /encodeBase64\(out\) != value/);
  assert.match(source, /canonical_json_detail::encodeBase64Url\(canonicalBytes\)/);
  assert.match(source, /canonical_json_detail::decodeBase64Url\(value\.scalar\)/);
  assert.match(source, /encodeHex\(value\.byte_values\)/);
});

test('C++ Matrix resource store binds opaque tokens to owner-local type tags and invalidates consumed entries', () => {
  const source = readFileSync('tests/framework/native/json_line_driver.h', 'utf8');
  assert.match(source, /std::map<std::string, Entry, std::less<>> entries_/);
  assert.match(source, /std::string typeTag;/);
  assert.match(source, /it->second\.typeTag != typeTag/);
  assert.match(source, /entries_\.erase\(it\)/);
  assert.match(source, /resource-" \+ std::to_string\(nextToken_\+\+\)/);
});

test('Native build wrapper preserves bespoke drivers and falls back to generated MatrixMain', () => {
  const source = readFileSync('scripts/native/build-module-native.mjs', 'utf8');
  const legacyIndex = source.indexOf("resolve(root, 'tests', moduleName, 'native', 'cpp_main.cpp')");
  const generatedIndex = source.indexOf("resolve(generatedRoot, 'cpp_sdk', moduleName, 'MatrixMain.cpp')");
  assert.ok(legacyIndex >= 0, '旧模块专用 driver 入口必须保留');
  assert.ok(generatedIndex > legacyIndex, 'Generator driver 只能作为无专用 driver 时的 fallback');
  assert.match(source, /if \(existsSync\(generatedTest\)\) return generatedTest;/u);
});

test('shared C++ MatrixMain supports direct UTF-8 string inputs and two-phase string outputs', () => {
  const failures = [];
  const model = buildCppMatrixMainModel({
    moduleName: 'string_fixture',
    isV2: true,
    functions: [{
      name: 'echoText',
      isAsyncOperation: false,
      operationModel: null,
      cAbi: {
        cName: 'ofsn_string_fixture_echo_text',
        requiresAuth: false,
        params: [{ name: 'text', abiKind: 'string', logicalType: { type: 'string' } }],
        explicitOutParams: [],
        returns: { abiKind: 'string', logicalType: { type: 'string' } },
      },
    }],
  });
  const source = renderTemplate('generator/templates/cpp_sdk/MatrixMain.cpp.ejs', {
    idl: { module: 'string_fixture' },
    moduleName: 'string_fixture',
    cppMatrixMain: model,
  }, failures);
  assert.deepEqual(failures, []);
  assert.equal(model.supported, true);
  assert.equal(model.methods[0].supported, true);
  assert.match(source, /const auto input0 = jsonline::asString\(request\.arg\("text"\)\);/);
  assert.match(source, /ofsn_string_fixture_echo_text\(/);
  assert.match(source, /jsonline::JsonValue::string\(std::string\(result\.bytes\.begin\(\), result\.bytes\.end\(\)\)\)/);
});

test('C++ Matrix 通过原 operation ABI 等待普通异步 void 方法完成', () => {
  const failures = [];
  const operationModel = {
    moduleName: 'config',
    handleType: 'ofsn_config_replace_operation_t',
    stateType: 'ofsn_config_operation_state_t',
    resultKind: 'void',
    startSymbol: 'ofsn_config_replace',
    pollSymbol: 'ofsn_config_replace_operation_poll',
    takeSymbol: 'ofsn_config_replace_operation_take',
    destroySymbol: 'ofsn_config_replace_operation_destroy',
  };
  const model = buildCppMatrixMainModel({
    moduleName: 'config',
    isV2: true,
    functions: [{
      name: 'replace',
      isAsyncOperation: true,
      operationModel,
      cAbi: {
        cName: operationModel.startSymbol,
        requiresAuth: false,
        params: [{ name: 'request', abiKind: 'utf8_json' }],
        explicitOutParams: [],
        returns: { abiKind: 'void' },
      },
    }],
  });
  const source = renderTemplate('generator/templates/cpp_sdk/MatrixMain.cpp.ejs', {
    idl: { module: 'config' },
    moduleName: 'config',
    cppMatrixMain: model,
  }, failures);

  assert.deepEqual(failures, []);
  assert.equal(model.methods[0].supported, true);
  assert.match(source, /ofsn_config_replace\(/u);
  assert.match(source, /ofsn_config_replace_operation_poll\(/u);
  assert.match(source, /ofsn_config_replace_operation_take\(/u);
  assert.match(source, /ofsn_config_replace_operation_destroy\(/u);
  assert.match(source, /OFSN_CONFIG_OPERATION_PENDING/u);
  assert.match(source, /operationState != OFSN_CONFIG_OPERATION_PENDING/u);
});
