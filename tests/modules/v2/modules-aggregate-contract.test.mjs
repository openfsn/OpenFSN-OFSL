import assert from 'node:assert/strict';
import test from 'node:test';

import { MODULES_AGGREGATE_GROUPS, parseModulesAggregateTap,
  validateModulesCaseResult } from '../../migration/v2/modulesReceiptModel.mjs';
import { runModulesAggregate, runTap } from './run-modules-green.mjs';

function tap(count) {
  return `TAP version 13\n${Array.from({ length: count }, (_, index) => `ok ${index + 1} - 模型case`).join('\n')}\n`
    + `1..${count}\n# tests ${count}\n# suites 0\n# pass ${count}\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n`;
}

test('原 aggregate 完整执行三组文件，数量仅由原 TAP 派生并绑定 receipt', () => {
  for (const ownerCount of [19, 23]) {
    const counts = [5, ownerCount, 3];
    const executions = [];
    const aggregate = runModulesAggregate(null, (label, args, layout) => {
      const index = executions.length;
      executions.push({ label, args });
      assert.equal(layout, null);
      return parseModulesAggregateTap(tap(counts[index]));
    });
    assert.deepEqual(executions, MODULES_AGGREGATE_GROUPS);
    assert.equal(aggregate.ownerAdapterTestCount, ownerCount);
    assert.equal(aggregate.generatorRegressionTestCount, aggregate.tapSummaries['generator-regression'].tests);
    assert.equal(aggregate.generatorRegressionFileTestCount, aggregate.generatorRegressionTestCount);
    assert.doesNotThrow(() => validateModulesCaseResult('modules-aggregate', aggregate));
    assert.doesNotThrow(() => validateModulesCaseResult('modules-aggregate', { ...aggregate,
      tapSummaries: Object.fromEntries(Object.entries(aggregate.tapSummaries).sort()) }));
    assert.throws(() => validateModulesCaseResult('modules-aggregate', { ...aggregate, ownerAdapterTestCount: 17 }), /绑定/u);
    for (const key of ['tapSummaries', 'ownerAdapterTestCount', 'generatorRegressionTestCount', 'coreBindingTestCount']) {
      const { [key]: _missing, ...missing } = aggregate;
      assert.throws(() => validateModulesCaseResult('modules-aggregate', missing));
    }
  }
});

test('原 TAP parser 拒绝缺失摘要、失败、cancel、skip、todo、空执行与不完整plan', () => {
  const valid = tap(2);
  assert.equal(runTap('owner-adapter', [], null, () => ({ stdout: valid })).tests, 2);
  for (const raw of [
    tap(0), valid.replace('# tests 2\n', ''), `${valid}# pass 2\n`,
    valid.replace('# tests 2', '# tests 3'), valid.replace('# tests 2', '# tests 3').replace('# pass 2', '# pass 3'),
    valid.replace('1..2', '1..3'),
    valid.replace('ok 2 - 模型case\n', ''), valid.replace('ok 2 -', 'ok 1 -'),
    ...['fail', 'cancelled', 'skipped', 'todo'].map((key) => valid.replace(`# ${key} 0`, `# ${key} 1`)),
  ]) assert.throws(() => parseModulesAggregateTap(raw));
  const nested = 'TAP version 13\n    ok 1 - 子case\n    1..1\nok 1 - 父case\n1..1\n'
    + '# tests 2\n# suites 0\n# pass 2\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n';
  assert.equal(parseModulesAggregateTap(nested).tests, 2);
  for (const directive of ['SKIP', 'TODO']) assert.throws(() => parseModulesAggregateTap(
    nested.replace('子case', `子case # ${directive} 未执行`)), /未执行项/u);
});
