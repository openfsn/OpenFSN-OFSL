import { createRequire } from 'node:module';
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { resolveOfslOutputLayoutBinding } from '../../scripts/lib/ofsl-output-layout.mjs';
import {
  browserEnvironmentKeys,
  createPreferredPlaywrightEnvironment,
  PLAYWRIGHT_BROWSERS,
  PLAYWRIGHT_PACKAGE_ENV_KEYS,
  PLAYWRIGHT_SOURCE_ENV_KEY,
} from '../../scripts/examples/playwright-toolchain.mjs';

export function resolveCryptoBrowserAssets({ sourceRoot, args = [], environment = process.env }) {
  const layout = resolveOfslOutputLayoutBinding({ sourceRoot, args, environment, defaultOutputTarget: 'web' });
  const wasmRoot = resolve(layout.paths.generated, 'wasm/ofsl_crypto');
  const exportsPath = resolve(layout.paths.generated, 'wasm/crypto_primitives/exports.cmake');
  const files = {
    'ofsl_crypto.js': resolve(wasmRoot, 'ofsl_crypto.js'),
    'ofsl_crypto.wasm': resolve(wasmRoot, 'ofsl_crypto.wasm'),
    'exports.cmake': exportsPath,
  };
  return { wasmRoot, files, missing: Object.values(files).filter((file) => !existsSync(file)) };
}

export function resolveCryptoBrowserPlaywright({
  sourceRoot,
  environment = process.env,
  onUnavailable,
  browser = 'chromium',
}) {
  if (!PLAYWRIGHT_BROWSERS.includes(browser)) throw new Error(`Playwright browser 无效：${browser}`);
  const env = { ...environment };
  const hasExplicitBrowserBinding = browserEnvironmentKeys(browser).some((key) => env[key]);
  const hasExplicitPackageBinding = [PLAYWRIGHT_SOURCE_ENV_KEY, ...PLAYWRIGHT_PACKAGE_ENV_KEYS]
    .some((key) => env[key]);
  const hasExplicitBinding = hasExplicitPackageBinding || hasExplicitBrowserBinding || Boolean(env.PLAYWRIGHT_BROWSERS_PATH);
  if (!hasExplicitPackageBinding && !hasExplicitBrowserBinding) {
    for (const otherBrowser of PLAYWRIGHT_BROWSERS) {
      if (otherBrowser === browser) continue;
      for (const key of browserEnvironmentKeys(otherBrowser)) delete env[key];
    }
  }
  if (!hasExplicitBinding && process.platform === 'win32' && env.LOCALAPPDATA) {
    env.PLAYWRIGHT_BROWSERS_PATH = resolve(env.LOCALAPPDATA, 'ms-playwright');
  }
  let binding;
  try {
    binding = createPreferredPlaywrightEnvironment({ sourceRepoRoot: sourceRoot, environment: env, browser });
  } catch (error) {
    if (hasExplicitBinding) throw error;
    onUnavailable(`browser runtime 未执行：${error.message}`);
    return null;
  }
  const requireFrom = createRequire(resolve(binding.packageRoot, 'package.json'));
  return { [browser]: requireFrom(binding.packageRoot)[browser], binding };
}

export function createCryptoBrowserRequestHandler({ sourceRoot, assets, typedSdkDeliveries = new Map() }) {
  const runtimeRoot = resolve(sourceRoot, 'packages/ofsl-runtime/dist');
  const fixture = resolve(sourceRoot, 'tests/crypto/browser/wasm-smoke.html');
  const browserSources = new Map([
    ['/tests/config/browser/wasm-typed-sdk.html', resolve(sourceRoot, 'tests/config/browser/wasm-typed-sdk.html')],
    ['/tests/uri/browser/wasm-typed-sdk.html', resolve(sourceRoot, 'tests/uri/browser/wasm-typed-sdk.html')],
    ['/tests/modules/config/config-fixtures.mjs', resolve(sourceRoot, 'tests/modules/config/config-fixtures.mjs')],
    ['/tests/modules/uri/uri-matrix-fixtures.mjs', resolve(sourceRoot, 'tests/modules/uri/uri-matrix-fixtures.mjs')],
    ['/tests/uri/browser/uriTestData.mjs', resolve(sourceRoot, 'tests/uri/browser/uriTestData.mjs')],
  ]);
  return (request, response) => {
    try {
      const rawPath = (request.url ?? '/').split('?')[0];
      const path = decodeURIComponent(rawPath);
      if (!path.startsWith('/') || /[\\\0%]/u.test(path)
          || /%2f|%5c/iu.test(rawPath) || path.split('/').some((part) => part === '..' || part === '.')) {
        response.writeHead(403).end('禁止访问');
        return;
      }
      let file;
      let ownerRoot;
      if (path === '/tests/crypto/browser/wasm-smoke.html') {
        file = fixture;
        ownerRoot = resolve(sourceRoot, 'tests/crypto/browser');
      } else if (browserSources.has(path)) {
        file = browserSources.get(path);
        ownerRoot = sourceRoot;
      } else if (path === '/dist/wasm/ofsl_crypto/ofsl_crypto.js' || path === '/dist/wasm/ofsl_crypto/ofsl_crypto.wasm') {
        file = assets.files[path.split('/').at(-1)];
        ownerRoot = assets.wasmRoot;
      } else if (path.startsWith('/__sdk/')) {
        const [, , moduleName, ...segments] = path.split('/');
        const delivery = typedSdkDeliveries.get(moduleName);
        if (!['config', 'filesystem', 'uri'].includes(moduleName) || !delivery || segments.length === 0) {
          response.writeHead(404).end('未找到');
          return;
        }
        ownerRoot = delivery.sdkRoot;
        file = resolve(ownerRoot, ...segments);
      } else if (path.startsWith('/packages/ofsl-runtime/dist/') && extname(path) === '.js') {
        file = resolve(runtimeRoot, path.slice('/packages/ofsl-runtime/dist/'.length));
        ownerRoot = runtimeRoot;
      } else {
        response.writeHead(404).end('未找到');
        return;
      }
      if (!existsSync(file)) {
        response.writeHead(404).end('未找到');
        return;
      }
      const child = relative(realpathSync(ownerRoot), realpathSync(file));
      if (!lstatSync(file).isFile() || lstatSync(file).isSymbolicLink()
          || child === '..' || child.startsWith(`..${sep}`) || isAbsolute(child)) {
        response.writeHead(403).end('禁止访问');
        return;
      }
      const types = {
        '.html': 'text/html; charset=utf-8',
        '.js': 'text/javascript; charset=utf-8',
        '.mjs': 'text/javascript; charset=utf-8',
        '.wasm': 'application/wasm',
      };
      response.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' });
      response.end(readFileSync(file));
    } catch (error) {
      response.writeHead(error instanceof URIError ? 400 : 500).end('请求失败');
    }
  };
}
