#!/usr/bin/env node
// 读取并校验 IDL：不解析 DSL，不做语义归一，仅做 schema 校验与 Class B 字段禁用扫描。
import { readJson, validateJsonAgainstSchema, assertNoFailures } from '../../lib/ofsl-contract-utils.mjs';
import { resolveTypeProfileByIdlVersion } from '../../compiler/lib/type-registry.mjs';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { repoRoot } from '../../lib/ofsl-contract-utils.mjs';
import { parsePermissionJson } from '../../compiler/lib/permission-metadata.mjs';

export function loadIdl(idlPath, failures = []) {
  if (!idlPath) {
    failures.push('loadIdl: missing idl path');
    return null;
  }

  let idl;
  try { idl = parsePermissionJson(new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(resolve(repoRoot, idlPath)))); }
  catch (error) { failures.push(`${idlPath}: IDL 字节或 JSON 无效：${error.message}`); return null; }
  if (!isCurrentIdlSchema(idl)) {
    failures.push(currentIdlSchemaFailure(idlPath, idl));
    return null;
  }
  const profile = resolveTypeProfileByIdlVersion(idl.idlVersion);
  if (Object.hasOwn(idl, '$schema') && idl.$schema !== profile.idlSchemaPath) failures.push(`${idlPath}: IDL 格式版本与 schema 身份不匹配`);
  const idlSchema = readJson(profile.idlSchemaPath.replace(/^(\.\.\/)+/, ''));
  failures.push(...validateJsonAgainstSchema(idl, idlSchema).map((item) => `${idlPath}: ${item}`));
  assertNoClassB(idl, '$', failures);

  return idl;
}

export function isCurrentIdlSchema(idl) {
  return ['2.0.0', '2.1.0'].includes(idl?.idlVersion);
}

export function currentIdlSchemaFailure(idlPath, idl) {
  return `${idlPath}: module generation accepts only explicit IDL schema 2.0.0 / 2.1.0; received ${idl?.idlVersion ?? 'missing'}`;
}

export function resolveModuleNameFromIdl(idlPath, failures = []) {
  try {
    const idl = readJson(idlPath);
    return typeof idl.module === 'string' ? idl.module : null;
  } catch (error) {
    failures.push(`${idlPath}: ${error.message}`);
    return null;
  }
}

function assertNoClassB(value, path, failureList) {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoClassB(item, `${path}[${index}]`, failureList));
    return;
  }
  if (!value || typeof value !== 'object') {
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    if (key.startsWith('_')) {
      failureList.push(`${path}: IDL contains forbidden Class B key ${key}`);
    }
    assertNoClassB(child, `${path}.${key}`, failureList);
  }
}
