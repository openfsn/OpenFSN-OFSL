// @aiep ofsl-regexp-module-implementation-plan#feature/regexp-tri-platform-qa
// regexp 模块双层标准预言机（Node 22 V8 实时差分 + ES2025 test262 锁定黄金向量）与安全/性能回归测试。
// 面向编译后的 regexp 矩阵产物（优先加载 TS/WASM SDK，亦可通过 OFSL_REGEXP_TEST_ADAPTER=cpp 切换 Native C++ 驱动）。

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { createAdapterContext } from '../framework/adapter-context.mjs';
import { createAdapter as createCppAdapter, destroyAdapter as destroyCppAdapter } from '../framework/adapters/cpp.mjs';
import { loadDirectOwnerSdk } from '../framework/adapters/wasm.mjs';
import { decodeInput } from '../framework/decode-input.mjs';
import { resolveRunnerLayout } from '../framework/ofslRunnerLayout.mjs';
import { cleanupAfterNativeUnload } from '../framework/run-command.mjs';
import { mkRepoTempDirIn } from '../framework/temp-root.mjs';
import { resolveOfslLayoutPath } from '../../scripts/lib/ofsl-output-layout.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '../..');
const manifestPath = resolve(repoRoot, 'tests/modules/regexp/matrix.manifest.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));

/**
 * 解析测试驱动偏好（命令行 --adapter=wasm|cpp 或环境变量 OFSL_REGEXP_TEST_ADAPTER）。
 * @returns {'auto' | 'wasm' | 'cpp'}
 */
function resolveRequestedAdapter() {
  const cliFlag = process.argv.slice(2).find((arg) => arg.startsWith('--adapter='));
  const raw = (cliFlag ? cliFlag.slice('--adapter='.length) : process.env.OFSL_REGEXP_TEST_ADAPTER) ?? 'auto';
  if (raw === 'auto' || raw === 'wasm' || raw === 'cpp') return raw;
  throw new Error(`不支持的 OFSL_REGEXP_TEST_ADAPTER: ${raw}（仅支持 auto / wasm / cpp）`);
}

/**
 * 构建统一正则驱动夹具，屏蔽 WASM Owner SDK 与 Native C++ 矩阵驱动的调用包装差异。
 */
async function createRegexpHarness() {
  const requested = resolveRequestedAdapter();
  const outputLayout = resolveRunnerLayout({
    sourceRoot: repoRoot,
    ...(requested === 'wasm' ? { defaultOutputTarget: 'web' } : {}),
  });
  const exeSuffix = process.platform === 'win32' ? '.exe' : '';
  const wasmJsPath = existsSync(resolve(outputLayout.paths.generated, 'wasm/regexp/regexp.js'))
    ? resolve(outputLayout.paths.generated, 'wasm/regexp/regexp.js')
    : resolve(outputLayout.paths.generated, 'wasm/regexp/regexp.wasm.js');
  const tsPkgPath = resolve(outputLayout.paths.generated, 'ts/regexp/package.json');
  const cppExePath = resolveOfslLayoutPath(outputLayout, `build/native/regexp/regexp_cpp_test${exeSuffix}`);

  const hasWasm = existsSync(wasmJsPath) && existsSync(tsPkgPath);
  const hasCpp = existsSync(cppExePath);

  const selected = requested === 'auto'
    ? (hasWasm ? 'wasm' : (hasCpp ? 'cpp' : null))
    : requested;

  if (!selected || (selected === 'wasm' && !hasWasm) || (selected === 'cpp' && !hasCpp)) {
    throw new Error(
      `regexp 编译产物尚未就绪（requested=${requested}, hasWasm=${hasWasm}, hasCpp=${hasCpp}）；`
      + '请先完成 regexp WASM 或 Native 构建后再运行本预言机测试。',
    );
  }

  const tempDir = mkRepoTempDirIn(repoRoot, resolve(repoRoot, 'temp/tests/regexp'), `oracle-${selected}`);
  const ctx = createAdapterContext({
    repoRoot,
    deadline: Date.now() + 5 * 60 * 1000,
    module: 'regexp',
    manifest,
    tempDir,
    outputLayout,
  });

  if (selected === 'wasm') {
    const { RegExp: RegExpOwner } = await loadDirectOwnerSdk(ctx);
    return {
      adapterKind: 'wasm',
      RegExpOwner,
      async compile(pattern, flags, options = null) {
        return RegExpOwner.compile(pattern, flags, options);
      },
      async escape(literal) {
        return RegExpOwner.escape(literal);
      },
      async cleanup() {
        cleanupAfterNativeUnload({ tempDir, cwd: repoRoot });
      },
    };
  }

  const cppAdapter = await createCppAdapter(ctx);
  const invokeCpp = (method, args) => {
    const methodInfo = ctx.idlInfo.methods.get(method);
    const decoded = decodeInput({ args }, methodInfo);
    return cppAdapter.invoke(method, decoded, { id: `oracle-${method}`, method });
  };

  return {
    adapterKind: 'cpp',
    RegExpOwner: null,
    async compile(pattern, flags, options = null) {
      const resource = await invokeCpp('compile', { pattern, flags, options });
      return {
        test: (input, startUtf16Index = null) => invokeCpp('test', { handle: resource, input, startUtf16Index }),
        exec: (input, startUtf16Index = null) => invokeCpp('exec', { handle: resource, input, startUtf16Index }),
        matchAll: (input, startUtf16Index = null, maxMatches = null) =>
          invokeCpp('matchAll', { handle: resource, input, startUtf16Index, maxMatches }),
        search: (input) => invokeCpp('search', { handle: resource, input }),
        replace: (input, replacement, replaceAll, startUtf16Index = null) =>
          invokeCpp('replace', { handle: resource, input, replacement, replaceAll, startUtf16Index }),
        split: (input, limit = null, startUtf16Index = null, maxItems = null) =>
          invokeCpp('split', { handle: resource, input, limit, startUtf16Index, maxItems }),
        dispose: () => invokeCpp('dispose', { handle: resource }),
      };
    },
    async escape(literal) {
      return invokeCpp('escape', { literal });
    },
    async cleanup() {
      await destroyCppAdapter(cppAdapter);
      cleanupAfterNativeUnload({ tempDir, cwd: repoRoot });
    },
  };
}

/** 校验异步调用抛出预期 OFSL 错误码与错误名。 */
async function assertOfslRejects(fn, expectedCode, expectedName, label) {
  let caught = null;
  try {
    await fn();
  } catch (error) {
    caught = error;
  }
  assert.ok(caught, `${label}: 期望抛出 ${expectedName} (${expectedCode})，实际成功`);
  assert.equal(caught.code, expectedCode, `${label}: error.code 不一致，实际 ${caught.code} (${caught.message})`);
  if (expectedName) {
    assert.equal(caught.name, expectedName, `${label}: error.name 不一致，实际 ${caught.name}`);
  }
}

/** 用 `withCompiled` 自动确保句柄释放，避免资源泄漏干扰后续用例。 */
async function withCompiled(harness, pattern, flags, options, fn) {
  const re = await harness.compile(pattern, flags, options);
  try {
    return await fn(re);
  } finally {
    await re.dispose();
  }
}

/** 比对单次 RegExpMatch 与 Node 22 V8 RegExpExecArray 预期。 */
function assertMatchMatchesV8(actual, v8Match, input, flags, startUtf16Index, label) {
  if (v8Match === null) {
    assert.deepEqual(actual, {
      matched: false,
      fullMatch: '',
      index: 0,
      endIndex: 0,
      startUtf8: 0,
      endUtf8: 0,
      groups: [],
      namedGroups: null,
      groupNames: [],
      indices: [],
      nextIndex: 0,
    }, `${label}: 未命中 DTO 不一致`);
    return;
  }

  const expectedIndex = v8Match.index;
  const expectedEndIndex = expectedIndex + v8Match[0].length;
  const expectedStartUtf8 = Buffer.byteLength(input.slice(0, expectedIndex), 'utf8');
  const expectedEndUtf8 = Buffer.byteLength(input.slice(0, expectedEndIndex), 'utf8');
  const expectedGroups = Array.from(v8Match, (item) => (item === undefined ? null : item));
  const hasGOrY = flags.includes('g') || flags.includes('y');
  const expectedNextIndex = hasGOrY ? expectedEndIndex : 0;

  assert.equal(actual.matched, true, `${label}: matched`);
  assert.equal(actual.fullMatch, v8Match[0], `${label}: fullMatch`);
  assert.equal(actual.index, expectedIndex, `${label}: index (start=${startUtf16Index})`);
  assert.equal(actual.endIndex, expectedEndIndex, `${label}: endIndex`);
  assert.equal(actual.startUtf8, expectedStartUtf8, `${label}: startUtf8`);
  assert.equal(actual.endUtf8, expectedEndUtf8, `${label}: endUtf8`);
  assert.deepEqual(actual.groups, expectedGroups, `${label}: groups`);
  assert.equal(actual.groupNames.length, v8Match.length - 1, `${label}: groupNames 长度须等于 N`);
  assert.equal(actual.nextIndex, expectedNextIndex, `${label}: nextIndex`);

  if (v8Match.groups) {
    assert.ok(actual.namedGroups && typeof actual.namedGroups === 'object', `${label}: namedGroups 须为对象`);
    const v8Entries = Object.entries(v8Match.groups);
    assert.equal(Object.keys(actual.namedGroups).length, v8Entries.length, `${label}: namedGroups 键数量不一致`);
    for (const [key, value] of v8Entries) {
      assert.equal(Object.hasOwn(actual.namedGroups, key), true, `${label}: namedGroups 缺少键 ${key}`);
      assert.equal(actual.namedGroups[key], value === undefined ? null : value, `${label}: namedGroups[${key}]`);
    }
  } else {
    assert.equal(actual.namedGroups, null, `${label}: 无具名组时 namedGroups 须为 null`);
  }

  if (flags.includes('d')) {
    const expectedIndices = v8Match.indices.flatMap((pair) => pair ?? [-1, -1]);
    assert.deepEqual(actual.indices, expectedIndices, `${label}: d 标志 indices`);
  } else {
    assert.deepEqual(actual.indices, [], `${label}: 非 d 标志 indices 须为空`);
  }
}

/** 构造用于对比的 V8 RegExp，并按 Spec 0002 模拟显式起点。 */
function runV8Exec(pattern, flags, input, startUtf16Index) {
  const rx = new RegExp(pattern, flags);
  if (rx.global || rx.sticky) rx.lastIndex = startUtf16Index ?? 0;
  return rx.exec(input);
}

function runV8Test(pattern, flags, input, startUtf16Index) {
  const rx = new RegExp(pattern, flags);
  if (rx.global || rx.sticky) rx.lastIndex = startUtf16Index ?? 0;
  return rx.test(input);
}

function runV8Replace(pattern, flags, input, replacement, replaceAll, startUtf16Index) {
  const rx = new RegExp(pattern, flags);
  if (replaceAll) return input.replaceAll(rx, replacement);
  if (!rx.global && rx.sticky) rx.lastIndex = startUtf16Index ?? 0;
  return input.replace(rx, replacement);
}

// ============================================================================
// 1. ES2024 覆盖面广泛的 Node 22 V8 实时差分套件（36 组模式 × 输入 × 方法）
// ============================================================================

const V8_DIFFERENTIAL_CASES = [
  { name: '01-basic-literal', pattern: 'foo', flags: '', input: 'barfoobaz', start: 0, replacement: '[$&]', splitLimit: null },
  { name: '02-ignore-case', pattern: 'hello', flags: 'i', input: 'say HeLLo world', start: 0, replacement: 'HI', splitLimit: null },
  { name: '03-multiline-anchors', pattern: '^line\\d+$', flags: 'gm', input: 'line1\nbad\nline2', start: 0, replacement: '[$&]', splitLimit: null },
  { name: '04-dotall-wildcard', pattern: 'a.b', flags: 's', input: 'a\nb', start: 0, replacement: 'X', splitLimit: null },
  { name: '05-greedy-vs-lazy', pattern: '<.+?>', flags: 'g', input: '<a>b<c>', start: 0, replacement: '[]', splitLimit: null },
  { name: '06-bounded-quantifier', pattern: 'a{2,4}', flags: 'g', input: 'a aa aaa aaaaa', start: 0, replacement: 'X', splitLimit: null },
  { name: '07-word-boundary', pattern: '\\bcat\\b', flags: 'g', input: 'cat catalog scatter cat', start: 0, replacement: 'dog', splitLimit: null },
  { name: '08-non-word-boundary', pattern: '\\Bcat\\B', flags: 'g', input: 'cat scatter', start: 0, replacement: 'X', splitLimit: null },
  { name: '09-positive-lookahead', pattern: '\\d+(?=px)', flags: 'g', input: '10px 20em 30px', start: 0, replacement: '$&!', splitLimit: null },
  { name: '10-negative-lookahead', pattern: 'foo(?!bar)', flags: 'g', input: 'foobar foobaz', start: 0, replacement: 'X', splitLimit: null },
  { name: '11-varlen-lookbehind', pattern: '(?<=a+b)\\d+', flags: 'g', input: 'ab12 aab34 c56', start: 0, replacement: '#', splitLimit: null },
  { name: '12-negative-lookbehind', pattern: '(?<!no-)ok', flags: 'g', input: 'ok no-ok ok', start: 0, replacement: 'YES', splitLimit: null },
  { name: '13-numeric-backref-ci', pattern: '([a-z])\\1', flags: 'gi', input: 'aA bB xy', start: 0, replacement: '$1', splitLimit: null },
  { name: '14-named-backref', pattern: '(?<ch>[a-z])=\\k<ch>', flags: 'g', input: 'x=x y=z a=a', start: 0, replacement: '$<ch>', splitLimit: null },
  { name: '15-optional-alt-captures', pattern: '(a)|(b?)', flags: 'd', input: 'c', start: 0, replacement: '[$1:$2]', splitLimit: null },
  { name: '16-capture-reset-in-loop', pattern: '((a)|(b))+', flags: 'd', input: 'ab', start: 0, replacement: '$1-$2-$3', splitLimit: null },
  { name: '17-named-groups-indices', pattern: '(?<y>\\d{4})-(?<m>\\d{2})-(?<d>\\d{2})', flags: 'dg', input: 'd:2026-12-16!', start: 0, replacement: '$<y>/$<m>/$<d>', splitLimit: null },
  { name: '18-proto-named-group', pattern: '(?<__proto__>val)', flags: 'd', input: 'key=val', start: 0, replacement: '$<__proto__>', splitLimit: null },
  { name: '19-unicode-astral-emoji', pattern: '(😀)+', flags: 'dug', input: 'A😀😀B', start: 0, replacement: '[$1]', splitLimit: null },
  { name: '20-unicode-script-han', pattern: '\\p{Script=Han}+', flags: 'ug', input: 'abc中文123测试', start: 0, replacement: '<$&>', splitLimit: null },
  { name: '21-unicode-category-letter', pattern: '\\p{L}+', flags: 'ug', input: '123café456', start: 0, replacement: 'W', splitLimit: null },
  { name: '22-vflag-intersection', pattern: '[[a-z]&&[d-f]]+', flags: 'vg', input: 'abcdefg', start: 0, replacement: 'X', splitLimit: null },
  { name: '23-vflag-subtraction', pattern: '[[a-z]--[aeiou]]+', flags: 'vg', input: 'hello', start: 0, replacement: '_', splitLimit: null },
  { name: '24-sticky-start-offset', pattern: '\\d+', flags: 'y', input: 'ab123cd', start: 2, replacement: 'NUM', splitLimit: null },
  { name: '25-sticky-miss-at-zero', pattern: '\\d+', flags: 'y', input: 'ab123cd', start: 0, replacement: 'NUM', splitLimit: null },
  { name: '26-global-zero-width-camel', pattern: '(?=[A-Z])', flags: 'g', input: 'fooBarBaz', start: 0, replacement: '-', splitLimit: null },
  { name: '27-global-empty-pattern', pattern: '', flags: 'g', input: 'xyz', start: 0, replacement: '|', splitLimit: null },
  { name: '28-global-zero-width-astral', pattern: '', flags: 'ug', input: 'a😀b', start: 0, replacement: '.', splitLimit: null },
  { name: '29-get-sub-prefix-suffix', pattern: 'mid', flags: 'g', input: 'pre-mid-post', start: 0, replacement: "$$[$`][$'][$$]", splitLimit: null },
  { name: '30-get-sub-12-groups', pattern: '(a)(b)(c)(d)(e)(f)(g)(h)(i)(j)(k)(l)', flags: 'g', input: 'abcdefghijkl', start: 0, replacement: '$12$11$01$0$00$99', splitLimit: null },
  { name: '31-empty-input-miss', pattern: 'abc', flags: 'g', input: '', start: 0, replacement: 'X', splitLimit: null },
  { name: '32-empty-input-zw-hit', pattern: 'a*', flags: 'g', input: '', start: 0, replacement: 'X', splitLimit: null },
  { name: '33-split-capturing-limit', pattern: '([,:])', flags: 'g', input: 'k1:v1,k2:v2,k3', start: 0, replacement: '-', splitLimit: 4 },
  { name: '34-split-limit-zero', pattern: ',', flags: '', input: 'a,b,c', start: 0, replacement: ';', splitLimit: 0 },
  { name: '35-split-trailing-empty', pattern: ',', flags: 'g', input: ',a,,', start: 0, replacement: ';', splitLimit: null },
  { name: '36-cjk-and-ascii-mixed', pattern: '([^\\x00-\\x7f]+)', flags: 'dg', input: 'hi你好world世界!', start: 0, replacement: '[$1]', splitLimit: null },
];

let harness;

before(async () => {
  harness = await createRegexpHarness();
});

after(async () => {
  if (harness) await harness.cleanup();
});

test('ES2024 Node 22 V8 实时差分：36 组模式覆盖全部核心方法与分页拼接等价性', async () => {
  assert.ok(V8_DIFFERENTIAL_CASES.length >= 30, '差分样本须至少覆盖 30 组');

  for (const item of V8_DIFFERENTIAL_CASES) {
    await withCompiled(harness, item.pattern, item.flags, null, async (re) => {
      // 1. test 与 search 差分
      const ofslTest = await re.test(item.input, item.start);
      const v8Test = runV8Test(item.pattern, item.flags, item.input, item.start);
      assert.equal(ofslTest, v8Test, `${item.name}: test 结果与 V8 不一致`);

      const ofslSearch = await re.search(item.input);
      const v8Search = item.input.search(new RegExp(item.pattern, item.flags));
      assert.equal(ofslSearch, v8Search, `${item.name}: search 结果与 V8 不一致`);

      // 2. exec 差分
      const ofslExec = await re.exec(item.input, item.start);
      const v8Exec = runV8Exec(item.pattern, item.flags, item.input, item.start);
      assertMatchMatchesV8(ofslExec, v8Exec, item.input, item.flags, item.start, `${item.name}: exec`);

      // 3. replace 差分（含 replaceAll=false；当有 g 标志时额外验证 replaceAll=true）
      const ofslReplace = await re.replace(item.input, item.replacement, false, item.start);
      const v8Replace = runV8Replace(item.pattern, item.flags, item.input, item.replacement, false, item.start);
      assert.equal(ofslReplace, v8Replace, `${item.name}: replace(replaceAll=false) 与 V8 不一致`);

      if (item.flags.includes('g')) {
        const ofslReplaceAll = await re.replace(item.input, item.replacement, true, null);
        const v8ReplaceAll = runV8Replace(item.pattern, item.flags, item.input, item.replacement, true, null);
        assert.equal(ofslReplaceAll, v8ReplaceAll, `${item.name}: replace(replaceAll=true) 与 V8 不一致`);

        // 4. matchAll 分页（按 maxMatches=1 验证多页游标单调性与拼接等价性）
        const collectedMatches = [];
        let cursor = 0;
        let guard = 0;
        while (true) {
          guard += 1;
          assert.ok(guard <= item.input.length + 10, `${item.name}: matchAll 分页疑似死循环`);
          const page = await re.matchAll(item.input, cursor, 1);
          assert.ok(page.matches.length <= 1, `${item.name}: matchAll 单页超出 maxMatches=1`);
          collectedMatches.push(...page.matches);
          if (page.done) {
            assert.equal(page.nextIndex, 0, `${item.name}: matchAll 终页 nextIndex 须为 0`);
            break;
          }
          assert.ok(page.nextIndex > cursor, `${item.name}: matchAll 非终页游标未前进 (${cursor} -> ${page.nextIndex})`);
          cursor = page.nextIndex;
        }
        const v8All = [...item.input.matchAll(new RegExp(item.pattern, item.flags))];
        assert.equal(collectedMatches.length, v8All.length, `${item.name}: matchAll 拼接总数与 V8 不一致`);
        for (let i = 0; i < v8All.length; i += 1) {
          assertMatchMatchesV8(
            collectedMatches[i],
            v8All[i],
            item.input,
            item.flags,
            v8All[i].index,
            `${item.name}: matchAll[${i}]`,
          );
        }
      }

      // 5. split 分页（按 maxItems=1 验证原子步骤软页长与剩余 limit 扣减拼接等价性）
      const collectedItems = [];
      let splitCursor = 0;
      let remainingLimit = item.splitLimit;
      let splitGuard = 0;
      while (true) {
        splitGuard += 1;
        assert.ok(splitGuard <= item.input.length + 10, `${item.name}: split 分页疑似死循环`);
        const page = await re.split(item.input, remainingLimit, splitCursor, 1);
        collectedItems.push(...page.items);
        if (remainingLimit !== null) {
          remainingLimit -= page.items.length;
          assert.ok(remainingLimit >= 0, `${item.name}: split 返回项数超过剩余 limit`);
        }
        if (page.done) {
          assert.equal(page.nextIndex, 0, `${item.name}: split 终页 nextIndex 须为 0`);
          break;
        }
        assert.ok(page.items.length >= 1, `${item.name}: split 非终页至少应输出 1 项`);
        assert.ok(page.nextIndex > splitCursor, `${item.name}: split 非终页游标未前进 (${splitCursor} -> ${page.nextIndex})`);
        splitCursor = page.nextIndex;
      }
      const v8Split = item.input
        .split(new RegExp(item.pattern, item.flags), item.splitLimit ?? undefined)
        .map((v) => (v === undefined ? null : v));
      assert.deepEqual(collectedItems, v8Split, `${item.name}: split 分页拼接与 V8 不一致`);
    });
  }
});

// ============================================================================
// 2. ES2025 test262 锁定黄金向量（RegExp.escape / 重复具名组 / 内联修饰符）
// ============================================================================

test('ES2025 test262 黄金向量：RegExp.escape 完整转义表与回环匹配', async () => {
  const escapeCases = [
    { input: '', expected: '' },
    { input: '0abc', expected: '\\x30abc' },
    { input: '9_Z', expected: '\\x39_Z' },
    { input: 'a1Z9_', expected: '\\x611Z9_' },
    { input: 'Z0', expected: '\\x5a0' },
    { input: '_a', expected: '_a' },
    { input: '中文a0', expected: '中文a0' },
    { input: '😀_1', expected: '😀_1' },
    { input: '^$\\.*+?()[]{}|/', expected: '\\^\\$\\\\\\.\\*\\+\\?\\(\\)\\[\\]\\{\\}\\|\\/' },
    { input: '\t\n\v\f\r', expected: '\\t\\n\\v\\f\\r' },
    {
      input: ',-=<>#&!%:;@~\'`"',
      expected: '\\x2c\\x2d\\x3d\\x3c\\x3e\\x23\\x26\\x21\\x25\\x3a\\x3b\\x40\\x7e\\x27\\x60\\x22',
    },
    {
      input: ' \u00a0\u1680\u2000\u200a\u2028\u2029\u202f\u205f\u3000\ufeff',
      expected: '\\x20\\xa0\\u1680\\u2000\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff',
    },
    // Spec 0002：复用 libregexp lre_is_space，U+0085 保持原字
    { input: '\u0085', expected: '\u0085' },
  ];

  for (const { input, expected } of escapeCases) {
    const actual = await harness.escape(input);
    assert.equal(actual, expected, `escape(${JSON.stringify(input)}) 不一致`);

    // 验证转义后的模式可编译并精确锚定原字面量
    await withCompiled(harness, `^${actual}$`, 'u', null, async (re) => {
      assert.equal(await re.test(input, null), true, `escape 回环未命中: ${JSON.stringify(input)}`);
      assert.equal(await re.test(`${input}extra`, null), false, `escape 回环误命中后缀: ${JSON.stringify(input)}`);
    });
  }
});

test('ES2025 test262 黄金向量：重复具名捕获组（duplicate named groups）', async () => {
  await withCompiled(harness, '(?:(?<x>a)|(?<x>b))', 'd', null, async (re) => {
    const mA = await re.exec('a', null);
    assert.equal(mA.matched, true);
    assert.deepEqual(mA.groups, ['a', 'a', null]);
    assert.deepEqual(mA.groupNames, ['x', 'x']);
    assert.deepEqual({ ...mA.namedGroups }, { x: 'a' });
    assert.deepEqual(mA.indices, [0, 1, 0, 1, -1, -1]);

    const mB = await re.exec('b', null);
    assert.equal(mB.matched, true);
    assert.deepEqual(mB.groups, ['b', null, 'b']);
    assert.deepEqual(mB.groupNames, ['x', 'x']);
    assert.deepEqual({ ...mB.namedGroups }, { x: 'b' });
    assert.deepEqual(mB.indices, [0, 1, -1, -1, 0, 1]);

    assert.equal(await re.replace('b', '[$<x>]', false, null), '[b]');
  });

  // 全部同名分支均未参与时，namedGroups 保留键且值为 null
  await withCompiled(harness, '(?:(?<x>a)|(?<x>b))?', '', null, async (re) => {
    const mEmpty = await re.exec('c', null);
    assert.equal(mEmpty.matched, true);
    assert.deepEqual(mEmpty.groups, ['', null, null]);
    assert.deepEqual({ ...mEmpty.namedGroups }, { x: null });
  });

  // 重复具名组与反向引用 \k<name> 联合
  await withCompiled(harness, '(?<a>1)(?:(?<b>2)|(?<b>3))\\k<b>', '', null, async (re) => {
    assert.equal(await re.test('122', null), true);
    assert.equal(await re.test('133', null), true);
    assert.equal(await re.test('123', null), false);
  });
});

test('ES2025 test262 黄金向量：内联修饰符（regexp-modifiers）', async () => {
  await withCompiled(harness, '(?i:abc)def', '', null, async (re) => {
    assert.equal(await re.test('ABCdef', null), true);
    assert.equal(await re.test('ABCDEF', null), false);
  });

  await withCompiled(harness, '(?-i:abc)def', 'i', null, async (re) => {
    assert.equal(await re.test('abcDEF', null), true);
    assert.equal(await re.test('ABCDEF', null), false);
  });

  await withCompiled(harness, '(?m:^foo)', '', null, async (re) => {
    assert.equal(await re.test('bar\nfoo', null), true);
  });

  await withCompiled(harness, '(?-m:^foo)', 'm', null, async (re) => {
    assert.equal(await re.test('bar\nfoo', null), false);
    assert.equal(await re.test('foo\nbar', null), true);
  });

  await withCompiled(harness, '(?s:a.b)c.d', '', null, async (re) => {
    assert.equal(await re.test('a\nbcxd', null), true);
    assert.equal(await re.test('a\nbc\nd', null), false);
  });

  await withCompiled(harness, '(?i:a(?-i:b)c)', '', null, async (re) => {
    assert.equal(await re.test('AbC', null), true);
    assert.equal(await re.test('ABC', null), false);
  });
});

// ============================================================================
// 3. 安全、生命周期与性能边界回归
// ============================================================================

test('性能基线：1 MiB 正常输入在默认预算下正常通过', async () => {
  const payload = `${'a'.repeat(1024 * 1024 - 6)}needle`;
  assert.equal(Buffer.byteLength(payload, 'utf8'), 1024 * 1024);

  await withCompiled(harness, 'needle$', '', null, async (re) => {
    const idx = await re.search(payload);
    assert.equal(idx, 1024 * 1024 - 6);
    assert.equal(await re.test(payload, null), true);
  });
});

test('防 ReDoS：默认预算下 (a+)+$ 30 字节不匹配样本确定性返回 -22004 且在有界时间内熔断', async () => {
  const evilInput = `${'a'.repeat(29)}!`;
  assert.equal(Buffer.byteLength(evilInput, 'utf8'), 30);

  await withCompiled(harness, '(a+)+$', '', null, async (re) => {
    const startMs = performance.now();
    await assertOfslRejects(
      () => re.test(evilInput, null),
      -22004,
      'OFSN_REGEXP_ERR_MATCH_LIMIT_EXCEEDED',
      'ReDoS 30B 默认预算',
    );
    const elapsedMs = performance.now() - startMs;
    // WHY：默认 matchLimit=10^7 对应 libregexp 1000 次 INTERRUPT_COUNTER_INIT=10000 轮询；
    // 实机 MSVC /O2 + 子进程 IPC 实测约 160-200ms，断言 < 1000ms 防止指数级卡死并规避机器抖动。
    assert.ok(elapsedMs < 1000, `ReDoS 熔断耗时超标: ${elapsedMs.toFixed(2)}ms >= 1000ms`);
  });
});

test('深度边界：250 层扁平无捕获组嵌套通过，超默认 depthLimit=256 返回 -22005', async () => {
  const deep250 = `${'(?:'.repeat(250)}a${')'.repeat(250)}`;
  await withCompiled(harness, deep250, '', null, async (re) => {
    assert.equal(await re.test('a', null), true);
    assert.equal(await re.test('b', null), false);
  });

  const deep257 = `${'(?:'.repeat(257)}a${')'.repeat(257)}`;
  await assertOfslRejects(
    () => harness.compile(deep257, '', null),
    -22005,
    'OFSN_REGEXP_ERR_DEPTH_LIMIT_EXCEEDED',
    '超过默认 depthLimit=256',
  );
});

test('捕获组硬上限：254 组编译与匹配通过，255 组返回 -22001', async () => {
  const cap254 = '(a)'.repeat(254);
  const input254 = 'a'.repeat(254);
  await withCompiled(harness, cap254, '', null, async (re) => {
    const m = await re.exec(input254, null);
    assert.equal(m.matched, true);
    assert.equal(m.groups.length, 255);
    assert.equal(m.groups[0], input254);
    assert.equal(m.groups[254], 'a');
  });

  const cap255 = '(a)'.repeat(255);
  await assertOfslRejects(
    () => harness.compile(cap255, '', null),
    -22001,
    'OFSN_REGEXP_ERR_INVALID_PATTERN',
    '255 个显式捕获组越界',
  );
});

test('资源生命周期与预算错误边界：重复 dispose 幂等与 use-after-dispose 返回 -4', async () => {
  if (harness.adapterKind === 'wasm') {
    const re = await harness.compile('(a+)', '', null);
    assert.equal(await re.test('aaa', null), true);
    await re.dispose();
    // 二次 dispose 必须保持幂等
    await re.dispose();

    // 销毁后全部实例方法必须拒绝并返回 OFSN_ERR_NOT_INITIALIZED (-4)
    await assertOfslRejects(() => re.test('a', null), -4, 'OFSN_ERR_NOT_INITIALIZED', 'use-after-dispose test');
    await assertOfslRejects(() => re.exec('a', null), -4, 'OFSN_ERR_NOT_INITIALIZED', 'use-after-dispose exec');
    await assertOfslRejects(() => re.matchAll('a', null, null), -4, 'OFSN_ERR_NOT_INITIALIZED', 'use-after-dispose matchAll');
    await assertOfslRejects(() => re.search('a'), -4, 'OFSN_ERR_NOT_INITIALIZED', 'use-after-dispose search');
    await assertOfslRejects(() => re.replace('a', 'b', false, null), -4, 'OFSN_ERR_NOT_INITIALIZED', 'use-after-dispose replace');
    await assertOfslRejects(() => re.split('a', null, null, null), -4, 'OFSN_ERR_NOT_INITIALIZED', 'use-after-dispose split');
  }

  // 非法 0 选项与超输出上限
  await assertOfslRejects(
    () => harness.compile('a', '', { matchLimit: 0, depthLimit: null, heapLimitKiB: null, maxOutputBytes: null }),
    -2,
    'OFSN_ERR_INVALID_ARG',
    'matchLimit=0',
  );
  await assertOfslRejects(
    () => harness.compile('a', '', { matchLimit: null, depthLimit: null, heapLimitKiB: null, maxOutputBytes: 0 }),
    -2,
    'OFSN_ERR_INVALID_ARG',
    'maxOutputBytes=0',
  );

  await withCompiled(
    harness,
    '(a)',
    'g',
    { matchLimit: null, depthLimit: null, heapLimitKiB: null, maxOutputBytes: 1048576 },
    async (re) => {
      await assertOfslRejects(
        () => re.replace('a'.repeat(2048), '$&'.repeat(550), true, null),
        -22007,
        'OFSN_REGEXP_ERR_OUTPUT_LIMIT_EXCEEDED',
        'replace 超出 maxOutputBytes',
      );
    },
  );

  // 独立审查 Major #1：$<> 在同时存在匿名组和具名组时不得误匹配匿名组
  await withCompiled(harness, '(a)(?<x>b)', '', null, async (re) => {
    assert.equal(await re.replace('ab', '$<>-$<x>-$1', false, null), '-b-a');
  });

  // 独立审查 Major #2：matchAll 在 u/v 模式下落在代理对低代理中点必须返回 -2
  for (const flags of ['gu', 'gv']) {
    await withCompiled(harness, '.', flags, null, async (re) => {
      await assertOfslRejects(
        () => re.matchAll('😀a', 1, null),
        -2,
        'OFSN_ERR_INVALID_ARG',
        `matchAll ${flags} 中段代理`,
      );
    });
  }

  // 独立审查 Major #3：MatchPage / SplitPage 固定壳精确字节边界（exact 与 exact-1）
  // {"done":true,"items":["a","b"],"nextIndex":0} = 33 + 4 + 1 + 3 + 1 + 3 = 45 字节
  await withCompiled(
    harness,
    ',',
    '',
    { matchLimit: null, depthLimit: null, heapLimitKiB: null, maxOutputBytes: 45 },
    async (re) => {
      const page = await re.split('a,b', null, null, null);
      assert.deepEqual(page, { items: ['a', 'b'], nextIndex: 0, done: true });
    },
  );
  await withCompiled(
    harness,
    ',',
    '',
    { matchLimit: null, depthLimit: null, heapLimitKiB: null, maxOutputBytes: 44 },
    async (re) => {
      const p1 = await re.split('a,b', null, null, null);
      assert.equal(p1.done, false);
      assert.deepEqual(p1.items, ['a']);
      const p2 = await re.split('a,b', null, p1.nextIndex, null);
      assert.deepEqual(p2, { items: ['b'], nextIndex: 0, done: true });
    },
  );

  // 独立审查 Major #4：单次 replace 中 $& 内存放大须增量拦截返回 -22007 而非 OOM
  await withCompiled(
    harness,
    'a+',
    '',
    { matchLimit: null, depthLimit: null, heapLimitKiB: null, maxOutputBytes: 1024 },
    async (re) => {
      await assertOfslRejects(
        () => re.replace('a'.repeat(512), '$&'.repeat(100), false, null),
        -22007,
        'OFSN_REGEXP_ERR_OUTPUT_LIMIT_EXCEEDED',
        '单次 replace 内存放大防 DoS',
      );
    },
  );
});
