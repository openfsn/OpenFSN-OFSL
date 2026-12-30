#!/usr/bin/env node
// F 上的 final archive verifier 薄入口：只读调用唯一 verifyFinalReleaseBinding，不生成或改写任何报告。
import { fileURLToPath } from 'node:url';

import { verifyFinalReleaseBinding } from './lib/release-binding.mjs';
import { repoRoot, sortKeysDeep } from './lib/release-utils.mjs';

function parseArgs(argv = []) {
  let version = null;
  let rootDir = repoRoot;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--help' || arg === '-h') return { help: true };
    if (arg === '--version') version = argv[++index] ?? null;
    else if (arg.startsWith('--version=')) version = arg.slice('--version='.length);
    else if (arg === '--root') rootDir = argv[++index] ?? null;
    else if (arg.startsWith('--root=')) rootDir = arg.slice('--root='.length);
    else throw new Error(`未知参数：${arg}`);
  }
  if (!version) throw new Error('必须提供 --version <semver>');
  return { help: false, version, rootDir };
}

function output(value) {
  return `${JSON.stringify(sortKeysDeep(value), null, 2)}\n`;
}

export function main(argv = process.argv.slice(2)) {
  try {
    const args = parseArgs(argv);
    if (args.help) {
      console.log('用法：node scripts/release/check-final-release-binding.mjs --version <semver> [--root <repoRoot|temp>]');
      return 0;
    }
    const result = verifyFinalReleaseBinding(args);
    const payload = { ...result, verifier: 'verifyFinalReleaseBinding', readOnly: true };
    if (result.status === 'GO') console.log(output(payload));
    else console.error(output(payload));
    return result.status === 'GO' ? 0 : 1;
  } catch (error) {
    console.error(output({ status: 'NO-GO', reasons: [error.message], verifier: 'verifyFinalReleaseBinding', readOnly: true }));
    return 1;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main();
