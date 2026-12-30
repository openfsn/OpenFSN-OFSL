#!/usr/bin/env node
// OpenFSN 生态要求每个 JS/TS 仓提供 typecheck / lint 基线入口。
// OFSL 当前手写主链路由 DSL Compiler、Generator 与源码注释门禁覆盖；
// 在正式 TS typecheck / lint 工具落地前，本脚本只声明占位边界并返回 0。

const gate = process.argv[2] ?? 'unknown';

if (!['typecheck', 'lint'].includes(gate)) {
  console.error(`[OFSL ${gate}] 未知占位门禁。`);
  process.exit(2);
}

console.log(`[OFSL ${gate}] 占位通过：当前仓库尚未配置独立 ${gate} 工具，真实检查由 npm run ci 中的 compiler/generator/schema/source-comments/test gates 覆盖。`);
