import assert from 'node:assert/strict';
import { test } from 'node:test';
import ts from 'typescript';

import {
  compileDslUnit,
  getClassDocText,
  parseTargetSupportTags,
  validateTargetSupport,
  verifyIrDocument,
} from '../dist/index.js';

test('getClassDocText 仅读取紧邻类声明的 JSDoc 注释块', () => {
  const code = `
// 顶部文件说明注释，不应被读取
/** @ofsl.target_support web=unsupported web_reason="not adjacent" */
const helper = 1;

/**
 * @ofsl.target_support web=gateway web_reason="requires gateway"
 */
export default abstract class DemoService {
  abstract ping(): Promise<string>;
}
`;
  const sf = ts.createSourceFile('demo.ofsl.ts', code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const classNode = sf.statements.find((stmt) => ts.isClassDeclaration(stmt));
  const doc = getClassDocText(classNode, sf);
  assert.match(doc, /web=gateway/u);
  assert.doesNotMatch(doc, /not adjacent/u);
});

test('parseTargetSupportTags 正确解析 web 模式与转义 web_reason', () => {
  const failures = [];
  const parsed = parseTargetSupportTags(
    ['web=unsupported web_reason="requires \\"native\\" socket"'],
    'demo.ofsl.ts',
    'DemoService',
    failures,
  );
  assert.deepEqual(failures, []);
  assert.deepEqual(parsed, {
    web: 'unsupported',
    webReason: 'requires "native" socket',
  });
});

test('verifyIrDocument 与 VIR-024 拦截非 supported 缺失 webReason', () => {
  const ir = {
    irVersion: '2.1',
    module: 'demo',
    types: {},
    services: {
      DemoService: {
        attributes: { targetSupport: { web: 'unsupported' } },
        functions: {
          run: {
            method: 'run',
            params: [],
            returns: { type: 'void' },
            attributes: {
              async: true,
              requires: [],
              thread_safe: true,
              targetSupport: { web: 'supported' },
            },
          },
        },
      },
    },
  };
  const result = verifyIrDocument(ir);
  assert.equal(result.valid, false);
  assert.ok(result.failures.some((msg) => msg.includes('[VIR-024]') && msg.includes('webReason is required')));

  const extraFailures = [];
  validateTargetSupport(ir, extraFailures, { name: 'v2', irVersion: '2.1', typeRefKinds: [] });
  assert.ok(extraFailures.length > 0);
});

test('compileDslUnit 编译单单元 .ofsl.ts 为 IR 与 IDL', () => {
  const sourceText = `
/**
 * @ofsl.module demo_unit
 * @ofsl.target_support web=degraded web_reason="browser uses memory shim"
 */
export default abstract class DemoUnit {
  /**
   * @ofsl.requires demo.read
   * @ofsl.target_support web=supported
   */
  abstract readValue(key: string): Promise<string>;
}
`;
  const compiled = compileDslUnit({
    sourcePath: 'ofsl/dsl/modules/demo_unit/demo_unit.ofsl.ts',
    sourceText,
  });
  assert.equal(compiled.module, 'demo_unit');
  assert.equal(compiled.className, 'DemoUnit');
  assert.equal(compiled.verification.valid, true);
  assert.equal(compiled.idl.module, 'demo_unit');
  assert.deepEqual(compiled.idl.services.DemoUnit.functions.readValue.attributes.requires, ['demo.read']);
});
