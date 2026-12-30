// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-quic-unit
// network_quic 模块矩阵测试入口：Stage 2A 占位接入统一矩阵执行器，Stage 2B 接入真实 QUIC 向量。
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runModuleMatrix } from '../../framework/matrix-runner.mjs';

const moduleDir = resolve(dirname(fileURLToPath(import.meta.url)));
await runModuleMatrix(moduleDir);
