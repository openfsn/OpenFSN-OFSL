import assert from 'node:assert/strict';
import { lstatSync } from 'node:fs';
import { isAbsolute, parse, relative, resolve, sep } from 'node:path';

import { repoRoot } from '../lib/ofsl-contract-utils.mjs';

export function validateMaterializationRoots(root, sourceRoot) {
  const outputRoot = assertRepositoryOutputRoot(root, 'root');
  const sourceInputRoot = assertRepositoryOutputRoot(sourceRoot, 'sourceRoot');
  assert.ok(samePath(sourceInputRoot, repoRoot) || samePath(sourceInputRoot, outputRoot),
    'sourceRoot 只能是唯一仓库 Source 根或当前输出根');
}

function assertRepositoryOutputRoot(root, label) {
  const absolute = resolve(root);
  const temporaryRoot = resolve(repoRoot, 'temp');
  assert.ok(samePath(absolute, repoRoot) || isWithin(temporaryRoot, absolute),
    `${label} 只能是仓库根或仓库 temp/** 内的路径`);
  let current = parse(absolute).root;
  for (const segment of relative(current, absolute).split(sep).filter(Boolean)) {
    current = resolve(current, segment);
    assert.equal(lstatSync(current).isSymbolicLink(), false, `${label} 路径不能经过 Junction 或符号链接：${current}`);
  }
  return absolute;
}

function isWithin(parent, target) {
  const relation = relative(resolve(parent), resolve(target));
  return relation === '' || (relation !== '..' && !relation.startsWith(`..${sep}`) && !isAbsolute(relation));
}

function samePath(left, right) {
  return relative(resolve(left), resolve(right)) === '';
}
