// composite fixture lanes 薄入口：保留 Plan 0017 test-only lanes，不污染正式 product manifest。
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runModuleMatrix } from '../../framework/matrix-runner.mjs';

const moduleDir = resolve(dirname(fileURLToPath(import.meta.url)));
await runModuleMatrix(moduleDir, { manifestFile: 'matrix.fixture.manifest.json' });
