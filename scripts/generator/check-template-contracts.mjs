#!/usr/bin/env node
// Generator 模板契约门禁：通用模板头与字段契约交给 codegen-kit，OFSL sdk target 闭合由本 wrapper 追加校验。
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { checkTemplateContracts } from '@openfsn/codegen-kit';
import {
  assertNoFailures,
  readJson,
  repoRoot,
} from '../lib/ofsl-contract-utils.mjs';
import { loadSdkTargetsRegistry } from './load-sdk-targets.mjs';
import { inspectTemplateRendererSyntax } from './lib/template-renderer.mjs';

const contract = readJson('generator/src/idlc-schema-map.json');
const sdkTargets = loadSdkTargetsRegistry();
const failures = [];
const templates = contract.templates ?? [];
const mapByPath = new Map(templates.map((template) => [template.path, template]));

const contractResult = await checkTemplateContracts({
  root: repoRoot,
  templateSearchRoot: 'generator/templates',
  schemaMap: contract,
});
failures.push(...contractResult.failures);
const rendererInspection = inspectRendererSyntax(templates, failures);

for (const [groupName, templatePaths] of Object.entries(sdkTargets.templateGroups ?? {})) {
  for (const templatePath of templatePaths) {
    if (!mapByPath.has(templatePath)) {
      failures.push(`${templatePath}: sdk-targets templateGroups.${groupName} missing from idlc-schema-map.json`);
    }
  }
}

for (const target of sdkTargets.targets ?? []) {
  const groupPaths = sdkTargets.templateGroups?.[target.templateGroup];
  if (!groupPaths) {
    failures.push(`sdk-targets targets.${target.id}: undefined templateGroup ${target.templateGroup}`);
  }
}

assertNoFailures(
  failures,
  `checked ${templates.length} generator template contract(s), renderer EJS AST ${rendererInspection.templates} template(s)/${rendererInspection.expressions} interpolation(s)/${rendererInspection.scriptlets} scriptlet(s), and sdk-target registry map closure`,
);

function inspectRendererSyntax(templates, failures) {
  const counts = { templates: 0, expressions: 0, scriptlets: 0 };
  for (const template of templates) {
    const source = readFileSync(resolve(repoRoot, template.path), 'utf8');
    const inspection = inspectTemplateRendererSyntax(template.path, source);
    counts.templates += inspection.counts.templates;
    counts.expressions += inspection.counts.expressions;
    counts.scriptlets += inspection.counts.scriptlets;
    failures.push(...inspection.failures);
  }
  return counts;
}
