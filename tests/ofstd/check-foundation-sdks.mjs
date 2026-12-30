import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { repoRoot } from '../../scripts/lib/ofsl-contract-utils.mjs';
import { resolveRunnerLayout } from '../framework/ofslRunnerLayout.mjs';
import { foundationVector } from './foundation-vectors.mjs';

const adapter = process.argv.find((arg) => arg.startsWith('--adapter='))?.slice('--adapter='.length);
const vectorId = process.argv.find((arg) => arg.startsWith('--id='))?.slice('--id='.length);
if (!adapter || !vectorId) throw new Error('Foundation SDK matrix 必须显式提供 --adapter 与 --id');
if (!['ts'].includes(adapter)) throw new Error(`unsupported active Foundation SDK adapter: ${adapter}`);

const vector = foundationVector(vectorId);
if (vector.id !== 'random-zero' && vector.id !== 'random-nonzero') {
  throw new Error(`Foundation TS adapter only exposes random vectors: ${vectorId}`);
}
const outputLayout = resolveRunnerLayout({ sourceRoot: repoRoot });
const foundationPath = resolve(outputLayout.paths.generated, 'ts/foundation/Foundation.js');
const { SecureRandom } = await import(pathToFileURL(foundationPath).href);
const output = new Uint8Array(vector.length);
await SecureRandom.fill(output);
assert.equal(output.length, vector.expect.length);

console.log(`[OFSTD Foundation SDK] TS/WASM SecureRandom vector ${vectorId} passed`);
