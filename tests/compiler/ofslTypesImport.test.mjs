// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave1a-target-support-diagnostics
// 受控纯类型导入 *.ofsl-types.ts 编译测试：验证内联单单元自包含 IR/IDL 与六类非法导入拦截。
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

import { compileDslUnit } from '@openfsn/ofsl-dsl-compiler';
import { buildSemanticModel } from '../../scripts/compiler/lib/build-semantic-model.mjs';
import { canonicalizeIr } from '../../scripts/compiler/lib/canonicalize-ir.mjs';
import { emitIdl } from '../../scripts/compiler/lib/emit-idl.mjs';
import { emitIr } from '../../scripts/compiler/lib/emit-ir.mjs';
import { parseSource } from '../../scripts/compiler/lib/parse-source.mjs';
import { resolveTypes } from '../../scripts/compiler/lib/resolve-types.mjs';
import { verifyIr } from '../../scripts/compiler/lib/verify-ir.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');
const tempBase = resolve(repoRoot, 'temp');

function compileFile(entryAbs, sourcePath) {
  const failures = [];
  const sourceText = undefined;
  const fsText = (awaitReadText(entryAbs));
  const parsed = parseSource(fsText, sourcePath, failures);
  parsed.sourceAbs = entryAbs;
  const { _importedTypeFiles, ...semantic } = buildSemanticModel(parsed, failures);
  const resolved = resolveTypes(semantic, failures, 'v2');
  const ir = canonicalizeIr(emitIr(resolved, 'v2'));
  verifyIr(ir, resolved, failures, 'v2');
  const idl = emitIdl(ir, failures, 'v2');
  return { failures, ir, idl, importedTypeFiles: _importedTypeFiles ?? [], sourceText };
}

import { readFileSync } from 'node:fs';
function awaitReadText(p) {
  return readFileSync(p, 'utf8');
}

function makeMainDsl(importLine, methodSig = 'abstract inspect(cfg: SharedConfig): SharedMode;') {
  return `/**
 * @ofsl.file.module ofsl.fixture
 * @ofsl.file.idlModule fixture
 * @ofsl.file.version 2.0.0
 */
${importLine}

/**
 * @ofsl.target_support web=supported
 */
export default abstract class Fixture {
  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner fixture.Client
   * @ofsl.public_subject client
   * @ofsl.public_verb inspect
   * @ofsl.c_symbol ofsn_client_inspect
   * @ofsl.public_method inspect
   * @ofsl.thread_safe true
   * @ofsl.requires []
   * @ofsl.authorization_route legacy_literal
   */
  ${methodSig}
}
`;
}

test('受控 import type *.ofsl-types.ts 内联进入单单元自包含 IR/IDL，并忽略未引用类型', () => {
  mkdirSync(tempBase, { recursive: true });
  const workspace = mkdtempSync(resolve(tempBase, 'ofsl-types-pos-'));
  try {
    const modDir = resolve(workspace, 'fixture');
    mkdirSync(modDir, { recursive: true });
    writeFileSync(resolve(modDir, 'nested.ofsl-types.ts'), `/**
 * @ofsl.kind enum
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner fixture.SharedMode
 */
export const enum SharedMode {
  FAST = 1,
  STRICT = 2,
}
`, 'utf8');
    writeFileSync(resolve(modDir, 'shared.ofsl-types.ts'), `import type { SharedMode } from './nested.ofsl-types.ts';

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner fixture.InnerSpec
 */
interface InnerSpec {
  mode: SharedMode;
  limit: uint32;
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner fixture.SharedConfig
 */
export interface SharedConfig {
  spec: InnerSpec;
  label: string;
}

/**
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner fixture.UnusedExtra
 */
export interface UnusedExtra {
  ignored: uint32;
}
`, 'utf8');

    const entryAbs = resolve(modDir, 'fixture.ofsl.ts');
    const sourceText = makeMainDsl("import type { SharedConfig, SharedMode } from './shared.ofsl-types.ts';");
    // shared.ofsl-types.ts 导入了 SharedMode，但在 fixture.ofsl.ts 中直接从 shared 导入 SharedMode 须校验 exportedNames；
    // 让 fixture 直接从 nested 导入 SharedMode，从 shared 导入 SharedConfig，验证传递依赖 InnerSpec + SharedMode。
    const validSource = makeMainDsl(
      "import type { SharedConfig } from './shared.ofsl-types.ts';\nimport type { SharedMode } from './nested.ofsl-types';",
    );
    writeFileSync(entryAbs, validSource, 'utf8');
    const res = compileFile(entryAbs, 'ofsl/dsl/modules/fixture/fixture.ofsl.ts');
    assert.deepEqual(res.failures, []);
    assert.ok(res.ir.types.SharedConfig, 'IR 必须内联 SharedConfig');
    assert.ok(res.ir.types.InnerSpec, 'IR 必须内联传递依赖 InnerSpec');
    assert.ok(res.ir.types.SharedMode, 'IR 必须内联传递依赖 SharedMode');
    assert.equal(res.ir.types.UnusedExtra, undefined, '未导入且未引用的 UnusedExtra 不得进入 IR');
    assert.ok(res.idl.types.SharedConfig && res.idl.types.InnerSpec && res.idl.types.SharedMode, 'IDL 必须自包含全部导入类型');
    assert.equal(res.importedTypeFiles.length, 2, 'provenance 哈希输入必须记录两个导入文件');

    const compiledPkg = compileDslUnit({
      sourcePath: entryAbs,
      sourceText: validSource,
      moduleName: 'fixture',
    });
    assert.equal(compiledPkg.verification.valid, true);
    assert.equal(sourceText.includes('SharedMode'), true);
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});

test('拒绝普通值导入、非 .ofsl-types、default/namespace 导入、as 别名伪装、循环导入、越界路径与内含服务类', () => {
  mkdirSync(tempBase, { recursive: true });
  const workspace = mkdtempSync(resolve(tempBase, 'ofsl-types-neg-'));
  try {
    const modDir = resolve(workspace, 'mod');
    mkdirSync(modDir, { recursive: true });
    writeFileSync(resolve(workspace, 'outside.ofsl-types.ts'), `export interface OutsideType { id: uint32; }\n`, 'utf8');
    writeFileSync(resolve(modDir, 'cyc_a.ofsl-types.ts'), `import type { CycB } from './cyc_b.ofsl-types.ts';\nexport interface CycA { b: CycB; }\n`, 'utf8');
    writeFileSync(resolve(modDir, 'cyc_b.ofsl-types.ts'), `import type { CycA } from './cyc_a.ofsl-types.ts';\nexport interface CycB { a: CycA; }\n`, 'utf8');
    writeFileSync(resolve(modDir, 'has_service.ofsl-types.ts'), `export interface OkType { id: uint32; }\nexport default abstract class BadService { abstract ping(): void; }\n`, 'utf8');
    writeFileSync(resolve(modDir, 'ok.ofsl-types.ts'), `export interface OkType { id: uint32; }\n`, 'utf8');

    const syntacticRejects = [
      ['普通值导入', "import { OkType } from './ok.ofsl-types.ts';"],
      ['非 .ofsl-types 后缀', "import type { OkType } from './other.ts';"],
      ['default type 导入', "import type OkType from './ok.ofsl-types.ts';"],
      ['namespace type 导入', "import type * as OkNs from './ok.ofsl-types.ts';"],
      ['as 别名伪装原语', "import type { OkType as int8 } from './ok.ofsl-types.ts';"],
      ['as 重命名别名', "import type { OkType as RenamedType } from './ok.ofsl-types.ts';"],
      ['直接导入原语名', "import type { int8 } from './ok.ofsl-types.ts';"],
      ['裸包名导入', "import type { OkType } from 'pkg/ok.ofsl-types.ts';"],
    ];

    for (const [label, importStmt] of syntacticRejects) {
      const failures = [];
      const src = makeMainDsl(importStmt, 'abstract inspect(): void;');
      parseSource(src, 'ofsl/dsl/modules/fixture/fixture.ofsl.ts', failures);
      assert.ok(
        failures.some((item) => item.includes('imports are forbidden in the canonical DSL source')),
        `${label}: 必须沿用既有文案报错，实际：${failures.join(' | ')}`,
      );
      assert.throws(() => compileDslUnit({ sourceText: src, moduleName: 'fixture' }), /imports are forbidden/);
    }

    const diskRejects = [
      ['越界路径 ../outside.ofsl-types.ts', "import type { OutsideType } from '../outside.ofsl-types.ts';", /escapes module directory/],
      ['循环导入 cyc_a <-> cyc_b', "import type { CycA } from './cyc_a.ofsl-types.ts';", /cyclic \*\.ofsl-types\.ts import/],
      ['*.ofsl-types.ts 内含服务类', "import type { OkType } from './has_service.ofsl-types.ts';", /must not declare service classes/],
    ];

    for (const [label, importStmt, expectedPattern] of diskRejects) {
      const entryAbs = resolve(modDir, 'fixture.ofsl.ts');
      const src = makeMainDsl(importStmt, 'abstract inspect(): void;');
      writeFileSync(entryAbs, src, 'utf8');
      const res = compileFile(entryAbs, 'ofsl/dsl/modules/fixture/fixture.ofsl.ts');
      assert.ok(
        res.failures.some((item) => expectedPattern.test(item)),
        `${label}: 预期匹配 ${expectedPattern}，实际：${res.failures.join(' | ')}`,
      );
      assert.throws(() => compileDslUnit({ sourcePath: entryAbs, sourceText: src, moduleName: 'fixture' }), expectedPattern);
    }

    // 本地同名碰撞
    const entryAbs = resolve(modDir, 'fixture.ofsl.ts');
    const collideSrc = makeMainDsl(
      "import type { OkType } from './ok.ofsl-types.ts';\n/** @ofsl.action add\n * @ofsl.exposure value_type\n * @ofsl.public_owner fixture.OkType\n */\nexport interface OkType { localId: uint32; }",
      'abstract inspect(x: OkType): void;',
    );
    writeFileSync(entryAbs, collideSrc, 'utf8');
    const collideRes = compileFile(entryAbs, 'ofsl/dsl/modules/fixture/fixture.ofsl.ts');
    assert.ok(collideRes.failures.some((item) => item.includes('collides with local named type')));
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});
