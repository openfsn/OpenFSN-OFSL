#!/usr/bin/env node
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const runtimeHeaderPath = resolve(repoRoot, 'cpp', 'runtime', 'ofsn_runtime.h');
const contextHeaderPath = resolve(repoRoot, 'cpp', 'runtime', 'ofsn_context.h');
const contextSourcePath = resolve(repoRoot, 'cpp', 'runtime', 'ofsn_context.cpp');
const nativePlanCmakePath = resolve(repoRoot, 'cmake', 'ofsl-native-plan.cmake');
const tempRoot = resolve(repoRoot, 'temp');

test('ofsn_context 运行时共享头必须存在并被 runtime 聚合头索引', () => {
  assert.ok(
    existsSync(contextHeaderPath),
    `缺少必需的 runtime 头文件：${contextHeaderPath}。当前 checkout 仍无法提供 ofsn_context_t / ofsn_context_has_permission 的公开 ABI。`,
  );

  const runtimeHeader = readFileSync(runtimeHeaderPath, 'utf8');
  assert.match(
    runtimeHeader,
    /#include\s+"ofsn_context\.h"/,
    'ofsn_runtime.h 必须索引 ofsn_context.h，才能让模块共享运行时入口看见 ofsn_context_t 相关声明。',
  );

  const contextHeader = readFileSync(contextHeaderPath, 'utf8');
  assert.match(contextHeader, /OFSN_TLS_MATERIAL_PURPOSE_CERTIFICATE\s*=\s*1/);
  assert.match(contextHeader, /OFSN_TLS_MATERIAL_PURPOSE_PRIVATE_KEY\s*=\s*2/);
  assert.match(contextHeader, /OFSN_TLS_MATERIAL_PURPOSE_TRUST_BUNDLE\s*=\s*3/);
  assert.match(contextHeader, /typedef\s+ofsn_status_t\s*\(\*ofsn_tls_material_resolve_fn\)/);
  assert.match(contextHeader, /typedef\s+void\s*\(\*ofsn_tls_material_release_fn\)/);
  assert.match(contextHeader, /ofsn_context_set_tls_material_resolver\s*\(/);
});

test('native 模块目标必须链接 ofsn_context 实现源', () => {
  const cmake = readFileSync(nativePlanCmakePath, 'utf8');

  assert.match(
    cmake,
    /set\(_runtime[\s\S]*cpp\/runtime\/ofsn_context\.cpp[\s\S]*cpp\/runtime\/ofsn_runtime\.cpp[\s\S]*\)/,
    'native 模块 runtime 源清单必须同时包含 ofsn_context.cpp 与 ofsn_runtime.cpp。',
  );
  assert.match(
    cmake,
    /if\(_kind STREQUAL "shared"\)[\s\S]*list\(APPEND _target_sources \$\{_runtime_sources\}\)/,
    'shared 模块库必须携带 runtime 源清单，避免权限符号链接失败。',
  );
});

test('最小 C++ probe 必须能编译并验证 context 权限语义', () => {
  const compiler = findCompiler();
  assert.ok(
    compiler,
    '本地未找到可用 C++ 编译器；已用文件级 RED 证据确认缺口，但无法继续执行编译探针。',
  );

  mkdirSync(tempRoot, { recursive: true });
  const probeDir = mkdtempSync(join(tempRoot, 'check-ofsn-context-'));
  const probeSourcePath = resolve(probeDir, 'probe.cpp');
  const probeExePath = resolve(probeDir, `probe${process.platform === 'win32' ? '.exe' : ''}`);
  const probeCommandPath = resolve(probeDir, 'compile-probe.cmd');
  const probeSource = buildProbeSource();

  try {
    writeFileSync(probeSourcePath, probeSource, 'utf8');

    if (compiler.kind === 'msvc-vcvars') {
      const contextObjectPath = resolve(probeDir, 'ofsn_context.obj');
      const probeObjectPath = resolve(probeDir, 'probe.obj');
      writeFileSync(probeCommandPath, [
        `@call ${quoteForCmd(compiler.vcvars)} >nul`,
        '@if errorlevel 1 exit /b %errorlevel%',
        `@cl /nologo /std:c++20 /EHsc /utf-8 /c /I${quoteForCmd(repoRoot)} ${quoteForCmd(contextSourcePath)} /Fo:${quoteForCmd(contextObjectPath)}`,
        '@if errorlevel 1 exit /b %errorlevel%',
        `@cl /nologo /std:c++20 /EHsc /utf-8 /c /I${quoteForCmd(repoRoot)} ${quoteForCmd(probeSourcePath)} /Fo:${quoteForCmd(probeObjectPath)}`,
        '@if errorlevel 1 exit /b %errorlevel%',
        `@link /nologo ${quoteForCmd(contextObjectPath)} ${quoteForCmd(probeObjectPath)} /OUT:${quoteForCmd(probeExePath)}`,
        '',
      ].join('\r\n'), 'utf8');
    }
    const compile = compiler.kind === 'msvc-vcvars'
      ? spawnSync(compiler.command, ['/d', '/c', probeCommandPath], { encoding: 'utf8', windowsHide: true })
      : spawnSync(
          compiler.command,
          compiler.kind === 'cl'
            ? ['/nologo', '/std:c++20', '/EHsc', '/utf-8', `/I${repoRoot}`, probeSourcePath, contextSourcePath, `/Fe:${probeExePath}`]
            : ['-std=c++20', '-I', repoRoot, probeSourcePath, contextSourcePath, '-o', probeExePath],
          { encoding: 'utf8', windowsHide: true },
        );

    assert.equal(
      compile.status,
      0,
      [
        `C++ 探针编译失败（这是当前 RED 的关键证据）: ${compiler.command}`,
        `exit=${compile.status ?? 'null'} signal=${compile.signal ?? 'null'}`,
        compile.stdout?.trim() ? `stdout:\n${compile.stdout.trim()}` : null,
        compile.stderr?.trim() ? `stderr:\n${compile.stderr.trim()}` : null,
      ]
        .filter(Boolean)
        .join('\n'),
    );

    const run = spawnSync(probeExePath, [], { encoding: 'utf8' });
    assert.equal(
      run.status,
      0,
      [
        `C++ 探针运行失败: ${probeExePath}`,
        `exit=${run.status ?? 'null'} signal=${run.signal ?? 'null'}`,
        run.stdout?.trim() ? `stdout:\n${run.stdout.trim()}` : null,
        run.stderr?.trim() ? `stderr:\n${run.stderr.trim()}` : null,
      ]
        .filter(Boolean)
        .join('\n'),
    );
  } finally {
    rmSync(probeDir, { recursive: true, force: true });
  }
});

function findCompiler() {
  const candidates = process.platform === 'win32'
    ? [
        { command: 'clang++', kind: 'clang++' },
        { command: 'g++', kind: 'g++' },
        { command: 'c++', kind: 'c++' },
        { command: 'cl', kind: 'cl' },
      ]
    : [
        { command: 'clang++', kind: 'clang++' },
        { command: 'g++', kind: 'g++' },
        { command: 'c++', kind: 'c++' },
      ];

  for (const candidate of candidates) {
    const probe = spawnSync(
      candidate.command,
      candidate.kind === 'cl' ? ['/nologo'] : ['--version'],
      { encoding: 'utf8' },
    );
    if (!probe.error || probe.error.code !== 'ENOENT') {
      return candidate;
    }
  }

  if (process.platform === 'win32') {
    const programFilesX86 = process.env.ProgramFilesX86 ?? process.env['ProgramFiles(x86)'];
    const vswhere = programFilesX86 && resolve(
      programFilesX86, 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
    if (vswhere && existsSync(vswhere) && process.env.ComSpec) {
      const result = spawnSync(vswhere, [
        '-latest', '-products', '*', '-requires',
        'Microsoft.VisualStudio.Component.VC.Tools.x86.x64', '-property', 'installationPath',
      ], { encoding: 'utf8', windowsHide: true });
      const installationPath = result.stdout?.trim().split(/\r?\n/u).find(Boolean);
      const vcvars = installationPath && resolve(
        installationPath, 'VC', 'Auxiliary', 'Build', 'vcvars64.bat');
      if (vcvars && existsSync(vcvars)) {
        return { command: process.env.ComSpec, kind: 'msvc-vcvars', vcvars };
      }
    }
  }

  return null;
}

function quoteForCmd(value) {
  return `"${String(value).replaceAll('"', '""')}"`;
}

function buildProbeSource() {
  return [
    '#include "cpp/runtime/ofsn_runtime.h"',
    '#include "cpp/runtime/ofsn_context_internal.hpp"',
    '',
    '#include <cassert>',
    '#include <cstdint>',
    '#include <cstring>',
    '#include <string_view>',
    '#include <vector>',
    '',
    'struct ResolverState {',
    '  ofsn_context_t* context = nullptr;',
    '  int resolve_count = 0;',
    '  int release_count = 0;',
    '  int token = 7;',
    '  bool reenter = false;',
    '  ofsn_status_t reentry_status = OFSN_OK;',
    '  std::vector<uint8_t> material{1, 2, 3, 4};',
    '};',
    '',
    'ofsn_status_t resolveMaterial(void* user_data, const char* reference, uint64_t reference_length,',
    '                              uint32_t purpose, uint64_t maximum_bytes,',
    '                              const uint8_t** out_bytes, uint64_t* out_length, void** out_token) {',
    '  auto& state = *static_cast<ResolverState*>(user_data);',
    '  ++state.resolve_count;',
    '  const std::string_view ref(reference, static_cast<std::size_t>(reference_length));',
    '  if (state.reenter) {',
    '    std::vector<uint8_t> nested;',
    '    state.reentry_status = ofsl::runtime::resolveContextTLSMaterial(',
    '        state.context, "nested", OFSN_TLS_MATERIAL_PURPOSE_TRUST_BUNDLE, 32, &nested);',
    '  }',
    '  *out_bytes = state.material.data();',
    '  *out_token = &state.token;',
    '  *out_length = ref == "oversized" ? maximum_bytes + 1 : state.material.size();',
    '  if (purpose != OFSN_TLS_MATERIAL_PURPOSE_TRUST_BUNDLE && ref == "trust") return OFSN_ERR_INVALID_ARG;',
    '  if (ref == "error-token") return OFSN_ERR_PERMISSION_DENIED;',
    '  return OFSN_OK;',
    '}',
    '',
    'void releaseMaterial(void* user_data, void* token) {',
    '  auto& state = *static_cast<ResolverState*>(user_data);',
    '  assert(token == &state.token);',
    '  ++state.release_count;',
    '}',
    '',
    'int main() {',
    '  const char allowed_scope[] = "storage.read";',
    '  const char denied_scope[] = "storage.write";',
    '  const char invalid_scope[] = {\'b\', \'a\', \'d\', \'\\0\', \'x\'};',
    '  const char* permissions_json = "[\\"storage.read\\"]";',
    '  const char* grants_json = "[\\"filesystem.grant.osfile.read:osfile://active/documents;revoked=0;expiresAtMs=4102444800000\\",\\"filesystem.grant.osfile.read:osfile://revoked/documents;revoked=1;expiresAtMs=4102444800000\\",\\"filesystem.grant.osfile.read:osfile://expired/documents;revoked=0;expiresAtMs=0\\"]";',
    '',
    '  ofsn_context_t* ctx = nullptr;',
    '  ofsn_status_t status = ofsn_context_create_from_json(',
    '      reinterpret_cast<const uint8_t*>(permissions_json),',
    '      static_cast<uint64_t>(std::strlen(permissions_json)),',
    '      &ctx);',
    '  assert(status == OFSN_OK);',
    '  assert(ctx != nullptr);',
    '',
    '  ResolverState resolver_state{};',
    '  resolver_state.context = ctx;',
    '  assert(ofsn_context_set_tls_material_resolver(ctx, nullptr, releaseMaterial, &resolver_state) == OFSN_ERR_NULL_PTR);',
    '  assert(ofsn_context_set_tls_material_resolver(ctx, resolveMaterial, nullptr, &resolver_state) == OFSN_ERR_NULL_PTR);',
    '  assert(ofsn_context_set_tls_material_resolver(ctx, resolveMaterial, releaseMaterial, &resolver_state) == OFSN_OK);',
    '  assert(ofsn_context_set_tls_material_resolver(ctx, resolveMaterial, releaseMaterial, &resolver_state) == OFSN_ERR_BUSY);',
    '',
    '  std::vector<uint8_t> resolved;',
    '  status = ofsl::runtime::resolveContextTLSMaterial(',
    '      ctx, "trust", OFSN_TLS_MATERIAL_PURPOSE_TRUST_BUNDLE, 16, &resolved);',
    '  assert(status == OFSN_OK);',
    '  assert(resolved == resolver_state.material);',
    '  assert(resolver_state.release_count == 1);',
    '',
    '  status = ofsl::runtime::resolveContextTLSMaterial(',
    '      ctx, "error-token", OFSN_TLS_MATERIAL_PURPOSE_TRUST_BUNDLE, 16, &resolved);',
    '  assert(status == OFSN_ERR_PERMISSION_DENIED);',
    '  assert(resolver_state.release_count == 2);',
    '',
    '  status = ofsl::runtime::resolveContextTLSMaterial(',
    '      ctx, "oversized", OFSN_TLS_MATERIAL_PURPOSE_TRUST_BUNDLE, 3, &resolved);',
    '  assert(status == OFSN_ERR_RESOURCE_EXHAUSTED);',
    '  assert(resolver_state.release_count == 3);',
    '',
    '  const std::string_view invalid_ref("bad\\0ref", 7);',
    '  status = ofsl::runtime::resolveContextTLSMaterial(',
    '      ctx, invalid_ref, OFSN_TLS_MATERIAL_PURPOSE_TRUST_BUNDLE, 16, &resolved);',
    '  assert(status == OFSN_ERR_INVALID_ARG);',
    '  assert(resolver_state.resolve_count == 3);',
    '',
    '  resolver_state.reenter = true;',
    '  status = ofsl::runtime::resolveContextTLSMaterial(',
    '      ctx, "trust", OFSN_TLS_MATERIAL_PURPOSE_TRUST_BUNDLE, 16, &resolved);',
    '  assert(status == OFSN_OK);',
    '  assert(resolver_state.reentry_status == OFSN_ERR_BUSY);',
    '  assert(resolver_state.release_count == 4);',
    '  assert(ofsn_context_set_tls_material_resolver(ctx, resolveMaterial, releaseMaterial, &resolver_state) == OFSN_ERR_BUSY);',
    '',
    '  ofsn_context_t* no_resolver = nullptr;',
    '  status = ofsn_context_create_from_json(',
    '      reinterpret_cast<const uint8_t*>(permissions_json),',
    '      static_cast<uint64_t>(std::strlen(permissions_json)), &no_resolver);',
    '  assert(status == OFSN_OK);',
    '  status = ofsl::runtime::resolveContextTLSMaterial(',
    '      no_resolver, "missing", OFSN_TLS_MATERIAL_PURPOSE_TRUST_BUNDLE, 16, &resolved);',
    '  assert(status == OFSN_ERR_PERMISSION_DENIED);',
    '  assert(ofsn_context_destroy(no_resolver) == OFSN_OK);',
    '',
    '  int32_t allowed = -1;',
    '  status = ofsn_context_has_permission(',
    '      ctx,',
    '      allowed_scope,',
    '      static_cast<uint64_t>(std::strlen(allowed_scope)),',
    '      &allowed);',
    '  assert(status == OFSN_OK);',
    '  assert(allowed == 1);',
    '',
    '  allowed = -1;',
    '  status = ofsn_context_has_permission(',
    '      ctx,',
    '      denied_scope,',
    '      static_cast<uint64_t>(std::strlen(denied_scope)),',
    '      &allowed);',
    '  assert(status == OFSN_OK);',
    '  assert(allowed == 0);',
    '',
    '  allowed = -1;',
    '  status = ofsn_context_has_permission(',
    '      ctx,',
    '      invalid_scope,',
    '      static_cast<uint64_t>(sizeof(invalid_scope)),',
    '      &allowed);',
    '  assert(status == OFSN_ERR_INVALID_ARG || status == OFSN_ERR_NULL_PTR);',
    '',
    '  allowed = -1;',
    '  status = ofsn_context_has_permission(nullptr, allowed_scope, static_cast<uint64_t>(std::strlen(allowed_scope)), &allowed);',
    '  assert(status == OFSN_ERR_INVALID_ARG || status == OFSN_ERR_NULL_PTR);',
    '',
    '  status = ofsn_context_destroy(nullptr);',
    '  assert(status == OFSN_OK);',
    '  status = ofsn_context_destroy(ctx);',
    '  assert(status == OFSN_OK);',
    '',
    '  ofsn_context_t* grant_ctx = nullptr;',
    '  status = ofsn_context_create_from_json(',
    '      reinterpret_cast<const uint8_t*>(grants_json),',
    '      static_cast<uint64_t>(std::strlen(grants_json)),',
    '      &grant_ctx);',
    '  assert(status == OFSN_OK);',
    '  const char active_grant[] = "filesystem.grant.osfile.read:osfile://active/documents";',
    '  const char revoked_grant[] = "filesystem.grant.osfile.read:osfile://revoked/documents";',
    '  const char expired_grant[] = "filesystem.grant.osfile.read:osfile://expired/documents";',
    '  allowed = -1;',
    '  status = ofsn_context_has_permission(grant_ctx, active_grant, static_cast<uint64_t>(std::strlen(active_grant)), &allowed);',
    '  assert(status == OFSN_OK && allowed == 1);',
    '  allowed = -1;',
    '  status = ofsn_context_has_permission(grant_ctx, revoked_grant, static_cast<uint64_t>(std::strlen(revoked_grant)), &allowed);',
    '  assert(status == OFSN_OK && allowed == 0);',
    '  allowed = -1;',
    '  status = ofsn_context_has_permission(grant_ctx, expired_grant, static_cast<uint64_t>(std::strlen(expired_grant)), &allowed);',
    '  assert(status == OFSN_OK && allowed == 0);',
    '  status = ofsn_context_destroy(grant_ctx);',
    '  assert(status == OFSN_OK);',
    '  return 0;',
    '}',
    '',
  ].join('\n');
}
