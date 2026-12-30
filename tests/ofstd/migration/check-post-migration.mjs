#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  gitCommit,
  gitWorktreeStatus,
  repoRoot,
} from '../../../scripts/release/lib/release-utils.mjs';
import {
  POST_MIGRATION_REPORT_PATH,
  createPostMigrationReport,
  runPostMigrationCommands,
  validatePostMigrationReport,
  writePostMigrationReport,
} from './post-migration-model.mjs';

function readReport() {
  const path = resolve(repoRoot, POST_MIGRATION_REPORT_PATH);
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, 'utf8'));
}

function printResult(result, reportPath = POST_MIGRATION_REPORT_PATH) {
  console.log(`[OFSTD v0.9 post-migration] ${result.status} report=${reportPath}`);
  for (const reason of result.reasons) {
    console.error(`[OFSTD v0.9 post-migration] ${reason}`);
  }
}

function main(args = process.argv.slice(2)) {
  if (args.includes('--run')) {
    const initialStatus = gitWorktreeStatus();
    if (initialStatus !== '') {
      console.error(`[OFSTD v0.9 post-migration] 初始 checkout 非 clean，拒绝运行重型回归：${initialStatus ?? 'unknown'}`);
      process.exitCode = 1;
      return;
    }
    const candidateCommit = gitCommit();
    const commands = runPostMigrationCommands({ candidateCommit });
    const report = createPostMigrationReport({ candidateCommit, commands });
    const path = writePostMigrationReport(report);
    printResult(report.result, path);
    process.exitCode = report.result.status === 'GO' ? 0 : 1;
    return;
  }

  const report = readReport();
  if (!report) {
    const result = validatePostMigrationReport({
      schemaVersion: '1.0.0',
      module: 'ofstd',
      version: '0.9.0',
      candidateCommit: gitCommit(),
      worktreeStatus: gitWorktreeStatus(),
      toolVersions: {},
      commands: [],
    });
    result.reasons.unshift(`post-migration report 缺失：${POST_MIGRATION_REPORT_PATH}`);
    printResult(result);
    process.exitCode = 1;
    return;
  }

  const result = validatePostMigrationReport(report, { liveWorktreeStatus: gitWorktreeStatus() });
  printResult(result);
  process.exitCode = result.status === 'GO' ? 0 : 1;
}

if (process.argv[1]?.endsWith('check-post-migration.mjs')) {
  main();
}
