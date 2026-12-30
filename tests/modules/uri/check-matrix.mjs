// @aiep ofsl-uri-url-module-development-plan#feature/uri-core
// 为 URI 矩阵提供专用输入物化器，并将用例交给统一矩阵执行器。
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runModuleMatrix } from '../../framework/matrix-runner.mjs';
import { materializeInput } from './uri-matrix-fixtures.mjs';

const moduleDir = dirname(fileURLToPath(import.meta.url));

await runModuleMatrix(moduleDir, { materializeInput });
