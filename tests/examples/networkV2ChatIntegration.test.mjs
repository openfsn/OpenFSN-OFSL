import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const chatRoot = resolve(root, 'examples/network-v2/chat');
const vectorPath = resolve(root, 'tests/modules/network/vectors/network-v2-vectors.json');
const runnerPath = resolve(root, 'scripts/examples/network-v2/run-chat-consumers.mjs');
const TEST_RELEASE_VERSION = '2.8.0';
const serverPath = resolve(chatRoot, 'server/cpp/main.cpp');
const browserPath = resolve(root, 'tests/browser/checkNetworkV2Chat.mjs');

const chatUnits = new Set(['network_http', 'network_websocket', 'network_server']);
const providerRoles = new Set([
  'native-client',
  'native-server-http',
  'native-server-websocket',
  'browser-http',
  'browser-websocket',
  'browser-server',
]);
const providerIdentities = new Set(['ofsl-native', 'standard-web-browser']);
const requiredOperations = new Set([
  'health',
  'message',
  'join',
  'message-broadcast',
  'message-before-join',
  'duplicate-message',
  'duplicate-join',
  'connect',
  'close',
  'server-listen',
]);
const requiredNegativeKinds = new Set([
  'sequence-error',
  'invalid-input',
  'limit-error',
  'permission-denied',
  'provider-boundary',
]);

const requiredChatFiles = Object.freeze([
  'README.md',
  'web/README.md',
  'web/index.html',
  'web/main.ts',
  'web/example.json',
  'client/cpp/README.md',
  'client/cpp/main.cpp',
  'client/cpp/CMakeLists.txt',
  'client/cpp/example.json',
  'server/cpp/README.md',
  'server/cpp/main.cpp',
  'server/cpp/CMakeLists.txt',
  'server/cpp/example.json',
]);

function readUtf8(path) {
  return readFileSync(path, 'utf8');
}

function readJson(path) {
  return JSON.parse(readUtf8(path));
}

function wireValues(value, output = []) {
  if (typeof value === 'string' && (value.includes('JOIN ') || value.includes('MSG ') || value.startsWith('ACK ') || value.startsWith('CHAT ') || value.startsWith('ERROR '))) {
    output.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) wireValues(item, output);
  } else if (value && typeof value === 'object') {
    for (const item of Object.values(value)) wireValues(item, output);
  }
  return output;
}

test('聊天示例固定目录必须包含 Web、Native client、Native Server 的入口', () => {
  for (const relativePath of requiredChatFiles) {
    const absolutePath = resolve(chatRoot, relativePath);
    assert.equal(existsSync(absolutePath), true, `聊天示例缺少入口：${absolutePath}`);
  }
});

test('聊天示例描述器声明 package-first/source-free 交付面', () => {
  const serverDescriptor = readJson(resolve(chatRoot, 'server/cpp/example.json'));
  const descriptors = [
    readJson(resolve(chatRoot, 'web/example.json')),
    readJson(resolve(chatRoot, 'client/cpp/example.json')),
    serverDescriptor,
  ];
  const declaredCaseIds = descriptors.flatMap((descriptor) => descriptor.caseIds ?? []);
  for (const descriptor of descriptors) {
    assert.equal(descriptor.schemaVersion, 'ofsl-network-example@1');
    assert.equal(typeof descriptor.package, 'string');
    assert.equal(typeof descriptor.unit, 'string');
    assert.equal(typeof descriptor.version, 'string');
    assert.ok(Array.isArray(descriptor.caseIds) && descriptor.caseIds.length > 0, `${descriptor.unit} 必须声明 caseIds`);
    assert.ok(Array.isArray(descriptor.requiredArtifacts) && descriptor.requiredArtifacts.length > 0, `${descriptor.unit} 必须声明正式制品`);
    assert.ok(descriptor.requiredArtifacts.some((item) => /tgz|CMake package|\.wasm/u.test(item)), `${descriptor.unit} 必须声明 tgz/WASM/CMake prerequisite`);
  }
  const chatCaseIds = readJson(vectorPath).cases
    .filter((item) => item.scenario === 'network_chat')
    .map((item) => item.id);
  for (const id of chatCaseIds) assert.ok(declaredCaseIds.includes(id), `聊天 descriptor 未覆盖 ${id}`);
  assert.match(serverDescriptor.projection, /join-ready-file/u, 'Server descriptor 必须声明 join-ready receipt 路径 argv');
  assert.match(serverDescriptor.projection, /join-ready-client-id/u, 'Server descriptor 必须声明 join-ready client argv');
});

test('Native client/server 只能 source-free 消费公开 CMake package', () => {
  for (const relativePath of ['client/cpp/CMakeLists.txt', 'server/cpp/CMakeLists.txt']) {
    const source = readUtf8(resolve(chatRoot, relativePath));
    assert.match(source, /find_package\(OpenFSNOFSLNetwork CONFIG REQUIRED\)/u, `${relativePath} 必须使用公开 CMake package`);
    assert.match(source, /add_executable\(/u, `${relativePath} 必须构建消费者 EXE`);
    assert.doesNotMatch(source, /add_subdirectory|FetchContent|SDK_ROOT|[A-Za-z]:[\\/]|cpp[\\/]core|cpp[\\/]pal|dist[\\/].*\.cpp|nlohmann|rapidjson/iu, `${relativePath} 不得编译源码或引入 JSON parser`);
  }
  for (const relativePath of ['client/cpp/main.cpp', 'server/cpp/main.cpp']) {
    const source = readUtf8(resolve(chatRoot, relativePath));
    assert.match(source, /#include\s*<OpenFSN\/OFSL\//u, `${relativePath} 必须从公开头文件消费`);
    assert.doesNotMatch(source, /cpp[\\/]core|cpp[\\/]c_api|cpp[\\/]pal|dist[\\/](?:cpp|cpp_sdk)|nlohmann|rapidjson/iu, `${relativePath} 命中实现源码或 JSON parser`);
  }
});

test('聊天 Web client 和 browser harness 只连接 Native Server，不声明浏览器本地监听', () => {
  const web = readUtf8(resolve(chatRoot, 'web/main.ts'));
  const browser = readUtf8(browserPath);
  for (const source of [web, browser]) {
    assert.match(source, /\/chat\/(?:health|message|ws)/u, 'Web/chat 入口必须包含 /chat/* 路由');
    assert.match(source, /ofsl-chat@1|NET-CHAT-/u, 'Web/chat 入口必须引用聊天协议或向量 ID');
  }
  for (const [label, source] of [['Web client', web], ['browser harness', browser]]) {
    assert.doesNotMatch(source, /Server\.listen|NetworkServerPlacement\.LOCAL|local\s+listen/iu, `${label} 不得调用 Server.listen 或 local listen`);
  }
  assert.match(web, /from\s+['"]@openfsn\//u, 'Web client 必须从正式 @openfsn 包导入');
  assert.match(web, /loadOfslWasm|\.wasm/u, 'Web client 必须加载真实 WASM');
  assert.doesNotMatch(web, /http\.createServer|https?\.createServer/iu, 'Web client 不得用 Node server 冒充聊天 Server');
  assert.match(browser, /asset server|测试资产|static asset/iu, 'browser harness 必须声明 asset server 只托管测试资产');
});

test('chat runner 必须读取唯一向量并握手两个动态 listener', () => {
  const source = readUtf8(runnerPath);
  assert.match(source, /network-v2-vectors\.json/u, 'chat runner 必须读取唯一 Network vector SSOT');
  assert.match(source, /NET-CHAT-/u, 'chat runner 必须驱动 NET-CHAT-* case');
  assert.match(source, /--ci-json|ciJson/u, 'chat runner 必须提供 machine-readable 证据模式');
  assert.match(source, /--diagnostic|diagnostic/u, 'chat runner 必须提供独立 diagnostic 入口');
  assert.match(source, /ready/u, 'chat runner 必须读取 Native Server ready receipt');
  assert.match(source, /httpEndpoint|http.*endpoint/iu, 'chat runner 必须取得 HTTP listener endpoint');
  assert.match(source, /wsEndpoint|websocket.*endpoint/iu, 'chat runner 必须取得 WebSocket listener endpoint');
  assert.match(source, /argv|stdin|standard input/iu, 'chat runner 必须以 argv/stdin 投影向量给 C++ consumer');
});

test('Native chat consumer 必须固定 Professional toolchain 并读回 CMake cache 身份', () => {
  const source = readUtf8(runnerPath);
  assert.match(source, /requiredEdition:\s*['"]Professional['"]/u, 'chat runner 必须通过共享 resolver 选择 Professional');
  assert.doesNotMatch(source, /BuildTools[\s\S]{0,180}vcvars64\.bat/u, 'chat runner 不得自己回退到 BuildTools');
  assert.match(source, /resolveNativeCmakeToolchain/u, 'chat runner 必须解析实际 cl/link toolchain');
  assert.match(source, /assertNativeCmakeCacheConfiguration/u, 'chat runner 必须在 configure 后读回 cache 身份');
  assert.match(source, /CMAKE_C_COMPILER=\$\{nativeToolchain\.compiler\}/u, 'chat runner 必须显式传入 Professional C compiler');
  assert.match(source, /CMAKE_LINKER=\$\{nativeToolchain\.linker\}/u, 'chat runner 必须显式传入 Professional linker');
  assert.match(source, /CMAKE_MSVC_RUNTIME_LIBRARY=MultiThreaded/u, 'chat runner 必须显式固定 /MT runtime');
  assert.match(source, /resolveVisualStudioVcvars/u, 'chat runner 必须复用共享 VS resolver');
  assert.match(source, /14\.36\.32532/u, 'chat runner 必须锁定 Network 包使用的 exact MSVC toolset');
  assert.match(source, /requiredToolset/u, 'chat runner 必须由 resolver 预筛 exact toolset');
  assert.match(source, /requiredEdition/u, 'chat runner 必须由 resolver 预筛 Professional 安装');
});

test('Native chat consumer 必须校验真实 compile/link trace，不得伪造空命中清单', async () => {
  const { assertChatConsumerTrace } = await import(pathToFileURL(runnerPath));
  const rootPrefix = 'C:/workspace/openfsn-ofsl';
  const allowedRoot = `${rootPrefix}/temp/network-plan0010-20260905/agent-a-chat-toolchain/run`;
  const validTrace = [
    `cl.exe /c ${allowedRoot}/client-source/main.cpp`,
    `link.exe ${allowedRoot}/packages/network_http/cpp/lib/windows-x64/ofsl_network_http_static.lib`,
    `link.exe ${allowedRoot}/packages/network_websocket/cpp/lib/windows-x64/ofsl_network_websocket_static.lib`,
  ].join('\n');
  assert.deepEqual(assertChatConsumerTrace(validTrace, {
    projectRoot: rootPrefix,
    allowedRoots: [allowedRoot],
    expectedLibraries: ['ofsl_network_http_static', 'ofsl_network_websocket_static'],
  }).implementationSourceHits, []);
  assert.throws(() => assertChatConsumerTrace(
    `cl.exe /c ${rootPrefix}/cpp/core/network.cpp\nlink.exe ${allowedRoot}/network_http_static.lib`,
    { projectRoot: rootPrefix, allowedRoots: [allowedRoot], expectedLibraries: ['network_http_static'] },
  ), /实现源码|source|源码/i);
  assert.throws(() => assertChatConsumerTrace(
    `cl.exe /c ${rootPrefix}/sibling-workspace/main.cpp\nlink.exe ${allowedRoot}/network_http_static.lib`,
    { projectRoot: rootPrefix, allowedRoots: [allowedRoot], expectedLibraries: ['network_http_static'] },
  ), /workspace|未授权|路径/i);
  assert.throws(() => assertChatConsumerTrace(
    `cl.exe /c ${allowedRoot}/client-source/main.cpp`,
    { projectRoot: rootPrefix, allowedRoots: [allowedRoot], expectedLibraries: ['ofsl_network_http_static'] },
  ), /链接目标|libraries|trace/i);
  assert.throws(() => assertChatConsumerTrace(
    `link metadata: expected ofsl_network_http_static but no linker command was emitted`,
    { projectRoot: rootPrefix, allowedRoots: [allowedRoot], expectedLibraries: ['ofsl_network_http_static'] },
  ), /链接命令|link|trace/i);
  for (const nonCommandTrace of [
    `# link.exe would consume ${allowedRoot}/ofsl_network_http_static.lib`,
    `description = Linking CXX executable with link.exe ${allowedRoot}/ofsl_network_http_static.lib`,
  ]) {
    assert.throws(() => assertChatConsumerTrace(nonCommandTrace, {
      projectRoot: rootPrefix,
      allowedRoots: [allowedRoot],
      expectedLibraries: ['ofsl_network_http_static'],
    }), /链接命令|link|trace/i);
  }
});

test('Native chat source-free 与 workspace trace 必须覆盖 Linux/macOS POSIX 绝对路径', async () => {
  const { assertChatConsumerTrace } = await import(pathToFileURL(runnerPath));
  const expectedLibraries = ['ofsl_network_http_static', 'ofsl_network_websocket_static'];
  for (const { projectRoot, allowedRoot, linker, libraries } of [
    {
      projectRoot: '/opt/openfsn/OpenFSN-OFSL',
      allowedRoot: '/tmp/ofsl-network-chat-consumer',
      linker: '/usr/bin/c++',
      libraries: ['libofsl_network_http_static.a', 'libofsl_network_websocket_static.so'],
    },
    {
      projectRoot: '/Users/openfsn/OpenFSN-OFSL',
      allowedRoot: '/private/tmp/ofsl-network-chat-consumer',
      linker: '/usr/bin/clang++',
      libraries: ['libofsl_network_http_static.dylib', 'libofsl_network_websocket_static.a'],
    },
  ]) {
    const linkTrace = [`${linker} ${allowedRoot}/main.cpp.o ${libraries
      .map((library) => `${allowedRoot}/${library}`).join(' ')} -o ${allowedRoot}/chat-client`];
    const validTrace = [
      `c++ -c "${allowedRoot}/client source/main.cpp"`,
      ...linkTrace,
    ].join('\n');
    assert.deepEqual(assertChatConsumerTrace(validTrace, {
      projectRoot,
      allowedRoots: [allowedRoot],
      expectedLibraries,
    }).implementationSourceHits, []);
    assert.throws(() => assertChatConsumerTrace([
      `c++ -c ${projectRoot}/cpp/core/network.cpp`,
      ...linkTrace,
    ].join('\n'), {
      projectRoot,
      allowedRoots: [allowedRoot],
      expectedLibraries,
    }), /实现源码|source|源码/iu);
    assert.throws(() => assertChatConsumerTrace([
      `c++ -c ${projectRoot}/sibling-workspace/main.cpp`,
      ...linkTrace,
    ].join('\n'), {
      projectRoot,
      allowedRoots: [allowedRoot],
      expectedLibraries,
    }), /workspace|未授权|路径/iu);
    assert.doesNotThrow(() => assertChatConsumerTrace([
      `c++ -c ${projectRoot}-copy/cpp/core/network.cpp`,
      ...linkTrace,
    ].join('\n'), {
      projectRoot,
      allowedRoots: [allowedRoot],
      expectedLibraries,
    }), '相同字符串前缀但不在 projectRoot 内的路径不得误报');
    assert.throws(() => assertChatConsumerTrace(
      `${linker} -c ${allowedRoot}/main.cpp ${libraries.map((library) => `${allowedRoot}/${library}`).join(' ')}`,
      { projectRoot, allowedRoots: [allowedRoot], expectedLibraries },
    ), /链接命令|link|trace/iu, '带 -c 的 compiler driver 行不得冒充链接命令');
  }
  const foundationRunner = readUtf8(resolve(root, 'scripts/examples/network-v2/run-foundation-consumers.mjs'));
  assert.doesNotMatch(
    foundationRunner,
    /process\.platform\s*===\s*['"]darwin['"][^\n]*toLowerCase/u,
    'macOS 路径不得被硬编码为大小写不敏感',
  );
  assert.doesNotThrow(() => assertChatConsumerTrace([
    '/usr/bin/clang++ /private/tmp/main.cpp.o /private/tmp/libofsl_network_http_static.dylib '
      + '/private/tmp/libofsl_network_websocket_static.dylib -o /private/tmp/chat-client',
    '/Volumes/casesensitive/OpenFSN-OFSL/cpp/core/network.cpp',
  ].join('\n'), {
    projectRoot: '/Volumes/CaseSensitive/OpenFSN-OFSL',
    allowedRoots: ['/private/tmp'],
    expectedLibraries,
  }), '不存在的 POSIX 合成路径必须保留大小写语义');
});

test('Native chat source-free 必须解析本机 Junction 实体与 Windows 扩展路径前缀', async () => {
  const { assertChatConsumerTrace } = await import(pathToFileURL(runnerPath));
  const expectedLibraries = ['ofsl_network_http_static', 'ofsl_network_websocket_static'];
  const sandbox = mkdtempSync(resolve(root, 'temp', 'chat-trace-realpath-'));
  const actualRoot = resolve(sandbox, 'actual-root');
  const aliasRoot = resolve(sandbox, 'alias-root');
  const allowedRoot = resolve(sandbox, 'consumer');
  try {
    mkdirSync(resolve(actualRoot, 'cpp/core'), { recursive: true });
    mkdirSync(allowedRoot, { recursive: true });
    writeFileSync(resolve(actualRoot, 'cpp/core/network.cpp'), 'fixture\n', 'utf8');
    symlinkSync(actualRoot, aliasRoot, process.platform === 'win32' ? 'junction' : 'dir');
    assert.throws(() => assertChatConsumerTrace([
      `cl.exe /c ${resolve(aliasRoot, 'cpp/core/network.cpp')}`,
      `link.exe ${allowedRoot}/ofsl_network_http_static.lib ${allowedRoot}/ofsl_network_websocket_static.lib`,
    ].join('\n'), {
      projectRoot: actualRoot,
      allowedRoots: [allowedRoot],
      expectedLibraries,
    }), /实现源码|source|源码/iu, 'Junction/symlink 别名必须按 canonical identity 命中实现源码');
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }

  for (const { projectRoot, forbiddenPath, allowedRoot: syntheticAllowedRoot } of [
    {
      projectRoot: 'C:\\workspace\\OpenFSN-OFSL',
      forbiddenPath: '\\\\?\\C:\\workspace\\OpenFSN-OFSL\\cpp\\core\\network.cpp',
      allowedRoot: 'C:\\consumer',
    },
    {
      projectRoot: '\\\\server\\share\\OpenFSN-OFSL',
      forbiddenPath: '\\\\?\\UNC\\server\\share\\OpenFSN-OFSL\\cpp\\core\\network.cpp',
      allowedRoot: '\\\\server\\share\\consumer',
    },
    {
      projectRoot: '\\\\server\\share\\OpenFSN-OFSL',
      forbiddenPath: '\\\\server\\share\\OpenFSN-OFSL\\cpp\\core\\network.cpp',
      allowedRoot: '\\\\server\\share\\consumer',
    },
  ]) {
    assert.throws(() => assertChatConsumerTrace([
      `cl.exe /c ${forbiddenPath}`,
      `link.exe ${syntheticAllowedRoot}\\ofsl_network_http_static.lib ${syntheticAllowedRoot}\\ofsl_network_websocket_static.lib`,
    ].join('\n'), {
      projectRoot,
      allowedRoots: [syntheticAllowedRoot],
      expectedLibraries,
    }), /实现源码|source|源码/iu);
  }
});

test('Native chat compile_commands 必须检查 command/arguments 中的相对实现源码路径', async () => {
  const { compileCommandsInventory } = await import(pathToFileURL(runnerPath));
  const expectedLibraries = ['ofsl_network_http_static', 'ofsl_network_websocket_static'];
  for (const commandEntry of [
    { command: 'cl.exe /c ../../cpp/core/network_http.cpp' },
    { arguments: ['cl.exe', '/c', '../../cpp/core/network_http.cpp'] },
  ]) {
    const tempRoot = mkdtempSync(resolve(root, 'temp', 'chat-trace-compile-command-'));
    try {
      const expectedSource = resolve(tempRoot, 'main.cpp');
      writeFileSync(resolve(tempRoot, 'compile_commands.json'), JSON.stringify([{
        directory: tempRoot,
        file: 'main.cpp',
        ...commandEntry,
      }]), 'utf8');
      assert.throws(() => compileCommandsInventory(tempRoot, expectedSource, {
        projectRoot: root,
        allowedRoots: [tempRoot],
        expectedLibraries,
        trace: [
          `link.exe ${tempRoot}/ofsl_network_http_static.lib`,
          `link.exe ${tempRoot}/ofsl_network_websocket_static.lib`,
        ].join('\n'),
      }), /实现源码|source|源码/i);
    } finally {
      rmSync(tempRoot, { recursive: true, force: true });
    }
  }
});

test('runner/server 必须使用 ready-file 控制面且 stdout 仅保留最终 JSON', () => {
  const runner = readUtf8(runnerPath);
  const server = readUtf8(serverPath);
  assert.match(runner, /--ready-file|readyFile/u, 'runner 必须传递 --ready-file/readyFile');
  assert.match(runner, /readFile|readReady|wait.*ready|ready.*wait/iu, 'runner 必须有界等待并读取 ready-file');
  assert.match(runner, /validate.*ready|ready.*schema|schema.*ready/iu, 'runner 必须校验 ready receipt');
  assert.match(runner, /--ci-json|ciJson/u, 'runner 必须提供最终 JSON 证据模式');
  assert.match(runner, /stdout[\s\S]{0,240}(?:final|single|one|一个|最终)/iu, 'runner 必须声明 stdout 只输出最终 JSON');
  assert.match(server, /--ready-file|readyFile/u, 'Server 必须接收 --ready-file/readyFile');
  assert.match(server, /vectorId[\s\S]{0,300}vectorDigest/iu, 'Server argv 必须绑定 vectorId/vectorDigest');
  assert.match(server, /atomic|rename|writeFile|ready.*file/iu, 'Server 必须原子写 ready-file');
  assert.doesNotMatch(server, /(?:console\.log|stdout\.write)\([^)]*(?:ready|httpEndpoint|wsEndpoint)/iu, 'Server 不得把 ready receipt 直接写入 stdout');
});

test('共享向量必须包含 Phase10B 聊天正负例且分层错误与 wire 只能是有界文本', () => {
  const vectors = readJson(vectorPath);
  assert.equal(vectors.schemaVersion, 'ofsl-network-vectors@1');
  assert.ok(Array.isArray(vectors.cases), 'Network vectors 必须提供 cases[]');
  const chatCases = vectors.cases.filter((item) => item.scenario === 'network_chat');
  assert.ok(chatCases.length >= 18, 'Phase10B 聊天集合至少包含 18 个场景向量');
  assert.equal(new Set(chatCases.map((item) => item.id)).size, chatCases.length, '聊天 case id 必须唯一');
  const operations = new Set(chatCases.map((item) => item.operation));
  const negativeKinds = new Set(chatCases.filter((item) => item.expected?.outcome === 'error').map((item) => item.kind));
  for (const operation of requiredOperations) assert.ok(operations.has(operation), `聊天向量缺少 operation：${operation}`);
  for (const kind of requiredNegativeKinds) assert.ok(negativeKinds.has(kind), `聊天向量缺少 negative kind：${kind}`);
  for (const item of chatCases) {
    assert.match(item.id, /^NET-CHAT-[A-Z0-9-]+-\d+$/u, `${item.id} 必须使用 NET-CHAT 前缀和编号`);
    assert.equal(item.scenario, 'network_chat', `${item.id} 必须属于 network_chat scenario`);
    assert.ok(chatUnits.has(item.unit), `${item.id} 必须使用真实 owner unit`);
    assert.ok(Array.isArray(item.participatingUnits) && item.participatingUnits.includes(item.unit), `${item.id} 必须声明 participatingUnits`);
    assert.match(item.apiRowId, /^NET-CHAT-/u, `${item.id} 必须绑定聊天 API row`);
    assert.match(item.fixture, /^chat\./u, `${item.id} 必须绑定 chat fixture`);
    assert.ok(item.input && typeof item.input === 'object', `${item.id} 缺少 input`);
    assert.ok(item.expected && typeof item.expected === 'object', `${item.id} 缺少 expected`);
    assert.ok(Array.isArray(item.requiredPlatforms) && item.requiredPlatforms.length > 0, `${item.id} 缺少 requiredPlatforms`);
    assert.ok(Array.isArray(item.requiredProviderRoles) && item.requiredProviderRoles.length > 0, `${item.id} 缺少 requiredProviderRoles`);
    assert.ok(item.requiredProviderRoles.every((role) => providerRoles.has(role)), `${item.id} requiredProviderRoles 不是已注册角色`);
    assert.ok(Array.isArray(item.expectedProviderIdentities) && item.expectedProviderIdentities.length > 0, `${item.id} 缺少 expectedProviderIdentities`);
    assert.ok(item.expectedProviderIdentities.every((identity) => providerIdentities.has(identity)), `${item.id} expectedProviderIdentities 不是公开 provider identity`);
    const expectedIdentities = new Set();
    if (item.requiredPlatforms.includes('native-cpp')) expectedIdentities.add('ofsl-native');
    if (item.requiredPlatforms.includes('web-ts-wasm')) expectedIdentities.add('standard-web-browser');
    assert.deepEqual(new Set(item.expectedProviderIdentities), expectedIdentities, `${item.id} provider identity 与 requiredPlatforms 不一致`);
    assert.equal(Number.isInteger(item.timeoutMs) && item.timeoutMs > 0, true, `${item.id} timeoutMs 必须为正整数`);
    const errorLayers = ['applicationError', 'clientError'].filter((field) => Object.hasOwn(item.expected, field));
    if (item.expected.outcome === 'error') {
      assert.equal(Object.hasOwn(item.expected, 'error'), false, `${item.id} 不得把聊天错误伪装成 foundation OFSN error`);
      assert.equal(errorLayers.length, 1, `${item.id} 必须有且仅有一个应用/客户端错误层`);
      if (Object.hasOwn(item.expected, 'applicationError')) {
        assert.match(item.expected.applicationError.code, /^CHAT_[A-Z0-9_]+$/u, `${item.id} 应用错误码格式无效`);
        assert.equal(item.expected.applicationError.wire, `ERROR ${item.expected.applicationError.code}`, `${item.id} 应用 wire 必须使用 CHAT_*`);
      } else {
        assert.equal(Number.isInteger(item.expected.clientError.code), true, `${item.id} clientError code 必须为整数`);
        assert.match(item.expected.clientError.name, /^OFSN_ERR_[A-Z0-9_]+$/u, `${item.id} clientError name 必须为 OFSN 错误`);
      }
    } else {
      assert.equal(errorLayers.length, 0, `${item.id} success 不得携带错误层`);
      assert.ok(item.expected.applicationResponse && typeof item.expected.applicationResponse === 'object', `${item.id} success 必须声明 applicationResponse`);
    }
    if (item.input.limits) {
      assert.deepEqual(Object.keys(item.input.limits), ['chatMaxMessageBytes'], `${item.id} 只能使用 chatMaxMessageBytes 应用层限制`);
      assert.equal(Number.isInteger(item.input.limits.chatMaxMessageBytes) && item.input.limits.chatMaxMessageBytes > 0, true, `${item.id} chatMaxMessageBytes 必须为正整数`);
      assert.equal(item.expected.applicationError?.code, 'CHAT_MESSAGE_TOO_LARGE', `${item.id} oversize 必须使用应用层错误`);
    }
    if (item.input.rawBytesHex !== undefined) {
      assert.match(item.input.rawBytesHex, /^(?:[0-9a-f]{2})+$/iu, `${item.id} rawBytesHex 必须是偶数长度十六进制`);
      assert.equal(item.requiredPlatforms.includes('web-ts-wasm'), false, `${item.id} invalid UTF-8 不得宣称 browser platform`);
      assert.equal(item.input.preflight, 'native-public-client', `${item.id} invalid UTF-8 必须是 Native/public-client preflight`);
      assert.equal(Object.hasOwn(item.expected, 'clientError'), true, `${item.id} invalid UTF-8 只能是 clientError`);
    }
    const wires = wireValues({ input: item.input, expected: item.expected });
    for (const wire of wires) {
      assert.doesNotMatch(wire, /^\s*[[{]/u, `${item.id} 的聊天 wire 不得使用 JSON body/frame`);
      assert.doesNotMatch(wire, /OFSN_ERR_/u, `${item.id} 的应用 wire 不得伪装 OFSN 错误`);
    }
    if (item.id === 'NET-CHAT-CRLF-TEXT-001') {
      assert.ok(wires.some((wire) => /\r|\n/u.test(wire)), `${item.id} 必须保留 CR/LF 负例输入`);
    } else {
      for (const wire of wires) assert.doesNotMatch(wire, /\r|\n/u, `${item.id} 的有效 wire 不得含 CR/LF`);
    }
  }
  assert.ok(chatCases.some((item) => item.kind === 'permission-denied'), '必须覆盖 permission boundary');
  assert.ok(chatCases.some((item) => item.kind === 'provider-boundary'), '必须覆盖 browser local listen boundary');
  assert.ok(chatCases.some((item) => item.kind === 'limit-error'), '必须覆盖 oversize boundary');
  assert.ok(chatCases.some((item) => item.kind === 'lifecycle'), '必须覆盖 close boundary');
});

test('Spec 0008 必须同步聊天目录、grammar、双 listener、package-first 和独立 GREEN 门', () => {
  const source = readUtf8(resolve(root, 'docs/network/spec/0008-network-v2-example-test-vector-contract.md'));
  for (const phrase of [
    'examples/network-v2/chat/',
    'ofsl-chat@1',
    'UTF-8',
    'HTTP listener',
    'WebSocket listener',
    'argv/stdin',
    'asset server',
    'source-free',
    'NETWORK_CHAT_INTEGRATION_GREEN',
    'NETWORK_CHAT_DIAGNOSTICS_GREEN',
    'NETWORK_CHAT_PACKAGE_GREEN',
  ]) {
    assert.match(source, new RegExp(phrase.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'u'), `Spec 0008 缺少聊天契约：${phrase}`);
  }
  assert.match(source, /network-v2-vectors\.json[\s\S]{0,500}NET-CHAT-/u, 'Spec 必须把 NET-CHAT-* 绑定唯一 vector SSOT');
  assert.doesNotMatch(source, /NETWORK_STATIC_SITE_GREEN[\s\S]{0,120}NETWORK_CHAT_INTEGRATION_GREEN/u, '聊天 GREEN 不得替代静态站点 GREEN');
});

test('runner 必须逐 platform 独立 room，禁止跳过 Web case 或共享 limit/messageId 状态', () => {
  const source = readUtf8(runnerPath);
  assert.doesNotMatch(source, /browserConflictCases/u, 'runner 不得以冲突集合跳过 Web case');
  assert.match(source, /for \(const platform of vector\.requiredPlatforms[\s\S]{0,500}runPlatformCase/u, 'runner 必须按平台为每个 case 建立独立 Native Server');
  assert.match(source, /--chat-max-message-bytes|chatMaxMessageBytes[\s\S]{0,200}argv/iu, '聊天 limit 必须绑定 Server 启动 argv');
  assert.match(source, /HEX_FRAME/u, 'Native text frame 必须通过 HEX_FRAME 保留 CR/LF/UTF-8 字节');
  assert.match(source, /RAW(?:_HEX|_BYTES_HEX)?/u, 'Native raw bytes 必须使用 RAW projection');
});

test('runner 必须严格比较 Native outcome、JOIN/session、错误分层与 Server final receipt', () => {
  const source = readUtf8(runnerPath);
  assert.match(source, /result\.outcome\s*===\s*vector\.expected\.outcome/u, 'Native comparator 必须先 exact 比较 outcome');
  assert.match(source, /success[\s\S]{0,260}clientError/u, 'success 不得携带 clientError');
  assert.match(source, /sessionState[\s\S]{0,260}clientId/u, 'JOIN 必须比较 sessionState/clientId');
  assert.match(source, /serverFinalPass|final.*receipt|receipt.*final/iu, 'Server final stdout/exit/receipt 必须纳入判定');
  assert.match(source, /stderr[\s\S]{0,260}exit|exit[\s\S]{0,260}stderr/iu, 'Server stderr/exit 必须纳入判定');
});

test('Native comparator 拒绝伪成功，HEX projection 保留 CR/LF 字节', async () => {
  const { nativeCasePass, projectionFor } = await import(pathToFileURL(runnerPath));
  const vector = {
    id: 'NET-CHAT-WS-JOIN-TEST-001',
    version: TEST_RELEASE_VERSION,
    input: { transport: 'websocket', frames: ['JOIN alice'] },
    expected: { outcome: 'success', applicationResponse: { sessionState: 'joined', clientId: 'alice' } },
  };
  const result = {
    schemaVersion: 'ofsl-network-example@1', version: TEST_RELEASE_VERSION, vectorId: vector.id, caseId: vector.id,
    vectorDigest: 'digest', provider: { requested: 'native', resolved: 'native' }, status: 'pass', passed: 1, failed: 0,
    outcome: 'success', transcript: [], cases: [{ id: vector.id, status: 'pass' }], sessionState: 'joined', clientId: 'alice',
  };
  assert.equal(nativeCasePass(vector, result, 'digest'), true);
  assert.equal(nativeCasePass(vector, { ...result, outcome: 'error' }, 'digest'), false);
  assert.equal(nativeCasePass(vector, { ...result, clientError: { code: -1, name: 'OFSN_ERR_INTERNAL' } }, 'digest'), false);
  const errorVector = {
    id: 'NET-CHAT-WS-MSG-BEFORE-JOIN-001',
    version: TEST_RELEASE_VERSION,
    input: { transport: 'websocket', frames: ['MSG m-003 before-join'] },
    expected: { outcome: 'error', applicationError: { code: 'CHAT_NOT_JOINED', wire: 'ERROR CHAT_NOT_JOINED' } },
  };
  const errorResult = {
    ...result,
    vectorId: errorVector.id,
    caseId: errorVector.id,
    outcome: 'error',
    transcript: ['WS RECV ERROR CHAT_NOT_JOINED'],
    applicationError: { code: 'CHAT_NOT_JOINED', wire: 'ERROR CHAT_NOT_JOINED' },
    cases: [{ id: errorVector.id, status: 'pass' }],
  };
  assert.equal(nativeCasePass(errorVector, errorResult, 'digest'), true);
  assert.equal(nativeCasePass(errorVector, { ...errorResult, applicationError: undefined }, 'digest'), false);
  const projected = projectionFor({ id: vector.id, input: { transport: 'websocket', frames: ['MSG m line\r\nbreak'] } });
  assert.match(projected, /HEX_FRAME [0-9a-f]+/u);
  assert.doesNotMatch(projected, /line\r\nbreak/u);
});

test('Server final receipt 只接受零退出、空 stderr 和精确 receipt', async () => {
  const { serverFinalPass } = await import(pathToFileURL(runnerPath));
  const vector = { id: 'NET-CHAT-HEALTH-TEST-001', version: TEST_RELEASE_VERSION };
  const ready = {
    httpEndpoint: 'http://127.0.0.1:41001',
    wsEndpoint: 'ws://127.0.0.1:41002',
  };
  const result = {
    schemaVersion: 'ofsl-network-example@1', version: TEST_RELEASE_VERSION, vectorId: vector.id, vectorDigest: 'digest',
    provider: { requested: 'native', resolved: 'native' }, outcome: 'success', status: 'pass', passed: 1, failed: 0,
    httpEndpoint: ready.httpEndpoint, wsEndpoint: ready.wsEndpoint, cases: [{ id: vector.id, status: 'pass' }],
  };
  assert.equal(serverFinalPass(vector, 'digest', ready, { code: 0, signal: null, stderr: '' }, result), true);
  assert.equal(serverFinalPass(vector, 'digest', ready, { code: 0, signal: null, stderr: 'warning' }, result), false);
  assert.equal(serverFinalPass(vector, 'other', ready, { code: 0, signal: null, stderr: '' }, result), false);
});

test('runner 支持单 case 过滤，并拒绝未知 case 与 diagnostic 组合', async () => {
  const { parseArguments } = await import(pathToFileURL(runnerPath));
  const version = ['--release-version', TEST_RELEASE_VERSION];
  assert.equal(parseArguments(['--case', 'NET-CHAT-HEALTH-001', '--ci-json', ...version]).caseId, 'NET-CHAT-HEALTH-001');
  assert.equal(parseArguments(['--case-id=NET-CHAT-HEALTH-001', ...version]).caseId, 'NET-CHAT-HEALTH-001');
  assert.throws(() => parseArguments(['--case', 'NET-CHAT-HEALTH-001', '--diagnostic', 'dns', ...version]), /互斥/u);
  assert.throws(() => parseArguments(['--case', '', ...version]), /缺少值/u);
});

test('runner 源码保留唯一向量读取并把过滤 case 传入 projections', () => {
  const source = readUtf8(runnerPath);
  assert.match(source, /loadVectors\(options\.caseId,\s*options\.releaseVersion\)/u, 'runner 必须使用 case 过滤读取向量并绑定 release version');
  assert.match(source, /const selected = caseId === undefined \? cases : cases\.filter/u, 'runner 必须只保留选中 case');
  assert.match(source, /projections:\s*vectors\.cases\.length/u, 'projections 必须反映选中 case 数量');
  assert.match(source, /--case-id|--case=/u, 'runner 必须支持 --case/--case-id');
});

test('广播向量必须声明 sender/receiver 双客户端契约，runner 与 Chromium harness 必须消费它', () => {
  const manifest = JSON.parse(readUtf8(vectorPath));
  const vector = manifest.cases.find((item) => item.id === 'NET-CHAT-WS-MSG-ACK-CHAT-001');
  assert.ok(vector?.broadcast, '广播向量必须声明 broadcast 契约');
  assert.equal(vector.broadcast.senderClientId, 'alice');
  assert.equal(vector.broadcast.receiverClientId, 'bob');
  assert.deepEqual(vector.broadcast.senderFrames, ['ACK m-002']);
  assert.deepEqual(vector.broadcast.receiverFrames, ['CHAT alice m-002 hello']);
  assert.ok(Number.isInteger(vector.broadcast.receiverHoldMs) && vector.broadcast.receiverHoldMs > 0);
  const runner = readUtf8(runnerPath);
  const browser = readUtf8(browserPath);
  assert.match(runner, /broadcastCasePass|broadcastReceiver/iu, 'runner 必须分别判定 sender 与 receiver');
  assert.match(runner, /receiver[\s\S]{0,500}(spawn|HOLD)/iu, 'Native runner 必须启动真实 receiver 并保持连接');
  assert.match(browser, /broadcastReceiverVector|receiverPage/iu, 'Chromium harness 必须建立第二个真实页面客户端');
});

test('广播比较器必须同时要求 sender ACK 与独立 receiver CHAT', async () => {
  const { broadcastCasePass } = await import(pathToFileURL(runnerPath));
  const vector = {
    id: 'NET-CHAT-WS-MSG-ACK-CHAT-001',
    version: TEST_RELEASE_VERSION,
    input: { transport: 'websocket', frames: ['JOIN alice', 'MSG m-002 hello'] },
    expected: { outcome: 'success', applicationResponse: { frames: ['ACK m-002', 'CHAT alice m-002 hello'] } },
    broadcast: {
      senderClientId: 'alice', receiverClientId: 'bob', senderFrames: ['ACK m-002'],
      receiverFrames: ['CHAT alice m-002 hello'], receiverHoldMs: 1500,
    },
  };
  const base = {
    schemaVersion: 'ofsl-network-example@1', version: TEST_RELEASE_VERSION, vectorId: vector.id, caseId: vector.id,
    vectorDigest: 'digest', provider: { requested: 'native', resolved: 'native' }, status: 'pass', passed: 1, failed: 0,
    outcome: 'success', cases: [{ id: vector.id, status: 'pass' }],
  };
  const sender = { ...base, transcript: ['WS SEND JOIN alice', 'WS RECV ACK m-002', 'WS RECV CHAT alice m-002 hello'], sessionState: 'joined', clientId: 'alice' };
  const receiver = { ...base, transcript: ['WS SEND JOIN bob', 'WS RECV CHAT alice m-002 hello'], sessionState: 'joined', clientId: 'bob' };
  assert.equal(broadcastCasePass(vector, sender, receiver, 'digest'), true);
  assert.equal(broadcastCasePass(vector, sender, { ...receiver, transcript: ['WS SEND JOIN bob'] }, 'digest'), false);
});

test('聊天示例必须让 ACK 只到 sender、CHAT 才广播到全部 session，Native client 按目标帧循环读取', () => {
  const server = readUtf8(serverPath);
  const client = readUtf8(resolve(chatRoot, 'client/cpp/main.cpp'));
  assert.match(server, /broadcastMessage\(SharedState& state,\s*const std::shared_ptr<WebSocketSession>& sender/u, 'Server 广播函数必须保留 sender session 标识');
  assert.match(server, /writeText\(\*sender, ack\)/u, 'Server 必须只向 sender 直发 ACK');
  assert.match(server, /for \(const auto& session : sessions\)[\s\S]{0,260}writeText\(\*session, chat\)/u, 'Server 必须向 sessions 广播 CHAT');
  assert.doesNotMatch(client, /if \(startsWith\(first, "ACK "\)\)\s*\{\s*const auto second\s*=\s*textMessage\(connection\.read/u, 'Native client 不得把 ACK 后固定第二帧当成生命周期协议');
  assert.match(client, /for \([\s\S]{0,240}connection\.read|while \([\s\S]{0,240}connection\.read/u, 'Native client 必须循环读取目标帧');
  assert.match(client, /OFSN_ERR_NOT_INITIALIZED[\s\S]{0,240}(close|closed)/iu, 'Native client 必须把已完成 peer close 按幂等收尾处理');
});

test('Native client 收到协议 ERROR 时 receipt 必须是应用层 error，而不是默认 success', () => {
  const client = readUtf8(resolve(chatRoot, 'client/cpp/main.cpp'));
  const manifest = readJson(vectorPath);
  const applicationErrorCases = manifest.cases.filter((vector) => vector.expected?.applicationError);
  const requiredApplicationErrorIds = [
    'NET-CHAT-WS-MSG-BEFORE-JOIN-001',
    'NET-CHAT-INVALID-TOKEN-001',
    'NET-CHAT-EMPTY-TEXT-001',
    'NET-CHAT-CRLF-TEXT-001',
    'NET-CHAT-HTTP-OVERSIZE-001',
    'NET-CHAT-WS-OVERSIZE-001',
  ];

  assert.ok(applicationErrorCases.length > 0, '向量必须包含应用层错误负例');
  assert.ok(applicationErrorCases.every((vector) => vector.expected.outcome === 'error'), '应用层错误负例必须声明 error outcome');
  for (const id of requiredApplicationErrorIds) {
    const vector = manifest.cases.find((item) => item.id === id);
    assert.equal(vector?.expected?.outcome, 'error', `${id} 必须保持应用层 error outcome`);
    assert.ok(vector?.expected?.applicationError, `${id} 必须保持 applicationError 契约`);
  }
  assert.match(client, /applicationError(Code|Wire)/u, 'Native receipt 必须独立记录 applicationError');
  assert.match(client, /startsWith\(received, "ERROR "\)[\s\S]{0,260}(outcome\s*=\s*"error"|appendApplicationError)/u, '收到协议 ERROR 后必须设置 error outcome');
  assert.doesNotMatch(client, /if \(startsWith\(received, "ERROR "\)\)\s*break;/u, 'Native client 不得只 break 并保留默认 success');
});

test('失败 case 必须在示例边界校验 URL、声明 sender CHAT，并等待 WS peer close', () => {
  const client = readUtf8(resolve(chatRoot, 'client/cpp/main.cpp'));
  const web = readUtf8(resolve(chatRoot, 'web/main.ts'));
  const runner = readUtf8(runnerPath);
  const manifest = readJson(vectorPath);
  const duplicate = manifest.cases.find((vector) => vector.id === 'NET-CHAT-WS-DUPLICATE-MSG-001');
  const invalidUrl = manifest.cases.find((vector) => vector.id === 'NET-CHAT-INVALID-URL-001');
  const oversize = manifest.cases.find((vector) => vector.id === 'NET-CHAT-WS-OVERSIZE-001');

  assert.deepEqual(duplicate?.expected?.applicationResponse?.frames, ['ACK m-004', 'CHAT alice m-004 once']);
  assert.equal(invalidUrl?.expected?.clientError?.code, -2);
  assert.equal(invalidUrl?.expected?.clientError?.name, 'OFSN_ERR_INVALID_ARG');
  assert.equal(oversize?.expected?.applicationResponse?.closeCode, 1009);
  assert.match(client, /validEndpoint\(/u, 'Native client 必须在连接前执行 endpoint 语法校验');
  assert.match(web, /validEndpoint\(/u, 'Web client 必须在连接前执行 endpoint 语法校验');
  assert.match(web, /waitForClosed|WebSocketConnectionState\.CLOSED[\s\S]{0,220}setTimeout/u, 'Web client 必须等待 peer close 状态稳定');
  assert.match(runner, /expected\??\.applicationResponse\??\.closeCode|applicationResponse\?\.closeCode/u, 'runner 必须把向量 close 约束投影到 Native 生命周期');
});

test('tcp diagnostic 必须启动 canonical loopback fixture 并在 finally 关闭', () => {
  const runner = readUtf8(runnerPath);
  assert.match(runner, /startLoopbackFixtureProcess/u, 'tcp diagnostic 必须复用 canonical loopback fixture process');
  assert.match(runner, /options\.diagnostic\s*===\s*['"]tcp['"]/u, 'fixture 只应围绕 tcp diagnostic 启动');
  assert.match(runner, /try\s*\{[\s\S]{0,900}runConsumers\([\s\S]{0,900}\}\s*finally\s*\{/u, 'fixture 必须由 try/finally 保证关闭');
  assert.match(runner, /fixtureProcess\?\.close\(\)/u, 'tcp diagnostic 必须 finally 调用 fixture close');
});
