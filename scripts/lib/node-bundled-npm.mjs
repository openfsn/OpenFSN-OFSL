import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

export function resolveNodeBundledNpmCli() {
  const relativeCli = process.platform === 'linux'
    ? '../lib/node_modules/npm/bin/npm-cli.js'
    : 'node_modules/npm/bin/npm-cli.js';
  const npmCli = resolve(dirname(process.execPath), relativeCli);
  if (!existsSync(npmCli)) throw new Error('当前 Node 随附 npm CLI 不存在：' + npmCli);
  return npmCli;
}
