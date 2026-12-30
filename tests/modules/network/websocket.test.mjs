#!/usr/bin/env node
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { test } from 'node:test';

import {
  buildNetworkNative,
  networkNativeExecutable,
  networkNativeTestTimeout,
  recordNetworkNativeGroupRunEvidence,
} from './native-cmake.mjs';
const moduleDir = resolve(dirname(fileURLToPath(import.meta.url)));
const repoRoot = resolve(moduleDir, '..', '..', '..');
const dslPath = resolve(repoRoot, 'ofsl', 'dsl', 'modules', 'network_websocket', 'network_websocket.ofsl.ts');
const coreHeaderPath = resolve(repoRoot, 'cpp', 'core', 'network_websocket', 'network_websocket_core.h');
const coreSourcePath = resolve(repoRoot, 'cpp', 'core', 'network_websocket', 'network_websocket_core.cpp');
const anchorSourcePath = resolve(repoRoot, 'cpp', 'core', 'network_websocket', 'network_websocket_c_api_anchor.cpp');
const palHeaderPath = resolve(repoRoot, 'cpp', 'pal', 'network', 'network_websocket_provider.hpp');
const palSourcePath = resolve(repoRoot, 'cpp', 'pal', 'network', 'network_websocket_provider.cpp');
const libcurlBridgePath = resolve(repoRoot, 'cpp', 'pal', 'network', 'libcurl_uv_multi.hpp');
const libcurlFinalPatchPath = resolve(repoRoot, 'third_party', 'libcurl', 'patches', '0001-expose-websocket-fin.patch');
const providerSourcePath = resolve(repoRoot, 'cpp', 'pal', 'network', 'network_provider.cpp');
const contextSourcePath = resolve(repoRoot, 'cpp', 'runtime', 'ofsn_context.cpp');

function outputOf(result) {
  return `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
}

function findVsVars64() {
  const programFilesX86 = process.env.ProgramFilesX86 ?? process.env['ProgramFiles(x86)'];
  const candidates = [
    programFilesX86 && join(programFilesX86, 'Microsoft Visual Studio', 'Installer', 'vswhere.exe'),
    process.env.ProgramFiles && join(process.env.ProgramFiles, 'Microsoft Visual Studio', 'Installer', 'vswhere.exe'),
  ].filter(Boolean);
  for (const vswhere of candidates) {
    if (!existsSync(vswhere)) continue;
    const result = spawnSync(vswhere, [
      '-latest', '-products', '*', '-requires',
      'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'installationPath',
    ], { encoding: 'utf8', windowsHide: true });
    if (result.status !== 0) continue;
    const installationPath = (result.stdout ?? '').trim().split(/\r?\n/).find(Boolean);
    if (!installationPath) continue;
    const vcvars = join(installationPath, 'VC', 'Auxiliary', 'Build', 'vcvars64.bat');
    if (existsSync(vcvars)) return vcvars;
  }
  return null;
}

function encodeFrame(opcode, payload, { fin = true, masked = false } = {}) {
  const body = Buffer.from(payload);
  const extra = body.length < 126 ? 0 : body.length <= 0xffff ? 2 : 8;
  const maskLength = masked ? 4 : 0;
  const output = Buffer.alloc(2 + extra + maskLength + body.length);
  output[0] = (fin ? 0x80 : 0) | opcode;
  let offset = 2;
  if (body.length < 126) output[1] = body.length;
  else if (body.length <= 0xffff) {
    output[1] = 126;
    output.writeUInt16BE(body.length, offset);
    offset += 2;
  } else {
    output[1] = 127;
    output.writeBigUInt64BE(BigInt(body.length), offset);
    offset += 8;
  }
  if (masked) {
    output[1] |= 0x80;
    const key = Buffer.from([0x11, 0x22, 0x33, 0x44]);
    key.copy(output, offset);
    offset += 4;
    for (let index = 0; index < body.length; index += 1) output[offset + index] = body[index] ^ key[index % 4];
  } else {
    body.copy(output, offset);
  }
  return output;
}

function consumeFrames(state, onFrame) {
  for (;;) {
    if (state.buffer.length < 2) return;
    const first = state.buffer[0];
    const second = state.buffer[1];
    let length = second & 0x7f;
    let offset = 2;
    if (length === 126) {
      if (state.buffer.length < 4) return;
      length = state.buffer.readUInt16BE(2);
      offset = 4;
    } else if (length === 127) {
      if (state.buffer.length < 10) return;
      const wide = state.buffer.readBigUInt64BE(2);
      assert.ok(wide <= BigInt(Number.MAX_SAFE_INTEGER), 'fixture frame 过大');
      length = Number(wide);
      offset = 10;
    }
    const masked = (second & 0x80) !== 0;
    const maskOffset = offset;
    if (masked) offset += 4;
    if (state.buffer.length < offset + length) return;
    const payload = Buffer.from(state.buffer.subarray(offset, offset + length));
    if (masked) {
      const key = state.buffer.subarray(maskOffset, maskOffset + 4);
      for (let index = 0; index < payload.length; index += 1) payload[index] ^= key[index % 4];
    }
    state.buffer = state.buffer.subarray(offset + length);
    onFrame({ fin: (first & 0x80) !== 0, opcode: first & 0x0f, masked, payload });
  }
}

function terminateOwnedProcessTree(child) {
  if (child?.pid == null || child.exitCode !== null || child.signalCode !== null) return;
  child.kill('SIGKILL');
}

async function runExecutable(executablePath, args, cwd, timeoutMs = 120_000) {
  let child;
  let timeout;
  let timedOut = false;
  try {
    const result = await new Promise((resolvePromise, reject) => {
      child = spawn(executablePath, args, { cwd, windowsHide: true });
      let stdout = '';
      let stderr = '';
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (chunk) => { stdout += chunk; });
      child.stderr.on('data', (chunk) => { stderr += chunk; });
      child.once('error', reject);
      child.once('close', (status, signal) => {
        clearTimeout(timeout);
        resolvePromise({ status, signal, stdout, stderr, timedOut });
      });
      timeout = setTimeout(() => {
        timedOut = true;
        terminateOwnedProcessTree(child);
      }, timeoutMs);
    });
    if (result.timedOut) {
      throw new Error(`Network WebSocket Native harness 超时（${timeoutMs} ms）：\n${outputOf(result)}`);
    }
    return result;
  } finally {
    clearTimeout(timeout);
    terminateOwnedProcessTree(child);
  }
}

test('network_websocket DSL 冻结 canonical API、唯一 NetworkMessage union 与 lifecycle', () => {
  assert.ok(existsSync(dslPath), `缺少 network_websocket DSL：${dslPath}`);
  const source = readFileSync(dslPath, 'utf8');
  assert.match(source, /export default abstract class NetworkWebsocket\b/);
  for (const fragment of [
    '@ofsl.public_owner network_websocket.WebSocket',
    '@ofsl.public_subject websocket',
    '@ofsl.public_verb connect',
    '@ofsl.c_symbol ofsn_websocket_connect',
    '@ofsl.requires network.websocket.connect',
    '@ofsl.public_owner network_websocket.WebSocketConnection',
    '@ofsl.public_subject connection',
    '@ofsl.c_symbol ofsn_websocket_connection_read',
    '@ofsl.c_symbol ofsn_websocket_connection_write',
    '@ofsl.c_symbol ofsn_websocket_connection_info',
    '@ofsl.c_symbol ofsn_websocket_connection_close',
    '@ofsl.c_symbol ofsn_websocket_connection_destroy',
    '@ofsl.lifecycle create=connect destroy=dispose',
  ]) assert.ok(source.includes(fragment), `WebSocket DSL 缺少 ${fragment}`);
  assert.match(source, /@ofsl\.kind union[\s\S]*export type NetworkMessageWire\s*=[\s\S]*kind:\s*'text'[\s\S]*kind:\s*'binary'/);
  assert.match(source, /data:\s*NetworkBytesWire/);
  assert.match(source, /interface WebSocketConnectOptions\s*\{[\s\S]*?maxMessageBytes: uint64 \| null;\s*trustRef: string \| null;[\s\S]*?rejectPrivateIp: boolean \| null;\s*\}/);
  assert.doesNotMatch(source, /^\s*import\s/m, '物理 DSL 不得跨 unit import');
  assert.doesNotMatch(
    source.replace(/\bpinnedSpkiSha256Base64\b/g, ''),
    /Base64|base64/,
    'binary message 不得进入 Base64/JSON 替代通道');
  assert.doesNotMatch(source, /@ofsl\.public_owner network_websocket\.(NetworkMessage|NetworkHeaders|NetworkBytes|NetworkOperationOptions|NetworkProviderIdentity)\b/,
    'WebSocket unit 不得重复公开 capability-owned 类型');
});

test('network_websocket DSL 可由 V2 Compiler 独立处理 union/resource/async 元数据', () => {
  const outputDir = resolve(repoRoot, 'temp', 'network-v2', 'websocket-compile');
  mkdirSync(outputDir, { recursive: true });
  const result = spawnSync(process.execPath, [
    resolve(repoRoot, 'scripts', 'compiler', 'compile-dsl.mjs'),
    dslPath, '--profile', 'v2', '--out-dir', outputDir,
  ], { cwd: repoRoot, encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, outputOf(result));

  const idl = JSON.parse(readFileSync(resolve(outputDir, 'ofsl', 'idl', 'network_websocket', 'network_websocket.json'), 'utf8'));
  const service = idl.services.NetworkWebsocket;
  assert.deepEqual(Object.keys(service.functions).sort(), ['close', 'connect', 'dispose', 'info', 'read', 'write']);
  assert.deepEqual(service.lifecycle, { create: true, destroy: true });
  for (const name of ['connect', 'read', 'write', 'close']) assert.equal(service.functions[name].attributes.async, true);
  assert.equal(service.functions.info.attributes.async, false);
  assert.equal(service.functions.connect.publicSubject, 'websocket');
  assert.equal(service.functions.read.publicSubject, 'connection');
  assert.deepEqual(service.functions.connect.attributes.requires, { all: ['network.websocket.connect'] });
  assert.deepEqual(service.functions.read.attributes.requires, { all: ['network.websocket.read'] });
  assert.deepEqual(service.functions.write.attributes.requires, { all: ['network.websocket.write'] });
  assert.deepEqual(service.functions.close.attributes.requires, { all: ['network.websocket.close'] });
});

test('network_websocket C ABI 使用公开 string discriminator 搬运 NetworkMessage', () => {
  const source = readFileSync(anchorSourcePath, 'utf8');
  assert.match(source, /kind == "text"/);
  assert.match(source, /kind == "binary"/);
  assert.doesNotMatch(source, /kind == 1|kind == 2/);
});

test('network_websocket C ABI close 解码 canonical optional reason', () => {
  const source = readFileSync(anchorSourcePath, 'utf8');
  assert.match(source, /decodeCloseReason\([\s\S]*decodeCanonicalJsonValue\(carrier\(data, length\), kOptionalString\)[\s\S]*CanonicalJsonValue::Kind::null_value[\s\S]*value\.stringValue/s);
  assert.match(source, /borrowWsHandle\(connection\)[\s\S]*core->close\(auth, closeCode\(code, codeLength\), decodeCloseReason\(reason, reasonLength\)\)/s);
  assert.doesNotMatch(source, /(?:connection->value|core)->close\([^;]*reinterpret_cast<const char\*>\(reason\)/s);
});

test('network_websocket Core/PAL 通过现有 CMake 闭合本地 handshake/frame/状态机', {
  timeout: networkNativeTestTimeout(300_000),
}, async () => {
  for (const path of [coreHeaderPath, coreSourcePath, palHeaderPath, palSourcePath]) {
    assert.ok(existsSync(path), `缺少 WebSocket lane 文件：${path}`);
  }
  const coreHeader = readFileSync(coreHeaderPath, 'utf8');
  const coreSource = readFileSync(coreSourcePath, 'utf8');
  assert.match(coreHeader, /class WebSocketCore final/);
  assert.match(coreHeader, /class WebSocketConnectionCore final/);
  assert.match(coreHeader, /std::variant<NetworkTextMessageWire, NetworkBinaryMessageWire>/);
  assert.doesNotMatch(coreHeader, /network_capability_core/, 'WebSocket Core 不得 include capability unit Core');
  assert.doesNotMatch(coreSource, /WSAStartup|sockaddr|Sec-WebSocket|send\(|recv\(/, '宿主握手/frame I/O 只能位于 PAL adapter');

  const result = buildNetworkNative('network_websocket');
  assert.equal(result.status, 0, `CMake Native 构建失败：\n${outputOf(result)}`);
  const executablePath = networkNativeExecutable('network_websocket');

  const counts = { text: 0, binary: 0, pong: 0, timeoutPong: 0, close: 0, timeoutClose: 0 };
  const serverErrors = [];
  const sockets = new Set();
  const server = createServer((socket) => {
    sockets.add(socket);
    const state = { buffer: Buffer.alloc(0), handshake: false, path: '', timers: new Set() };
    const schedule = (delay, callback) => {
      const timer = setTimeout(() => {
        state.timers.delete(timer);
        if (!socket.destroyed) callback();
      }, delay);
      state.timers.add(timer);
    };
    socket.on('close', () => {
      for (const timer of state.timers) clearTimeout(timer);
      state.timers.clear();
      sockets.delete(socket);
    });
    socket.on('data', (chunk) => {
      try {
        state.buffer = Buffer.concat([state.buffer, chunk]);
        if (!state.handshake) {
          const boundary = state.buffer.indexOf('\r\n\r\n');
          if (boundary < 0) return;
          const head = state.buffer.subarray(0, boundary).toString('latin1');
          state.buffer = state.buffer.subarray(boundary + 4);
          const lines = head.split('\r\n');
          const request = /^GET\s+(\S+)\s+HTTP\/1\.1$/.exec(lines.shift() ?? '');
          assert.ok(request, 'fixture handshake request 非法');
          state.path = request[1];
          const headerEntries = lines.map((line) => {
            const colon = line.indexOf(':');
            assert.ok(colon > 0, 'fixture header 非法');
            return [line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim()];
          });
          const value = (name) => headerEntries.find(([key]) => key === name)?.[1];
          const key = value('sec-websocket-key');
          assert.ok(key, '缺少 Sec-WebSocket-Key');
          if (state.path === '/echo') {
            assert.deepEqual(headerEntries.filter(([name]) => name === 'x-trace').map(([, item]) => item), ['first', 'second']);
          }
          const accept = createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
          const offered = (value('sec-websocket-protocol') ?? '').split(',').map((item) => item.trim()).filter(Boolean);
          const protocol = offered.includes('chat') ? '\r\nSec-WebSocket-Protocol: chat' : '';
          const statusLine = state.path === '/idle' ? 'HTTP/1.1 101' : 'HTTP/1.1 101 Switching Protocols';
          socket.write(`${statusLine}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}${protocol}\r\n\r\n`);
          state.handshake = true;
          if (state.path === '/oversize') {
            socket.write(Buffer.concat([encodeFrame(1, '123', { fin: false }), encodeFrame(0, '456')]));
          } else if (state.path === '/invalid') {
            socket.write(encodeFrame(1, Buffer.from([0xc3, 0x28])));
          } else if (state.path === '/masked') {
            socket.write(encodeFrame(1, 'masked', { masked: true }));
          } else if (state.path === '/orphan') {
            socket.write(encodeFrame(0, 'orphan'));
          } else if (state.path === '/timeout-fragments') {
            socket.write(encodeFrame(1, 'first', { fin: false }));
            schedule(50, () => socket.write(encodeFrame(0, 'second', { fin: false })));
            schedule(150, () => socket.write(encodeFrame(0, 'third')));
          }
        }
        consumeFrames(state, (frame) => {
          assert.equal(frame.masked, true, 'client frame 必须 masking');
          if (frame.opcode === 1) {
            counts.text += 1;
            assert.equal(frame.payload.toString('utf8'), 'hello');
            socket.write(Buffer.concat([
              encodeFrame(9, 'p'),
              encodeFrame(1, 'he', { fin: false }),
              encodeFrame(0, 'llo'),
            ]));
          } else if (frame.opcode === 2) {
            counts.binary += 1;
            assert.deepEqual([...frame.payload], [0, 1, 2]);
            socket.write(encodeFrame(2, frame.payload));
          } else if (frame.opcode === 10) {
            if (state.path === '/timeout-close') {
              counts.timeoutPong += 1;
              assert.ok(['first', 'second'].includes(frame.payload.toString('utf8')));
            } else {
              counts.pong += 1;
              assert.equal(frame.payload.toString('utf8'), 'p');
            }
          } else if (frame.opcode === 8) {
            if (state.path === '/timeout-close') {
              counts.timeoutClose += 1;
              schedule(10000, () => socket.write(encodeFrame(9, 'first')));
              schedule(20000, () => socket.write(encodeFrame(9, 'second')));
              schedule(31000, () => {
                socket.write(encodeFrame(8, frame.payload));
                socket.end();
              });
            } else {
              counts.close += 1;
              socket.write(encodeFrame(8, frame.payload));
              socket.end();
            }
          }
        });
      } catch (error) {
        serverErrors.push(error);
        socket.destroy();
      }
    });
    socket.on('error', (error) => {
      if (error.code !== 'ECONNRESET') serverErrors.push(error);
    });
  });
  await new Promise((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolvePromise);
  });
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  let run;
  try {
    run = await runExecutable(executablePath, [String(address.port)], repoRoot);
    recordNetworkNativeGroupRunEvidence('network_websocket', executablePath);
  } finally {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolvePromise) => server.close(resolvePromise));
  }
  assert.equal(run.status, 0, outputOf(run));
  assert.deepEqual(serverErrors, []);
  assert.deepEqual(counts, {
    text: 1, binary: 1, pong: 1, timeoutPong: 2, close: 2, timeoutClose: 1,
  }, '业务 frame 必须 exactly-once');
});

test('network_websocket Native Client 用 libcurl connect-only/websocket API 与 libuv 等待，不得回退 raw wire', () => {
  const source = readFileSync(palSourcePath, 'utf8');
  const bridge = readFileSync(libcurlBridgePath, 'utf8');
  assert.match(source, /#include "libcurl_uv_multi\.hpp"/);
  assert.match(source, /const auto scheme = url\.substr\(0U, schemeEnd\);[\s\S]*scheme != "ws" && scheme != "wss"/);
  assert.ok(source.includes('url.find_first_of(" \\t\\r\\n\\\\")'),
    'URL 校验必须拒绝真实空白控制字符与反斜杠');
  assert.ok(!source.includes('url.find_first_of(" \\\\t\\\\r\\\\n\\\\\\\\")'),
    'URL 校验不得把字母 t/r/n 误作控制字符');
  assert.match(source, /authority\.find\('@'\) != std::string_view::npos/,
    'URL userinfo 可能携带凭据，必须在调用 libcurl 前拒绝');
  assert.match(source, /remainder\.find\('#'\) != std::string_view::npos/,
    'fragment 不参与 WebSocket handshake，必须保持既有非法 URL 语义');
  assert.match(source, /authority\.front\(\) == '\['[\s\S]*suffix\.starts_with\(':'\) && validWebSocketPort/,
    'IPv6 authority 必须使用方括号与受限 port 后缀');
  assert.match(source, /firstColon != authority\.rfind\(':'\)/,
    '未加方括号的多冒号 authority 不得绕过 IPv6 校验');
  assert.doesNotMatch(source, /CURLOPT_PROTOCOLS_STR/,
    '受管 libcurl 不接受 ws/wss 作为 CURLOPT_PROTOCOLS_STR 值；URL 校验由 Provider 执行');
  assert.match(source, /CURLOPT_CONNECT_ONLY, 2L/);
  const completeConnect = source.match(/void completeConnect\(\) \{[\s\S]*?\n  \}/);
  assert.ok(completeConnect, 'Provider 必须保留 libcurl connect-only 完成路径');
  assert.doesNotMatch(completeConnect[0], /bridge\.remove\(easy\)/,
    'multi connect-only handle 必须在 WebSocket frame 使用期保持附着，不能在握手后 detach');
  assert.match(source, /CURLINFO_ACTIVESOCKET/);
  assert.match(source, /curl_ws_recv[\s\S]*CURLE_AGAIN[\s\S]*waitReadable/);
  assert.match(source, /throwCurlWebSocketReceiveError[\s\S]*CURLE_RECV_ERROR[\s\S]*OFSN_ERR_INVALID_ARG/,
    'libcurl 将非法入站 frame 归为 CURLE_RECV_ERROR 时，公开契约仍必须返回参数非法');
  assert.match(source, /curl_ws_send[\s\S]*CURLE_AGAIN[\s\S]*waitWritable/);
  assert.match(bridge, /curl_multi_socket_action/);
  assert.doesNotMatch(source, /NetworkTLSSocket|performHandshake|computeWebSocketAccept|Sec-WebSocket-Accept|RAW_MODE/,
    'WebSocket PAL 不得保留旧 raw socket/handshake/frame 路径');
});

test('network_websocket 的 libcurl 补丁只暴露现有 FIN metadata，Provider 必须实际消费 CURLWS_FINAL', () => {
  assert.ok(existsSync(libcurlFinalPatchPath), `缺少受管 libcurl FIN 补丁：${libcurlFinalPatchPath}`);
  const patch = readFileSync(libcurlFinalPatchPath, 'utf8');
  const source = readFileSync(palSourcePath, 'utf8');
  assert.match(patch, /CURLWS_FINAL/);
  assert.match(patch, /include\/curl\/websockets\.h/);
  assert.match(patch, /lib\/ws\.c/);
  assert.match(source, /CURLWS_FINAL/,
    'Provider 必须消费受管 libcurl FIN metadata，不能用第二套 frame parser 推断 final');
});
