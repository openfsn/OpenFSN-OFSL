import assert from 'node:assert/strict';
import test from 'node:test';

import {
  C_ABI_GLUE_PART_LIMIT_BYTES,
  renderCAbiGluePlans,
} from '../../scripts/generator/lib/c-abi-glue-sharding.mjs';

const plan = {
  templatePath: 'generator/templates/cpp_core/c_api_glue.ejs',
  relativeOutputPath: 'dist/cpp/network_tcp/network_tcp_c_api.cpp',
  outputPath: 'C:/fixture/dist/cpp/network_tcp/network_tcp_c_api.cpp',
};

test('大型 async operation module 将 module support 纳入既有 C ABI glue 分片，小 module 保持单文件', () => {
  const failures = [];
  const sections = Array.from({ length: 4 }, (_, index) => ({
    name: `operation${index}`,
    text: `// operation-${index}\n${'x'.repeat(14_000)}`,
  }));
  const context = {
    isV2: true,
    functions: [],
    operationGlue: sections.map((section) => section.text).join('\n\n'),
    operationGlueSections: sections,
    cppCanonicalJsonAdapter: { active: false, aliases: '', descriptors: '', lowering: '', bridges: '' },
    generatedCoreAnchorBindings: [],
    hasGeneratedCoreAnchorBindings: false,
  };

  const rendered = renderCAbiGluePlans(plan, context, failures, { renderer: syntheticRenderer });
  assert.deepEqual(failures, []);
  assert.equal(rendered.length > 2, true);
  assert.equal(rendered.every((item) => Buffer.byteLength(item.text, 'utf8') < C_ABI_GLUE_PART_LIMIT_BYTES), true);
  const aggregate = rendered.find((item) => item.relativeOutputPath === plan.relativeOutputPath);
  assert.ok(aggregate);
  assert.equal((aggregate.text.match(/#include ".+\.part-\d{3}\.cpp"/g) ?? []).length, rendered.length - 1);

  const small = renderCAbiGluePlans(plan, {
    ...context,
    operationGlue: '// small',
    operationGlueSections: [{ name: 'small', text: '// small' }],
  }, [], { renderer: syntheticRenderer });
  assert.equal(small.length, 1);
  assert.equal(small[0].relativeOutputPath, plan.relativeOutputPath);
});

function syntheticRenderer(_templatePath, context) {
  let text = '/* generated */\n';
  if (context.cAbiGlueEmitModuleSupport !== false) {
    text += context.cppCanonicalJsonAdapter?.descriptors ?? '';
    text += context.cppCanonicalJsonAdapter?.lowering ?? '';
    text += context.cppCanonicalJsonAdapter?.bridges ?? '';
    text += context.operationGlue ?? '';
  }
  if (context.cAbiGlueHasParts) {
    text += (context.cAbiGluePartIncludes ?? []).map((name) => `#include "${name}"`).join('\n');
  } else {
    text += (context.functions ?? []).map((fn) => fn.cAbi?.glueBody ?? '').join('\n');
  }
  return text;
}
