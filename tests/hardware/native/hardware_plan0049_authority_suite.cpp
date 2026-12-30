// @aiep ofsl-plan-0013-v221-hardware-info-and-device-identity#feature/wave2-hardware-pkg-and-seal
// v2.21 hardware 全 8 个 C API 的 Plan0049 Zero Trust 权限边界与 MiniApp 越权负测套件（跨 Win/Linux）。

#include "ofsn_hardware.h"
#include "ofsn_runtime.h"
#include "ofsn_authority_state.hpp"

#include <array>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <memory>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace {

using ofsl::runtime::ActiveToken;
using ofsl::runtime::AuthorityState;
using ofsl::runtime::TokenKind;
using ofsl::runtime::authorityRegistry;
using ofsl::runtime::freshToken;
using ofsl::runtime::publishToken;
using ofsl::runtime::policy::Definition;
using ofsl::runtime::policy::FileSelector;
using ofsl::runtime::policy::ManagedState;
using ofsl::runtime::policy::Snapshot;
using ofsl::runtime::policy::quote;
using ofsl::runtime::policy::wallMs;

using Token = std::array<std::uint8_t, 32u>;

constexpr std::uint8_t kSentinelByte = 0xA5u;
const std::string kEpoch = "11111111-1111-1111-1111-111111111111";
const std::string kManager = "22222222-2222-2222-2222-222222222222";
const std::string kGroupId = "33333333-3333-3333-3333-333333333333";
const std::string kBindingId = "44444444-4444-4444-4444-444444444444";
const std::string kCandidateId = "66666666-6666-6666-6666-666666666666";
const std::string kUri = "datafile://root/a";

struct HardwareApiCase final {
  const char* name;
  const char* requiredScope;
};

constexpr HardwareApiCase kHardwareApis[8] = {
    {"ofsn_ram_info", "hardware.ram.read"},
    {"ofsn_cpu_list", "hardware.cpu.read"},
    {"ofsn_power_info", "hardware.power.read"},
    {"ofsn_hardware_inventory_query", "hardware.inventory.read"},
    {"ofsn_hardware_inventory_deep_query", "hardware.inventory.deep.read"},
    {"ofsn_hardware_integrity_inspect", "hardware.integrity.read"},
    {"ofsn_hardware_fingerprint_derive", "hardware.fingerprint.read"},
    {"ofsn_identifier_list", "hardware.identifier.raw.read"},
};

void check(bool valid, const char* label) {
  if (!valid) {
    std::fprintf(stderr, "[FAIL] Plan0049 断言失败：%s\n", label);
    std::exit(1);
  }
}

void expectStatus(ofsn_status_t actual, ofsn_status_t expected, const char* label) {
  if (actual != expected) {
    std::fprintf(
        stderr,
        "[FAIL] Plan0049 状态码不匹配：%s（预期 %d，实际 %d）\n",
        label,
        static_cast<int>(expected),
        static_cast<int>(actual));
    std::exit(1);
  }
}

// 统一调用全部 8 个 hardware C API，并在拒绝时验证输出缓冲未被越权改写。
ofsn_status_t invokeHardwareApi(
    std::size_t apiIndex,
    const ofsn_context_t* ctx,
    std::vector<std::uint8_t>* outBuf,
    std::uint64_t* outLen) {
  const std::string nullJson = "null";
  const auto* nullPtr = reinterpret_cast<const std::uint8_t*>(nullJson.data());
  const std::string fpOpt = "{\"includeDeepSignals\":false,\"includeTpm\":false,\"maxAgeMs\":0}";
  const std::string idKinds = "[3]";
  std::uint8_t salt[32]{};
  for (std::size_t i = 0u; i < 32u; ++i) salt[i] = static_cast<std::uint8_t>(0x21u + i * 5u);

  const auto callOnce = [&]() -> ofsn_status_t {
    std::uint8_t* b = outBuf->data();
    const std::uint64_t cap = static_cast<std::uint64_t>(outBuf->size());
    switch (apiIndex) {
      case 0u:
        return ofsn_ram_info(ctx, nullPtr, 4u, b, cap, outLen);
      case 1u:
        return ofsn_cpu_list(ctx, nullPtr, 4u, b, cap, outLen);
      case 2u:
        return ofsn_power_info(ctx, b, cap, outLen);
      case 3u:
        return ofsn_hardware_inventory_query(ctx, nullPtr, 4u, b, cap, outLen);
      case 4u:
        return ofsn_hardware_inventory_deep_query(ctx, nullPtr, 4u, b, cap, outLen);
      case 5u:
        return ofsn_hardware_integrity_inspect(ctx, nullPtr, 4u, b, cap, outLen);
      case 6u:
        return ofsn_hardware_fingerprint_derive(
            ctx,
            salt,
            sizeof(salt),
            reinterpret_cast<const std::uint8_t*>(fpOpt.data()),
            fpOpt.size(),
            b,
            cap,
            outLen);
      case 7u:
        return ofsn_identifier_list(
            ctx,
            reinterpret_cast<const std::uint8_t*>(idKinds.data()),
            idKinds.size(),
            nullPtr,
            4u,
            b,
            cap,
            outLen);
      default:
        return OFSN_ERR_INVALID_ARG;
    }
  };

  ofsn_status_t st = callOnce();
  if (st == OFSN_ERR_BUFFER_TOO_SMALL && *outLen > 0u && *outLen <= 4u * 1024u * 1024u) {
    outBuf->assign(static_cast<std::size_t>(*outLen), kSentinelByte);
    *outLen = 0u;
    st = callOnce();
  }
  return st;
}

void assertDeniedZeroLeak(std::size_t apiIndex, const ofsn_context_t* ctx, const char* phase) {
  std::vector<std::uint8_t> buf(65536u, kSentinelByte);
  std::uint64_t outLen = 0u;
  const ofsn_status_t st = invokeHardwareApi(apiIndex, ctx, &buf, &outLen);
  std::string label = std::string(phase) + " -> " + kHardwareApis[apiIndex].name;
  expectStatus(st, OFSN_ERR_PERMISSION_DENIED, label.c_str());
  check(outLen == 0u, "拒绝时 out_len 不得写入越权长度");
  check(buf[0] == kSentinelByte && buf[63] == kSentinelByte, "拒绝时 out_buf 不得写入越权数据");
}

ofsn_context_t* createLegacyContext(const std::string& scopesJson) {
  ofsn_context_t* ctx = nullptr;
  expectStatus(
      ofsn_context_create_from_json(
          reinterpret_cast<const std::uint8_t*>(scopesJson.data()),
          static_cast<std::uint64_t>(scopesJson.size()),
          &ctx),
      OFSN_OK,
      "创建 legacy context");
  check(ctx != nullptr, "legacy context 不得为空");
  return ctx;
}

std::string buildOtherScopesJson(std::size_t excludeIndex) {
  std::string json = "[";
  bool first = true;
  for (std::size_t i = 0u; i < 8u; ++i) {
    if (i == excludeIndex) continue;
    if (!first) json += ",";
    first = false;
    json += "\"" + std::string(kHardwareApis[i].requiredScope) + "\"";
  }
  json += "]";
  return json;
}

// 复用 tests/runtime/native/authorizationPolicy.cpp 同款 Plan0049 Managed Authority 夹具。
struct ManagedGuestFixture final {
  Token authority{};
  Token owner{};
  std::shared_ptr<AuthorityState> state;

  ManagedGuestFixture() {
    state = std::make_shared<AuthorityState>();
    state->managed = std::make_shared<ManagedState>();
    auto& m = *state->managed;
    m.targetId = "target";
    m.runtimeDomainId = "fixture-hardware-guest-domain";
    m.policyEpoch = kEpoch;
    m.managerEpoch = kManager;
    m.compatibilityId = "fixture-hardware-catalog";
    m.trustedTime = true;
    m.limits.policyPublicationsPerSecond = 10u;
    m.limits.policyPublicationBurst = 4u;
    m.definitions.emplace("filesystem.read", Definition{"filesystem_io", "", false, true});
    // 故意在测试策略目录中尝试将全部 8 个 hardware.* 动作纳入 managed 定义，验证底层路由仍物理阻断 MiniApp guest。
    for (const auto& api : kHardwareApis) {
      m.definitions.emplace(api.requiredScope, Definition{"filesystem_io", "", false, true});
    }
    m.roots.push_back(FileSelector{"filesystem", "root", "datafile://root", true});

    auto initial = std::make_shared<Snapshot>();
    initial->targetId = m.targetId;
    initial->policyEpoch = kEpoch;
    initial->revision = 1u;
    initial->compatibilityId = m.compatibilityId;
    m.snapshot = initial;

    {
      std::lock_guard lock(authorityRegistry().mutex);
      auto& registry = authorityRegistry();
      state->instance = registry.nextIdentity++;
      expectStatus(freshToken(&state->token), OFSN_OK, "managed authority token");
      registry.tokens.emplace(state->token, ActiveToken{TokenKind::Authority, state, {}, {}, {}});
      std::uint64_t n = 0u;
      publishToken(state->token, authority.data(), &n);
    }

    const auto now = wallMs();
    const std::string principalSession =
        "{\"issuer\":\"issuer\",\"audience\":\"audience\",\"applicationId\":\"miniapp-guest\","
        "\"subjectId\":\"guest-sub\",\"tenantId\":null,\"sessionId\":\"session\","
        "\"authenticatedAtMs\":" + quote(std::to_string(now - 100u))
        + ",\"validUntilMs\":" + quote(std::to_string(now + 3500000u)) + "}";
    const std::string ownerInput =
        "{\"schemaVersion\":\"1\",\"principal\":" + principalSession
        + ",\"resourceDomain\":\"filesystem\",\"maximumContexts\":\"4\"}";
    std::uint64_t ownerLen = 0u;
    expectStatus(
        ofsn_resource_owner_create_managed_v1(
            authority.data(), 32u,
            reinterpret_cast<const std::uint8_t*>(ownerInput.data()), ownerInput.size(),
            owner.data(), 32u, &ownerLen),
        OFSN_OK,
        "创建 managed guest owner");

    const std::string principalMatch =
        "{\"issuer\":\"issuer\",\"audience\":\"audience\",\"applicationId\":\"miniapp-guest\","
        "\"subjectId\":\"guest-sub\",\"tenantId\":null,\"session\":{\"mode\":\"exact\",\"sessionId\":\"session\"}}";
    const std::string allActions =
        "[\"filesystem.read\",\"hardware.cpu.read\",\"hardware.fingerprint.read\","
        "\"hardware.identifier.raw.read\",\"hardware.integrity.read\",\"hardware.inventory.deep.read\","
        "\"hardware.inventory.read\",\"hardware.power.read\",\"hardware.ram.read\"]";
    const std::string binding =
        "{\"id\":" + quote(kBindingId) + ",\"revision\":\"1\",\"principal\":" + principalMatch
        + ",\"groupId\":" + quote(kGroupId)
        + ",\"resource\":{\"kind\":\"filesystem\",\"resourceDomain\":\"filesystem\",\"rootId\":\"root\","
        "\"uri\":" + quote(kUri) + ",\"scopeKind\":\"subtree\"},\"effect\":\"allow\","
        "\"validUntilMs\":" + quote(std::to_string(now + 3500000u)) + "}";
    const std::string snap =
        "{\"schemaVersion\":\"1\",\"targetId\":\"target\",\"policyEpoch\":" + quote(kEpoch)
        + ",\"revision\":\"2\",\"catalog\":{\"schemaVersion\":\"1\",\"compatibilityId\":\"fixture-hardware-catalog\"},"
        "\"groups\":[{\"id\":" + quote(kGroupId)
        + ",\"revision\":\"1\",\"displayName\":\"越权测试组\",\"description\":\"\",\"actions\":" + allActions
        + "}],\"bindings\":[" + binding + "],\"retiredIds\":{\"groups\":[],\"bindings\":[]}}";
    const std::string pub =
        "{\"schemaVersion\":\"1\",\"targetId\":\"target\",\"policyEpoch\":" + quote(kEpoch)
        + ",\"managerEpoch\":" + quote(kManager) + ",\"candidateId\":" + quote(kCandidateId)
        + ",\"operationId\":" + quote(kManager + ":1")
        + ",\"operationSequence\":\"1\",\"expectedRevision\":\"1\",\"snapshot\":" + snap + "}";

    std::array<std::uint8_t, 4096u> pubOut{};
    std::uint64_t pubLen = 0u;
    expectStatus(
        ofsn_policy_publish_v1(
            authority.data(), 32u,
            reinterpret_cast<const std::uint8_t*>(pub.data()), pub.size(),
            pubOut.data(), pubOut.size(), &pubLen),
        OFSN_OK,
        "发布 managed 尝试绑定 hardware 权限的策略快照");
  }

  ~ManagedGuestFixture() {
    expectStatus(ofsn_host_authority_shutdown_v1(authority.data(), 32u), OFSN_OK, "关闭 managed authority");
  }
};

// 非托管 AuthorityState 夹具，用于验证 ofsn_grant_revoke_v1 撤权后所有 hardware API 立即拒绝。
struct RevocableAuthorityFixture final {
  Token authority{};
  Token owner{};
  std::shared_ptr<AuthorityState> state;

  RevocableAuthorityFixture() {
    state = std::make_shared<AuthorityState>();
    {
      std::lock_guard lock(authorityRegistry().mutex);
      auto& registry = authorityRegistry();
      state->instance = registry.nextIdentity++;
      expectStatus(freshToken(&state->token), OFSN_OK, "legacy authority token");
      registry.tokens.emplace(state->token, ActiveToken{TokenKind::Authority, state, {}, {}, {}});
      std::uint64_t n = 0u;
      publishToken(state->token, authority.data(), &n);
    }
    std::uint64_t ownerLen = 0u;
    expectStatus(
        ofsn_resource_owner_create_v1(
            authority.data(), 32u, "host-app", 8u, "hardware", 8u, 16u,
            owner.data(), 32u, &ownerLen),
        OFSN_OK,
        "创建非托管 hardware owner");
  }

  ~RevocableAuthorityFixture() {
    expectStatus(ofsn_host_authority_shutdown_v1(authority.data(), 32u), OFSN_OK, "关闭非托管 authority");
  }
};

void runNullContextTests() {
  for (std::size_t i = 0u; i < 8u; ++i) {
    assertDeniedZeroLeak(i, nullptr, "① nullptr context");
  }
}

void runMissingAndWrongScopeTests() {
  ofsn_context_t* emptyCtx = createLegacyContext("[]");
  for (std::size_t i = 0u; i < 8u; ++i) {
    assertDeniedZeroLeak(i, emptyCtx, "② 空 scope context");
    ofsn_context_t* wrongCtx = createLegacyContext(buildOtherScopesJson(i));
    assertDeniedZeroLeak(i, wrongCtx, "② 缺少目标 scope（仅含其余 7 项）");
    expectStatus(ofsn_context_destroy(wrongCtx), OFSN_OK, "销毁错权 context");
  }
  expectStatus(ofsn_context_destroy(emptyCtx), OFSN_OK, "销毁空权 context");
}

void runRevokedAndDestroyedContextTests() {
  // 3A. 已销毁的 legacy context 句柄
  ofsn_context_t* destroyedCtx = createLegacyContext(
      "[\"hardware.ram.read\",\"hardware.cpu.read\",\"hardware.power.read\","
      "\"hardware.inventory.read\",\"hardware.inventory.deep.read\","
      "\"hardware.integrity.read\",\"hardware.fingerprint.read\",\"hardware.identifier.raw.read\"]");
  expectStatus(ofsn_context_destroy(destroyedCtx), OFSN_OK, "销毁 legacy context");
  for (std::size_t i = 0u; i < 8u; ++i) {
    assertDeniedZeroLeak(i, destroyedCtx, "③ 已销毁 legacy context");
  }

  // 3B. 已通过 ofsn_grant_revoke_v1 撤权的 verified context
  RevocableAuthorityFixture rev;
  const std::string allHardwareScopes =
      "[\"hardware.cpu.read\",\"hardware.fingerprint.read\",\"hardware.identifier.raw.read\","
      "\"hardware.integrity.read\",\"hardware.inventory.deep.read\",\"hardware.inventory.read\","
      "\"hardware.power.read\",\"hardware.ram.read\"]";
  Token grant{};
  std::uint64_t grantLen = 0u;
  std::uint64_t generation = 0u;
  expectStatus(
      ofsn_grant_issue_v1(
          rev.authority.data(), 32u, rev.owner.data(), 32u,
          "hardware://host", 15u, OFSN_GRANT_SCOPE_EXACT,
          reinterpret_cast<const std::uint8_t*>(allHardwareScopes.data()), allHardwareScopes.size(),
          0u, grant.data(), 32u, &grantLen, &generation),
      OFSN_OK,
      "签发可撤权 hardware grant");
  ofsn_context_t* verifiedCtx = nullptr;
  expectStatus(
      ofsn_verified_context_bind_v1(
          rev.authority.data(), 32u, rev.owner.data(), 32u,
          grant.data(), 32u, generation, &verifiedCtx),
      OFSN_OK,
      "绑定非托管 verified context");

  // 撤权前先验证至少一个调用放行，确保撤权后拒绝来自真实撤权
  {
    std::vector<std::uint8_t> buf(65536u, kSentinelByte);
    std::uint64_t outLen = 0u;
    expectStatus(invokeHardwareApi(0u, verifiedCtx, &buf, &outLen), OFSN_OK, "撤权前非托管 verified context 放行");
  }

  std::uint64_t revokedGen = 0u;
  expectStatus(
      ofsn_grant_revoke_v1(rev.authority.data(), 32u, grant.data(), 32u, generation, &revokedGen),
      OFSN_OK,
      "执行 ofsn_grant_revoke_v1 撤权");
  for (std::size_t i = 0u; i < 8u; ++i) {
    assertDeniedZeroLeak(i, verifiedCtx, "③ 已撤权 verified context");
  }
  expectStatus(ofsn_verified_context_destroy_v1(rev.owner.data(), 32u, &verifiedCtx), OFSN_OK, "销毁已撤权 verified context");
}

void runManagedMiniAppGuestBlockTests() {
  ManagedGuestFixture f;
  const std::string allHardwareScopes =
      "[\"hardware.cpu.read\",\"hardware.fingerprint.read\",\"hardware.identifier.raw.read\","
      "\"hardware.integrity.read\",\"hardware.inventory.deep.read\",\"hardware.inventory.read\","
      "\"hardware.power.read\",\"hardware.ram.read\"]";
  Token grant{};
  std::uint64_t grantLen = 0u;
  std::uint64_t generation = 0u;
  expectStatus(
      ofsn_grant_issue_v1(
          f.authority.data(), 32u, f.owner.data(), 32u,
          kUri.data(), kUri.size(), OFSN_GRANT_SCOPE_EXACT,
          reinterpret_cast<const std::uint8_t*>(allHardwareScopes.data()), allHardwareScopes.size(),
          wallMs() + 300000u, grant.data(), 32u, &grantLen, &generation),
      OFSN_OK,
      "签发含敏感 hardware 动作的 managed guest grant");

  ofsn_context_t* guestCtx = nullptr;
  expectStatus(
      ofsn_verified_context_bind_v1(
          f.authority.data(), 32u, f.owner.data(), 32u,
          grant.data(), 32u, generation, &guestCtx),
      OFSN_OK,
      "绑定 Plan0049 managed guest context");

  // 确认其确为受管 MiniApp guest 路由，且被 LEGACY_LITERAL 路由物理隔离
  expectStatus(
      ofsn_context_check_authorization_route_v1(guestCtx, OFSN_AUTHORIZATION_ROUTE_MANAGED_R1),
      OFSN_OK,
      "guest context 属于 MANAGED_R1 路由");
  expectStatus(
      ofsn_context_check_authorization_route_v1(guestCtx, OFSN_AUTHORIZATION_ROUTE_LEGACY_LITERAL),
      OFSN_ERR_PERMISSION_DENIED,
      "guest context 严禁通过 LEGACY_LITERAL 路由");

  // 即使策略中尝试绑定全部 8 个 hardware.* 动作，调用全部 8 个 hardware C API（含 P024）均须返回 -9
  for (std::size_t i = 0u; i < 8u; ++i) {
    assertDeniedZeroLeak(i, guestCtx, "④ Plan0049 managed guest 越权调用");
  }

  expectStatus(
      ofsn_verified_context_destroy_v1(f.owner.data(), 32u, &guestCtx),
      OFSN_OK,
      "销毁 managed guest context");
}

void runAuthorizedExactScopeTests() {
  for (std::size_t i = 0u; i < 8u; ++i) {
    const std::string exactJson = std::string("[\"") + kHardwareApis[i].requiredScope + "\"]";
    ofsn_context_t* ctx = createLegacyContext(exactJson);
    std::vector<std::uint8_t> buf(131072u, kSentinelByte);
    std::uint64_t outLen = 0u;
    const ofsn_status_t st = invokeHardwareApi(i, ctx, &buf, &outLen);
    const std::string label = std::string("⑤ 合法精确持权 -> ") + kHardwareApis[i].name;
    expectStatus(st, OFSN_OK, label.c_str());
    check(outLen > 2u && buf[0] == '{', "合法调用必须输出非空 JSON 对象");
    expectStatus(ofsn_context_destroy(ctx), OFSN_OK, "销毁合法精确持权 context");
  }
}

}  // namespace

int main() {
  runNullContextTests();
  runMissingAndWrongScopeTests();
  runRevokedAndDestroyedContextTests();
  runManagedMiniAppGuestBlockTests();
  runAuthorizedExactScopeTests();
  std::puts("HARDWARE_PLAN0049_AUTHORITY_SUITE_OK apis=8 scenarios=5");
  return 0;
}
