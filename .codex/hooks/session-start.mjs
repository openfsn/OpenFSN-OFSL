#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();

const documents = [
  ['AGENTS.md', '项目级提示词指令；项目工作开始时读取并遵守'],
  ['.codex/config.toml', '项目本地 Codex 配置；检查存在并按读取策略执行'],
  ['.codex/hooks.json', '项目本地 Codex hook 配置；检查存在并按 hook 策略执行'],
  ['docs/architecture/OFSL-Architecture.md', 'OFSL 架构 SSOT；架构判断、开发边界、完成声明、release / RFC / 正式验收时读取'],
  ['docs/architecture/OFSL-Core.md', '通用语义规则；需要字段级语义或架构结论时读取'],
  ['docs/architecture/SPEC-DSL.md', '涉及 DSL 书写面或 AST 规则时读取'],
  ['docs/architecture/SPEC-IDL-IR.md', '涉及 IR / IDL 字段级规则时读取'],
  ['docs/architecture/SPEC-Compiler.md', '涉及 Compiler / Generator 实现或失败定位时读取'],
  ['docs/architecture/SPEC-CAPI.md', '涉及 C API / ABI / runtime 规则时读取'],
  ['docs/architecture/SPEC-SDK.md', '涉及 SDK / WASM / Node N-API / PHP FFI 规则或改动时读取'],
  ['docs/architecture/SPEC-Repo.md', '涉及命名 / 目录 / 红线 / 评审时读取'],
  ['docs/architecture/META-Acceptance.md', '涉及正式验收 / 发布 / RFC / 演进结论时读取'],
  ['docs/ci/OFSL-CI-MVP.md', '涉及本地 CI / gate / hook 改动时读取'],
];

const manifest = documents.map(([relativePath, purpose]) => {
  const exists = fs.existsSync(path.join(root, relativePath));
  return `- \`${relativePath}\`: ${exists ? '存在' : '缺失'}；${purpose}`;
}).join('\\n');

const additionalContext = [
  'OFSL project startup rule:',
  '1. Before answering project work, read `AGENTS.md` as the project-level instruction source.',
  '2. Check `.codex/config.toml` and `.codex/hooks.json`; mention whether they were found.',
  '3. Use minimal task-scoped reading. For command-only test/package/regeneration tasks, start from `package.json`, the invoked script, and failure-related files; do not expand the document manifest into a full read list.',
  '4. Read `docs/architecture/OFSL-Architecture.md` for architecture decisions, development changes with architecture impact, formal completion/acceptance claims, release, or RFC work. Read `OFSL-Core.md` and task-scoped `SPEC-*.md` / `META-*.md` only when the active task needs those rules.',
  '5. The first substantive reply must include an `已读取文档` section listing actual read paths and purposes; do not list merely planned or manifest-only documents as already read.',
  '6. If a document is missing, unreadable, garbled, or conflicts with higher-priority instructions, state the issue explicitly.',
  '',
  'Project document routing manifest:',
  manifest,
].join('\\n');

process.stdout.write(JSON.stringify({
  hookSpecificOutput: {
    hookEventName: 'SessionStart',
    additionalContext,
  },
}));
