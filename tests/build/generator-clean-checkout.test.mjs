import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkCheckoutArtifacts } from '../../scripts/generator/lib/artifact-checker.mjs';
import { runCommandResult } from '../framework/run-command.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const testTempRoot = resolve(repoRoot, 'temp');
const generatorOwnedDistRoots = ['cpp', 'cpp_sdk', 'ts', 'wasm'];

test('clean checkout 校验 tracked 产物，并仅在 temp 中物化 dist 产物', () => {
  const sandbox = createSandbox();
  try {
    const plans = [
      writeTrackedPlan(sandbox, 'cpp/c_api/ofsn_example.h', 'tracked\n'),
      writeTrackedPlan(sandbox, 'cpp/runtime/ofsn_status_example_errors.inc', 'tracked runtime\n'),
      createPlan(sandbox, 'dist/ts/example/index.js', 'generated\n'),
    ];
    const failures = [];

    const verified = checkCheckoutArtifacts(plans, {
      repoRoot: sandbox,
      outputRoot: sandbox,
      failures,
      allowPartialDist: true,
    });

    assert.equal(verified, 3);
    assert.deepEqual(failures, []);
    assert.equal(existsSync(resolve(sandbox, 'dist')), false);
    assert.deepEqual(listDirectory(resolve(sandbox, 'temp')), []);
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});

test('clean checkout 中 dist 缺失默认仍然 fail-closed', () => {
  const sandbox = createSandbox();
  try {
    const failures = [];
    const verified = checkCheckoutArtifacts(
      [createPlan(sandbox, 'dist/ts/example/index.js', 'generated\n')],
      { repoRoot: sandbox, outputRoot: sandbox, failures },
    );

    assert.equal(verified, 0);
    assert.equal(failures.length, 1);
    assert.match(failures[0], /missing generated artifact/);
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});

test('Generator CLI clean checkout 隔离于 temp sandbox，并区分 strict 与 allow-partial-dist', () => {
  const sandbox = createSandbox();
  const workspaceDist = resolve(repoRoot, 'dist');
  const workspaceDistBefore = listGeneratorOwnedDistFiles(workspaceDist);
  try {
    const emitResult = runGenerator(['--module', 'deterministic_random', '--out-dir', sandbox]);
    assert.equal(emitResult.status, 0, formatResult(emitResult));

    const generatedDist = resolve(sandbox, 'dist');
    const generatedFiles = listGeneratorOwnedDistFiles(generatedDist);
    assert.ok(generatedFiles.length > 0, '真实 Generator 链必须在 sandbox 生成产物');
    const missingRelativePath = generatedFiles.find((file) => file.startsWith('ts/'));
    assert.ok(missingRelativePath, 'sandbox 必须包含 active TS 生成产物');
    const missingPath = resolve(generatedDist, missingRelativePath);
    rmSync(missingPath);

    const strictResult = runGenerator([
      '--check',
      '--module',
      'deterministic_random',
      '--out-dir',
      sandbox,
    ]);
    assert.notEqual(strictResult.status, 0, 'clean checkout strict 默认行为必须拒绝缺失 dist');
    assert.match(formatResult(strictResult), /missing generated artifact/);
    assert.equal(existsSync(missingPath), false, 'strict check 不得物化缺失 Generator 叶路径');

    const partialResult = runGenerator([
      '--check',
      '--module',
      'deterministic_random',
      '--out-dir',
      sandbox,
      '--allow-partial-dist',
    ]);
    assert.equal(partialResult.status, 0, formatResult(partialResult));
    assert.equal(existsSync(missingPath), false, 'allow-partial-dist 也不得污染 sandbox dist');
    assert.deepEqual(
      listGeneratorOwnedDistFiles(workspaceDist),
      workspaceDistBefore,
      '隔离测试不得依赖或修改真实 Generator-owned ignored dist',
    );
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});

test('clean checkout 快照不应被 dist/_artifacts 中的 release fixture 影响', () => {
  const sandbox = createSandbox();
  const dist = resolve(sandbox, 'dist');
  try {
    writeFile(resolve(dist, 'ts', 'generator-owned.js'), 'generator\n');
    const before = listGeneratorOwnedDistFiles(dist);
    const releaseArtifact = resolve(dist, '_artifacts', 'openfsn-unrelated-0.7.0.tgz');
    writeFile(releaseArtifact, 'release artifact\n');

    assert.equal(existsSync(releaseArtifact), true);
    assert.deepEqual(
      listGeneratorOwnedDistFiles(dist),
      before,
      'release artifact 不应改变 Generator clean-checkout 快照',
    );
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});

test('clean checkout 中 tracked 产物缺失仍然失败', () => {
  const sandbox = createSandbox();
  try {
    const failures = [];
    checkCheckoutArtifacts(
      [createPlan(sandbox, 'cpp/c_api/ofsn_missing.h', 'tracked\n')],
      { repoRoot: sandbox, outputRoot: sandbox, failures },
    );

    assert.equal(failures.length, 1);
    assert.match(failures[0], /missing generated artifact/);
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});

test('现存 dist 进入严格模式，stale 或缺失产物仍然失败', () => {
  const sandbox = createSandbox();
  try {
    const stalePlan = createPlan(sandbox, 'dist/ts/example/index.js', 'expected\n');
    const missingPlan = createPlan(sandbox, 'dist/ts/example/extra.js', 'expected\n');
    writeFile(stalePlan.outputPath, 'stale\n');
    const failures = [];

    checkCheckoutArtifacts([stalePlan, missingPlan], {
      repoRoot: sandbox,
      outputRoot: sandbox,
      failures,
    });

    assert.equal(failures.length, 2);
    assert.ok(failures.some((failure) => failure.includes('generated artifact is stale')));
    assert.ok(failures.some((failure) => failure.includes('missing generated artifact')));
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});

test('显式 out-dir 保持严格检查语义', () => {
  const sandbox = createSandbox();
  try {
    const outputRoot = resolve(sandbox, 'out');
    const failures = [];
    checkCheckoutArtifacts(
      [createPlan(outputRoot, 'dist/ts/example/index.js', 'expected\n')],
      { repoRoot: sandbox, outputRoot, failures, allowPartialDist: true },
    );

    assert.equal(failures.length, 1);
    assert.match(failures[0], /missing generated artifact/);
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});

test('checkout artifact root 经过 Junction 指向根外时必须 fail-closed', () => {
  const sandbox = createSandbox();
  const outside = createSandbox();
  try {
    writeFile(resolve(outside, 'ts', 'example', 'index.js'), 'outside\n');
    symlinkSync(outside, resolve(sandbox, 'dist'), 'junction');
    const failures = [];
    const plan = createPlan(sandbox, 'dist/ts/example/index.js', 'outside\n');

    const verified = checkCheckoutArtifacts([plan], {
      repoRoot: sandbox,
      outputRoot: sandbox,
      failures,
      allowPartialDist: false,
    });

    assert.equal(verified, 0);
    assert.match(failures.join('\n'), /reparse|Junction|物理|路径不安全/i);
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

function createSandbox() {
  mkdirSync(testTempRoot, { recursive: true });
  return mkdtempSync(resolve(testTempRoot, 'generator-clean-checkout-test-'));
}

function createPlan(outputRoot, relativeOutputPath, text) {
  return {
    templatePath: resolve(outputRoot, 'template.ejs'),
    outputPath: resolve(outputRoot, relativeOutputPath),
    relativeOutputPath,
    text,
  };
}

function writeTrackedPlan(outputRoot, relativeOutputPath, text) {
  const plan = createPlan(outputRoot, relativeOutputPath, text);
  writeFile(plan.outputPath, text);
  return plan;
}

function writeFile(filePath, text) {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, text, 'utf8');
}

function listDirectory(directoryPath) {
  if (!existsSync(directoryPath)) {
    return [];
  }
  return readdirSync(directoryPath);
}

function listGeneratorOwnedDistFiles(root) {
  const files = [];
  for (const relativeRoot of generatorOwnedDistRoots) {
    const ownedRoot = resolve(root, relativeRoot);
    if (!existsSync(ownedRoot)) {
      continue;
    }
    visit(ownedRoot, relativeRoot);
  }

  return files;

  function visit(current, prefix) {
    for (const entry of readdirSync(current).sort()) {
      const child = resolve(current, entry);
      const relativePath = `${prefix}/${entry}`;
      if (statSync(child).isDirectory()) {
        visit(child, relativePath);
      } else {
        files.push(relativePath);
      }
    }
  }
}

function runGenerator(args) {
  return runCommandResult(
    process.execPath,
    ['scripts/generator/generate-from-idl.mjs', ...args],
    {
      cwd: repoRoot,
      encoding: 'utf8',
      shell: false,
      timeout: 120_000,
      windowsHide: true,
      maxBuffer: 4 * 1024 * 1024,
    },
  );
}

function formatResult(result) {
  return [result.stdout, result.stderr, result.error?.message]
    .filter(Boolean)
    .join('\n')
    .trim();
}
