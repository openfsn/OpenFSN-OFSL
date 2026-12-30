import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const lanes = [
  ['capability', 'network_capability', 'network', '@openfsn/ofsl-network', 'ofsl_network_static', 'Network.hpp'],
  ['dns', 'network_dns', 'network', '@openfsn/ofsl-network', 'ofsl_network_static', 'DNS.hpp'],
  ['tcp', 'network_tcp', 'network', '@openfsn/ofsl-network', 'ofsl_network_static', 'TCP.hpp'],
  ['udp', 'network_udp', 'network', '@openfsn/ofsl-network', 'ofsl_network_static', 'UDP.hpp'],
  ['http', 'network_http', 'network_http', '@openfsn/ofsl-network-http', 'ofsl_network_http_static', 'HTTP.hpp'],
  ['websocket', 'network_websocket', 'network_websocket', '@openfsn/ofsl-network-websocket', 'ofsl_network_websocket_static', 'WebSocket.hpp'],
  ['server', 'network_server', 'network_server', '@openfsn/ofsl-network-server', 'ofsl_network_server_static', 'Server.hpp'],
];

test('Network lane 元数据与公共 CMake target 保持固定映射', () => {
  for (const [lane, unit, composition, packageName, target, header] of lanes) {
    const packageRoot = lane === 'capability'
      ? 'examples/network-v2/packages/@openfsn/ofsl-network/capability'
      : lane === 'dns' || lane === 'tcp' || lane === 'udp'
      ? `examples/network-v2/packages/@openfsn/ofsl-network/${lane}`
      : `examples/network-v2/packages/${packageName}`;
    const descriptor = JSON.parse(readFileSync(resolve(root, packageRoot, 'example.json'), 'utf8'));
    const cmake = readFileSync(resolve(root, packageRoot, 'cpp/CMakeLists.txt'), 'utf8');
    const cpp = readFileSync(resolve(root, packageRoot, 'cpp/main.cpp'), 'utf8');
    assert.equal(descriptor.unit, unit);
    assert.equal(descriptor.package, packageName);
    assert.equal(descriptor.target, `ofsl_${unit}_example`);
    assert.match(cmake, new RegExp(`target_link_libraries\\([^)]*\\b${target}\\b`, 'u'));
    assert.match(cpp, new RegExp(`<OpenFSN/OFSL/${header}>`, 'u'));
    assert.doesNotMatch(cmake, /[A-Za-z]:[\\/]|SDK_ROOT|_cpp_sdk_static|add_subdirectory|FetchContent/iu);
    assert.doesNotMatch(cpp, /cpp[\\/]core|cpp[\\/]c_api|dist[\\/](?:cpp|cpp_sdk)|_cpp_sdk_static/iu);
    const runner = readFileSync(resolve(root, 'scripts/examples/network-v2/run-consumers.mjs'), 'utf8');
    assert.match(runner, new RegExp(`${lane}: \\{[\\s\\S]*?composition: '${composition}'`, 'u'));
  }
});

test('每个 Network lane 都声明正式 WASM 与 CMake package prerequisite', () => {
  for (const [lane, unit] of lanes) {
    const packageRoot = lane === 'capability' || lane === 'dns' || lane === 'tcp' || lane === 'udp'
      ? `examples/network-v2/packages/@openfsn/ofsl-network/${lane}`
      : `examples/network-v2/packages/@openfsn/ofsl-${unit.replace('network_', 'network-')}`;
    const descriptor = JSON.parse(readFileSync(resolve(root, packageRoot, 'example.json'), 'utf8'));
    assert.ok(descriptor.requiredArtifacts.some((item) => item === `${unit}.wasm`), `${lane} 缺少 WASM prerequisite`);
    assert.ok(descriptor.requiredArtifacts.some((item) => item.includes('CMake package')), `${lane} 缺少 CMake package prerequisite`);
  }
});
