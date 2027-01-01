// Batch C Generator / C ABI-first 测试辅助：承载词法断言、边界断言与合成 v1/v2 IDL 夹具。
import assert from 'node:assert/strict';

export function assertPendingCppCoreSkeleton(source, cSymbol) {
  const escaped = escapeRegex(cSymbol);
  assert.match(source, new RegExp(`throw std::logic_error\\("${escaped} requires the Plan0036 Core binding"\\);`));
  assertNoCppCoreBinding(source, cSymbol);
}

export function assertNoCppCoreBinding(source, label) {
  assert.doesNotMatch(source, /\bofsn_[a-z0-9_]+\s*\(/, `${label}: 不得直连 C ABI`);
  assert.doesNotMatch(source, /(?:->|\.)\s*(?:core|Core)\b|\b(?:core|Core)\s*(?:->|\.|::|\()/,
    `${label}: 不得接入 Core binding`);
}

export function assertPendingTsCoreSkeleton(source, cSymbol) {
  const escaped = escapeRegex(cSymbol);
  assert.match(source, new RegExp(`throw new Error\\('${escaped} requires the Plan0036 Core binding'\\);`));
  assert.doesNotMatch(source, /\bthis\.wasm\b/, `${cSymbol}: TypeScript SDK 不得直连 WASM/C ABI`);
}

export function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function assertNoFrozenTargetArtifacts(paths) {
  assert.equal(paths.some((path) => /^dist[\\/](?:node|php|java|python)[\\/]/.test(path)), false);
}

export function assertInputBoundsBeforeCoreAnchor(source, carrier, cSymbol) {
  const escaped = escapeRegex(carrier);
  const nullGuard = new RegExp(`if \\(${escaped} == nullptr && ${escaped}_len != 0\\) return OFSN_ERR_NULL_PTR;`);
  const sizeGuard = new RegExp(`if \\(${escaped}_len > static_cast<std::uint64_t>\\(std::numeric_limits<std::size_t>::max\\(\\)\\)\\) return OFSN_ERR_RESOURCE_EXHAUSTED;`);
  const coreName = cSymbol.slice('ofsn_'.length).replace(/_([a-z])/gu, (_, letter) => letter.toUpperCase());
  const coreCall = source.indexOf(`ofsl::batch_c_fixture::${coreName}(`);
  assert.notEqual(coreCall, -1, `${cSymbol} 必须只调用显式 Core anchor`);
  assert.equal(source.search(nullGuard) < coreCall, true, `${cSymbol} 必须先校验空指针/长度组合`);
  assert.equal(source.search(sizeGuard) < coreCall, true, `${cSymbol} 必须先校验 size_t 边界`);
}

export function assertCppLexicalSyntax(source, label) {
  assert.doesNotMatch(source, /<%[=#-]?|%>/, `${label}: 不得遗留 EJS 标记`);
  const code = stripCppCommentsAndStrings(source);
  const closers = { '}': '{', ')': '(', ']': '[' };
  const stack = [];
  for (let index = 0; index < code.length; index += 1) {
    const token = code[index];
    if ('{(['.includes(token)) {
      stack.push({ token, index });
    } else if (Object.hasOwn(closers, token)) {
      const opener = stack.pop();
      assert.equal(opener?.token, closers[token], `${label}: ${index} 处括号不匹配`);
    }
  }
  assert.deepEqual(stack, [], `${label}: 存在未闭合括号`);

  const declaration = /\b(?:class|struct|enum(?:\s+class)?)\s+[A-Za-z_][A-Za-z0-9_]*[^;{}]*\{/g;
  for (const match of code.matchAll(declaration)) {
    const opening = match.index + match[0].lastIndexOf('{');
    const closing = findMatchingCppBrace(code, opening);
    const tail = code.slice(closing + 1).match(/\S/);
    assert.equal(tail?.[0], ';', `${label}: ${match[0].trim()} 必须以分号结束`);
  }
}

function findMatchingCppBrace(source, opening) {
  let depth = 0;
  for (let index = opening; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] === '}' && --depth === 0) return index;
  }
  throw new Error(`C++ 声明在 ${opening} 处没有闭合`);
}

function stripCppCommentsAndStrings(source) {
  const out = [...source];
  for (let index = 0; index < source.length; index += 1) {
    if (source[index] === '/' && source[index + 1] === '/') {
      while (index < source.length && source[index] !== '\n') out[index++] = ' ';
    } else if (source[index] === '/' && source[index + 1] === '*') {
      out[index++] = out[index] = ' ';
      while (index < source.length && !(source[index] === '*' && source[index + 1] === '/')) {
        if (source[index] !== '\n') out[index] = ' ';
        index += 1;
      }
      out[index] = out[index + 1] = ' ';
    } else if (source[index] === '"' || source[index] === "'") {
      const quote = source[index];
      out[index] = ' ';
      for (index += 1; index < source.length; index += 1) {
        if (source[index] !== '\n') out[index] = ' ';
        if (source[index] === '\\') {
          out[++index] = ' ';
        } else if (source[index] === quote) {
          break;
        }
      }
    }
  }
  return out.join('');
}

export function countOccurrences(source, fragment) {
  return source.split(fragment).length - 1;
}

export function v1FixtureIdl() {
  return {
    idlVersion: '1.0.0',
    module: 'batch_c_v1_fixture',
    namespace: 'ofsl.batch_c_v1_fixture',
    encoding: { composite: 'utf8_json' },
    errors: { values: [] },
    types: {
      Session: { kind: 'resource', lifecycle: { create: 'sessionCreate', destroy: 'sessionDestroy' } },
    },
    services: {
      BatchCV1Fixture: {
        lifecycle: { create: true, destroy: true },
        functions: {
          sessionCreate: {
            params: [], returns: { type: 'Session' }, errors: [],
            attributes: { async: false, requires: [] },
            resource_result: { relation: 'independent', dependencies: [] },
          },
          sessionDestroy: {
            params: [{ name: 'session', type: { type: 'Session' } }],
            returns: { type: 'void' }, errors: [], attributes: { async: false, requires: [] },
          },
        },
      },
    },
  };
}

export function fixtureIdl() {
  const attributes = (requires = []) => ({ async: false, requires, thread_safe: true });
  const metadata = (publicOwner, publicSubject, publicVerb, cSymbol, exposure = 'portable_api') => ({
    action: 'move', exposure,
    publicOwner: publicOwner.includes('.') ? publicOwner : `batch_c_fixture.${publicOwner.toLowerCase()}.${publicOwner}`,
    publicSubject, publicVerb, cSymbol,
    publicMethod: publicVerb === 'destroy' ? 'dispose' : /^[a-z][A-Za-z0-9]*$/u.test(publicVerb) ? publicVerb : 'execute',
    generatedCoreAnchor: `ofsl::batch_c_fixture::${cSymbol.slice('ofsn_'.length).replace(/_([a-z])/gu, (_, letter) => letter.toUpperCase())}`,
  });
  const method = (params, returns, owner, subject, verb, cSymbol, options = {}) => ({
    params, returns, errors: [],
    ...metadata(owner, subject, verb, cSymbol, options.exposure),
    attributes: attributes(options.requires),
    ...(options.resource_result ? { resource_result: options.resource_result } : {}),
  });
  const param = (name, type, ownership = 'borrow') => ({ name, type: { type, ownership } });
  const deletedSurface = (coreName) => ({
    action: 'delete', exposure: 'portable_api', publicOwner: null, publicSubject: null, publicVerb: null, cSymbol: null, publicMethod: null,
    generatedCoreAnchor: `ofsl::batch_c_fixture::${coreName}`,
  });
  return {
    idlVersion: '2.0.0',
    module: 'batch_c_fixture',
    namespace: 'ofsl.batch_c_fixture',
    types: {
      Payload: {
        kind: 'struct',
        action: 'move',
        exposure: 'value_type',
        publicOwner: 'batch_c_fixture.payload.Payload',
        fields: [
          { name: 'packets', type: { type: 'set', items: { type: 'bytes' } } },
          { name: 'nested', type: { type: 'array', items: { type: 'map', key: { type: 'string' }, value: { type: 'optional', item: { type: 'bytes' } } } } },
          { name: 'sequence', type: { type: 'uint64' } },
          { name: 'enabled', type: { type: 'bool' } },
        ],
      },
      Session: {
        kind: 'resource',
        action: 'move',
        exposure: 'portable_api',
        publicOwner: 'batch_c_fixture.session.Session',
        resourceCapability: 'linearized',
        threadSafe: true,
        lifecycle: { create: 'sessionCreate', destroy: 'sessionDestroy' },
      },
    },
    errors: { values: [] },
    services: {
      BatchCFixture: {
        lifecycle: { create: true, destroy: true },
        functions: {
          valueEncode: method([param('payload', 'Payload')], { type: 'Payload', ownership: 'caller' }, 'Value', 'value', 'encode', 'ofsn_value_encode', { exposure: 'value_type' }),
          valueFormat: method([param('text', 'string')], { type: 'void' }, 'Value', 'value', 'format', 'ofsn_value_format', { exposure: 'value_type' }),
          payloadCopy: method([param('payload', 'Payload')], { type: 'Payload', ownership: 'caller' }, 'Payload', 'payload', 'copy', 'ofsn_payload_copy'),
          payloadFree: method([param('payload', 'bytes', 'caller')], { type: 'void' }, 'Payload', 'payload', 'free', 'ofsn_payload_free'),
          bridgeRead: method([param('payload', 'Payload')], { type: 'bytes', ownership: 'caller' }, 'Bridge', 'bridge', 'read', 'ofsn_bridge_read', { exposure: 'bridge', requires: ['fixture.read'] }),
          runtimeInfo: method([], { type: 'Payload', ownership: 'caller' }, 'Runtime', 'runtime', 'info', 'ofsn_runtime_info', { exposure: 'native_runtime_abi' }),
          sha256: method([param('payload', 'bytes')], { type: 'bytes', ownership: 'caller' }, 'crypto.hash.SHA256', 'sha256', '[]', 'ofsn_sha256'),
          encrypt: { params: [param('payload', 'bytes')], returns: { type: 'bytes', ownership: 'caller' }, errors: [], ...deletedSurface('encrypt'), attributes: attributes(['fixture.encrypt']) },
          decrypt: { params: [param('payload', 'bytes')], returns: { type: 'bytes', ownership: 'caller' }, errors: [], ...deletedSurface('decrypt'), attributes: attributes(['fixture.decrypt']) },
          randomBytes: { params: [param('payload', 'bytes')], returns: { type: 'bytes', ownership: 'caller' }, errors: [], ...deletedSurface('randomBytes'), attributes: attributes(['fixture.random_bytes']) },
          sessionCreate: method([], { type: 'Session' }, 'Session', 'session', 'create', 'ofsn_session_create', { resource_result: { relation: 'independent', dependencies: [] } }),
          sessionDestroy: method([param('session', 'Session')], { type: 'void' }, 'Session', 'session', 'destroy', 'ofsn_session_destroy'),
          sessionGet: method([param('source', 'Session')], { type: 'Session' }, 'Session', 'session', 'get', 'ofsn_session_get', { resource_result: { relation: 'dependent', dependencies: ['source'] } }),
        },
      },
    },
    encoding: { composite: 'utf8_json' },
  };
}

export function fixtureIdlForModule(moduleName) {
  const idl = fixtureIdl();
  const previousModule = idl.module;
  idl.module = moduleName;
  idl.namespace = `ofsl.${moduleName}`;
  const updateOwner = (owner) => typeof owner === 'string' && owner.startsWith(`${previousModule}.`)
    ? `${moduleName}${owner.slice(previousModule.length)}`
    : owner;
  for (const type of Object.values(idl.types)) type.publicOwner = updateOwner(type.publicOwner);
  for (const fn of Object.values(idl.services.BatchCFixture.functions)) {
    fn.publicOwner = updateOwner(fn.publicOwner);
    if (typeof fn.generatedCoreAnchor === 'string') {
      fn.generatedCoreAnchor = fn.generatedCoreAnchor.replace(`ofsl::${previousModule}::`, `ofsl::${moduleName}::`);
    }
  }
  return idl;
}
