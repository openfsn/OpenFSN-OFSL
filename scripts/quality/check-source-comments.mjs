#!/usr/bin/env node
// SPEC-Repo §13.2 注释语言门禁：校验全仓手写源码与 Generator 模板是否内嵌简体中文注释。
//
// 标准（MVP 存在性校验）：每个纳管源文件 MUST 至少包含一个简体中文（CJK 统一表意文字）字符，
// 作为「源码注释以中文为主」的可 Fail-Fast 信号。标识符 / 命令 / 路径 / API 名 / 宏名等保留原文，
// 不受影响。本门禁只做存在性检查、不强制覆盖率；公开符号与关键算法的逐处中文注释由 Code Review 把关。
//
// 纳管范围对应 §13 source-organization：cpp/core、cpp/runtime、cpp/pal、10 个 packages/*/src、
// scripts、generator/src、generator/templates（§13.2 模板产出条）、tests 下的「手写源 + 模板」。
// 纳管对象边界（关键）：只校验「手写源 + Generator 模板」；生成产物注释由对应模板担保，故：
//   - dist/ 产物（受 .gitignore 忽略）天然不纳管；
//   - 落在纳管目录内的生成件（如 cpp/runtime/*_errors.inc、cpp/c_api/*.h，带「请勿手改」头）
//     通过 SCOPES 不含 `.inc`、不纳管生成 C API 头从根上排除，消除「同为生成件却纳管口径不一」的矛盾。

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { listFiles, assertNoFailures, repoRoot } from '../lib/ofsl-contract-utils.mjs';

// 简体中文落在 CJK 统一表意文字基本区 U+4E00–U+9FFF
const CJK_PATTERN = /[一-鿿]/;

// 纳管目录与其手写源 / 模板扩展名。
// 边界口径（SPEC-Repo §13.2）：本门禁只纳管「手写源 + Generator 模板」。生成产物（如
// cpp/runtime/*_errors.inc、cpp/c_api/*.h，均带「请勿手改」头、由 EJS 模板渲染）的注释由
// 对应模板担保，不在此重复纳管——故 cpp/* 各 root 不含 `.inc`（当前 .inc 全为生成件），
// 生成的 C API 头亦不纳入 cpp/c_api。需排除的个别生成件再经 EXEMPT 兜底。
const SCOPES = [
  { root: 'cpp/core', exts: ['.h', '.hpp', '.cpp'] },
  { root: 'cpp/runtime', exts: ['.h', '.hpp', '.cpp'] },
  { root: 'cpp/pal', exts: ['.h', '.hpp', '.cpp'] },
  { root: 'packages/package-config/src', exts: ['.js', '.cjs', '.mjs', '.ts'] },
  { root: 'packages/ofsl-runtime/src', exts: ['.js', '.cjs', '.mjs', '.ts'] },
  { root: 'packages/codegen-kit/src', exts: ['.js', '.cjs', '.mjs', '.ts'] },
  { root: 'packages/ofsl-log-kit/src', exts: ['.js', '.cjs', '.mjs', '.ts'] },
  { root: 'packages/ofsl-dsl-compiler/src', exts: ['.js', '.cjs', '.mjs', '.ts'] },
  { root: 'packages/ofsl-generator/src', exts: ['.js', '.cjs', '.mjs', '.ts'] },
  { root: 'packages/ofsl-consumer-kit/src', exts: ['.js', '.cjs', '.mjs', '.ts'] },
  { root: 'packages/ofsl-delivery-kit/src', exts: ['.js', '.cjs', '.mjs', '.ts'] },
  { root: 'packages/ofsl-matrix-kit/src', exts: ['.js', '.cjs', '.mjs', '.ts'] },
  { root: 'packages/ofsl-network-gateway/src', exts: ['.js', '.cjs', '.mjs', '.ts'] },
  { root: 'scripts', exts: ['.mjs', '.js'] },
  { root: 'generator/src', exts: ['.mjs', '.js', '.ts'] },
  { root: 'generator/templates', exts: ['.ejs'] },
  { root: 'tests', exts: ['.mjs', '.js'] },
];

// 豁免清单：纳管目录下确属「生成产物」或确无中文注释承载体的文件（须在 PR 说明理由后登记）。
// 当前为空：生成件已通过「SCOPES 不含 .inc / 不纳管生成 C API 头」从根上排除，无需逐文件豁免。
const EXEMPT = new Set([]);

const failures = [];
let checked = 0;

for (const scope of SCOPES) {
  let files;
  try {
    files = listFiles(scope.root, (path) => scope.exts.some((ext) => path.endsWith(ext)));
  } catch {
    // 目录尚未创建（如 cpp/pal 在 v1 阶段可能缺席）则跳过
    continue;
  }
  for (const file of files) {
    if (EXEMPT.has(file)) {
      continue;
    }
    checked += 1;
    const text = readFileSync(resolve(repoRoot, file), 'utf8');
    if (!CJK_PATTERN.test(text)) {
      failures.push(`${file}: 缺少简体中文注释（SPEC-Repo §13.2 要求手写源码 / 模板注释以中文为主）`);
    }
  }
}

assertNoFailures(
  failures,
  `源码注释语言门禁：已校验 ${checked} 个手写源 / 模板文件，均含简体中文注释`,
);
