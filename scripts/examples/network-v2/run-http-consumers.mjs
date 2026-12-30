import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { main as runMain } from './run-consumers.mjs';

if (process.argv[1] && path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1])) process.exitCode = runMain(['--lane', 'http', ...process.argv.slice(2)]);
// 运行 HTTP 公共包消费者示例并保持失败可定位。
