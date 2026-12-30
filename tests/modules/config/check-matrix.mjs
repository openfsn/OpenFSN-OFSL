// config 模块矩阵测试薄入口。
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runModuleMatrix } from '../../framework/matrix-runner.mjs';
import { materializeConfigInput } from './config-fixtures.mjs';

const moduleDir = resolve(dirname(fileURLToPath(import.meta.url)));
await runModuleMatrix(moduleDir, { materializeInput: materializeConfigInput });
