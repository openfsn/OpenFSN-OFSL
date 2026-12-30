import { createHash, randomInt, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { resolveNetworkConsumerLayout } from './run-consumers.mjs';
import { findOfslPackage, loadOfslPackagePlan, ofslNpmDependencies } from '../../lib/ofsl-package-plan-loader.mjs';
import { npmArtifactFileName } from '../../sdk/sdk-packages.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const chatAssetBoundary = Object.freeze(['/chat/health', '/chat/message', '/chat/ws']);
const packageSpecs = Object.freeze([
  ['openfsn-ofsl-runtime', '@openfsn/ofsl-runtime'],
  ['openfsn-ofsl-network', '@openfsn/ofsl-network'],
  ['openfsn-ofsl-network-http', '@openfsn/ofsl-network-http'],
  ['openfsn-ofsl-network-websocket', '@openfsn/ofsl-network-websocket'],
]);

export class ChatAssetBlockedError extends Error {}

function hashFile(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

function run(command, args, cwd) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 16 * 1024 * 1024,
  });
  return {
    status: result.status,
    stdout: result.stdout || '',
    stderr: result.stderr || '',
    error: result.error ? String(result.error.message) : null,
  };
}

function walk(directory) {
  if (!existsSync(directory) || !lstatSync(directory).isDirectory()) return [];
  const files = [];
  const visit = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const child = join(current, entry.name);
      if (entry.isDirectory()) visit(child);
      else files.push(child);
    }
  };
  visit(directory);
  return files;
}

function assertNoLinks(directory) {
  for (const candidate of [directory, ...walk(directory)]) {
    const stat = lstatSync(candidate);
    if (stat.isSymbolicLink() || (stat.isDirectory() && stat.isReparsePoint?.())) {
      throw new ChatAssetBlockedError(`package sandbox 禁止 Junction/symlink：${candidate}`);
    }
  }
}

function artifactPath(identity) {
  const artifact = resolve(resolveNetworkConsumerLayout().paths.packages, npmArtifactFileName(identity.name, identity.version));
  if (!existsSync(artifact)) throw new ChatAssetBlockedError(`缺少正式 tgz：${artifact}`);
  if (lstatSync(artifact).isSymbolicLink()) throw new ChatAssetBlockedError(`正式 tgz 不得是链接：${artifact}`);
  return artifact;
}

function packageRoot(sandbox, identity, packagePlan) {
  const { name: packageName, version } = identity;
  const packagePath = resolve(sandbox, 'node_modules', ...packageName.split('/'));
  const manifestPath = resolve(packagePath, 'package.json');
  if (!existsSync(manifestPath)) throw new ChatAssetBlockedError(`独立 sandbox 缺少 ${packageName}`);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  if (manifest.name !== packageName || manifest.version !== version) {
    throw new ChatAssetBlockedError(`${packageName} 制品版本不是 ${version}`);
  }
  const isOfslDependency = (name) => name === '@openfsn/ofstd' || name.startsWith('@openfsn/ofsl-');
  const actual = Object.entries(manifest.dependencies ?? {}).filter(([name]) => isOfslDependency(name)).sort();
  const expected = Object.entries(ofslNpmDependencies(packagePlan, identity)).sort();
  if (JSON.stringify(actual) !== JSON.stringify(expected)
      || Object.keys(manifest.optionalDependencies ?? {}).some(isOfslDependency)) {
    throw new ChatAssetBlockedError(`${packageName} 依赖与包计划不匹配`);
  }
  for (const dependencies of [manifest.dependencies, manifest.optionalDependencies]) {
    if (Object.values(dependencies ?? {}).some((spec) => typeof spec === 'string' && /^(?:workspace:|link:|file:)/u.test(spec))) {
      throw new ChatAssetBlockedError(`${packageName} 依赖不得引用 workspace/link/file`);
    }
  }
  return packagePath;
}

export function installArtifacts(runRoot, releaseVersion) {
  if (typeof releaseVersion !== 'string' || releaseVersion.length === 0) {
    throw new ChatAssetBlockedError('Asset Server 必须提供 release version');
  }
  const packagePlan = loadOfslPackagePlan({ rootDir: root });
  if (releaseVersion !== packagePlan.suiteVersion) throw new ChatAssetBlockedError('Asset Server 套件版本与包计划不匹配');
  const identities = packageSpecs.map(([, name]) => findOfslPackage(packagePlan, name));
  const sandbox = resolve(runRoot, 'sandbox');
  mkdirSync(sandbox, { recursive: true });
  const artifacts = identities.map(artifactPath);
  writeFileSync(resolve(sandbox, 'package.json'), `${JSON.stringify({ name: `network-v2-chat-${randomUUID()}`, private: true, type: 'module' }, null, 2)}\n`, 'utf8');
  const npmCli = process.platform === 'win32'
    ? resolve(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js')
    : null;
  if (npmCli && !existsSync(npmCli)) throw new ChatAssetBlockedError(`缺少 npm-cli.js：${npmCli}`);
  const cache = resolve(runRoot, 'npm-cache');
  mkdirSync(cache, { recursive: true });
  const command = npmCli ? process.execPath : 'npm';
  const args = [
    ...(npmCli ? [npmCli] : []),
    'install', '--offline', '--ignore-scripts', '--no-audit', '--no-fund',
    '--workspaces=false', '--install-links=false', '--package-lock=true', '--cache', cache, '--prefix', sandbox,
    ...artifacts,
  ];
  const result = run(command, args, sandbox);
  if (result.error || result.status !== 0) {
    throw new ChatAssetBlockedError(`正式 tgz 离线安装失败：${result.stderr || result.stdout || result.error || '未知错误'}`);
  }
  const lockPath = resolve(sandbox, 'package-lock.json');
  if (!existsSync(lockPath)) throw new ChatAssetBlockedError(`sandbox 缺少 package-lock.json：${lockPath}`);
  const lockText = readFileSync(lockPath, 'utf8');
  if (/workspace:|(?:^|["'])link:/mu.test(lockText)) throw new ChatAssetBlockedError('sandbox provenance 禁止 workspace/link 依赖');
  assertNoLinks(resolve(sandbox, 'node_modules'));
  const packages = Object.fromEntries(identities.map((identity) => [identity.name, packageRoot(sandbox, identity, packagePlan)]));
  return {
    sandbox,
    packages,
    artifacts: artifacts.map((artifact) => ({ path: artifact, sha256: hashFile(artifact) })),
  };
}

export function compileWebClient(runRoot, sandbox, releaseVersion) {
  if (typeof releaseVersion !== 'string' || releaseVersion.length === 0) {
    throw new ChatAssetBlockedError('Web consumer 必须提供 release version');
  }
  const sourceRoot = resolve(sandbox, 'web');
  const sourcePath = resolve(sourceRoot, 'main.ts');
  const buildRoot = resolve(sourceRoot, 'build');
  mkdirSync(sourceRoot, { recursive: true });
  const sourceText = readFileSync(resolve(root, 'examples/network-v2/chat/web/main.ts'), 'utf8');
  writeFileSync(sourcePath, sourceText.replace(/(const VERSION = ')[^']+(';)/u, `$1${releaseVersion}$2`), 'utf8');
  writeFileSync(resolve(sourceRoot, 'tsconfig.json'), `${JSON.stringify({
    compilerOptions: {
      target: 'ES2022',
      module: 'ES2022',
      moduleResolution: 'Bundler',
      lib: ['ES2022', 'DOM'],
      strict: true,
      skipLibCheck: true,
      rootDir: '.',
      outDir: 'build',
      noEmitOnError: true,
    },
    include: ['main.ts'],
  }, null, 2)}\n`, 'utf8');
  const tsc = resolve(root, 'node_modules', 'typescript', 'bin', 'tsc');
  if (!existsSync(tsc)) throw new ChatAssetBlockedError(`缺少 TypeScript compiler：${tsc}`);
  const result = run(process.execPath, [tsc, '-p', resolve(sourceRoot, 'tsconfig.json')], sourceRoot);
  if (result.error || result.status !== 0) throw new Error(`Web TS 类型检查失败：${result.stderr || result.stdout || result.error || '未知错误'}`);
  const output = resolve(buildRoot, 'main.js');
  if (!existsSync(output)) throw new Error(`Web TS 编译后缺少 main.js：${output}`);
  return { sourcePath, output };
}

function contentType(filePath) {
  switch (extname(filePath).toLowerCase()) {
    case '.html': return 'text/html; charset=utf-8';
    case '.js': return 'text/javascript; charset=utf-8';
    case '.json': return 'application/json; charset=utf-8';
    case '.wasm': return 'application/wasm';
    case '.ts': return 'text/plain; charset=utf-8';
    default: return 'application/octet-stream';
  }
}

function safePackageFile(packageRootPath, relativePath) {
  const candidate = resolve(packageRootPath, relativePath);
  if (candidate !== packageRootPath && !candidate.startsWith(`${packageRootPath}${sep}`)) return null;
  return existsSync(candidate) ? candidate : null;
}

export function createChatAssetServer({ runRoot, installed, compiled }) {
  const htmlPath = resolve(root, 'examples/network-v2/chat/web/index.html');
  const violations = [];
  const server = createServer((request, response) => {
    const pathname = new URL(request.url ?? '/', 'http://127.0.0.1').pathname;
    if (chatAssetBoundary.includes(pathname) || pathname.startsWith('/chat/')) {
      violations.push(pathname);
      response.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
      response.end('asset server 不处理聊天端点');
      return;
    }
    let file;
    if (pathname === '/' || pathname === '/index.html') file = htmlPath;
    else if (pathname === '/main.js') file = compiled.output;
    else if (pathname.startsWith('/assets/runtime/')) file = safePackageFile(installed.packages['@openfsn/ofsl-runtime'], pathname.slice('/assets/runtime/'.length));
    else if (pathname.startsWith('/assets/network/dist/')) file = safePackageFile(installed.packages['@openfsn/ofsl-network'], pathname.slice('/assets/network/dist/'.length));
    else if (pathname.startsWith('/assets/network_http/dist/')) file = safePackageFile(installed.packages['@openfsn/ofsl-network-http'], pathname.slice('/assets/network_http/dist/'.length));
    else if (pathname.startsWith('/assets/network_http/')) file = safePackageFile(installed.packages['@openfsn/ofsl-network-http'], pathname.slice('/assets/network_http/'.length));
    else if (pathname.startsWith('/assets/network_websocket/dist/')) file = safePackageFile(installed.packages['@openfsn/ofsl-network-websocket'], pathname.slice('/assets/network_websocket/dist/'.length));
    else if (pathname.startsWith('/assets/network_websocket/')) file = safePackageFile(installed.packages['@openfsn/ofsl-network-websocket'], pathname.slice('/assets/network_websocket/'.length));
    if (!file) {
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      response.end('测试资产不存在');
      return;
    }
    response.writeHead(200, {
      'content-type': contentType(file),
      'access-control-allow-origin': '*',
      'cache-control': 'no-store',
    });
    response.end(readFileSync(file));
  });
  return { server, violations, runRoot };
}

export async function listenChatAssetServer(server, port = 0) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new ChatAssetBlockedError(`asset-port 无效：${port}`);
  const attempts = port === 0 ? 16 : 1;
  for (let attempt = 0; attempt < attempts; ++attempt) {
    // WHY：宿主的动态端口池可能包含浏览器禁用端口，自动监听限定在高位端口。
    const candidate = port === 0 ? randomInt(49152, 65536) : port;
    try {
      await new Promise((resolvePromise, reject) => {
        const ready = () => {
          server.off('error', failed);
          resolvePromise();
        };
        const failed = (error) => {
          server.off('listening', ready);
          reject(error);
        };
        server.once('error', failed);
        server.once('listening', ready);
        server.listen(candidate, '127.0.0.1');
      });
      break;
    } catch (error) {
      if (port !== 0 || error.code !== 'EADDRINUSE' || attempt + 1 === attempts) throw error;
    }
  }
  const address = server.address();
  if (!address || typeof address === 'string' || !Number.isInteger(address.port)) throw new ChatAssetBlockedError('asset server 未返回动态端口');
  return { origin: `http://127.0.0.1:${address.port}`, port: address.port };
}

export async function closeChatAssetServer(server) {
  if (!server || !server.listening) return;
  await new Promise((resolvePromise) => server.close(resolvePromise));
}

export { chatAssetBoundary, packageSpecs };
