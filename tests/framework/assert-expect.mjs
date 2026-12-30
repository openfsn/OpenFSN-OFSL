// 比对向量 expect 与实际 invoke 结果（bytes、对象值或 OFSLError）。
import assert from 'node:assert/strict';
import { bytesToHex, decodeTypedValue, encodeTypedValue } from './decode-input.mjs';

/**
 * @param {unknown} actual
 * @param {Record<string, unknown>} expect
 * @param {{ vectorId: string, adapter: string, method: string }} ctx
 */
export function assertExpect(actual, expect, ctx) {
  const label = `[${ctx.vectorId}/${ctx.adapter}] ${ctx.method}`;

  if ('error' in expect) {
    assert.ok(actual && typeof actual === 'object' && 'error' in actual, `${label}: 期望错误 ${JSON.stringify(expect.error)}，实际成功`);
    const exp = /** @type {{ code: number, name: string }} */ (expect.error);
    const got = actual.error;
    assert.equal(got.code, exp.code, `${label}: error.code 期望 ${exp.code} 实际 ${got.code}`);
    assert.equal(got.name, exp.name, `${label}: error.name 期望 ${exp.name} 实际 ${got.name}`);
    return;
  }

  const actualError = actual && typeof actual === 'object' && 'error' in actual ? actual.error : undefined;
  assert.ok(actualError === undefined, `${label}: 期望成功，实际错误 ${JSON.stringify(actualError)}`);

  if ('bytes' in expect) {
    assertBytes(actual, expect.bytes, label);
    return;
  }
  if ('json' in expect) {
    assertJsonExpectation(
      normalizeJsonActual(actual, label, expect.json),
      expect.json,
      label,
      expect.jsonOptions,
    );
    return;
  }
  if ('value' in expect) {
    assert.deepEqual(
      normalizeComparable(actual),
      normalizeComparable(decodeTypedValue(expect.value)),
      `${label}: value 期望 ${formatValue(expect.value)} 实际 ${formatValue(actual)}`,
    );
    return;
  }
  if ('null' in expect) {
    assert.equal(expect.null, true, `${label}: expect.null 只支持 true`);
    assert.equal(actual, null, `${label}: null 期望 null 实际 ${formatValue(actual)}`);
    return;
  }

  throw new Error(`${label}: expect 须含 bytes、error、json、value 或 null`);
}

function assertBytes(actual, bytesExpect, label) {
  assert.ok(actual instanceof Uint8Array, `${label}: 期望 bytes，实际 ${formatValue(actual)}`);
  const bytes = actual;
  assert.ok(bytesExpect && typeof bytesExpect === 'object', `${label}: expect.bytes 必须是对象`);

  if ('hex' in bytesExpect) {
    const gotHex = bytesToHex(bytes);
    const expHex = String(bytesExpect.hex).replace(/\s+/g, '').toLowerCase();
    assert.equal(gotHex, expHex, `${label}: bytes.hex 期望 ${expHex} 实际 ${gotHex}`);
    return;
  }
  if ('$ofslBytesHex' in bytesExpect) {
    const gotHex = bytesToHex(bytes);
    assert.equal(gotHex, String(bytesExpect.$ofslBytesHex), `${label}: $ofslBytesHex 结果不一致`);
    return;
  }
  if ('utf8' in bytesExpect) {
    const got = new TextDecoder().decode(bytes);
    assert.equal(got, String(bytesExpect.utf8), `${label}: bytes.utf8 期望 ${bytesExpect.utf8} 实际 ${got}`);
    return;
  }
  if ('length' in bytesExpect) {
    assert.equal(bytes.length, Number(bytesExpect.length), `${label}: bytes.length 期望 ${bytesExpect.length} 实际 ${bytes.length}`);
    return;
  }
  if ('prefix' in bytesExpect) {
    const prefix = String(bytesExpect.prefix).replace(/\s+/g, '').toLowerCase();
    const gotHex = bytesToHex(bytes);
    assert.ok(gotHex.startsWith(prefix), `${label}: bytes.prefix 期望前缀 ${prefix} 实际 ${gotHex}`);
    return;
  }

  throw new Error(`${label}: 不支持的 expect.bytes 形态: ${JSON.stringify(bytesExpect)}`);
}

function normalizeJsonActual(actual, label, expected) {
  // 不透明 resource 只做顶层 object matcher，不能递归展开宿主内部引用。
  if (isMatcherSpec(expected) && expected.$type === 'object'
      && actual && typeof actual === 'object' && !Array.isArray(actual)
      && !(actual instanceof Uint8Array) && !ArrayBuffer.isView(actual)) {
    return actual;
  }
  // 直接字符串返回值命中顶层 string matcher 时不经 JSON.parse，避免把普通字符串误判为 JSON。
  if (isMatcherSpec(expected) && expected.$type === 'string' && typeof actual === 'string') {
    return actual;
  }
  if (actual instanceof Uint8Array) {
    const text = new TextDecoder().decode(actual);
    try {
      return JSON.parse(text);
    } catch (error) {
      throw new Error(`${label}: bytes 不是合法 JSON: ${error.message}; text=${text}`);
    }
  }
  if (typeof actual === 'string') {
    try {
      return JSON.parse(actual);
    } catch (error) {
      throw new Error(`${label}: string 不是合法 JSON: ${error.message}; text=${actual}`);
    }
  }
  return decodeTypedValue(actual);
}

function assertJsonExpectation(actual, expected, label, options) {
  const unknownFields = resolveUnknownFieldsPolicy(options, label);
  matchJsonValue(actual, expected, '$', unknownFields, label);
}

function resolveUnknownFieldsPolicy(options, label) {
  if (options === undefined) return 'reject';
  assert.ok(
    options && typeof options === 'object' && !Array.isArray(options),
    `${label}: jsonOptions 必须是对象`,
  );
  const optionKeys = Object.keys(options);
  const unsupported = optionKeys.filter((key) => key !== 'unknownFields');
  assert.equal(
    unsupported.length,
    0,
    `${label}: jsonOptions 含未声明字段: ${unsupported.join(', ')}`,
  );
  const policy = Object.hasOwn(options, 'unknownFields') ? options.unknownFields : 'reject';
  assert.ok(
    policy === 'reject' || policy === 'allow',
    `${label}: jsonOptions.unknownFields 只支持 reject 或 allow，实际 ${formatValue(policy)}`,
  );
  return policy;
}

function matchJsonValue(actual, expected, path, unknownFields, label) {
  if (isMatcherSpec(expected)) {
    assertMatcher(actual, expected, path, label);
    return;
  }
  if (isTypedValueEnvelope(expected)) {
    assert.deepEqual(
      normalizeComparable(actual),
      normalizeComparable(decodeTypedValue(expected)),
      `${label}: ${path} 值不一致`,
    );
    return;
  }
  if (Array.isArray(expected)) {
    assert.ok(Array.isArray(actual), `${label}: ${path} 期望数组，实际 ${formatValue(actual)}`);
    assert.equal(actual.length, expected.length, `${label}: ${path} 数组长度不一致`);
    expected.forEach((item, index) => {
      matchJsonValue(actual[index], item, `${path}[${index}]`, unknownFields, label);
    });
    return;
  }
  if (expected && typeof expected === 'object') {
    assert.ok(
      actual && typeof actual === 'object' && !Array.isArray(actual),
      `${label}: ${path} 期望对象，实际 ${formatValue(actual)}`,
    );
    const expectedKeys = Object.keys(expected);
    const actualKeys = Object.keys(actual);
    if (unknownFields === 'reject') {
      const extraKeys = actualKeys.filter((key) => !Object.hasOwn(expected, key));
      assert.equal(
        extraKeys.length,
        0,
        `${label}: ${path} 存在未声明字段: ${extraKeys.join(', ')}`,
      );
    }
    for (const key of expectedKeys) {
      assert.ok(Object.hasOwn(actual, key), `${label}: ${path}.${key} 缺少字段`);
      matchJsonValue(actual[key], expected[key], `${path}.${key}`, unknownFields, label);
    }
    return;
  }

  assert.deepEqual(
    normalizeComparable(actual),
    normalizeComparable(decodeTypedValue(expected)),
    `${label}: ${path} 值不一致`,
  );
}

function isMatcherSpec(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && (Object.hasOwn(value, '$type') || Object.hasOwn(value, '$regex'));
}

function isTypedValueEnvelope(value) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).some((key) => key === '$ofslU64' || key === '$ofslI64' || key === '$ofslBytesHex');
}

function assertMatcher(actual, matcher, path, label) {
  const matcherKeys = Object.keys(matcher);
  const unsupported = matcherKeys.filter((key) => key !== '$type' && key !== '$regex');
  assert.equal(
    unsupported.length,
    0,
    `${label}: ${path} 匹配器含未声明字段: ${unsupported.join(', ')}`,
  );

  if (Object.hasOwn(matcher, '$type')) {
    const expectedType = matcher.$type;
    assert.equal(typeof expectedType, 'string', `${label}: ${path}.$type 必须是字符串`);
    const actualType = jsonValueType(actual);
    assert.ok(
      ['string', 'number', 'boolean', 'object', 'array', 'null', 'integer'].includes(expectedType),
      `${label}: ${path}.$type 不支持 ${expectedType}`,
    );
    const typeMatches = expectedType === 'integer'
      ? typeof actual === 'number' && Number.isInteger(actual)
      : actualType === expectedType;
    assert.ok(typeMatches, `${label}: ${path} 类型期望 ${expectedType} 实际 ${actualType}`);
  }
  if (Object.hasOwn(matcher, '$regex')) {
    const pattern = matcher.$regex;
    assert.equal(typeof pattern, 'string', `${label}: ${path}.$regex 必须是字符串`);
    assert.equal(typeof actual, 'string', `${label}: ${path} 正则匹配要求字符串，实际 ${jsonValueType(actual)}`);
    let regex;
    try {
      regex = new RegExp(pattern, 'u');
    } catch (error) {
      throw new Error(`${label}: ${path}.$regex 无效: ${error.message}`);
    }
    assert.ok(regex.test(actual), `${label}: ${path} 正则不匹配: ${actual}`);
  }
}

function jsonValueType(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

function formatValue(value) {
  return JSON.stringify(encodeTypedValue(value));
}

function normalizeComparable(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (Array.isArray(value)) {
    return value.map((item) => normalizeComparable(item));
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, normalizeComparable(item)]),
    );
  }
  return value;
}

/** 将 thrown 错误归一化为 { error: { code, name, module? } }。 */
export function normalizeError(error, moduleName) {
  if (error && typeof error === 'object') {
    const code = /** @type {{ code?: number }} */ (error).code;
    const name = /** @type {{ name?: string }} */ (error).name;
    const module = /** @type {{ module?: string }} */ (error).module ?? moduleName;
    if (typeof code === 'number' && typeof name === 'string') {
      return { error: { code, name, module } };
    }
  }
  if (error instanceof TypeError || error instanceof RangeError) {
    return { error: { code: -2, name: 'OFSN_ERR_INVALID_ARG', module: moduleName } };
  }
  throw error;
}
