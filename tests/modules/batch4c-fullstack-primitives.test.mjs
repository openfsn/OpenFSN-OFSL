// @aiep ofsl-batch4-fullstack-primitives-and-dag-gate-plan#feature/plan-draft
// Batch 4C 双轨真实验收测试：execution.Timer(libuv/WASM)、filesystem.mkdir(Legacy+Managed R1)、platform(白名单Env+AppDirectory)。
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

import { runNativeFixture } from '../../scripts/native/run-with-vcvars.mjs';
import { resolveOfslOutputLayout } from '../../scripts/lib/ofsl-output-layout.mjs';

const repoRoot = resolve(import.meta.dirname, '../..');
const layout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputTarget: 'windows-x64' });
const webLayout = resolveOfslOutputLayout({ sourceRoot: repoRoot, outputTarget: 'web' });
const nativeRoot = resolve(layout.paths.libraries, 'native');
const wasmRoot = resolve(webLayout.paths.generated, 'wasm');

const executionFixtureCpp = `#include "ofsn_execution_timer.h"
#include "ofsn_runtime.h"

#include <cassert>
#include <chrono>
#include <cstdio>
#include <cstring>
#include <string>
#include <thread>

static std::string queryTimerJson(ofsn_timer_t* timer) {
  uint64_t needed = 0;
  auto st = ofsn_timer_query(timer, nullptr, 0, &needed);
  assert(st == OFSN_OK || st == OFSN_ERR_BUFFER_TOO_SMALL);
  std::string out(static_cast<std::size_t>(needed + 32), '\\0');
  st = ofsn_timer_query(timer, reinterpret_cast<uint8_t*>(out.data()), out.size(), &needed);
  assert(st == OFSN_OK);
  out.resize(static_cast<std::size_t>(needed));
  return out;
}

static uint64_t extractFiredCount(const std::string& json) {
  const std::string key = "\\"firedCount\\":\\"";
  const auto pos = json.find(key);
  assert(pos != std::string::npos);
  const auto start = pos + key.size();
  const auto end = json.find('"', start);
  assert(end != std::string::npos);
  return std::stoull(json.substr(start, end - start));
}

int main() {
  ofsn_timer_t* t = nullptr;
  assert(ofsn_timer_create(&t) == OFSN_OK && t != nullptr);
  ofsn_execution_timer_timer_state_t state = 0;
  assert(ofsn_timer_state_get(t, &state) == OFSN_OK && state == OFSN_EXECUTION_TIMER_TIMER_STATE_IDLE);

  // 超限拒绝
  assert(ofsn_timer_begin(t, 86400000ULL * 400ULL, 0) == OFSN_ERR_INVALID_ARG);

  // 一次性非阻塞 libuv 定时器
  assert(ofsn_timer_begin(t, 25, 0) == OFSN_OK);
  assert(ofsn_timer_state_get(t, &state) == OFSN_OK && state == OFSN_EXECUTION_TIMER_TIMER_STATE_ARMED);
  std::this_thread::sleep_for(std::chrono::milliseconds(65));
  const auto oneShot = queryTimerJson(t);
  assert(oneShot.find("\\"state\\":3") != std::string::npos);
  assert(extractFiredCount(oneShot) == 1ULL);

  // 周期定时器 + 取消
  assert(ofsn_timer_begin(t, 15, 15) == OFSN_OK);
  std::this_thread::sleep_for(std::chrono::milliseconds(75));
  const auto rep1 = queryTimerJson(t);
  assert(rep1.find("\\"state\\":2") != std::string::npos);
  const auto count1 = extractFiredCount(rep1);
  assert(count1 >= 2ULL);
  assert(ofsn_timer_cancel(t) == OFSN_OK);
  assert(ofsn_timer_state_get(t, &state) == OFSN_OK && state == OFSN_EXECUTION_TIMER_TIMER_STATE_CANCELLED);
  const auto countAfterCancel = extractFiredCount(queryTimerJson(t));
  std::this_thread::sleep_for(std::chrono::milliseconds(35));
  assert(extractFiredCount(queryTimerJson(t)) == countAfterCancel);

  // 并发多 timer 生命周期
  ofsn_timer_t* batch[4]{};
  for (int i = 0; i < 4; ++i) {
    assert(ofsn_timer_create(&batch[i]) == OFSN_OK);
    assert(ofsn_timer_begin(batch[i], 15 + static_cast<uint64_t>(i * 5), 0) == OFSN_OK);
  }
  std::this_thread::sleep_for(std::chrono::milliseconds(70));
  for (int i = 0; i < 4; ++i) {
    assert(ofsn_timer_state_get(batch[i], &state) == OFSN_OK && state == OFSN_EXECUTION_TIMER_TIMER_STATE_FIRED);
    assert(ofsn_timer_destroy(batch[i]) == OFSN_OK);
  }

  // 并发 start/cancel 与 destroy 竞争压力回归（零 UAF、零死锁）
  for (int round = 0; round < 16; ++round) {
    ofsn_timer_t* raceTimer = nullptr;
    assert(ofsn_timer_create(&raceTimer) == OFSN_OK && raceTimer != nullptr);
    std::thread starter([raceTimer]() {
      for (int i = 0; i < 8; ++i) {
        const auto s1 = ofsn_timer_begin(raceTimer, 20, 0);
        assert(s1 == OFSN_OK || s1 == OFSN_ERR_NOT_INITIALIZED);
        const auto s2 = ofsn_timer_cancel(raceTimer);
        assert(s2 == OFSN_OK || s2 == OFSN_ERR_NOT_INITIALIZED);
      }
    });
    std::this_thread::sleep_for(std::chrono::milliseconds(1));
    assert(ofsn_timer_destroy(raceTimer) == OFSN_OK);
    starter.join();
  }

  // double-dispose 与释放后操作 fail-closed
  assert(ofsn_timer_destroy(t) == OFSN_OK);
  assert(ofsn_timer_destroy(t) == OFSN_ERR_NOT_INITIALIZED);
  assert(ofsn_timer_state_get(t, &state) == OFSN_ERR_NOT_INITIALIZED);
  std::printf("NATIVE_EXECUTION_TIMER_OK\\n");
  return 0;
}
`;

const filesystemFixtureCpp = `#include "ofsn_filesystem_io.h"
#include "ofsn_filesystem_meta.h"
#include "ofsn_context.h"
#include "ofsn_policy.h"
#include "ofsn_runtime.h"

#include <array>
#include <cassert>
#include <chrono>
#include <cstdio>
#include <cstring>
#include <filesystem>
#include <string>

static ofsn_context_t* makeContext(const char* json) {
  ofsn_context_t* ctx = nullptr;
  const auto st = ofsn_context_create_from_json(
      reinterpret_cast<const uint8_t*>(json), static_cast<uint64_t>(std::strlen(json)), &ctx);
  assert(st == OFSN_OK && ctx != nullptr);
  return ctx;
}

static std::string extractJsonStringField(const std::string& json, const char* fieldName) {
  const std::string key = std::string("\\"") + fieldName + "\\":\\"";
  const auto pos = json.find(key);
  assert(pos != std::string::npos);
  const auto start = pos + key.size();
  const auto end = json.find('"', start);
  assert(end != std::string::npos);
  return json.substr(start, end - start);
}

static std::string escapeJson(const std::string& s) {
  std::string out;
  for (char c : s) {
    if (c == '\\\\' || c == '"') out.push_back('\\\\');
    out.push_back(c);
  }
  return out;
}

static void testManagedR1SyncCreateDirectory(const char* managedNativeRoot, const char* compatId) {
  const auto nowMs = static_cast<uint64_t>(
      std::chrono::duration_cast<std::chrono::milliseconds>(
          std::chrono::system_clock::now().time_since_epoch()).count());
  const std::string providerId = "windows-native-file-v1";
  const std::string config =
      "{\\"schemaVersion\\":\\"1\\",\\"targetId\\":\\"batch4c-r1\\",\\"limits\\":{\\"managedBytesPerRuntime\\":\\"16777216\\"},"
      "\\"providerId\\":\\"" + providerId + "\\","
      "\\"roots\\":[{\\"rootId\\":\\"root\\",\\"resourceDomain\\":\\"filesystem\\",\\"uriRoot\\":\\"datafile://r1\\",\\"nativePath\\":\\""
      + escapeJson(managedNativeRoot) + "\\"}],"
      "\\"initialization\\":{\\"mode\\":\\"new_volatile_epoch\\"}}";
  std::array<uint8_t, 32> authority{}, owner{}, grant{};
  uint64_t len = 0;
  assert(ofsn_trusted_application_authority_create_v1(
      reinterpret_cast<const uint8_t*>(config.data()), config.size(), authority.data(), 32, &len) == OFSN_OK);

  std::array<uint8_t, 4096> outBuf{};
  assert(ofsn_policy_query_v1(authority.data(), 32, outBuf.data(), outBuf.size(), &len) == OFSN_OK);
  const std::string qJson(reinterpret_cast<const char*>(outBuf.data()), static_cast<std::size_t>(len));
  const std::string policyEpoch = extractJsonStringField(qJson, "policyEpoch");
  const std::string managerEpoch = extractJsonStringField(qJson, "managerEpoch");

  const std::string groupId = "33333333-3333-3333-3333-333333333333";
  const std::string bindingId = "44444444-4444-4444-4444-444444444444";
  const std::string candidateId = "66666666-6666-6666-6666-666666666666";
  const std::string actions = "[\\"filesystem.read\\",\\"filesystem.write\\"]";
  const std::string selectorPrincipal =
      "{\\"issuer\\":\\"issuer\\",\\"audience\\":\\"audience\\",\\"applicationId\\":\\"app\\",\\"subjectId\\":\\"subject\\","
      "\\"tenantId\\":null,\\"session\\":{\\"mode\\":\\"exact\\",\\"sessionId\\":\\"session\\"}}";
  const std::string livePrincipal =
      "{\\"issuer\\":\\"issuer\\",\\"audience\\":\\"audience\\",\\"applicationId\\":\\"app\\",\\"subjectId\\":\\"subject\\","
      "\\"tenantId\\":null,\\"sessionId\\":\\"session\\",\\"authenticatedAtMs\\":\\"" + std::to_string(nowMs - 100) + "\\","
      "\\"validUntilMs\\":\\"" + std::to_string(nowMs + 3500000) + "\\"}";
  const std::string snapshot =
      "{\\"schemaVersion\\":\\"1\\",\\"targetId\\":\\"batch4c-r1\\",\\"policyEpoch\\":\\"" + policyEpoch + "\\","
      "\\"revision\\":\\"2\\",\\"catalog\\":{\\"schemaVersion\\":\\"1\\",\\"compatibilityId\\":\\"" + std::string(compatId) + "\\"},"
      "\\"groups\\":[{\\"id\\":\\"" + groupId + "\\",\\"revision\\":\\"1\\",\\"displayName\\":\\"r1\\",\\"description\\":\\"\\",\\"actions\\":" + actions + "}],"
      "\\"bindings\\":[{\\"id\\":\\"" + bindingId + "\\",\\"revision\\":\\"1\\",\\"principal\\":" + selectorPrincipal + ","
      "\\"groupId\\":\\"" + groupId + "\\",\\"resource\\":{\\"kind\\":\\"filesystem\\",\\"resourceDomain\\":\\"filesystem\\","
      "\\"rootId\\":\\"root\\",\\"uri\\":\\"datafile://r1\\",\\"scopeKind\\":\\"subtree\\"},\\"effect\\":\\"allow\\","
      "\\"validUntilMs\\":\\"" + std::to_string(nowMs + 3500000) + "\\"}],"
      "\\"retiredIds\\":{\\"groups\\":[],\\"bindings\\":[]}}";
  const std::string publication =
      "{\\"schemaVersion\\":\\"1\\",\\"targetId\\":\\"batch4c-r1\\",\\"policyEpoch\\":\\"" + policyEpoch + "\\","
      "\\"managerEpoch\\":\\"" + managerEpoch + "\\",\\"candidateId\\":\\"" + candidateId + "\\","
      "\\"operationId\\":\\"" + managerEpoch + ":1\\",\\"operationSequence\\":\\"1\\",\\"expectedRevision\\":\\"1\\","
      "\\"snapshot\\":" + snapshot + "}";
  assert(ofsn_policy_publish_v1(
      authority.data(), 32, reinterpret_cast<const uint8_t*>(publication.data()), publication.size(),
      outBuf.data(), outBuf.size(), &len) == OFSN_OK);

  const std::string identity =
      "{\\"schemaVersion\\":\\"1\\",\\"principal\\":" + livePrincipal + ",\\"resourceDomain\\":\\"filesystem\\",\\"maximumContexts\\":\\"8\\"}";
  assert(ofsn_resource_owner_create_managed_v1(
      authority.data(), 32, reinterpret_cast<const uint8_t*>(identity.data()), identity.size(),
      owner.data(), 32, &len) == OFSN_OK);

  uint64_t generation = 0;
  const std::string rootUri = "datafile://r1";
  assert(ofsn_grant_issue_v1(
      authority.data(), 32, owner.data(), 32, rootUri.data(), rootUri.size(),
      OFSN_GRANT_SCOPE_SUBTREE, reinterpret_cast<const uint8_t*>(actions.data()), actions.size(),
      nowMs + 300000, grant.data(), 32, &len, &generation) == OFSN_OK);
  ofsn_context_t* managedCtx = nullptr;
  assert(ofsn_verified_context_bind_v1(
      authority.data(), 32, owner.data(), 32, grant.data(), 32, generation, &managedCtx) == OFSN_OK);

  // 1. 非递归父缺失 -> OPEN_NOT_FOUND (-8033)
  const char* r1NoRec = "{\\"recursive\\":false,\\"uri\\":\\"datafile://r1/dirA/dirB\\"}";
  assert(ofsn_directory_sync_create(managedCtx, owner.data(), 32, reinterpret_cast<const uint8_t*>(r1NoRec), std::strlen(r1NoRec)) == OFSN_FILESYSTEM_IO_ERR_OPEN_NOT_FOUND);
  // 2. 递归创建 -> OK 且物理目录存在
  const char* r1Rec = "{\\"recursive\\":true,\\"uri\\":\\"datafile://r1/dirA/dirB\\"}";
  assert(ofsn_directory_sync_create(managedCtx, owner.data(), 32, reinterpret_cast<const uint8_t*>(r1Rec), std::strlen(r1Rec)) == OFSN_OK);
  assert(std::filesystem::is_directory(std::filesystem::path(managedNativeRoot) / "dirA" / "dirB"));
  // 3. 重复创建：非递归 -> OPEN_ALREADY_EXISTS (-8051)；递归 -> OK
  assert(ofsn_directory_sync_create(managedCtx, owner.data(), 32, reinterpret_cast<const uint8_t*>(r1NoRec), std::strlen(r1NoRec)) == OFSN_FILESYSTEM_IO_ERR_OPEN_ALREADY_EXISTS);
  assert(ofsn_directory_sync_create(managedCtx, owner.data(), 32, reinterpret_cast<const uint8_t*>(r1Rec), std::strlen(r1Rec)) == OFSN_OK);
  // 4. appfile:// 只读域必须拒绝 (-9)
  const char* r1App = "{\\"recursive\\":true,\\"uri\\":\\"appfile://r1/sub\\"}";
  assert(ofsn_directory_sync_create(managedCtx, owner.data(), 32, reinterpret_cast<const uint8_t*>(r1App), std::strlen(r1App)) == OFSN_ERR_PERMISSION_DENIED);
  // 5. 撤权后必须拒绝 (-9)
  assert(ofsn_grant_revoke_v1(authority.data(), 32, grant.data(), 32, 1, &generation) == OFSN_OK);
  const char* r1AfterRevoke = "{\\"recursive\\":true,\\"uri\\":\\"datafile://r1/after-revoke\\"}";
  assert(ofsn_directory_sync_create(managedCtx, owner.data(), 32, reinterpret_cast<const uint8_t*>(r1AfterRevoke), std::strlen(r1AfterRevoke)) == OFSN_ERR_PERMISSION_DENIED);

  assert(ofsn_verified_context_destroy_v1(owner.data(), 32, &managedCtx) == OFSN_OK);
  assert(ofsn_host_authority_shutdown_v1(authority.data(), 32) == OFSN_OK);
}

int main(int argc, char** argv) {
  assert(argc >= 4);
  const char* providerDir = argv[1];
  const char* managedRoot = argv[2];
  const char* compatId = argv[3];
  auto* ctx = makeContext(
      "[\\"filesystem.write\\",\\"filesystem.stat\\",\\"filesystem.list\\",\\"filesystem.delete\\","
      "\\"filesystem.scheme.datafile\\",\\"filesystem.scheme.osfile\\","
      "\\"filesystem.grant.datafile.write:datafile://app\\",\\"filesystem.grant.datafile.read:datafile://app\\","
      "\\"filesystem.grant.osfile.write:osfile://provider-smoke\\",\\"filesystem.grant.osfile.read:osfile://provider-smoke\\"]");
  auto* noPerm = makeContext("[\\"filesystem.stat\\"]");

  // 1. 缺权拒绝与未授权前缀拒绝
  const char* reqDeny = "{\\"recursive\\":true,\\"uri\\":\\"datafile://app/denied\\"}";
  assert(ofsn_directory_create(noPerm, reinterpret_cast<const uint8_t*>(reqDeny), std::strlen(reqDeny)) == OFSN_ERR_PERMISSION_DENIED);
  const char* reqOutOfScope = "{\\"recursive\\":true,\\"uri\\":\\"datafile://other/sub\\"}";
  assert(ofsn_directory_create(ctx, reinterpret_cast<const uint8_t*>(reqOutOfScope), std::strlen(reqOutOfScope)) == OFSN_ERR_PERMISSION_DENIED);
  const char* reqTraversal = "{\\"recursive\\":true,\\"uri\\":\\"datafile://app/../escape\\"}";
  assert(ofsn_directory_create(ctx, reinterpret_cast<const uint8_t*>(reqTraversal), std::strlen(reqTraversal)) == OFSN_ERR_INVALID_ARG);

  // 2. 内存路径：父缺失非递归 -> NOT_FOUND；递归创建 -> OK；重复非递归 -> ALREADY_EXISTS；重复递归 -> OK
  const char* reqNestedNoRec = "{\\"recursive\\":false,\\"uri\\":\\"datafile://app/nested/sub\\"}";
  assert(ofsn_directory_create(ctx, reinterpret_cast<const uint8_t*>(reqNestedNoRec), std::strlen(reqNestedNoRec)) == OFSN_FILESYSTEM_IO_ERR_NOT_FOUND);
  const char* reqNestedRec = "{\\"recursive\\":true,\\"uri\\":\\"datafile://app/nested/sub\\"}";
  assert(ofsn_directory_create(ctx, reinterpret_cast<const uint8_t*>(reqNestedRec), std::strlen(reqNestedRec)) == OFSN_OK);
  assert(ofsn_directory_create(ctx, reinterpret_cast<const uint8_t*>(reqNestedNoRec), std::strlen(reqNestedNoRec)) == OFSN_FILESYSTEM_IO_ERR_ALREADY_EXISTS);
  assert(ofsn_directory_create(ctx, reinterpret_cast<const uint8_t*>(reqNestedRec), std::strlen(reqNestedRec)) == OFSN_OK);

  // exists / stat / list / remove 一致性
  const char* pathSub = "{\\"uri\\":\\"datafile://app/nested/sub\\"}";
  int32_t exists = 0;
  assert(ofsn_path_exists(ctx, reinterpret_cast<const uint8_t*>(pathSub), std::strlen(pathSub), &exists) == OFSN_OK && exists == 1);
  uint64_t statLen = 0;
  assert(ofsn_path_stat(ctx, reinterpret_cast<const uint8_t*>(pathSub), std::strlen(pathSub), nullptr, 0, &statLen) == OFSN_OK && statLen > 0);
  std::string statOut(static_cast<std::size_t>(statLen), '\\0');
  assert(ofsn_path_stat(ctx, reinterpret_cast<const uint8_t*>(pathSub), std::strlen(pathSub),
                        reinterpret_cast<uint8_t*>(statOut.data()), statLen, &statLen) == OFSN_OK);
  assert(statOut.find("\\"kind\\":\\"directory\\"") != std::string::npos);

  uint64_t listLen = 0;
  assert(ofsn_directory_list(ctx, reinterpret_cast<const uint8_t*>(pathSub), std::strlen(pathSub), nullptr, 0, &listLen) == OFSN_OK);
  std::string listOut(static_cast<std::size_t>(listLen), '\\0');
  assert(ofsn_directory_list(ctx, reinterpret_cast<const uint8_t*>(pathSub), std::strlen(pathSub),
                             reinterpret_cast<uint8_t*>(listOut.data()), listLen, &listLen) == OFSN_OK);
  assert(listOut == "[]");
  // 同名普通文件不得覆盖已存在的内存目录
  const char* writeOverDir = "{\\"content\\":\\"AQ\\",\\"uri\\":\\"datafile://app/nested/sub\\"}";
  uint8_t dummyWriteOut[1]{}; uint64_t dummyWriteLen = 0;
  assert(ofsn_file_contents_write(ctx, reinterpret_cast<const uint8_t*>(writeOverDir), std::strlen(writeOverDir),
                                  dummyWriteOut, 1, &dummyWriteLen) == OFSN_ERR_INVALID_ARG);

  // 非空父目录删除必须拒绝，清空子目录后方可删除
  const char* pathParent = "{\\"uri\\":\\"datafile://app/nested\\"}";
  uint8_t emptyBuf[1]{}; uint64_t emptyLen = 0;
  assert(ofsn_path_remove(ctx, reinterpret_cast<const uint8_t*>(pathParent), std::strlen(pathParent), emptyBuf, 1, &emptyLen) == OFSN_FILESYSTEM_IO_ERR_NOT_FOUND);
  assert(ofsn_path_remove(ctx, reinterpret_cast<const uint8_t*>(pathSub), std::strlen(pathSub), emptyBuf, 1, &emptyLen) == OFSN_OK);
  assert(ofsn_path_exists(ctx, reinterpret_cast<const uint8_t*>(pathSub), std::strlen(pathSub), &exists) == OFSN_OK && exists == 0);
  assert(ofsn_path_remove(ctx, reinterpret_cast<const uint8_t*>(pathParent), std::strlen(pathParent), emptyBuf, 1, &emptyLen) == OFSN_OK);

  // 3. 受控 provider 真实目录创建
  const char* provNoRec = "{\\"recursive\\":false,\\"uri\\":\\"osfile://provider-smoke/lv1/lv2\\"}";
  assert(ofsn_directory_create(ctx, reinterpret_cast<const uint8_t*>(provNoRec), std::strlen(provNoRec)) == OFSN_FILESYSTEM_IO_ERR_NOT_FOUND);
  const char* provRec = "{\\"recursive\\":true,\\"uri\\":\\"osfile://provider-smoke/lv1/lv2\\"}";
  assert(ofsn_directory_create(ctx, reinterpret_cast<const uint8_t*>(provRec), std::strlen(provRec)) == OFSN_OK);
  assert(std::filesystem::is_directory(std::filesystem::path(providerDir) / "lv1" / "lv2"));
  assert(ofsn_directory_create(ctx, reinterpret_cast<const uint8_t*>(provNoRec), std::strlen(provNoRec)) == OFSN_FILESYSTEM_IO_ERR_ALREADY_EXISTS);
  assert(ofsn_directory_create(ctx, reinterpret_cast<const uint8_t*>(provRec), std::strlen(provRec)) == OFSN_OK);

  // 4. Managed R1 缺权拒绝 + 完整真实受管路径（Windows NtCreateFile）
  const uint8_t dummyOwner[32]{1};
  assert(ofsn_directory_sync_create(ctx, dummyOwner, sizeof(dummyOwner),
      reinterpret_cast<const uint8_t*>(reqNestedRec), std::strlen(reqNestedRec)) == OFSN_ERR_PERMISSION_DENIED);
  testManagedR1SyncCreateDirectory(managedRoot, compatId);

  ofsn_context_destroy(noPerm);
  ofsn_context_destroy(ctx);
  std::printf("NATIVE_FILESYSTEM_MKDIR_OK\\n");
  return 0;
}
`;

const platformFixtureCpp = `#include "ofsn_platform.h"
#include "ofsn_context.h"
#include "ofsn_runtime.h"

#include <cassert>
#include <cstdio>
#include <cstring>
#include <string>

static ofsn_context_t* makeContext(const char* json) {
  ofsn_context_t* ctx = nullptr;
  const auto st = ofsn_context_create_from_json(
      reinterpret_cast<const uint8_t*>(json), static_cast<uint64_t>(std::strlen(json)), &ctx);
  assert(st == OFSN_OK && ctx != nullptr);
  return ctx;
}

static std::string readEnvJson(ofsn_context_t* ctx, const char* name, const char* query, ofsn_status_t expected) {
  uint64_t len = 0;
  auto st = ofsn_environment_variable_read(
      ctx, name, std::strlen(name),
      reinterpret_cast<const uint8_t*>(query), std::strlen(query),
      nullptr, 0, &len);
  if (expected != OFSN_OK) {
    assert(st == expected);
    return {};
  }
  assert((st == OFSN_OK || st == OFSN_ERR_BUFFER_TOO_SMALL) && len > 0);
  std::string out(static_cast<std::size_t>(len), '\\0');
  st = ofsn_environment_variable_read(
      ctx, name, std::strlen(name),
      reinterpret_cast<const uint8_t*>(query), std::strlen(query),
      reinterpret_cast<uint8_t*>(out.data()), len, &len);
  assert(st == OFSN_OK);
  out.resize(static_cast<std::size_t>(len));
  return out;
}

static std::string resolveDirJson(ofsn_context_t* ctx, int32_t kind, const char* appId, const char* query, ofsn_status_t expected) {
  uint64_t len = 0;
  auto st = ofsn_app_directory_resolve(
      ctx, kind, appId, std::strlen(appId),
      reinterpret_cast<const uint8_t*>(query), std::strlen(query),
      nullptr, 0, &len);
  if (expected != OFSN_OK) {
    assert(st == expected);
    return {};
  }
  assert((st == OFSN_OK || st == OFSN_ERR_BUFFER_TOO_SMALL) && len > 0);
  std::string out(static_cast<std::size_t>(len), '\\0');
  st = ofsn_app_directory_resolve(
      ctx, kind, appId, std::strlen(appId),
      reinterpret_cast<const uint8_t*>(query), std::strlen(query),
      reinterpret_cast<uint8_t*>(out.data()), len, &len);
  assert(st == OFSN_OK);
  out.resize(static_cast<std::size_t>(len));
  return out;
}

int main() {
  auto* envCtx = makeContext("[\\"platform.environment.variable.read\\"]");
  auto* dirCtx = makeContext("[\\"platform.directory.read\\"]");
  auto* emptyCtx = makeContext("[]");

  // P0-1：ofsn_environment_variable_read 已收紧为严格 managed_r1；legacy_literal 上下文一律 fail-closed 返回 -9。
  readEnvJson(envCtx, "OFSL_APP_BATCH4C_TEST", "null", OFSN_ERR_PERMISSION_DENIED);
  readEnvJson(envCtx, "OFSL_APP_BATCH4C_MISSING_999", "{\\"maxAgeMs\\":0}", OFSN_ERR_PERMISSION_DENIED);
  readEnvJson(envCtx, "PATH", "null", OFSN_ERR_PERMISSION_DENIED);
  readEnvJson(envCtx, "AWS_SECRET_ACCESS_KEY", "null", OFSN_ERR_PERMISSION_DENIED);
  readEnvJson(emptyCtx, "OFSL_APP_BATCH4C_TEST", "{\\"maxAgeMs\\":100}", OFSN_ERR_PERMISSION_DENIED);
  readEnvJson(envCtx, "BAD=NAME", "null", OFSN_ERR_PERMISSION_DENIED);
  readEnvJson(envCtx, "OFSL_APP_BATCH4C_TEST", "{\\"maxAgeMs\\":100}", OFSN_ERR_PERMISSION_DENIED);

  // AppDirectory 5 种受管目录解析（只读解析，不写盘）
  for (int32_t k = 1; k <= 5; ++k) {
    const auto dJson = resolveDirJson(dirCtx, k, "demo.app-1", "null", OFSN_OK);
    assert(dJson.find("\\"appId\\":\\"demo.app-1\\"") != std::string::npos);
    assert(dJson.find("OpenFSN") != std::string::npos);
    assert(dJson.find("demo.app-1") != std::string::npos);
  }
  // 路径穿越 / Windows 保留名 / 非法枚举 / 缺权 / 非零 maxAgeMs 拒绝
  resolveDirJson(dirCtx, 1, "../escape", "null", OFSN_ERR_INVALID_ARG);
  resolveDirJson(dirCtx, 1, "con", "null", OFSN_ERR_INVALID_ARG);
  resolveDirJson(dirCtx, 1, "BadUpper", "null", OFSN_ERR_INVALID_ARG);
  resolveDirJson(dirCtx, 99, "demo.app", "null", OFSN_ERR_INVALID_ARG);
  resolveDirJson(dirCtx, 1, "demo.app", "{\\"maxAgeMs\\":1}", OFSN_ERR_INVALID_ARG);
  resolveDirJson(emptyCtx, 1, "demo.app", "{\\"maxAgeMs\\":1}", OFSN_ERR_PERMISSION_DENIED);

  ofsn_context_destroy(emptyCtx);
  ofsn_context_destroy(dirCtx);
  ofsn_context_destroy(envCtx);
  std::printf("NATIVE_PLATFORM_ENV_APPDIR_OK\\n");
  return 0;
}
`;

function runIsolatedNativeModuleTest(moduleName, sourceCode, { env = process.env, runArguments = [], providerDir = false, marker, units = [moduleName], catalogName = moduleName }) {
  const workDir = mkdtempSync(resolve(repoRoot, 'temp', `batch4c-native-${moduleName}-`));
  writeFileSync(resolve(workDir, 'README.md'), `归属：Batch 4C Native(${moduleName}) 独立验收临时目录，测试结束自动清理。\n`, 'utf8');
  const resolvedArgs = [...runArguments];
  const mergedEnv = { ...env };
  if (providerDir) {
    const providerRoot = resolve(workDir, 'provider-root');
    const managedRoot = resolve(workDir, 'managed-root');
    mkdirSync(providerRoot, { recursive: true });
    mkdirSync(managedRoot, { recursive: true });
    mergedEnv.OFSL_FILESYSTEM_PROVIDER_ROOT = providerRoot;
    const catalog = JSON.parse(readFileSync(resolve(layout.paths.generated, `metadata/permission-catalog/${catalogName}.json`), 'utf8'));
    resolvedArgs.push(providerRoot, managedRoot, catalog.compatibilityId);
  }
  try {
    const srcPath = resolve(workDir, `verify_${moduleName}.cpp`);
    writeFileSync(srcPath, sourceCode, 'utf8');
    for (const unit of units) {
      copyFileSync(resolve(nativeRoot, unit, `ofsl_${unit}.dll`), resolve(workDir, `ofsl_${unit}.dll`));
    }
    const result = runNativeFixture({
      cwd: providerDir ? repoRoot : workDir,
      sources: [srcPath],
      includeDirectories: [resolve(repoRoot, 'cpp/c_api'), resolve(repoRoot, 'cpp/runtime')],
      output: resolve(workDir, `verify_${moduleName}.exe`),
      linkLibraries: units.map((unit) => resolve(nativeRoot, unit, `ofsl_${unit}.lib`)),
      env: mergedEnv,
      runArguments: resolvedArgs,
      label: `Batch 4C Native ${moduleName}`,
    });
    assert.equal(result.compile.status, 0, `编译失败：\n${result.compile.stdout}\n${result.compile.stderr}`);
    assert.equal(result.run?.status, 0, `运行失败：\n${result.run?.stdout}\n${result.run?.stderr}`);
    assert.match(result.run.stdout, marker);
  } finally {
    rmSync(workDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 });
  }
}

test('Batch 4C Native 验收 [execution]：libuv 静态封装非阻塞 Timer 全生命周期', { timeout: 90000 }, () => {
  runIsolatedNativeModuleTest('execution_timer', executionFixtureCpp, {
    marker: /NATIVE_EXECUTION_TIMER_OK/,
  });
});

test('Batch 4C Native 验收 [filesystem]：Legacy URI mkdir + 受控 provider + Managed R1 边界', { timeout: 90000 }, () => {
  runIsolatedNativeModuleTest('filesystem', filesystemFixtureCpp, {
    units: ['filesystem'],
    catalogName: 'filesystem',
    providerDir: true,
    marker: /NATIVE_FILESYSTEM_MKDIR_OK/,
  });
});

test('Batch 4C Native 验收 [platform]：白名单 Environment 与只读 AppDirectory 解析', { timeout: 90000 }, () => {
  runIsolatedNativeModuleTest('platform', platformFixtureCpp, {
    env: { ...process.env, OFSL_APP_BATCH4C_TEST: 'hello-ofsl' },
    marker: /NATIVE_PLATFORM_ENV_APPDIR_OK/,
  });
});

test('Batch 4C WASM 轨验收：filesystem.mkdir 与 platform Environment/AppDirectory', { timeout: 60000 }, async () => {
  const runtimeMod = await import('@openfsn/ofsl-runtime');
  const { OfslWasmModule } = runtimeMod;

  const makeWasmContext = (wasm, raw, perms) => {
    const bytes = new TextEncoder().encode(JSON.stringify(perms));
    const ptr = wasm.mem.alloc(bytes.length || 1);
    const outPtr = wasm.mem.alloc(wasm.ptrSize);
    try {
      if (bytes.length) wasm.mem.write(ptr, bytes);
      const st = Number(raw._ofsn_context_create_from_json(ptr, BigInt(bytes.length), outPtr));
      assert.equal(st, 0, `ofsn_context_create_from_json 必须成功，实际 ${st}`);
      return wasm.mem.readPtr(outPtr);
    } finally {
      wasm.mem.free(outPtr);
      wasm.mem.free(ptr);
    }
  };

  // 1. filesystem WASM: Legacy URI Directory.create + exists + remove + syncCreateDirectory export
  const fsFactory = (await import(pathToFileURL(resolve(wasmRoot, 'filesystem/filesystem.js')).href)).default;
  const fsRaw = await fsFactory({ wasmBinary: readFileSync(resolve(wasmRoot, 'filesystem/filesystem.wasm')) });
  assert.equal(typeof fsRaw._ofsn_directory_create, 'function', 'filesystem.wasm 必须导出 _ofsn_directory_create');
  assert.equal(typeof fsRaw._ofsn_directory_sync_create, 'function', 'filesystem.wasm 必须导出 _ofsn_directory_sync_create');

  const fsWasm = new OfslWasmModule('filesystem', fsRaw);
  const fsCtx = makeWasmContext(fsWasm, fsRaw, [
    'filesystem.write', 'filesystem.stat', 'filesystem.list', 'filesystem.delete',
    'filesystem.scheme.datafile',
    'filesystem.grant.datafile.write:datafile://wasmapp',
    'filesystem.grant.datafile.read:datafile://wasmapp',
  ]);
  const fsNoPerm = makeWasmContext(fsWasm, fsRaw, ['filesystem.stat']);
  const callFsJson = (fnName, ctxPtr, obj) => {
    const bytes = new TextEncoder().encode(JSON.stringify(obj));
    const ptr = fsWasm.mem.alloc(bytes.length);
    try {
      fsWasm.mem.write(ptr, bytes);
      return Number(fsRaw[fnName](ctxPtr, ptr, BigInt(bytes.length)));
    } finally {
      fsWasm.mem.free(ptr);
    }
  };
  assert.equal(callFsJson('_ofsn_directory_create', fsNoPerm, { recursive: true, uri: 'datafile://wasmapp/a' }), -9);
  assert.equal(callFsJson('_ofsn_directory_create', fsCtx, { recursive: false, uri: 'datafile://wasmapp/a/b' }), -8001);
  assert.equal(callFsJson('_ofsn_directory_create', fsCtx, { recursive: true, uri: 'datafile://wasmapp/a/b' }), 0);
  assert.equal(callFsJson('_ofsn_directory_create', fsCtx, { recursive: false, uri: 'datafile://wasmapp/a/b' }), -8002);
  assert.equal(callFsJson('_ofsn_directory_create', fsCtx, { recursive: true, uri: 'datafile://wasmapp/a/b' }), 0);
  fsRaw._ofsn_context_destroy(fsNoPerm);
  fsRaw._ofsn_context_destroy(fsCtx);

  // 2. platform WASM: Environment.readVariable 与 AppDirectory.resolve 权限优先于 NOT_SUPPORTED
  const platFactory = (await import(pathToFileURL(resolve(wasmRoot, 'platform/platform.js')).href)).default;
  const platRaw = await platFactory({ wasmBinary: readFileSync(resolve(wasmRoot, 'platform/platform.wasm')) });
  assert.equal(typeof platRaw._ofsn_environment_variable_read, 'function');
  assert.equal(typeof platRaw._ofsn_app_directory_resolve, 'function');

  const platWasm = new OfslWasmModule('platform', platRaw);
  const envCtx = makeWasmContext(platWasm, platRaw, ['platform.environment.variable.read']);
  const dirCtx = makeWasmContext(platWasm, platRaw, ['platform.directory.read']);
  const emptyCtx = makeWasmContext(platWasm, platRaw, []);

  const callEnv = (ctxPtr, name, queryText) => {
    const nBytes = new TextEncoder().encode(name);
    const qBytes = new TextEncoder().encode(queryText);
    const nPtr = platWasm.mem.alloc(nBytes.length || 1);
    const qPtr = platWasm.mem.alloc(qBytes.length || 1);
    const lenPtr = platWasm.mem.alloc(8);
    try {
      if (nBytes.length) platWasm.mem.write(nPtr, nBytes);
      if (qBytes.length) platWasm.mem.write(qPtr, qBytes);
      return Number(platRaw._ofsn_environment_variable_read(ctxPtr, nPtr, BigInt(nBytes.length), qPtr, BigInt(qBytes.length), 0, 0n, lenPtr));
    } finally {
      platWasm.mem.free(lenPtr);
      platWasm.mem.free(qPtr);
      platWasm.mem.free(nPtr);
    }
  };
  // P0-1：ofsn_environment_variable_read 强制走 managed_r1，WASM legacy_literal 上下文一律 fail-closed 返回 -9。
  assert.equal(callEnv(emptyCtx, 'OFSL_APP_X', 'null'), -9, 'WASM Env legacy_literal 缺权返回 -9');
  assert.equal(callEnv(envCtx, 'PATH', 'null'), -9, 'WASM Env legacy_literal 非白名单返回 -9');
  assert.equal(callEnv(envCtx, 'OFSL_APP_X', '{"maxAgeMs":10}'), -9, 'WASM Env legacy_literal 不得进入参数校验，返回 -9');
  assert.equal(callEnv(envCtx, 'OFSL_APP_X', 'null'), -9, 'WASM Env legacy_literal 白名单变量也必须 fail-closed 返回 -9');

  const callDir = (ctxPtr, kind, appId, queryText) => {
    const idBytes = new TextEncoder().encode(appId);
    const qBytes = new TextEncoder().encode(queryText);
    const idPtr = platWasm.mem.alloc(idBytes.length || 1);
    const qPtr = platWasm.mem.alloc(qBytes.length || 1);
    const lenPtr = platWasm.mem.alloc(8);
    try {
      if (idBytes.length) platWasm.mem.write(idPtr, idBytes);
      if (qBytes.length) platWasm.mem.write(qPtr, qBytes);
      return Number(platRaw._ofsn_app_directory_resolve(ctxPtr, kind, idPtr, BigInt(idBytes.length), qPtr, BigInt(qBytes.length), 0, 0n, lenPtr));
    } finally {
      platWasm.mem.free(lenPtr);
      platWasm.mem.free(qPtr);
      platWasm.mem.free(idPtr);
    }
  };
  assert.equal(callDir(emptyCtx, 1, 'demo.app', 'null'), -9, 'WASM AppDir 缺权返回 -9');
  assert.equal(callDir(dirCtx, 1, '../escape', 'null'), -2, 'WASM AppDir 非法 appId 返回 -2');
  assert.equal(callDir(dirCtx, 1, 'demo.app', 'null'), -5, 'WASM AppDir 合法调用返回 -5 NOT_SUPPORTED');

  platRaw._ofsn_context_destroy(emptyCtx);
  platRaw._ofsn_context_destroy(dirCtx);
  platRaw._ofsn_context_destroy(envCtx);
});
