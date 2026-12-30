#!/usr/bin/env node
// OpenFSN 官方包元数据门禁：校验 workspace 包的 package.json openfsn 元数据和 runtime 依赖策略。
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  assertNoFailures,
  readJson,
  repoRoot,
  toRepoPath,
  validateJsonAgainstSchema,
} from '../lib/ofsl-contract-utils.mjs';

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = checkPackageMetadata();
  assertNoFailures(result.failures, `已检查 ${result.packageCount} 个 OpenFSN package metadata`);
}

export function checkPackageMetadata(options = {}) {
  const rootPackage = options.rootPackage ?? readJson('package.json');
  const schema = options.schema ?? readJson('ofsl/schema/package-metadata.v1.schema.json');
  const failures = [];
  const packagePaths = options.packagePaths ?? resolveWorkspacePackageJsons(
    normalizeWorkspacePatterns(rootPackage.workspaces, failures),
    failures,
  );
  const readPackageJson = options.readPackageJson ?? readJson;

  for (const packagePath of packagePaths) {
    const packageJson = readPackageJson(packagePath);
    checkPackageMetadataPackage(packagePath, packageJson, schema, failures);
  }

  return {
    failures,
    packageCount: packagePaths.length,
  };
}

export function checkPackageMetadataPackage(label, packageJson, schema, failures = []) {
  if (typeof packageJson.name !== 'string' || !packageJson.name.startsWith('@openfsn/')) {
    failures.push(`${label}.name: OFSL workspace package 必须使用 @openfsn/* scope`);
  }

  if (!packageJson.openfsn || typeof packageJson.openfsn !== 'object' || Array.isArray(packageJson.openfsn)) {
    failures.push(`${label}.openfsn: 缺少必需的 OpenFSN package metadata 对象`);
    return failures;
  }

  for (const failure of validateJsonAgainstSchema(packageJson.openfsn, schema)) {
    failures.push(`${label}.openfsn${formatSchemaFailure(failure)}`);
  }

  if (['public', 'official', 'community'].includes(packageJson.openfsn.visibility) && packageJson.private === true) {
    failures.push(`${label}.private: visibility=${packageJson.openfsn.visibility} 不允许 private=true`);
  }

  if (packageJson.openfsn.dependencyTier === 'zero') {
    assertNoRuntimeDependencies(packageJson, label, 'dependencies', failures);
    assertNoRuntimeDependencies(packageJson, label, 'optionalDependencies', failures);
    assertNoRuntimeDependencies(packageJson, label, 'peerDependencies', failures);
    assertNoRuntimeDependencies(packageJson, label, 'bundledDependencies', failures);
    assertNoRuntimeDependencies(packageJson, label, 'bundleDependencies', failures);
  }

  return failures;
}

function normalizeWorkspacePatterns(workspaces, failures) {
  if (Array.isArray(workspaces)) {
    return workspaces;
  }
  if (workspaces && typeof workspaces === 'object' && Array.isArray(workspaces.packages)) {
    return workspaces.packages;
  }
  failures.push('package.json.workspaces: 必须是数组，或包含 packages[] 的对象');
  return [];
}

function resolveWorkspacePackageJsons(workspaces, failures) {
  const results = [];
  for (const workspace of workspaces) {
    if (workspace.includes('*')) {
      const prefix = workspace.slice(0, workspace.indexOf('*')).replace(/[\\/]+$/, '');
      const suffix = workspace.slice(workspace.indexOf('*') + 1).replace(/^[\\/]+/, '');
      const absolutePrefix = resolve(repoRoot, prefix);
      if (!existsSync(absolutePrefix)) {
        failures.push(`package.json.workspaces.${workspace}: workspace prefix does not exist`);
        continue;
      }
      for (const entry of readdirSync(absolutePrefix, { withFileTypes: true })) {
        if (!entry.isDirectory()) {
          continue;
        }
        const candidate = toRepoPath(join(absolutePrefix, entry.name, suffix, 'package.json'));
        if (existsSync(resolve(repoRoot, candidate))) {
          results.push(candidate);
        }
      }
      continue;
    }

    const candidate = toRepoPath(join(repoRoot, workspace, 'package.json'));
    if (!existsSync(resolve(repoRoot, candidate))) {
      failures.push(`package.json.workspaces.${workspace}: missing package.json`);
      continue;
    }
    results.push(candidate);
  }
  return [...new Set(results)].sort();
}

function assertNoRuntimeDependencies(packageJson, label, fieldName, failures) {
  const dependencies = packageJson[fieldName];
  const dependencyNames = Array.isArray(dependencies)
    ? dependencies
    : Object.keys(dependencies ?? {});
  if (dependencyNames.length === 0) {
    return;
  }
  failures.push(`${label}.${fieldName}: dependencyTier=zero 禁止 runtime dependency (${dependencyNames.join(', ')})`);
}

function formatSchemaFailure(failure) {
  return failure
    .replace(/^\$/, '')
    .replace(/: missing required property ([^\s]+)/, ': 缺少必需字段 $1')
    .replace(/: additional property ([^\s]+) is not allowed/, ': 不允许额外字段 $1')
    .replace(/: expected const (.+), got (.+)/, ': 必须等于 $1，实际为 $2')
    .replace(/: expected one of (.+), got (.+)/, ': 值必须是 [$1] 之一，实际为 $2')
    .replace(/: string length must be >= ([0-9]+)/, ': 字符串长度必须 >= $1')
    .replace(/: array length must be >= ([0-9]+)/, ': 数组长度必须 >= $1')
    .replace(/: array items must be unique/, ': 数组元素必须唯一')
    .replace(/: value does not match pattern (.+)/, ': 值不匹配规则 $1');
}
