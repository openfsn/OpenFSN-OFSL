#!/usr/bin/env node
// 从模板表构造“预期产物清单”，用于统一的 check/write 处理。
import { resolve } from 'node:path';
import { resolveGeneratorOutputPath } from './output-path.mjs';

export function planArtifacts(templatePlans, outputRoot, failures = [], { generatedRoot } = {}) {
  const planned = [];

  for (const [templatePath, relativeOutputPath] of templatePlans) {
    if (!templatePath || !relativeOutputPath) {
      failures.push('invalid template plan entry');
      continue;
    }
    planned.push({
      templatePath,
      outputPath: resolveGeneratorOutputPath(outputRoot, relativeOutputPath, generatedRoot),
      relativeOutputPath,
    });
  }

  return planned;
}
