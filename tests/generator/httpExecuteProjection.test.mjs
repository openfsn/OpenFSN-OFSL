import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import { runReleaseProcess } from '../../scripts/release/lib/release-utils.mjs';

const repoRoot = resolve(import.meta.dirname, '..', '..');

function outputOf(result) {
  return `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
}

function listFiles(root) {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => resolve(entry.parentPath, entry.name));
}

test('HTTP.execute 必须通过独立 raw request body carrier 投影完整 C ABI', () => {
  const outputRoot = mkdtempSync(resolve(repoRoot, 'temp', 'network-http-execute-projection-'));
  try {
    const compileRoot = resolve(outputRoot, 'compile');
    const generateRoot = resolve(outputRoot, 'generate');
    const dslPath = resolve(repoRoot, 'ofsl', 'dsl', 'modules', 'network_http', 'network_http.ofsl.ts');

    const compile = runReleaseProcess(process.execPath, [
      resolve(repoRoot, 'scripts', 'compiler', 'compile-dsl.mjs'),
      dslPath,
      '--profile', 'v2',
      '--out-dir', compileRoot,
    ], { cwd: repoRoot, windowsHide: true });
    assert.equal(compile.status, 0, outputOf(compile));

    const idlPath = resolve(compileRoot, 'ofsl', 'idl', 'network_http', 'network_http.json');
    const idl = JSON.parse(readFileSync(idlPath, 'utf8'));
    const execute = idl.services.NetworkHttp.functions.execute;
    assert.deepEqual(execute.params.map((param) => param.name), ['request', 'requestBody', 'options']);
    assert.deepEqual(execute.params[1].type, { type: 'NetworkBytesWire' });
    assert.deepEqual(idl.types.HTTPBody.fields, [
      { name: 'kind', type: { type: 'HTTPBodyKind' } },
      {
        name: 'parts',
        type: {
          item: {
            items: { type: 'HTTPMultipartPart' },
            type: 'array',
          },
          type: 'optional',
        },
      },
    ]);
    assert.doesNotMatch(JSON.stringify(idl.types.HTTPBody), /"name":"data"/u,
      'HTTPBody metadata 不得携带 raw body 字段');

    const generate = runReleaseProcess(process.execPath, [
      resolve(repoRoot, 'scripts', 'generator', 'generate-from-idl.mjs'),
      idlPath,
      '--module', 'network_http',
      '--out-dir', generateRoot,
    ], { cwd: repoRoot, windowsHide: true });
    assert.equal(generate.status, 0, outputOf(generate));

    const files = listFiles(generateRoot);
    const cHeaderPath = files.find((path) => path.endsWith('ofsn_network_http.h'));
    assert.ok(cHeaderPath, '缺少 HTTP C ABI header');
    const cHeader = readFileSync(cHeaderPath, 'utf8');
    assert.match(cHeader, /ofsn_status_t ofsn_http_execute\(const uint8_t\* request, uint64_t request_len, const uint8_t\* request_body, uint64_t request_body_len, const uint8_t\* options, uint64_t options_len, ofsn_http_execute_operation_t\*\* out_operation\);/u);
    assert.match(cHeader, /ofsn_http_execute_operation_take_head_json\(/u);
    assert.match(cHeader, /ofsn_http_execute_operation_take_body_bytes\(/u);

    const cGlueSources = files
      .filter((path) => /(?:dist|gen)[\\/]cpp[\\/]network_http[\\/]network_http_c_api(?:\.part-\d{3})?\.cpp$/u.test(path))
      .map((path) => readFileSync(path, 'utf8'))
      .join('\n');
    assert.match(cGlueSources, /ofsn_status_t execute\([^;]*uint8_t\* out_info, uint64_t out_info_capacity, uint64_t\* out_info_length, uint8_t\* out_payload, uint64_t out_payload_capacity, uint64_t\* out_payload_length\) noexcept;/su);

    const cppSources = files
      .filter((path) => /(?:dist|gen)[\\/]cpp_sdk[\\/]network_http[\\/]owners[\\/].*\.(?:hpp|inl)$/u.test(path))
      .map((path) => readFileSync(path, 'utf8'))
      .join('\n');
    assert.match(cppSources, /encodeCanonicalJson\(request, ofsl_request_json_\)/u);
    assert.match(cppSources, /copyInBytes\(requestBody, &ofsl_request_body_buf_, &ofsl_request_body_len_\)/u);
    assert.match(cppSources, /ofsl_request_body_buf_, ofsl_request_body_len_, ofsl_options_json_/u);
  } finally {
    rmSync(outputRoot, { recursive: true, force: true });
  }
});
