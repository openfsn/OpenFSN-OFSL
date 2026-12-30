// 归属表与真实 IDL、交付目录的边界回归。
import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveApiMatrix, verifyMatrixCatalog } from '../../scripts/quality/check-api-matrix.mjs';

const build = (...entries) => resolveApiMatrix({ $schema: '../schema/js-ts-node-api-matrix.schema.json', entries });
const tcpConnect = { api: 'node:net.connect', ownership: 'ofsl_module', symbol: 'network_tcp.connect' };

test('禁止重复归属、冗余推导值、退役方法和模块归属漂移', () => {
  assert.throws(() => build(tcpConnect, tcpConnect), /重复 API/);
  for (const change of [{ webSupport: 'supported' }, { targetModule: 'network_tcp' },
    { targetVersion: '1.0.0' }, { note: '重复说明' }, { ownership: 'ofstd' },
    { symbol: 'crypto.randomBytes' }, { symbol: 'network_tcp.unknown' }]) {
    assert.throws(() => build({ ...tcpConnect, ...change }));
  }
});

test('Web 支持取方法覆盖值，交付时目录必须包含匹配的方法和版本', () => {
  const rows = build(tcpConnect);
  assert.equal(rows[0].webSupport, 'unsupported');
  const loaded = { catalog: { package: { name: '@openfsn/ofsl-network_tcp', version: rows[0].targetVersion } },
    symbols: [] };
  const check = () => verifyMatrixCatalog(rows, loaded, ['network_tcp']);
  assert.throws(check, /目录缺失/);
  loaded.symbols.push({ id: 'ofsl:network_tcp:method:network_tcp.TCP:connect:ofsn_tcp_connect',
    kind: 'method', targetSupport: { web: 'supported' } });
  assert.throws(check, /目录缺失/);
  loaded.symbols[0].targetSupport.web = 'unsupported';
  assert.equal(check(), 1);
  loaded.catalog.package.version = '0.0.0';
  assert.throws(check, /版本/);
});
