#!/usr/bin/env node
// Chromium 浏览器 gate：从本地 .tgz 安装 runtime + TS/WASM SDK，启动真实 Chromium/Edge headless，经 HTTP 页面跑 WASM 往返。
import { spawn, spawnSync } from 'node:child_process';
import { createReadStream, existsSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArtifactRoot } from '../../scripts/sdk/sdk-packages.mjs';
import { loadOfslPackagePlan } from '../../scripts/lib/ofsl-package-plan-loader.mjs';
import { buildIndependentInstallArtifacts } from '../build/check-independent-install.mjs';
import { cleanupRepoTempDir, mkRepoTempDir } from '../framework/temp-root.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const version = parseVersion(args);
const artifactRoot = parseArtifactRoot(args);
const tempDir = mkRepoTempDir(repoRoot, ['tests', 'browser'], 'ofsl-crypto-wasm-chromium');
let browserPath;

try {
  writeFileSync(resolve(tempDir, 'README.md'), '本目录由 Chromium WASM 消费者 smoke 创建，用于隔离安装本轮归档并保存临时浏览器 profile。\n', 'utf8');
  browserPath = resolveBrowserPath();
  if (!browserPath) {
    throw new Error('Chromium/Chrome/Edge executable not found. Set CHROME_PATH or CHROMIUM_PATH to run browser gate.');
  }
  const packagePlan = loadOfslPackagePlan({ rootDir: repoRoot });
  const artifacts = buildIndependentInstallArtifacts('crypto', { version, artifactRoot, packagePlan });
  for (const [name, path] of Object.entries(artifacts)) {
    if (!existsSync(path)) {
      throw new Error(`${name} artifact missing: ${toRepo(path)}`);
    }
  }

  writeFileSync(resolve(tempDir, 'package.json'), `${JSON.stringify({
    private: true,
    type: 'module',
    dependencies: Object.fromEntries(
      Object.entries(artifacts).map(([name, path]) => [name, toFileDependency(path)]),
    ),
  }, null, 2)}\n`, 'utf8');
  writeFileSync(resolve(tempDir, 'index.html'), browserHarness(), 'utf8');
  runNpm(['install', '--ignore-scripts', '--no-audit', '--no-fund', '--prefer-offline'], tempDir);

  const result = await runInBrowser();
  if (!result.ok) {
    throw new Error(`browser WASM smoke failed: ${result.error ?? 'unknown error'}`);
  }
  console.log(`[browser-wasm] passed via ${browserPath}`);
} finally {
  if (!process.env.OFSL_KEEP_BROWSER_SMOKE) {
    cleanupTempDir();
  }
}

function parseVersion(args) {
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--version') return args[index + 1];
    if (arg.startsWith('--version=')) return arg.slice('--version='.length);
  }
  throw new Error('usage: node tests/browser/check-crypto-wasm-chromium.mjs --version <semver>');
}

function toFileDependency(path) {
  return `file:${relative(tempDir, path).replaceAll('\\', '/')}`;
}

function runNpm(args, cwd) {
  const result = spawnSync('npm', args, {
    cwd,
    encoding: 'utf8',
    shell: process.platform === 'win32',
    stdio: 'pipe',
  });
  if (result.error) {
    throw new Error(`npm ${args.join(' ')} failed to start: ${result.error.message}`);
  }
  if (result.status !== 0) {
    const output = [result.stdout, result.stderr].filter(Boolean).join('\n').trim();
    throw new Error(`npm ${args.join(' ')} exited ${result.status}${output ? `\n${output}` : ''}`);
  }
}

async function runInBrowser() {
  const server = createServer(handleRequest);
  const resultPromise = waitForBrowserResult(server);
  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  const { port } = server.address();
  const userDataDir = resolve(tempDir, 'chrome-profile');
  const browser = spawn(browserPath, [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-crash-reporter',
    '--disable-crashpad',
    `--user-data-dir=${userDataDir}`,
    `http://127.0.0.1:${port}/index.html`,
  ], {
    cwd: tempDir,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let browserOutput = '';
  browser.stdout.on('data', (chunk) => { browserOutput += chunk.toString(); });
  browser.stderr.on('data', (chunk) => { browserOutput += chunk.toString(); });
  try {
    return await Promise.race([
      resultPromise,
      new Promise((_, reject) => {
        browser.once('exit', (code) => {
          reject(new Error(`browser exited before result (${code})${browserOutput ? `\n${browserOutput}` : ''}`));
        });
      }),
      new Promise((_, reject) => {
        setTimeout(() => reject(new Error(`browser gate timed out${browserOutput ? `\n${browserOutput}` : ''}`)), 45000);
      }),
    ]);
  } finally {
    browser.kill();
    server.close();
  }
}

function waitForBrowserResult(server) {
  return new Promise((resolveResult, rejectResult) => {
    server.on('browser-result', resolveResult);
    server.on('error', rejectResult);
  });
}

function handleRequest(req, res) {
  if (req.method === 'POST' && req.url === '/__result') {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      try {
        const result = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        res.writeHead(204);
        res.end();
        this.emit('browser-result', result);
      } catch (error) {
        res.writeHead(400);
        res.end(error.message);
      }
    });
    return;
  }

  const url = new URL(req.url, 'http://127.0.0.1');
  const relativePath = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html';
  const filePath = resolve(tempDir, relativePath);
  if (!filePath.startsWith(`${tempDir}${sep}`) && filePath !== tempDir) {
    res.writeHead(403);
    res.end('forbidden');
    return;
  }
  if (!existsSync(filePath) || !statSync(filePath).isFile()) {
    res.writeHead(404);
    res.end('not found');
    return;
  }
  res.writeHead(200, { 'Content-Type': contentType(filePath) });
  createReadStream(filePath).pipe(res);
}

function browserHarness() {
  return `<!doctype html>
<meta charset="utf-8">
<script type="importmap">
{
  "imports": {
    "@openfsn/ofsl-crypto": "/node_modules/@openfsn/ofsl-crypto/Crypto.js",
    "@openfsn/ofsl-runtime": "/node_modules/@openfsn/ofsl-runtime/dist/index.js"
  }
}
</script>
<script type="module">
const post = (payload) => fetch('/__result', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(payload),
});
try {
  const [{ SHA256 }, { loadOfslWasm }] = await Promise.all([
    import('@openfsn/ofsl-crypto'),
    import('@openfsn/ofsl-runtime'),
  ]);
  const moduleUrl = new URL('/node_modules/@openfsn/ofsl-crypto/ofsl_crypto.wasm.js', location.origin);
  const wasm = await loadOfslWasm('crypto_primitives', { binaryUnit: 'ofsl_crypto', moduleUrl });
  const auth = await wasm.createContext(['crypto_primitives.sha256']);
  try {
    const digest = await SHA256.digest(auth, new TextEncoder().encode('abc'));
    const actual = [...digest].map((value) => value.toString(16).padStart(2, '0')).join('');
    const expected = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
    await post(actual === expected ? { ok: true } : { ok: false, error: 'SHA256 向量不匹配' });
  } finally {
    await auth.destroy();
    wasm.mem.releaseAll();
  }
} catch (error) {
  await post({ ok: false, error: error?.stack || String(error) });
}
</script>`;
}

function resolveBrowserPath() {
  const candidates = [
    process.env.CHROME_PATH,
    process.env.CHROMIUM_PATH,
    process.env.EDGE_PATH,
    process.env.LOCALAPPDATA ? resolve(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe') : null,
    process.env.PROGRAMFILES ? resolve(process.env.PROGRAMFILES, 'Google', 'Chrome', 'Application', 'chrome.exe') : null,
    process.env['PROGRAMFILES(X86)'] ? resolve(process.env['PROGRAMFILES(X86)'], 'Google', 'Chrome', 'Application', 'chrome.exe') : null,
    process.env.PROGRAMFILES ? resolve(process.env.PROGRAMFILES, 'Microsoft', 'Edge', 'Application', 'msedge.exe') : null,
    process.env['PROGRAMFILES(X86)'] ? resolve(process.env['PROGRAMFILES(X86)'], 'Microsoft', 'Edge', 'Application', 'msedge.exe') : null,
    'google-chrome',
    'chromium',
    'chromium-browser',
    'msedge',
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (candidate.includes('\\') || candidate.includes('/') || /^[A-Za-z]:/.test(candidate)) {
      if (existsSync(candidate)) return candidate;
      continue;
    }
    const result = spawnSync(candidate, ['--version'], { encoding: 'utf8', shell: false });
    if (result.status === 0) return candidate;
  }
  return null;
}

function contentType(path) {
  switch (extname(path)) {
    case '.html': return 'text/html; charset=utf-8';
    case '.js': return 'text/javascript; charset=utf-8';
    case '.json': return 'application/json; charset=utf-8';
    case '.wasm': return 'application/wasm';
    default: return 'application/octet-stream';
  }
}

function toRepo(path) {
  return path.slice(repoRoot.length + 1).replaceAll('\\', '/');
}

function cleanupTempDir() {
  try {
    cleanupRepoTempDir(repoRoot, tempDir);
  } catch (error) {
    console.warn(`[browser-wasm] warning: failed to remove temp dir ${tempDir}: ${error.message}`);
  }
}
