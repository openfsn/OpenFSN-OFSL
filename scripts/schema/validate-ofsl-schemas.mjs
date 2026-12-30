#!/usr/bin/env node
// JSON Schema 校验门禁：对命令行传入的 JSON 文件（含 glob）逐个按其 $schema 指向的本地 Schema 校验。
// 流程：
// 1. 展开命令行参数中的 glob，得到待校验 JSON 清单；为空则报使用法；
// 2. 预扫 ofsl/schema/ 下全部 *.schema.json，要求 $schema 为 Draft 2020-12、$id 存在且不重复；
// 3. 对每个输入文件，读取其 $schema 相对路径解析出对应 Schema，调用 validateJsonAgainstSchema 校验；
//    输入若本身是 *.schema.json 则跳过实例校验（其规范性已在第 2 步覆盖）。
// 校验 IR / IDL / registry / idlc-schema-map 等契约制品的结构合法性，是契约门禁的 schema 层。
import { dirname, resolve } from 'node:path';
import { loadJsonFile, validateJsonBySchema } from '@openfsn/codegen-kit';
import {
  assertNoFailures,
  expandPathArgs,
  listFiles,
  repoRoot,
} from '../lib/ofsl-contract-utils.mjs';

const inputs = expandPathArgs(process.argv.slice(2));
const failures = [];

if (inputs.length === 0) {
  failures.push('usage: node scripts/schema/validate-ofsl-schemas.mjs <json-or-glob> [...]');
}

const schemaFiles = listFiles('ofsl/schema', (path) => path.endsWith('.schema.json'));
const schemaIds = new Map();
for (const schemaFile of schemaFiles) {
  const schema = loadJsonFile(resolve(repoRoot, schemaFile));
  if (schema.$schema !== 'https://json-schema.org/draft/2020-12/schema') {
    failures.push(`${schemaFile}: $schema must be JSON Schema Draft 2020-12`);
  }
  if (!schema.$id) {
    failures.push(`${schemaFile}: missing $id`);
  } else if (schemaIds.has(schema.$id)) {
    failures.push(`${schemaFile}: duplicate $id also used by ${schemaIds.get(schema.$id)}`);
  } else {
    schemaIds.set(schema.$id, schemaFile);
  }
}

for (const input of inputs) {
  const instance = loadJsonFile(resolve(repoRoot, input));
  if (input.endsWith('.schema.json')) {
    continue;
  }
  if (!instance.$schema) {
    failures.push(`${input}: missing $schema`);
    continue;
  }
  const schemaPath = resolve(repoRoot, dirname(input), instance.$schema);
  const schema = loadJsonFile(schemaPath);
  const result = validateJsonBySchema({ data: instance, schema, label: input });
  for (const failure of result.errors) {
    failures.push(`${input}: ${failure}`);
  }
}

assertNoFailures(failures, `validated ${inputs.length} JSON file(s) and ${schemaFiles.length} schema file(s)`);
