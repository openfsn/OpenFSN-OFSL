// 真实 WASM 浏览器 smoke：默认保留 Crypto C ABI；可选验收 Config/URI typed SDK。
// tier-2 可选门禁：无受管可用环境时可 skip，显式 Playwright 绑定无效必须失败。
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test, after } from "node:test";
import { cleanupRepoTempDir, mkRepoTempDir } from "../framework/temp-root.mjs";
import { assertExpect, normalizeError } from "../framework/assert-expect.mjs";
import { resolveRunnerLayout } from "../framework/ofslRunnerLayout.mjs";
import { prepareWasmSdkDelivery } from "../framework/wasm-sdk-delivery.mjs";
import { assertWasmArtifactFreshness } from "../../scripts/wasm/wasm-artifact-freshness.mjs";
import { resolveCryptoBrowserAssets, resolveCryptoBrowserPlaywright, createCryptoBrowserRequestHandler } from "../browser/cryptoWasmBrowserSupport.mjs";
import { runConfigFilesystemConsumer } from "../config/browser/filesystemConsumer.mjs";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const invocation = parseBrowserArguments(process.argv.slice(2));
const layout = resolveRunnerLayout({ sourceRoot: root, args: invocation.layoutArgs, defaultOutputTarget: "web" });
const filesystemLayout = invocation.filesystemOutputRoot === undefined
  ? null
  : resolveRunnerLayout({
    sourceRoot: root,
    args: replaceOutputRootArgument(invocation.layoutArgs, invocation.filesystemOutputRoot),
    defaultOutputTarget: "web",
  });
if (invocation.modules.includes("config")) {
  assert.ok(filesystemLayout, "Config Browser G3 必须显式绑定独立 Filesystem development output root");
  assert.equal(filesystemLayout.paths.version, layout.paths.version, "Config 与 Filesystem 必须使用相同产品版本");
  assert.equal(filesystemLayout.paths.mode, "development", "G3 Filesystem consumer 只记录 development 行为");
  assert.equal(filesystemLayout.paths.candidateId, null, "G3 临时 Filesystem 根不得伪装成候选身份");
  assert.equal(filesystemLayout.paths.outputTarget, layout.paths.outputTarget,
    "Config 与 Filesystem producerTarget 必须一致");
}
const assets = resolveCryptoBrowserAssets({ sourceRoot: root, args: invocation.layoutArgs });
const wasmJs = assets.files["ofsl_crypto.js"];
const wasmExports = assets.files["exports.cmake"];
const browserFixture = join(root, "tests/crypto/browser/wasm-smoke.html");
const typedSdkDeliveries = new Map();

let server;
let serverPort;

after(async () => {
  if (server) {
    server.closeAllConnections?.();
    await new Promise((resolveClose) => server.close(resolveClose));
  }
});

if (invocation.modules.length === 0) test("crypto wasm loads in real Chromium via @openfsn/ofsl-runtime", async (t) => {
  assertCurrentBrowserFixture();
  if (assets.missing.length > 0) {
    t.skip(`当前绑定 WASM 资产缺失：${assets.missing.join("；")}；browser runtime 未执行，不触发构建或回退`);
    return;
  }
  assertCurrentWasmModuleSurface();

  const playwright = resolveCryptoBrowserPlaywright({
    sourceRoot: root, browser: "chromium", onUnavailable: (message) => t.skip(message),
  });
  if (!playwright) {
    return;
  }

  await startStaticServer();
  const tempDir = mkRepoTempDir(root, ["tests", "browser"], "crypto-capi-chromium");
  writeFileSync(join(tempDir, "README.md"), "本目录属于当前 crypto C ABI 浏览器 smoke，仅保存本轮 Chromium profile，关闭后清理。\n");
  let context;
  try {
    // Linux Chromium 的单例 socket 临时目录须为 0700，沿用宿主临时环境。
    const tempEnvironment = process.platform === "linux"
      ? {}
      : Object.fromEntries(["TMP", "TEMP", "TMPDIR"].map((key) => [key, tempDir]));
    const previousTemp = Object.fromEntries(Object.keys(tempEnvironment).map((key) => [key, process.env[key]]));
    try {
      Object.assign(process.env, tempEnvironment);
      context = await playwright.chromium.launchPersistentContext(join(tempDir, "chrome-profile"), {
        headless: true, executablePath: playwright.binding.executablePath,
        env: { ...playwright.binding.env, ...tempEnvironment },
      });
    } finally {
      for (const [key, value] of Object.entries(previousTemp)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
    const page = await context.newPage();
    await page.goto(
      `http://127.0.0.1:${serverPort}/tests/crypto/browser/wasm-smoke.html`,
      { waitUntil: "networkidle" },
    );
    await page.waitForFunction(() => window.__OFSL_BROWSER_SMOKE__ !== undefined, {
      timeout: 120_000,
    });
    const result = await page.evaluate(() => window.__OFSL_BROWSER_SMOKE__);
    assert.equal(result?.ok, true, result?.error ?? "browser smoke failed");
    assert.deepEqual(
      {
        phase: result?.phase,
        profile: result?.profile,
        module: result?.module,
        moduleUrl: result?.moduleUrl,
      },
      {
        phase: "current-v1",
        profile: "canonical",
        module: "crypto_primitives",
        moduleUrl: "/dist/wasm/ofsl_crypto/ofsl_crypto.js",
      },
      "browser evidence 必须明确绑定当前 canonical v1 C API",
    );
    assert.deepEqual(result?.runtimeSymbols, CURRENT_RUNTIME_SYMBOLS, "browser 必须查询完整 Runtime export");
    assert.deepEqual(result?.retiredSymbols, RETIRED_SYMBOLS, "browser 必须检查 retired lifecycle 与 SHA export absence");
    assert.deepEqual(result?.sha256Vectors, SHA256_VECTORS,
      "browser 必须完成空输入与 abc SHA-256 的 probe/short-buffer/retry 向量");
    t.diagnostic(JSON.stringify({ wasmRoot: assets.wasmRoot, playwright: {
      source: playwright.binding.source, version: playwright.binding.version, executablePath: playwright.binding.executablePath,
    }, result }));
  } finally {
    try { await context?.close(); }
    finally { cleanupRepoTempDir(root, tempDir); }
  }
});

for (const moduleName of invocation.modules) {
  test(`${moduleName} typed SDK vectors load in real WebAssembly browsers`, async (t) => {
    let tempDir;
    let delivery;
    let filesystemDelivery;
    try {
      for (const browserName of ["chromium", "firefox", "webkit"]) {
        await t.test(browserName, async (browserTest) => {
          const playwright = resolveCryptoBrowserPlaywright({
            sourceRoot: root,
            browser: browserName,
            onUnavailable: (message) => browserTest.skip(`${browserName} 未执行：${message}`),
          });
          if (!playwright) return;

          if (!tempDir) {
            tempDir = mkRepoTempDir(root, ["tests", "browser"], `ofsl-${moduleName}-typed-wasm`);
            writeFileSync(join(tempDir, "README.md"), `${moduleName} 真实浏览器 TS/WASM 验收临时交付，仅保存受管 TypeScript 派生 JS 包和浏览器 profile；本批结束后清理。\n`);
          }
          if (!delivery) {
            delivery = await prepareTypedSdkDelivery(moduleName, tempDir);
            typedSdkDeliveries.set(moduleName, delivery);
            if (moduleName === "config") {
              filesystemDelivery = await prepareTypedSdkDelivery(
                "filesystem",
                join(tempDir, "filesystem-delivery"),
                filesystemLayout,
              );
              assert.equal(filesystemDelivery.package.name, "@openfsn/ofsl-filesystem",
                "G3 必须调用正式 Filesystem JS package barrel");
              assert.equal(filesystemDelivery.package.version, layout.paths.version,
                "G3 Filesystem SDK 版本必须与 Config producer 一致");
              assert.equal(filesystemDelivery.runtimePackage.version, delivery.runtimePackage.version,
                "Config 与 Filesystem 必须绑定同版本 Runtime");
              const permissionCatalog = readJson(join(filesystemLayout.paths.generated,
                "metadata/permission-catalog/filesystem.json"));
              assert.match(permissionCatalog.compatibilityId, /^[0-9a-f]{64}$/u,
                "G3 必须使用当前生成 Filesystem permission catalog compatibilityId");
              filesystemDelivery = { ...filesystemDelivery, permissionCatalog };
              typedSdkDeliveries.set("filesystem", filesystemDelivery);
            }
            await startStaticServer();
          }

          let context;
          const browserTemp = mkRepoTempDir(root, ["tests", "browser"], `ofsl-${moduleName}-${browserName}`);
          writeFileSync(join(browserTemp, "README.md"), `${moduleName} ${browserName} profile 临时目录，浏览器运行结束后清理。\n`);
          try {
            const tempEnvironment = process.platform === "linux"
              ? {}
              : Object.fromEntries(["TMP", "TEMP", "TMPDIR"].map((key) => [key, browserTemp]));
            const previousTemp = Object.fromEntries(Object.keys(tempEnvironment).map((key) => [key, process.env[key]]));
            try {
              Object.assign(process.env, tempEnvironment);
              context = await playwright[browserName].launchPersistentContext(join(browserTemp, "browser-profile"), {
                headless: true,
                executablePath: playwright.binding.executablePath,
                env: { ...playwright.binding.env, ...tempEnvironment },
              });
            } finally {
              for (const [key, value] of Object.entries(previousTemp)) {
                if (value === undefined) delete process.env[key];
                else process.env[key] = value;
              }
            }

            const page = await context.newPage();
            const fixtureUrl = `/tests/${moduleName}/browser/wasm-typed-sdk.html`;
            await page.goto(`http://127.0.0.1:${serverPort}${fixtureUrl}`, { waitUntil: "networkidle" });
            const browserVersion = context.browser()?.version() ?? "unknown";
            const runFilesystemG3 = process.platform === "win32" && browserName === "chromium"
              && browserVersion.startsWith("151.");
            const manifest = readJson(join(root, `tests/modules/${moduleName}/matrix.manifest.json`));
            const vectors = readJson(join(root, `tests/modules/${moduleName}/vectors/core.json`));
            const idl = readJson(resolve(root, manifest.idl));
            const methodBindings = buildPublicMethodBindings(idl);
            const moduleFile = relative(delivery.sdkRoot, delivery.modulePath).replaceAll("\\", "/");
            const wasmFile = relative(delivery.sdkRoot, delivery.wasmEntrypoint).replaceAll("\\", "/");
            const expected = collectExpectedSteps(vectors);
            const results = await page.evaluate(runTypedSdkVectors, {
              moduleName,
              moduleFile,
              wasmFile,
              materializerFile: manifest.inputMaterializer,
              methodBindings,
              vectors,
            });
            assert.equal(results.length, expected.length, `${moduleName} ${browserName} 实际执行步骤数必须匹配 core.json`);
            const expectedById = new Map(expected.map((step) => [step.id, step]));
            for (const result of results) {
              const step = expectedById.get(result.id);
              assert.ok(step, `${moduleName} ${browserName} 出现未知结果 ${result.id}`);
              assert.equal(result.method, step.method, `${result.id} 浏览器公开 owner method 不一致`);
              const actual = result.actual.kind === "error"
                ? normalizeBrowserError(result.actual.error, moduleName)
                : decodeBrowserValue(result.actual.value, moduleName);
              assertExpect(actual, step.expect, {
                vectorId: result.id,
                adapter: "browser",
                method: result.method,
              });
            }
            let filesystemConsumer;
            if (moduleName === "config" && runFilesystemG3) {
              const overLimitVector = vectors.find((vector) => vector.id === "config-budget-boundaries");
              const overLimitStep = overLimitVector?.steps?.find((step) => step.id === "source-one-mib-plus-one-rejected");
              const malformedVector = vectors.find((vector) => vector.id === "config-invalid-replacement-preserves-snapshot");
              const malformedStep = malformedVector?.steps?.find((step) => step.id === "malformed-json-rejected");
              assert.ok(overLimitVector && overLimitStep, "core.json 必须保留 1 MiB+1 Config source vector");
              assert.ok(malformedVector && malformedStep, "core.json 必须保留 malformed JSON 保旧 vector");
              const allowedJson = "{\"settings\":{\"origin\":\"managed-browser-file\"}}";
              filesystemConsumer = await page.evaluate(runConfigFilesystemConsumer, {
                configModuleFile: moduleFile,
                filesystemWasmFile: relative(filesystemDelivery.sdkRoot, filesystemDelivery.wasmEntrypoint).replaceAll("\\", "/"),
                materializerFile: manifest.inputMaterializer,
                compatibilityId: filesystemDelivery.permissionCatalog.compatibilityId,
                allowedJson,
                overLimitVector,
                overLimitStep,
                malformedUtf8: malformedStep.input.args.request.sources[0].data.utf8,
              });
              assert.equal(filesystemConsumer.allowedFile.readText, allowedJson,
                "真实 File.readAsync 必须返回原文件 UTF-8 bytes");
              assert.equal(filesystemConsumer.allowedFile.configValue, "managed-browser-file",
                "公开 Config.replace/getString 必须消费受管 Filesystem 返回的 bytes");
              assert.deepEqual(filesystemConsumer.deniedRead,
                { code: -9, name: "OFSN_ERR_PERMISSION_DENIED" },
                "有效 owner/context 的真实 grant scope 外 read 必须拒绝");
              assert.equal(filesystemConsumer.deniedReplaceInvoked, false,
                "File.readAsync 拒绝后不得调用 Config.replace");
              assert.equal(filesystemConsumer.valueAfterDeniedRead, "managed-browser-file",
                "授权拒绝不得改变 Config 当前值");
              assert.equal(filesystemConsumer.malformedReadBytes,
                new TextEncoder().encode(malformedStep.input.args.request.sources[0].data.utf8).byteLength,
                "malformed JSON 必须经真实 File.readAsync 读取");
              assertExpect(normalizeBrowserError(filesystemConsumer.malformedReplace, "config"), malformedStep.expect, {
                vectorId: "config-invalid-replacement-preserves-snapshot/malformed-json-rejected",
                adapter: "browser",
                method: "replace",
              });
              assert.equal(filesystemConsumer.valueAfterMalformedReplace, "managed-browser-file",
                "malformed replace 失败必须保留旧 Config 值");
              assert.equal(filesystemConsumer.overLimitSourceBytes, overLimitStep.fixture.sourceBytes,
                "大输入必须由原 Config fixture materializer 生成");
              assert.deepEqual(filesystemConsumer.overLimitReadChunks, [1024 * 1024, 1],
                "1 MiB+1 source 必须由两次受管 File.readAsync 按值分块读取");
              assert.equal(filesystemConsumer.overLimitReadBytes, overLimitStep.fixture.sourceBytes,
                "1 MiB+1 source 必须经真实 File.readAsync 完整读取");
              assertExpect(normalizeBrowserError(filesystemConsumer.overLimitReplace, "config"), overLimitStep.expect, {
                vectorId: "config-budget-boundaries/source-one-mib-plus-one-rejected",
                adapter: "browser",
                method: "replace",
              });
              assert.equal(filesystemConsumer.valueAfterOverLimitReplace, "managed-browser-file",
                "over-limit replace 失败必须保留旧 Config 值");
              assert.deepEqual(filesystemConsumer.cleanup, {
                configDisposed: true,
                sessionsDestroyed: true,
                authorityShutdown: true,
                wasmTeardown: true,
              }, "G3 必须销毁 Config/Filesystem 资源与两个 WASM 实例");
            }
            t.diagnostic(JSON.stringify({
              module: moduleName,
              browser: browserName,
              browserVersion,
              filesystemG3: moduleName !== "config" ? "not-applicable"
                : runFilesystemG3 ? "executed" : "not-run: requires Windows Chromium 151",
              playwright: {
                source: playwright.binding.source,
                version: playwright.binding.version,
                executablePath: playwright.binding.executablePath,
                executableSha256: playwright.binding.executableSha256,
              },
              artifact: {
                identity: {
                  sourceRoot: repoRelative(layout.paths.sourceRoot),
                  outputBaseRoot: repoRelative(layout.paths.outputBaseRoot),
                  outputRoot: repoRelative(layout.paths.outputRoot),
                  buildRoot: repoRelative(layout.paths.build),
                  generatedRoot: repoRelative(layout.paths.generated),
                  outputTarget: layout.paths.outputTarget,
                  mode: layout.paths.mode,
                  candidateId: layout.paths.candidateId ?? null,
                  productVersion: layout.paths.version,
                },
                delivery: {
                  lane: delivery.lane,
                  sdkRoot: repoRelative(delivery.sdkRoot),
                  modulePath: repoRelative(delivery.modulePath),
                  packageName: delivery.package.name,
                  packageVersion: delivery.package.version,
                  formalReceipt: null,
                  packageIsolationAccepted: false,
                },
                runtime: {
                  packageName: delivery.runtimePackage.name,
                  sourceRoot: repoRelative(resolve(root, "packages/ofsl-runtime")),
                  sourceVersion: delivery.sourceRuntimePackage.version,
                  stagedRoot: repoRelative(delivery.runtimeRoot),
                  stagedVersion: delivery.runtimePackage.version,
                  browserEntry: `/__sdk/${moduleName}/node_modules/@openfsn/ofsl-runtime/dist/index.js`,
                },
                wasmEntrypoint: repoRelative(delivery.wasmEntrypoint),
                wasmBinary: repoRelative(delivery.wasmBinaryPath),
                wasmBytes: statSync(delivery.wasmBinaryPath).size,
              },
              vectors: {
                vectorCount: vectors.length,
                sequenceVectors: vectors.filter((vector) => Array.isArray(vector.steps)).length,
                expectedSteps: expected.length,
                executedSteps: results.length,
              },
              publicCalls: summarizePublicCalls(results),
                filesystemConsumer: filesystemConsumer ? {
                  filesystem: {
                    identity: {
                      outputBaseRoot: repoRelative(filesystemLayout.paths.outputBaseRoot),
                      outputRoot: repoRelative(filesystemLayout.paths.outputRoot),
                      buildRoot: repoRelative(filesystemLayout.paths.build),
                      generatedRoot: repoRelative(filesystemLayout.paths.generated),
                      outputTarget: filesystemLayout.paths.outputTarget,
                      mode: filesystemLayout.paths.mode,
                      candidateId: filesystemLayout.paths.candidateId ?? null,
                      productVersion: filesystemLayout.paths.version,
                    },
                    packageName: filesystemDelivery.package.name,
                    packageVersion: filesystemDelivery.package.version,
                    formalReceipt: null,
                    packageIsolationAccepted: false,
                    permissionCompatibilityId: filesystemDelivery.permissionCatalog.compatibilityId,
                    wasmEntrypoint: repoRelative(filesystemDelivery.wasmEntrypoint),
                    wasmBinary: repoRelative(filesystemDelivery.wasmBinaryPath),
                    wasmBytes: statSync(filesystemDelivery.wasmBinaryPath).size,
                  },
                  result: filesystemConsumer,
                } : null,
            }));
          } finally {
            try { await context?.close(); }
            finally { cleanupRepoTempDir(root, browserTemp); }
          }
        });
      }
    } finally {
      typedSdkDeliveries.delete(moduleName);
      if (moduleName === "config") typedSdkDeliveries.delete("filesystem");
      if (tempDir) cleanupRepoTempDir(root, tempDir);
    }
  });
}

const CURRENT_RUNTIME_SYMBOLS = Object.freeze([
  "ofsn_alloc",
  "ofsn_free",
  "ofsn_status_message_get",
  "ofsn_status_name_get",
  "ofsn_random_fill",
  "ofsn_version_get",
  "ofsn_capability_query",
  "ofsn_sha256",
]);
const RETIRED_SYMBOLS = Object.freeze([
  "ofsn_crypto_create",
  "ofsn_crypto_destroy",
  "ofsn_sha256_with_auth",
  "ofsn_crypto_sha256",
]);
const SHA256_VECTORS = Object.freeze([
  {
    name: "empty",
    digest: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  },
  {
    name: "abc",
    digest: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  },
]);

function assertCurrentBrowserFixture() {
  const source = readFileSync(browserFixture, "utf8");
  assert.match(source, /loadOfslWasm\("crypto_primitives",\s*\{\s*binaryUnit:\s*"ofsl_crypto",\s*moduleUrl,\s*\}\)/s,
    "browser fixture 必须经 Runtime 加载 ofsl_crypto binaryUnit");
  assert.match(source, /const moduleUrl = "\/dist\/wasm\/ofsl_crypto\/ofsl_crypto\.js"/,
    "browser fixture 必须绑定 current WASM module URL");
  assert.doesNotMatch(source, /dist\/sdk\/modules\/crypto\/ts\//,
    "browser smoke 不得加载历史 SDK package");
  assert.doesNotMatch(source, /\bCrypto\s*\.\s*create\s*\(/,
    "browser smoke 不得调用已移除的 Crypto.create facade");
  assert.doesNotMatch(source, /\bofsn_crypto_(?:create|destroy)\s*\(/,
    "browser smoke 不得正向调用 retired C ABI lifecycle symbol");
  assert.doesNotMatch(source, /wasm\.exports\.ofsn_crypto_(?:create|destroy)/,
    "browser smoke 不得经 throwing Proxy 探测 retired symbol");
  assert.match(source, /const auth = await wasm\.createContext\(\["crypto_primitives\.sha256"\]\)/u,
    "browser smoke 必须从当前 crypto WASM 实例创建 sha256 context");
  assert.match(source, /wasm\.callNoHandle\("ofsn_sha256",\s*\[auth,/u,
    "browser smoke 必须通过 Runtime 携带同实例 context 调用 canonical SHA C ABI");
  assert.doesNotMatch(source, /wasm\.exports\.ofsn_sha256\b/u,
    "browser smoke 不得绕过 Runtime 直接调用裸 SHA C ABI");
  assert.match(source, /OFSN_ERR_BUFFER_TOO_SMALL/u,
    "browser smoke 必须检查短缓冲区状态");
  assert.match(source, /const probeStatus = await callSha256\(\s*wasm, auth,/u,
    "browser smoke 必须通过同一 context 执行容量探测");
  assert.match(source, /const shortStatus = await callSha256\(\s*wasm, auth,/u,
    "browser smoke 必须通过同一 context 检查短缓冲区");
  assert.match(source, /const retryStatus = await callSha256\(\s*wasm, auth,/u,
    "browser smoke 必须通过同一 context 使用已报告容量重试");
  assert.match(source, /e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855/u,
    "browser smoke 必须包含 SHA-256 空输入向量");
  assert.match(source, /ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad/u,
    "browser smoke 必须包含 SHA-256 abc 向量");
  assert.match(source, /"ofsn_sha256_with_auth"/u,
    "browser smoke 必须负向检查旧 auth SHA export");
  assert.match(source, /"ofsn_crypto_sha256"/u,
    "browser smoke 必须负向检查旧模块前缀 SHA export");
  assert.match(source, /retiredSymbols\.every\(\(symbol\) => !hasWasmExport\(wasm\.instance, symbol\)\)/,
    "旧 export 只能通过 instance export 表做 absence 检查");
}

function assertCurrentWasmModuleSurface() {
  const source = readFileSync(wasmJs, "utf8");
  assert.doesNotMatch(source, /\bofsn_crypto_(?:create|destroy)\b/,
    "当前 Emscripten module 不得携带 retired lifecycle export");
  assert.match(source, /\bofsn_sha256\b/u,
    "当前 Emscripten module 必须携带 canonical SHA export");
  assert.doesNotMatch(source, /\bofsn_sha256_with_auth\b|\bofsn_crypto_sha256\b/u,
    "当前 Emscripten module 不得携带旧 SHA export");
  const exportsSource = readFileSync(wasmExports, "utf8");
  assert.match(exportsSource, /"_ofsn_sha256"/u,
    "当前 WASM export list 必须包含 canonical SHA symbol");
  assert.doesNotMatch(exportsSource, /"_ofsn_sha256_with_auth"|"_ofsn_crypto_sha256"/u,
    "当前 WASM export list 不得包含旧 SHA symbol");
}

function startStaticServer() {
  return new Promise((resolveReady, reject) => {
    server = createServer(createCryptoBrowserRequestHandler({ sourceRoot: root, assets, typedSdkDeliveries }));
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      serverPort = server.address().port;
      resolveReady();
    });
  });
}

async function prepareTypedSdkDelivery(moduleName, tempDir, outputLayout = layout) {
  assertWasmArtifactFreshness(moduleName, root, { generatedRoot: outputLayout.paths.generated });
  const manifest = readJson(join(root, `tests/modules/${moduleName}/matrix.manifest.json`));
  const delivery = await prepareWasmSdkDelivery({
    repoRoot: root,
    tempDir,
    moduleName,
    manifest,
    outputLayout,
  });
  const packageInfo = readJson(join(delivery.sdkRoot, "package.json"));
  const runtimeRoot = resolve(delivery.sdkRoot, "node_modules/@openfsn/ofsl-runtime");
  const runtimePackage = readJson(join(runtimeRoot, "package.json"));
  const sourceRuntimePackage = readJson(join(root, "packages/ofsl-runtime/package.json"));
  assert.equal(runtimePackage.name, "@openfsn/ofsl-runtime", `${moduleName} 临时 SDK 必须使用 staged Runtime 包`);
  assert.equal(runtimePackage.version, sourceRuntimePackage.version, `${moduleName} staged Runtime 版本必须对应当前 Source owner`);
  const expectedSurface = manifest.sdkSurface;
  assert.equal(typeof expectedSurface, "string", `${moduleName} matrix manifest 必须声明 SDK surface`);
  assert.equal(packageInfo.exports?.["."]?.default, `./${expectedSurface}.js`, `${moduleName} package barrel 必须来自 active TS SDK`);
  const modulePath = resolve(delivery.sdkRoot, `./${expectedSurface}.js`);
  assert.equal(delivery.modulePath, modulePath, `${moduleName} typed SDK 必须使用正式生成 barrel`);
  return {
    ...delivery,
    package: packageInfo,
    runtimeRoot,
    runtimePackage,
    sourceRuntimePackage,
    wasmBinaryPath: resolve(delivery.sdkRoot, `${moduleName}.wasm`),
  };
}

function buildPublicMethodBindings(idl) {
  const bindings = {};
  for (const service of Object.values(idl.services ?? {})) {
    for (const [name, fn] of Object.entries(service.functions ?? {})) {
      const params = (fn.params ?? []).filter((param) => param.direction !== "out");
      const selfParameterIndex = params.findIndex((param) => idl.types?.[param.type?.type]?.kind === "resource");
      const returnsResource = idl.types?.[fn.returns?.type]?.kind === "resource";
      assert.equal(typeof fn.publicOwner, "string", `${name} 缺少 IDL publicOwner`);
      assert.equal(typeof fn.publicMethod, "string", `${name} 缺少 IDL publicMethod`);
      bindings[name] = {
        owner: fn.publicOwner.split(".").at(-1),
        method: fn.publicMethod,
        params: params.map((param) => param.name),
        selfParameterIndex: selfParameterIndex < 0 ? null : selfParameterIndex,
        factory: returnsResource && selfParameterIndex < 0,
        methodInfo: {
          params: params.map((param) => param.name),
          paramTypes: params.map((param) => param.type),
          namedTypes: idl.types ?? {},
        },
      };
    }
  }
  return bindings;
}

function collectExpectedSteps(vectors) {
  return vectors.flatMap((v) => {
    const seq = Array.isArray(v.steps);
    const steps = seq ? v.steps : [{ id: v.id, method: v.method, expect: v.expect }];
    return steps.map((s) => ({ id: seq ? `${v.id}/${s.id}` : v.id, method: s.method, expect: s.expect }));
  });
}

function normalizeBrowserError(error, moduleName) {
  if (typeof error?.code === "number" && typeof error?.name === "string") return normalizeError({ code: error.code, name: error.name }, moduleName);
  if (error?.name === "TypeError") return normalizeError(new TypeError("browser typed SDK TypeError"), moduleName);
  if (error?.name === "RangeError") return normalizeError(new RangeError("browser typed SDK RangeError"), moduleName);
  throw new Error(`browser typed SDK 返回未分类错误：${String(error?.name ?? "Error")}`);
}

function decodeBrowserValue(value, moduleName) {
  if (value && typeof value === "object") {
    if (value.$browserError) return normalizeBrowserError(value.$browserError, moduleName);
    if (Object.hasOwn(value, "$ofslBytesHex")) {
      const hex = String(value.$ofslBytesHex);
      if (hex.length % 2 !== 0 || !/^[0-9a-f]*$/u.test(hex)) throw new Error("browser typed SDK bytes 编码无效");
      return Uint8Array.from({ length: hex.length / 2 }, (_, i) => Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16));
    }
    if (Object.hasOwn(value, "$ofslU64")) return BigInt(value.$ofslU64);
    if (Object.hasOwn(value, "$ofslI64")) return BigInt(value.$ofslI64);
    if (Array.isArray(value)) return value.map((item) => decodeBrowserValue(item, moduleName));
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, decodeBrowserValue(v, moduleName)]));
  }
  return value;
}

const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));
const repoRelative = (p) => { const r = relative(root, p).replaceAll("\\", "/"); return r.startsWith("..") ? p : r; };

function parseBrowserArguments(args) {
  let rawModules;
  let filesystemOutputRoot;
  const layoutArgs = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--browser-modules" || arg.startsWith("--browser-modules=")) {
      if (rawModules !== undefined) throw new Error("--browser-modules 只能指定一次");
      rawModules = arg === "--browser-modules" ? args[++i] : arg.slice("--browser-modules=".length);
      if (!rawModules || rawModules.startsWith("--")) throw new Error("--browser-modules 缺少值");
      continue;
    }
    if (arg === "--filesystem-output-root" || arg.startsWith("--filesystem-output-root=")) {
      if (filesystemOutputRoot !== undefined) throw new Error("--filesystem-output-root 只能指定一次");
      filesystemOutputRoot = arg === "--filesystem-output-root" ? args[++i] : arg.slice("--filesystem-output-root=".length);
      if (!filesystemOutputRoot || filesystemOutputRoot.startsWith("--")) throw new Error("--filesystem-output-root 缺少值");
      continue;
    }
    layoutArgs.push(arg);
  }
  const modules = rawModules === undefined ? [] : rawModules.split(",").filter(Boolean);
  if (modules.length === 0 && rawModules !== undefined) throw new Error("--browser-modules 至少需要一个模块");
  if (new Set(modules).size !== modules.length || modules.some((n) => !["config", "uri"].includes(n))) {
    throw new Error(`--browser-modules 只接受 config,uri：${rawModules}`);
  }
  if (modules.includes("config") && filesystemOutputRoot === undefined) throw new Error("Config Browser G3 必须提供 --filesystem-output-root");
  if (!modules.includes("config") && filesystemOutputRoot !== undefined) throw new Error("--filesystem-output-root 只适用于 --browser-modules=config");
  return { modules, layoutArgs, filesystemOutputRoot };
}

function replaceOutputRootArgument(args, outputRoot) {
  const replaced = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--output-root") {
      if (!args[i + 1] || args[i + 1].startsWith("--")) throw new Error("--output-root 缺少值");
      i += 1;
      continue;
    }
    if (arg.startsWith("--output-root=")) continue;
    replaced.push(arg);
  }
  replaced.push("--output-root", outputRoot);
  return replaced;
}

async function runTypedSdkVectors({ moduleName, moduleFile, wasmFile, materializerFile, methodBindings, vectors }) {
  const sdk = await import(new URL(`/__sdk/${moduleName}/${moduleFile}`, location.origin));
  const materializerUrl = new URL(`/tests/modules/${moduleName}/${materializerFile}`, location.origin);
  const { materializeInput } = await import(materializerUrl);
  if (typeof materializeInput !== "function") throw new Error(`${moduleName} inputMaterializer 未导出 materializeInput`);
  function decodeMatrixValue(value, saved) {
    if (value === null || typeof value !== "object") return value;
    if (value instanceof Uint8Array) return value;
    if (Array.isArray(value)) return value.map((item) => decodeMatrixValue(item, saved));
    const keys = Object.keys(value);
    if (keys.length === 1 && keys[0] === "$ref") {
      if (!saved.has(value.$ref)) throw new Error(`matrix resource reference 不存在：${value.$ref}`);
      return saved.get(value.$ref);
    }
    if (keys.length === 1 && keys[0] === "utf8") return new TextEncoder().encode(String(value.utf8));
    if (keys.length === 1 && keys[0] === "hex") {
      const hex = String(value.hex).replace(/\s+/gu, "").toLowerCase();
      if (hex.length % 2 !== 0 || !/^[0-9a-f]*$/u.test(hex)) throw new Error("matrix hex input 无效");
      return Uint8Array.from({ length: hex.length / 2 }, (_, index) => Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16));
    }
    if (keys.length === 1 && keys[0] === "concat") {
      const parts = value.concat.map((part) => decodeMatrixValue(part, saved));
      const size = parts.reduce((sum, part) => sum + part.byteLength, 0);
      const output = new Uint8Array(size);
      let offset = 0;
      for (const part of parts) { output.set(part, offset); offset += part.byteLength; }
      return output;
    }
    if (keys.length === 1 && keys[0] === "be32") {
      const number = Number(value.be32);
      if (!Number.isInteger(number) || number < 0 || number > 0xffffffff) throw new Error("matrix be32 input 无效");
      const output = new Uint8Array(4);
      new DataView(output.buffer).setUint32(0, number >>> 0, false);
      return output;
    }
    if (keys.length === 1 && keys[0] === "$ofslBytesHex") {
      const hex = String(value.$ofslBytesHex);
      if (hex.length % 2 !== 0 || !/^[0-9a-f]*$/u.test(hex)) throw new Error("matrix typed bytes 无效");
      return Uint8Array.from({ length: hex.length / 2 }, (_, index) => Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16));
    }
    if (keys.length === 1 && (keys[0] === "$ofslU64" || keys[0] === "$ofslI64")) return BigInt(value[keys[0]]);
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, decodeMatrixValue(item, saved)]));
  }
  function serializeBrowserValue(value) {
    if (value === undefined) return null;
    if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
    if (typeof value === "bigint") return value < 0n ? { $ofslI64: value.toString() } : { $ofslU64: value.toString() };
    if (value instanceof Uint8Array) {
      return { $ofslBytesHex: Array.from(value, (byte) => byte.toString(16).padStart(2, "0")).join("") };
    }
    if (Array.isArray(value)) return value.map((item) => serializeBrowserValue(item));
    if (typeof value === "object") {
      const prototype = Object.getPrototypeOf(value);
      if (prototype !== Object.prototype && prototype !== null) return {};
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, serializeBrowserValue(item)]));
    }
    return value;
  }
  const runtime = await import("@openfsn/ofsl-runtime");
  const moduleUrl = new URL(`/__sdk/${moduleName}/${wasmFile}`, location.origin);
  const wasm = await runtime.loadOfslWasm(moduleName, { moduleUrl });
  const results = [];
  let failure;
  try {
    for (const vector of vectors) {
      const saved = new Map();
      const sequence = Array.isArray(vector.steps);
      const steps = sequence ? vector.steps : [{ id: vector.id, method: vector.method, input: vector.input }];
      for (const step of steps) {
        const binding = methodBindings[step.method];
        if (!binding) throw new Error(`${moduleName} 向量包含未知 method：${step.method}`);
        const rawInput = await materializeInput({
          moduleName, vector, step, method: step.method, methodInfo: binding.methodInfo, rawInput: step.input,
        });
        const argsObject = rawInput?.args ?? {};
        const args = binding.params.map((name) => decodeMatrixValue(argsObject[name], saved));
        const owner = sdk[binding.owner];
        if (!owner) throw new Error(`${moduleName} typed SDK 缺少公开 owner ${binding.owner}`);
        if ((binding.factory || binding.selfParameterIndex === null) && typeof owner[binding.method] !== "function") {
          throw new Error(`${moduleName} typed SDK 缺少公开 ${binding.owner}.${binding.method}`);
        }
        let actual;
        let thrown;
        try {
          if (binding.factory || binding.selfParameterIndex === null) {
            actual = await owner[binding.method](...args);
          } else {
            const receiver = args[binding.selfParameterIndex];
            if (!receiver || typeof receiver[binding.method] !== "function") {
              throw new Error(`${moduleName} ${binding.owner}.${binding.method} 缺少公开资源 receiver`);
            }
            actual = await receiver[binding.method](...args.filter((_, index) => index !== binding.selfParameterIndex));
          }
        } catch (error) {
          thrown = error;
        }
        const actualWire = thrown
          ? { kind: "error", error: {
            code: typeof thrown?.code === "number" ? thrown.code : null,
            name: typeof thrown?.name === "string" ? thrown.name : "Error",
          } }
          : { kind: "value", value: serializeBrowserValue(actual) };
        results.push({ id: sequence ? `${vector.id}/${step.id}` : vector.id, method: step.method, actual: actualWire });
        if (step.saveAs !== undefined) {
          if (thrown) throw new Error(`${vector.id}/${step.id} 错误结果不得保存为资源`);
          if (saved.has(step.saveAs)) throw new Error(`${vector.id}/${step.id} 重复 saveAs：${step.saveAs}`);
          saved.set(step.saveAs, actual);
        }
      }
    }
  } catch (error) {
    failure = error;
  }
  try {
    await wasm.teardown();
  } catch (teardownError) {
    if (!failure) throw teardownError;
  }
  if (failure) throw failure;
  return results;
}

function summarizePublicCalls(results) {
  const byMethod = {}, errorResults = [], valueExamples = [];
  for (const r of results) {
    const counts = byMethod[r.method] ??= { values: 0, errors: 0 };
    if (r.actual.kind === "error") {
      counts.errors += 1;
      errorResults.push({ id: r.id, method: r.method, ...r.actual.error });
    } else {
      counts.values += 1;
      if (valueExamples.length < 6) valueExamples.push({ id: r.id, method: r.method, value: summarizePublicValue(r.actual.value) });
    }
  }
  return { byMethod, errorResults, valueExamples };
}

function summarizePublicValue(value) {
  const serialized = JSON.stringify(value);
  if (serialized.length <= 180) return value;
  return { preview: `${serialized.slice(0, 177)}...`, serializedLength: serialized.length };
}
