// @aiep ofsl-regexp-module-implementation-plan#feature/regexp-tri-platform-qa
// regexp 模块矩阵测试薄入口：调用统一矩阵执行器运行 core 状态机向量。
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runModuleMatrix } from '../../framework/matrix-runner.mjs';

const moduleDir = resolve(dirname(fileURLToPath(import.meta.url)));
await runModuleMatrix(moduleDir);
