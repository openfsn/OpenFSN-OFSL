import { existsSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildConsumers, listCaseDefinitions } from './build-cpp.mjs';

function parseArguments(args) {
  if (args.includes('--list-json')) return { list: true };
  if (args.includes('--all')) return { all: true };
  const index = args.indexOf('--package');
  if (index >= 0 && args[index + 1]) return { packageName: args[index + 1] };
  if (args.length === 0 || args.includes('--ci-json')) return { all: true };
  const layoutOptions = new Set(['--output-root', '--out-dir', '--mode', '--candidate-id', '--output-target']);
  for (let index = 0; index < args.length; index += 1) {
    const [option, value] = args[index].split('=', 2);
    if (!layoutOptions.has(option)) return null;
    if (value === undefined) index += 1;
  }
  return { all: true };
}

function blocked(evidence) {
  return { status: 'BLOCKED', errorCode: { code: 'CPP_SDK_NOT_SOURCE_FREE', name: 'ExamplePrerequisiteError' }, message: 'C++ 正式预编译交付未形成 source-free wrapper 链接；未加入 OFSL 实现源码。', buildEvidence: evidence };
}

export function main(args = process.argv.slice(2)) {
  const parsed = parseArguments(args);
  if (!parsed) { process.stderr.write('用法：run-cpp.mjs [--package <name>|--all] [--ci-json]\n'); return 2; }
  try {
    const buildArgs = args;
    if (parsed.list) {
      process.stdout.write(`${JSON.stringify({ cases: listCaseDefinitions(buildArgs) })}\n`);
      return 0;
    }
    const built = buildConsumers(buildArgs);
    if (built.results.some((evidence) => !evidence.ok)) {
      if (args.includes('--ci-json')) process.stdout.write(`${JSON.stringify(blocked(built.results))}\n`);
      for (const evidence of built.results) if (!evidence.ok) process.stderr.write(`C++ ${evidence.unit} 示例构建阻塞：${evidence.reason || '未知错误'}\n证据：${evidence.dependencyTracePath}\n`);
      return 3;
    }
    const results = [];
    for (const evidence of built.results) {
      if (!existsSync(evidence.executable)) throw new Error(`缺少 C++ 示例 EXE：${evidence.executable}`);
      const child = spawnSync(evidence.executable, [], { cwd: path.dirname(evidence.executable), encoding: 'utf8', windowsHide: true, shell: false, maxBuffer: 4 * 1024 * 1024 });
      if (child.stderr) process.stderr.write(child.stderr);
      if (child.status !== 0) return child.status ?? 1;
      const line = (child.stdout || '').trim().split(/\r?\n/).at(-1);
      if (!line) throw new Error(`C++ ${evidence.unit} 示例没有 JSON 输出`);
      const parsedResult = JSON.parse(line);
      results.push(parsedResult.results?.[0] ?? parsedResult);
      writeFileSync(path.join(evidence.runDirectory, 'result.json'), `${JSON.stringify(parsedResult, null, 2)}\n`, 'utf8');
    }
    process.stdout.write(`${JSON.stringify({ results })}\n`);
    return results.every((result) => result.status === 'PASS' || result.status === 'UNSUPPORTED') ? 0 : 1;
  } catch (error) { process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`); return 3; }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main();
