import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import test from 'node:test';

const root = resolve(import.meta.dirname, '../..');
const generatedPaths = ['ofsl_botan_all.cpp', 'ofsl_botan_all.h', 'build/include/public/botan/ofsl_botan_all.h'];
const oldTime = new Date('2023-11-14T22:13:20.000Z');
const rewrittenTimeNs = 1_760_000_000_000_000_000n;

for (const mode of ['unchanged', 'changed-public', 'changed-config', 'upstream-error']) {
  test(`Botan配置mtime边界：${mode}`, (t) => {
    const taskRoot = resolve(root, 'temp', 'botan-mtime-cache-tests');
    mkdirSync(taskRoot, { recursive: true });
    writeFileSync(resolve(taskRoot, 'README.md'), '归属：OFSL Botan配置缓存回归。用途：真实运行本仓Python wrapper验证生成输入mtime；单次临时输入结束即清理，结果由外部任务日志保留。\n');
    const runRoot = mkdtempSync(resolve(taskRoot, 'run-'));
    t.after(() => rmSync(runRoot, { recursive: true, force: true }));
    const before = new Map();
    for (const path of generatedPaths) {
      const absolute = resolve(runRoot, path);
      mkdirSync(dirname(absolute), { recursive: true });
      writeFileSync(absolute, `${path.endsWith('.cpp') ? 'source' : 'header'}\n`);
      utimesSync(absolute, oldTime, oldTime);
      before.set(path, statSync(absolute, { bigint: true }).mtimeNs);
    }
    writeFileSync(resolve(runRoot, 'Makefile'), 'flags=one\n');
    const upstream = resolve(runRoot, 'rewrite.py');
    writeFileSync(upstream, `from pathlib import Path
import os
import shutil
import sys
paths = ${JSON.stringify(generatedPaths)}
shutil.rmtree("build")
Path("upstream-called.txt").write_bytes(b"called")
for name in paths:
    path = Path(name)
    path.parent.mkdir(parents=True, exist_ok=True)
    content = "source\\n" if name.endswith(".cpp") else "header\\n"
    if sys.argv[1] == "changed-public" and name.startswith("build/"):
        content = "changed-header\\n"
    path.write_bytes(content.encode("utf-8"))
    os.utime(path, ns=(${rewrittenTimeNs}, ${rewrittenTimeNs}))
Path("Makefile").write_bytes(b"flags=two\\n" if sys.argv[1] == "changed-config" else b"flags=one\\n")
sys.exit(7 if sys.argv[1] == "upstream-error" else 0)
`);
    const python = process.env.OFSL_PYTHON ?? process.env.EMSDK_PYTHON
      ?? (process.platform === 'win32' ? 'py' : 'python3');
    const launcherArgs = /^py(?:\.exe)?$/iu.test(basename(python)) ? ['-3'] : [];
    const result = spawnSync(python, [...launcherArgs, resolve(root, 'cmake/botan_configure.py'),
      'ofsl_botan_all', upstream, mode], { cwd: runRoot, encoding: 'utf8', shell: false, timeout: 20_000, windowsHide: true });
    assert.equal(result.status, mode === 'upstream-error' ? 7 : 0,
      [result.error?.message, result.stdout, result.stderr].filter(Boolean).join('\n'));
    assert.equal(readFileSync(resolve(runRoot, 'upstream-called.txt'), 'utf8'), 'called',
      '每次配置仍必须调用上游入口');
    for (const path of generatedPaths) {
      const changed = mode === 'upstream-error'
        || (['changed-public', 'changed-config'].includes(mode) && path.startsWith('build/'));
      assert.equal(statSync(resolve(runRoot, path), { bigint: true }).mtimeNs,
        changed ? rewrittenTimeNs : before.get(path), `${path} 必须按真实字节变化或上游失败判定mtime`);
    }
    if (mode === 'changed-public') {
      assert.equal(readFileSync(resolve(runRoot, generatedPaths[2]), 'utf8'), 'changed-header\n');
    }
  });
}
