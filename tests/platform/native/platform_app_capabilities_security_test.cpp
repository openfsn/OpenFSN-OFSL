// @aiep ofsl-platform-plan-0004-v2-15-app-capabilities#feature/plan0004-auth-and-negative-tsc
// v2.15.0 platform APP 基础系统能力安全边界与 Native 回归测试。

#include "cpp/c_api/ofsn_app_shell.h"
#include "cpp/c_api/ofsn_platform.h"
#include "cpp/c_api/ofsn_secret_store.h"
#include "cpp/core/app_shell/app_shell_core.h"
#include "cpp/core/platform/platform_core.h"
#include "cpp/core/secret_store/secret_store_core.h"
#include "cpp/runtime/ofsn_authority.h"
#include "cpp/runtime/ofsn_authority_internal.hpp"
#include "cpp/runtime/ofsn_authority_state.hpp"
#include "cpp/runtime/ofsn_context.h"
#include "cpp/runtime/ofsn_context_internal.hpp"
#include "cpp/runtime/ofsn_policy.h"
#include "cpp/runtime/ofsn_policy_json.hpp"
#include "cpp/runtime/ofsn_runtime.h"

#if defined(_WIN32)
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#else
#include <unistd.h>
#endif

#include <array>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <memory>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace {

using Token = std::array<std::uint8_t, 32>;
using namespace ofsl::runtime;
using namespace ofsl::runtime::policy;

constexpr const char* kEpoch = "11111111-1111-1111-1111-111111111111";
constexpr const char* kManager = "22222222-2222-2222-2222-222222222222";
constexpr const char* kGroup1 = "33333333-3333-3333-3333-333333333331";
constexpr const char* kBind1 = "44444444-4444-4444-4444-444444444441";
constexpr const char* kBind2 = "44444444-4444-4444-4444-444444444442";
constexpr const char* kBind3 = "44444444-4444-4444-4444-444444444443";
constexpr const char* kCandidate = "66666666-6666-6666-6666-666666666666";
constexpr const char* kActEnv = "platform.environment.variable.read";
constexpr const char* kActSecR = "secret_store.secret.read";
constexpr const char* kActSecW = "secret_store.secret.write";
constexpr const char* kActShell = "app_shell.shell.open";
constexpr const char* kScopesEnv = "[\"platform.environment.variable.read\"]";
constexpr const char* kScopesSec = "[\"secret_store.secret.read\",\"secret_store.secret.write\"]";

struct TestFailure final : std::runtime_error {
  explicit TestFailure(const std::string& m) : std::runtime_error(m) {}
};
void check(bool cond, const char* lbl) { if (!cond) throw TestFailure(std::string("断言失败：") + lbl); }
void expectStatus(ofsn_status_t act, ofsn_status_t exp, const char* lbl) {
  if (act != exp) throw TestFailure(std::string("状态码失败：") + lbl + " exp=" + std::to_string(exp) + " got=" + std::to_string(act));
}
const std::uint8_t* u8(const char* s) noexcept { return reinterpret_cast<const std::uint8_t*>(s); }

std::string readEnvText(const char* name) {
#if defined(_WIN32)
  char buf[256]{};
  const DWORD n = GetEnvironmentVariableA(name, buf, static_cast<DWORD>(sizeof(buf)));
  return (n > 0 && n < sizeof(buf)) ? std::string(buf, n) : std::string{};
#else
  const char* v = std::getenv(name);
  return v ? std::string(v) : std::string{};
#endif
}

std::uint64_t jsonUInt64(const Json& node) {
  if (node.kind == Json::Kind::Number) {
    check(!node.text.empty(), "JSON 数字非空");
    std::uint64_t v = 0;
    for (char c : node.text) { check(c >= '0' && c <= '9', "JSON 数字字符合法"); v = v * 10u + static_cast<std::uint64_t>(c - '0'); }
    return v;
  }
  return node.number();
}

std::string principalJson(bool win, const std::string& sub) {
  const auto now = wallMs();
  return "{\"issuer\":\"issuer\",\"audience\":\"audience\",\"applicationId\":\"app\",\"subjectId\":" + quote(sub)
      + ",\"tenantId\":null,"
      + (win ? "\"sessionId\":\"session\",\"authenticatedAtMs\":" + quote(std::to_string(now - 100)) + ",\"validUntilMs\":" + quote(std::to_string(now + 3500000))
             : "\"session\":{\"mode\":\"exact\",\"sessionId\":\"session\"}")
      + '}';
}

std::string bindingJson(const std::string& id, const std::string& sub, const std::string& grp,
    const std::string& root, const std::string& uri, const std::string& scope, const std::string& eff = "allow") {
  return "{\"id\":" + quote(id) + ",\"revision\":\"1\",\"principal\":" + principalJson(false, sub)
      + ",\"groupId\":" + quote(grp) + ",\"resource\":{\"kind\":\"platform\",\"resourceDomain\":\"platform\",\"rootId\":"
      + quote(root) + ",\"uri\":" + quote(uri) + ",\"scopeKind\":" + quote(scope) + "},\"effect\":" + quote(eff)
      + ",\"validUntilMs\":" + quote(eff == "deny" ? "0" : std::to_string(wallMs() + 3500000)) + '}';
}

std::string groupJson(const std::string& id, const std::string& acts) {
  return "{\"id\":" + quote(id) + ",\"revision\":\"1\",\"displayName\":\"platform组\",\"description\":\"\",\"actions\":" + acts + '}';
}

std::string makePublication(const std::string& target, const std::string& pE, const std::string& mE,
    const std::string& compat, std::uint64_t prev, std::uint64_t seq, const std::string& grps, const std::string& bnds) {
  const std::string snap = "{\"schemaVersion\":\"1\",\"targetId\":" + quote(target) + ",\"policyEpoch\":" + quote(pE)
      + ",\"revision\":" + quote(std::to_string(prev + 1)) + ",\"catalog\":{\"schemaVersion\":\"1\",\"compatibilityId\":"
      + quote(compat) + "},\"groups\":[" + grps + "],\"bindings\":[" + bnds + "],\"retiredIds\":{\"groups\":[],\"bindings\":[]}}";
  return "{\"schemaVersion\":\"1\",\"targetId\":" + quote(target) + ",\"policyEpoch\":" + quote(pE)
      + ",\"managerEpoch\":" + quote(mE) + ",\"candidateId\":" + quote(kCandidate) + ",\"operationId\":"
      + quote(mE + ':' + std::to_string(seq)) + ",\"operationSequence\":" + quote(std::to_string(seq))
      + ",\"expectedRevision\":" + quote(std::to_string(prev)) + ",\"snapshot\":" + snap + '}';
}

// 构造受管 platform 域测试夹具，复用 Runtime 唯一 AuthorityRegistry。
struct PlatformFixture final {
  Token authority{}, ownerA{}, ownerB{};
  std::shared_ptr<AuthorityState> state;

  PlatformFixture() {
    state = std::make_shared<AuthorityState>();
    state->managed = std::make_shared<ManagedState>();
    auto& m = *state->managed;
    m.targetId = "target"; m.runtimeDomainId = "fixture-domain"; m.policyEpoch = kEpoch; m.managerEpoch = kManager;
    m.compatibilityId = "fixture-catalog"; m.trustedTime = true;
    m.limits.policyPublicationsPerSecond = 50; m.limits.policyPublicationBurst = 20;
    for (const char* act : {kActEnv, kActSecR, kActSecW, kActShell}) m.definitions.emplace(act, Definition{"platform", "", false, true});
    m.roots.push_back(FileSelector{"platform", "env-root", "env://ofsl", true});
    m.roots.push_back(FileSelector{"platform", "secret-root", "secret://ofsl", true});
    m.roots.push_back(FileSelector{"platform", "shell-root", "shell://ofsl", true});
    auto init = std::make_shared<Snapshot>();
    init->targetId = m.targetId; init->policyEpoch = kEpoch; init->revision = 1; init->compatibilityId = m.compatibilityId;
    m.snapshot = init;
    {
      std::lock_guard<std::mutex> lock(authorityRegistry().mutex);
      auto& reg = authorityRegistry();
      state->instance = reg.nextIdentity++;
      expectStatus(freshToken(&state->token), OFSN_OK, "夹具 token");
      reg.tokens.emplace(state->token, ActiveToken{TokenKind::Authority, state, {}, {}, {}});
      std::uint64_t len = 0;
      publishToken(state->token, authority.data(), &len);
    }
    ownerA = createOwner("subject-a"); ownerB = createOwner("subject-b");
  }
  ~PlatformFixture() { (void)ofsn_host_authority_shutdown_v1(authority.data(), authority.size()); }
  PlatformFixture(const PlatformFixture&) = delete;
  PlatformFixture& operator=(const PlatformFixture&) = delete;

  Token createOwner(const std::string& sub) const {
    const std::string in = "{\"schemaVersion\":\"1\",\"principal\":" + principalJson(true, sub) + ",\"resourceDomain\":\"platform\",\"maximumContexts\":\"8\"}";
    Token out{}; std::uint64_t len = 0;
    expectStatus(ofsn_resource_owner_create_managed_v1(authority.data(), authority.size(), u8(in.data()), in.size(), out.data(), out.size(), &len), OFSN_OK, "owner");
    return out;
  }
  ofsn_status_t publish(std::uint64_t prev, std::uint64_t seq, const std::string& grps, const std::string& bnds) const {
    const std::string pub = makePublication("target", kEpoch, kManager, "fixture-catalog", prev, seq, grps, bnds);
    std::array<std::uint8_t, 4096> out{}; std::uint64_t outLen = 0;
    return ofsn_policy_publish_v1(authority.data(), authority.size(), u8(pub.data()), pub.size(), out.data(), out.size(), &outLen);
  }
  ofsn_status_t issue(const Token& owner, Token* outG, const std::string& uri, const std::string& scopes, std::int32_t kind = OFSN_GRANT_SCOPE_EXACT) const {
    std::uint64_t len = 0, gen = 0;
    return ofsn_grant_issue_v1(authority.data(), authority.size(), owner.data(), owner.size(), uri.data(), uri.size(), kind,
        u8(scopes.data()), scopes.size(), wallMs() + 300000, outG->data(), outG->size(), &len, &gen);
  }
  ofsn_context_t* bindContext(const Token& owner, const Token& grant) const {
    ofsn_context_t* ctx = nullptr;
    expectStatus(ofsn_verified_context_bind_v1(authority.data(), authority.size(), owner.data(), owner.size(), grant.data(), grant.size(), 1, &ctx), OFSN_OK, "bind");
    check(ctx != nullptr, "ctx 非空");
    return ctx;
  }
};

struct LegacyContextGuard final {
  ofsn_context_t* ctx = nullptr;
  explicit LegacyContextGuard(const char* j) { expectStatus(ofsn_context_create_from_json(u8(j), std::strlen(j), &ctx), OFSN_OK, "legacy"); check(ctx != nullptr, "legacy 非空"); }
  ~LegacyContextGuard() { if (ctx) (void)ofsn_context_destroy(ctx); }
  LegacyContextGuard(const LegacyContextGuard&) = delete; LegacyContextGuard& operator=(const LegacyContextGuard&) = delete;
  const ofsn_context_t* get() const noexcept { return ctx; }
};

struct VerifiedContextGuard final {
  Token owner; ofsn_context_t* ctx = nullptr;
  VerifiedContextGuard(const Token& o, ofsn_context_t* c) noexcept : owner(o), ctx(c) {}
  ~VerifiedContextGuard() { if (ctx) (void)ofsn_verified_context_destroy_v1(owner.data(), owner.size(), &ctx); }
  VerifiedContextGuard(const VerifiedContextGuard&) = delete; VerifiedContextGuard& operator=(const VerifiedContextGuard&) = delete;
  const ofsn_context_t* get() const noexcept { return ctx; }
};

// 异常与结束路径均自动清理凭据，防止 Windows Credential Manager 测试残留。
struct SecretCleanupGuard final {
  const ofsn_context_t* ctx = nullptr; std::string svc, acct;
  SecretCleanupGuard(const ofsn_context_t* c, std::string s, std::string a) : ctx(c), svc(std::move(s)), acct(std::move(a)) {}
  ~SecretCleanupGuard() { if (ctx) { std::int32_t x = 0; (void)ofsn_secret_entry_remove(ctx, svc.data(), svc.size(), acct.data(), acct.size(), &x); } }
  SecretCleanupGuard(const SecretCleanupGuard&) = delete; SecretCleanupGuard& operator=(const SecretCleanupGuard&) = delete;
};

template <class Fn>
std::string probeJson(Fn&& fn, ofsn_status_t exp, const char* lbl) {
  std::uint64_t len = 0;
  ofsn_status_t st = fn(nullptr, 0, &len);
  if (exp != OFSN_OK) { expectStatus(st, exp, lbl); return {}; }
  check((st == OFSN_OK || st == OFSN_ERR_BUFFER_TOO_SMALL) && len > 0, lbl);
  std::string out(static_cast<std::size_t>(len), '\0');
  st = fn(reinterpret_cast<std::uint8_t*>(out.data()), len, &len);
  expectStatus(st, OFSN_OK, lbl);
  out.resize(static_cast<std::size_t>(len));
  return out;
}

std::string readManagedEnvVar(const ofsn_context_t* ctx, const char* name, ofsn_status_t exp) {
  const ofsl::platform::OptionalQueryOptions q{};
  return probeJson([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
    return ofsl::platform::environmentReadVariable(ctx, name, std::strlen(name), q, b, c, l);
  }, exp, "environmentReadVariable");
}

std::string readCAbiEnvVar(const ofsn_context_t* ctx, const char* name, const char* qJson, ofsn_status_t exp) {
  return probeJson([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
    return ofsn_environment_variable_read(ctx, name, std::strlen(name), u8(qJson), std::strlen(qJson), b, c, l);
  }, exp, "ofsn_environment_variable_read");
}

std::string resolveAppDir(const ofsn_context_t* ctx, std::int32_t kind, const char* appId, ofsn_status_t exp) {
  return probeJson([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
    return ofsn_app_directory_resolve(ctx, kind, appId, std::strlen(appId), u8("null"), 4, b, c, l);
  }, exp, "ofsn_app_directory_resolve");
}

void assertSecretDeniedAll(const ofsn_context_t* ctx, const char* svc, const char* acct, const char* lbl) {
  const std::uint8_t sec[3] = {'a', 'b', 'c'}; std::uint8_t buf[32]{}; std::uint64_t len = 0; std::int32_t p = 0, d = 0;
  expectStatus(ofsn_secret_entry_set(ctx, svc, std::strlen(svc), acct, std::strlen(acct), sec, sizeof(sec)), OFSN_ERR_PERMISSION_DENIED, lbl);
  expectStatus(ofsn_secret_entry_get(ctx, svc, std::strlen(svc), acct, std::strlen(acct), buf, sizeof(buf), &len, &p), OFSN_ERR_PERMISSION_DENIED, lbl);
  expectStatus(ofsn_secret_entry_remove(ctx, svc, std::strlen(svc), acct, std::strlen(acct), &d), OFSN_ERR_PERMISSION_DENIED, lbl);
}

void verifyOp(const ofsn_context_t* ctx, const char* act, const char* uri, ofsn_status_t exp, const char* lbl) {
  expectStatus(verifyPlatformManagedOperation(ctx, act, std::strlen(act), uri, std::strlen(uri)), exp, lbl);
}

void testLegacyContextFailClosed() {
  LegacyContextGuard legacy("[\"platform.environment.variable.read\",\"secret_store.secret.write\",\"secret_store.secret.read\",\"app_shell.shell.open\"]");
  std::int32_t allowed = -1;
  expectStatus(ofsn_context_has_permission(legacy.get(), "platform.environment.variable.read", 34, &allowed), OFSN_OK, "has_permission hit");
  check(allowed == 1, "has_permission hit==1");
  expectStatus(ofsn_context_has_permission(legacy.get(), "platform.unknown", 16, &allowed), OFSN_OK, "has_permission miss");
  check(allowed == 0, "has_permission miss==0");
  expectStatus(ofsn_context_has_permission(legacy.get(), "", 0, &allowed), OFSN_ERR_INVALID_ARG, "has_permission empty -2");
  (void)readCAbiEnvVar(legacy.get(), "OFSL_APP_SEC_TEST", "null", OFSN_ERR_PERMISSION_DENIED);
  assertSecretDeniedAll(legacy.get(), "svc_a", "acct_1", "legacy SecretStore -9");
  expectStatus(ofsn_shell_uri_open(legacy.get(), "https://example.com", 19), OFSN_ERR_PERMISSION_DENIED, "legacy ShellOpen -9");
  VerifiedPrincipalIdentityView view{};
  expectStatus(borrowVerifiedPrincipalIdentity(legacy.get(), &view), OFSN_ERR_PERMISSION_DENIED, "legacy borrow -9");
  expectStatus(borrowVerifiedPrincipalIdentity(nullptr, &view), OFSN_ERR_PERMISSION_DENIED, "nullptr ctx -9");
  expectStatus(borrowVerifiedPrincipalIdentity(legacy.get(), nullptr), OFSN_ERR_NULL_PTR, "nullptr out -1");
}

void testManagedPolicyEnvironment() {
  PlatformFixture f;
  const std::string g1 = groupJson(kGroup1, kScopesEnv);
  const std::string allowSub = bindingJson(kBind1, "subject-a", kGroup1, "env-root", "env://ofsl", "subtree");
  expectStatus(f.publish(1, 1, g1, allowSub), OFSN_OK, "发布 env allow");

  Token gExact{}, gPath{}, gSub{};
  expectStatus(f.issue(f.ownerA, &gExact, "env://ofsl/OFSL_APP_DEMO", kScopesEnv), OFSN_OK, "exact grant");
  VerifiedContextGuard cExact(f.ownerA, f.bindContext(f.ownerA, gExact));
  verifyOp(cExact.get(), kActEnv, "env://ofsl/OFSL_APP_DEMO", OFSN_OK, "env://ofsl/OFSL_APP_DEMO allow");
  check(readManagedEnvVar(cExact.get(), "OFSL_APP_DEMO", OFSN_OK).find("\"name\":\"OFSL_APP_DEMO\"") != std::string::npos, "OFSL_APP_DEMO");

  expectStatus(f.issue(f.ownerA, &gPath, "env://ofsl/PATH", kScopesEnv), OFSN_ERR_PERMISSION_DENIED, "PATH grant -9");
  for (const char* sensEnv : {"APP_SECRET", "OFSL_APP_TOKEN", "OPENFSN_APP_KEY", "APP_PASSWORD",
      "APP_PASSWD", "APP_CREDENTIAL", "APP_AUTH_TOKEN", "APP_COOKIE", "APP_PRIVATE"}) {
    const std::string sensUri = std::string("env://ofsl/") + sensEnv;
    expectStatus(f.issue(f.ownerA, &gPath, sensUri, kScopesEnv), OFSN_ERR_PERMISSION_DENIED, "敏感词 env grant -9");
  }
  expectStatus(f.issue(f.ownerA, &gSub, "env://ofsl", kScopesEnv, OFSN_GRANT_SCOPE_SUBTREE), OFSN_OK, "subtree grant");
  VerifiedContextGuard cSub(f.ownerA, f.bindContext(f.ownerA, gSub));
  verifyOp(cSub.get(), kActEnv, "env://ofsl/PATH", OFSN_ERR_PERMISSION_DENIED, "PATH verify -9");
  (void)readManagedEnvVar(cSub.get(), "PATH", OFSN_ERR_PERMISSION_DENIED);
  for (const char* sensEnv : {"APP_SECRET", "app_secret", "OFSL_APP_TOKEN", "OPENFSN_APP_KEY",
      "APP_PASSWORD", "APP_PASSWD", "APP_CREDENTIAL", "APP_AUTH", "APP_COOKIE", "APP_PRIVATE"}) {
    verifyOp(cSub.get(), kActEnv, std::string("env://ofsl/").append(sensEnv).c_str(), OFSN_ERR_PERMISSION_DENIED, "敏感词 env verify -9");
    (void)readManagedEnvVar(cSub.get(), sensEnv, OFSN_ERR_PERMISSION_DENIED);
  }

  const std::string denyDemo = bindingJson(kBind2, "subject-a", kGroup1, "env-root", "env://ofsl/OFSL_APP_DEMO", "exact", "deny");
  expectStatus(f.publish(2, 2, g1, allowSub + ',' + denyDemo), OFSN_OK, "发布 env deny");
  verifyOp(cExact.get(), kActEnv, "env://ofsl/OFSL_APP_DEMO", OFSN_ERR_PERMISSION_DENIED, "deny 阻断已有上下文");
  verifyOp(cSub.get(), kActEnv, "env://ofsl/OFSL_APP_DEMO", OFSN_ERR_PERMISSION_DENIED, "deny 阻断 subtree 上下文");
#if defined(_WIN32)
  verifyOp(cSub.get(), kActEnv, "env://ofsl/ofsl_app_demo", OFSN_ERR_PERMISSION_DENIED, "Win 小写别名禁止绕过 deny");
  (void)readManagedEnvVar(cSub.get(), "ofsl_app_demo", OFSN_ERR_PERMISSION_DENIED);
#endif
  expectStatus(ofsn_context_check_authorization_route_v1(cExact.get(), OFSN_AUTHORIZATION_ROUTE_MANAGED_R1), OFSN_ERR_PERMISSION_DENIED, "deny 失活");
  expectStatus(f.issue(f.ownerA, &gPath, "env://ofsl/OFSL_APP_DEMO", kScopesEnv), OFSN_ERR_PERMISSION_DENIED, "deny 阻断新签发");
}

void testManagedPolicySecretStoreAndIsolation() {
  PlatformFixture f;
  const std::string g1 = groupJson(kGroup1, kScopesSec);
  const std::string allowA = bindingJson(kBind1, "subject-a", kGroup1, "secret-root", "secret://ofsl/svc_a/acct_1", "exact");
  const std::string allowB = bindingJson(kBind2, "subject-b", kGroup1, "secret-root", "secret://ofsl/svc_a/acct_1", "exact");
  expectStatus(f.publish(1, 1, g1, allowA + ',' + allowB), OFSN_OK, "发布 SecretStore 策略");

  Token grantA{}, grantB{};
  expectStatus(f.issue(f.ownerA, &grantA, "secret://ofsl/svc_a/acct_1", kScopesSec), OFSN_OK, "A grant");
  expectStatus(f.issue(f.ownerB, &grantB, "secret://ofsl/svc_a/acct_1", kScopesSec), OFSN_OK, "B grant");
  VerifiedContextGuard ctxA(f.ownerA, f.bindContext(f.ownerA, grantA)), ctxB(f.ownerB, f.bindContext(f.ownerB, grantB));

  VerifiedPrincipalIdentityView vA{}, vB{};
  expectStatus(borrowVerifiedPrincipalIdentity(ctxA.get(), &vA), OFSN_OK, "A 身份");
  expectStatus(borrowVerifiedPrincipalIdentity(ctxB.get(), &vB), OFSN_OK, "B 身份");
  check(std::string_view(vA.subjectId, vA.subjectIdLen) == "subject-a", "A subject");
  check(std::string_view(vB.subjectId, vB.subjectIdLen) == "subject-b", "B subject");

  verifyOp(ctxA.get(), kActSecW, "secret://ofsl/svc_a/acct_1", OFSN_OK, "A write allow");
  verifyOp(ctxA.get(), kActSecR, "secret://ofsl/svc_a/acct_1", OFSN_OK, "A read allow");
  assertSecretDeniedAll(ctxA.get(), "svc_b", "acct_1", "越权 svc_b/acct_1");
  assertSecretDeniedAll(ctxA.get(), "svc_a", "acct_2", "越权 svc_a/acct_2");

  const std::uint8_t secA[] = {'s', 'e', 'c', '-', 'A'};
  std::uint8_t buf[64]{}; std::uint64_t rLen = 0; std::int32_t present = 0;
#if defined(_WIN32)
  {
    SecretCleanupGuard cleanA(ctxA.get(), "svc_a", "acct_1"), cleanB(ctxB.get(), "svc_a", "acct_1");
    const std::uint8_t secB[] = {'s', 'e', 'c', '-', 'B', '2'};
    expectStatus(ofsn_secret_entry_set(ctxA.get(), "svc_a", 5, "acct_1", 6, secA, sizeof(secA)), OFSN_OK, "A set");
    expectStatus(ofsn_secret_entry_get(ctxA.get(), "svc_a", 5, "acct_1", 6, buf, sizeof(buf), &rLen, &present), OFSN_OK, "A get");
    check(present == 1 && rLen == sizeof(secA) && std::memcmp(buf, secA, sizeof(secA)) == 0, "A 一致");
    expectStatus(ofsn_secret_entry_get(ctxB.get(), "svc_a", 5, "acct_1", 6, buf, sizeof(buf), &rLen, &present), OFSN_OK, "B get");
    check(present == 0 && rLen == 0, "B 隔离");
    expectStatus(ofsn_secret_entry_set(ctxB.get(), "svc_a", 5, "acct_1", 6, secB, sizeof(secB)), OFSN_OK, "B set");
    expectStatus(ofsn_secret_entry_get(ctxA.get(), "svc_a", 5, "acct_1", 6, buf, sizeof(buf), &rLen, &present), OFSN_OK, "A 复读");
    check(present == 1 && rLen == sizeof(secA) && std::memcmp(buf, secA, sizeof(secA)) == 0, "A/B 无污染");
  }
#else
  {
    std::int32_t del = 0;
    const auto s1 = ofsn_secret_entry_set(ctxA.get(), "svc_a", 5, "acct_1", 6, secA, sizeof(secA));
    const auto s2 = ofsn_secret_entry_get(ctxA.get(), "svc_a", 5, "acct_1", 6, buf, sizeof(buf), &rLen, &present);
    const auto s3 = ofsn_secret_entry_remove(ctxA.get(), "svc_a", 5, "acct_1", 6, &del);
    for (auto st : {s1, s2, s3}) check(st == OFSN_OK || st == OFSN_SECRET_STORE_ERR_HEADLESS_SESSION || st == OFSN_SECRET_STORE_ERR_SECRET_STORE_UNAVAILABLE, "Linux 无头受控返回");
  }
#endif

  std::uint64_t revGen = 0;
  expectStatus(ofsn_grant_revoke_v1(f.authority.data(), f.authority.size(), grantA.data(), grantA.size(), 1, &revGen), OFSN_OK, "revoke A");
  assertSecretDeniedAll(ctxA.get(), "svc_a", "acct_1", "撤销 grant 拒绝 -9");
  expectStatus(borrowVerifiedPrincipalIdentity(ctxA.get(), &vA), OFSN_ERR_PERMISSION_DENIED, "撤销身份 -9");
  expectStatus(ofsn_host_authority_shutdown_v1(f.authority.data(), f.authority.size()), OFSN_OK, "shutdown");
  assertSecretDeniedAll(ctxB.get(), "svc_a", "acct_1", "关闭 authority 拒绝 -9");
  expectStatus(borrowVerifiedPrincipalIdentity(ctxB.get(), &vB), OFSN_ERR_PERMISSION_DENIED, "关闭身份 -9");
}

#if defined(_WIN32)
void testWindowsRealSecretStoreEndToEnd() {
  PlatformFixture f;
  const std::string svc = "ofsl_test_v215_sec", acct = "acct_" + std::to_string(GetCurrentProcessId());
  const std::string uri = "secret://ofsl/" + svc + "/" + acct;
  const std::string g1 = groupJson(kGroup1, kScopesSec);
  expectStatus(f.publish(1, 1, g1, bindingJson(kBind1, "subject-a", kGroup1, "secret-root", uri, "exact") + ','
      + bindingJson(kBind2, "subject-b", kGroup1, "secret-root", uri, "exact")), OFSN_OK, "Win 真机策略");

  Token gA{}, gB{};
  expectStatus(f.issue(f.ownerA, &gA, uri, kScopesSec), OFSN_OK, "A grant");
  expectStatus(f.issue(f.ownerB, &gB, uri, kScopesSec), OFSN_OK, "B grant");
  VerifiedContextGuard cA(f.ownerA, f.bindContext(f.ownerA, gA)), cB(f.ownerB, f.bindContext(f.ownerB, gB));
  SecretCleanupGuard cleanA(cA.get(), svc, acct), cleanB(cB.get(), svc, acct);

  const std::array<std::uint8_t, 7> sec{0x01u, 0x00u, 0xFEu, 'v', '2', '1', '5'};
  expectStatus(ofsn_secret_entry_set(cA.get(), svc.data(), svc.size(), acct.data(), acct.size(), sec.data(), sec.size()), OFSN_OK, "Win set");

  std::array<std::uint8_t, 3> tiny{}; std::array<std::uint8_t, 64> buf{}; std::uint64_t outLen = 0; std::int32_t pres = 0, del = -1;
  expectStatus(ofsn_secret_entry_get(cA.get(), svc.data(), svc.size(), acct.data(), acct.size(), tiny.data(), tiny.size(), &outLen, &pres), OFSN_ERR_BUFFER_TOO_SMALL, "短缓冲");
  check(pres == 1 && outLen == sec.size(), "短缓冲长度");
  expectStatus(ofsn_secret_entry_get(cA.get(), svc.data(), svc.size(), acct.data(), acct.size(), buf.data(), buf.size(), &outLen, &pres), OFSN_OK, "Win get");
  check(pres == 1 && outLen == sec.size() && std::memcmp(buf.data(), sec.data(), sec.size()) == 0, "Win 读回一致");
  expectStatus(ofsn_secret_entry_get(cB.get(), svc.data(), svc.size(), acct.data(), acct.size(), buf.data(), buf.size(), &outLen, &pres), OFSN_OK, "B 隔离 get");
  check(pres == 0 && outLen == 0, "B 读不到");
  expectStatus(ofsn_secret_entry_remove(cA.get(), svc.data(), svc.size(), acct.data(), acct.size(), &del), OFSN_OK, "delete 1");
  check(del == 1, "del==1");
  expectStatus(ofsn_secret_entry_get(cA.get(), svc.data(), svc.size(), acct.data(), acct.size(), buf.data(), buf.size(), &outLen, &pres), OFSN_OK, "删后 get");
  check(pres == 0 && outLen == 0, "present==0");
  expectStatus(ofsn_secret_entry_remove(cA.get(), svc.data(), svc.size(), acct.data(), acct.size(), &del), OFSN_OK, "delete 2");
  check(del == 0, "del==0");

  // 边界实测：2561 B 与 16384 B 分片读写，以及 16384 B 同 key 覆写为 7 B 后删除归零。
  auto roundTrip = [&](std::size_t n, std::uint8_t seed, const char* lbl) {
    std::vector<std::uint8_t> pay(n), got(n);
    for (std::size_t i = 0; i < n; ++i) pay[i] = static_cast<std::uint8_t>((i * 31u + seed) & 0xFFu);
    expectStatus(ofsn_secret_entry_set(cA.get(), svc.data(), svc.size(), acct.data(), acct.size(), pay.data(), pay.size()), OFSN_OK, lbl);
    expectStatus(ofsn_secret_entry_get(cA.get(), svc.data(), svc.size(), acct.data(), acct.size(), tiny.data(), tiny.size(), &outLen, &pres), OFSN_ERR_BUFFER_TOO_SMALL, lbl);
    check(pres == 1 && outLen == n, lbl);
    expectStatus(ofsn_secret_entry_get(cA.get(), svc.data(), svc.size(), acct.data(), acct.size(), got.data(), got.size(), &outLen, &pres), OFSN_OK, lbl);
    check(pres == 1 && outLen == n && std::memcmp(got.data(), pay.data(), n) == 0, lbl);
  };
  roundTrip(2561u, 11u, "Win 2561B 分片");
  roundTrip(16384u, 29u, "Win 16384B 分片");
  expectStatus(ofsn_secret_entry_get(cB.get(), svc.data(), svc.size(), acct.data(), acct.size(), buf.data(), buf.size(), &outLen, &pres), OFSN_OK, "16KiB B隔离");
  check(pres == 0 && outLen == 0, "16KiB B读不到");
  expectStatus(ofsn_secret_entry_set(cA.get(), svc.data(), svc.size(), acct.data(), acct.size(), sec.data(), sec.size()), OFSN_OK, "16KiB 覆写 7B");
  expectStatus(ofsn_secret_entry_get(cA.get(), svc.data(), svc.size(), acct.data(), acct.size(), buf.data(), buf.size(), &outLen, &pres), OFSN_OK, "覆写后读 7B");
  check(pres == 1 && outLen == sec.size() && std::memcmp(buf.data(), sec.data(), sec.size()) == 0, "覆写 7B 一致");
  expectStatus(ofsn_secret_entry_remove(cA.get(), svc.data(), svc.size(), acct.data(), acct.size(), &del), OFSN_OK, "覆写后删");
  check(del == 1, "覆写后 del==1");
  expectStatus(ofsn_secret_entry_get(cA.get(), svc.data(), svc.size(), acct.data(), acct.size(), buf.data(), buf.size(), &outLen, &pres), OFSN_OK, "覆写删后 get");
  check(pres == 0 && outLen == 0, "覆写删后 present==0");

  // Windows Credential Manager TargetName 大小写不敏感：验证大小写仅不同的 service/account 互不碰撞。
  Token gSub{};
  PlatformFixture fCase;
  expectStatus(fCase.publish(1, 1, g1, bindingJson(kBind1, "subject-a", kGroup1, "secret-root", "secret://ofsl", "subtree")), OFSN_OK, "Win 大小写策略");
  expectStatus(fCase.issue(fCase.ownerA, &gSub, "secret://ofsl", kScopesSec, OFSN_GRANT_SCOPE_SUBTREE), OFSN_OK, "Win 大小写 grant");
  VerifiedContextGuard cCase(fCase.ownerA, fCase.bindContext(fCase.ownerA, gSub));
  const std::string svcUpper = "OfslCaseSvc_" + std::to_string(GetCurrentProcessId());
  const std::string svcLower = "ofslcasesvc_" + std::to_string(GetCurrentProcessId());
  const std::string acctUpper = "AcctOne", acctLower = "acctone";
  SecretCleanupGuard c1(cCase.get(), svcUpper, acctUpper), c2(cCase.get(), svcLower, acctUpper), c3(cCase.get(), svcUpper, acctLower);
  const std::array<std::uint8_t, 5> v1{'c', 'a', 's', 'e', '1'}, v2{'c', 'a', 's', 'e', '2'}, v3{'c', 'a', 's', 'e', '3'};
  expectStatus(ofsn_secret_entry_set(cCase.get(), svcUpper.data(), svcUpper.size(), acctUpper.data(), acctUpper.size(), v1.data(), v1.size()), OFSN_OK, "case set 1");
  expectStatus(ofsn_secret_entry_set(cCase.get(), svcLower.data(), svcLower.size(), acctUpper.data(), acctUpper.size(), v2.data(), v2.size()), OFSN_OK, "case set 2");
  expectStatus(ofsn_secret_entry_set(cCase.get(), svcUpper.data(), svcUpper.size(), acctLower.data(), acctLower.size(), v3.data(), v3.size()), OFSN_OK, "case set 3");

  auto assertCaseVal = [&](const std::string& s, const std::string& a, const std::array<std::uint8_t, 5>& exp, const char* lbl) {
    expectStatus(ofsn_secret_entry_get(cCase.get(), s.data(), s.size(), a.data(), a.size(), buf.data(), buf.size(), &outLen, &pres), OFSN_OK, lbl);
    check(pres == 1 && outLen == exp.size() && std::memcmp(buf.data(), exp.data(), exp.size()) == 0, lbl);
  };
  assertCaseVal(svcUpper, acctUpper, v1, "Win 大小写读回 1");
  assertCaseVal(svcLower, acctUpper, v2, "Win 大小写读回 2");
  assertCaseVal(svcUpper, acctLower, v3, "Win 大小写读回 3");
  expectStatus(ofsn_secret_entry_remove(cCase.get(), svcLower.data(), svcLower.size(), acctUpper.data(), acctUpper.size(), &del), OFSN_OK, "case remove 2");
  check(del == 1, "case remove 2 del==1");
  assertCaseVal(svcUpper, acctUpper, v1, "Win 大小写删 2 后 1 仍存在");
  assertCaseVal(svcUpper, acctLower, v3, "Win 大小写删 2 后 3 仍存在");
}
#endif

void testManagedPolicyShellOpen() {
  PlatformFixture f;
  expectStatus(f.publish(1, 1, groupJson(kGroup1, "[\"app_shell.shell.open\"]"),
      bindingJson(kBind1, "subject-a", kGroup1, "shell-root", "shell://ofsl/https", "exact") + ','
      + bindingJson(kBind2, "subject-a", kGroup1, "shell-root", "shell://ofsl/mailto", "exact")), OFSN_OK, "Shell 策略");
  Token gShell{}, gMail{};
  expectStatus(f.issue(f.ownerA, &gShell, "shell://ofsl/https", "[\"app_shell.shell.open\"]"), OFSN_OK, "Shell grant");
  expectStatus(f.issue(f.ownerA, &gMail, "shell://ofsl/mailto", "[\"app_shell.shell.open\"]"), OFSN_OK, "Mailto grant");
  VerifiedContextGuard cShell(f.ownerA, f.bindContext(f.ownerA, gShell));
  VerifiedContextGuard cMail(f.ownerA, f.bindContext(f.ownerA, gMail));

  // 仅测 Runtime allow 路径，不在自动化测试中真正拉起外部浏览器窗口。
  verifyOp(cShell.get(), kActShell, "shell://ofsl/https", OFSN_OK, "https allow");
  verifyOp(cMail.get(), kActShell, "shell://ofsl/mailto", OFSN_OK, "mailto allow");
  expectStatus(ofsn_shell_uri_open(cShell.get(), "mailto:test@example.com", 23), OFSN_ERR_PERMISSION_DENIED, "mailto -9");
  expectStatus(ofsn_shell_uri_open(cShell.get(), "http://example.com", 18), OFSN_ERR_PERMISSION_DENIED, "http -9");
  for (const char* bad : {"file:///etc/passwd", "file:///C:/Windows/System32/cmd.exe", "javascript:alert(1)",
      "data:text/html,hi", "cmd:calc", "ms-msdt:/id", "https://example.com/\r\nfoo", "https://example.com/\tbar",
      "https://example.com/?q=\"evil\"", "https://example.com/a\\b", "https://example.com/<tag>",
      "https://example.com/`cmd`", "https://example.com/\xC2\x85", "https://example.com/\xE2\x80\xAE",
      "https://example.com/\xE2\x81\xA6", "mailto:test@example.com?attach=/etc/passwd",
      "mailto:test@example.com?subject=hi&ATTACHMENT=secret.txt", "mailto:test@example.com?%61ttach=secret", ""}) {
    expectStatus(ofsn_shell_uri_open(cShell.get(), bad, std::strlen(bad)), OFSN_APP_SHELL_ERR_URI_SCHEME_DENIED, "高危 URI -4006");
    expectStatus(ofsn_shell_uri_open(cMail.get(), bad, std::strlen(bad)), OFSN_APP_SHELL_ERR_URI_SCHEME_DENIED, "Mailto 授权下高危 URI -4006");
  }
  const std::string overlong = "https://example.com/" + std::string(4080, 'a');
  expectStatus(ofsn_shell_uri_open(cShell.get(), overlong.data(), overlong.size()), OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE, "URI > 4096B");
}

void testProcessInfoWhitelistAndRedaction() {
  LegacyContextGuard emptyCtx("[]"), procCtx("[\"platform.process.read\"]");
  (void)probeJson([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) { return ofsn_process_info(emptyCtx.get(), u8("null"), 4, b, c, l); }, OFSN_ERR_PERMISSION_DENIED, "ProcessInfo 缺权");
  (void)probeJson([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) { return ofsn_process_info(procCtx.get(), u8("{\"maxAgeMs\":1}"), 14, b, c, l); }, OFSN_ERR_INVALID_ARG, "ProcessInfo maxAgeMs");
  const std::string out = probeJson([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) { return ofsn_process_info(procCtx.get(), u8("null"), 4, b, c, l); }, OFSN_OK, "ProcessInfo");

  const auto root = parse(u8(out.data()), out.size(), 65536, 16, 262144, true);
  const std::uint64_t expSrc =
#if defined(_WIN32)
      static_cast<std::uint64_t>(OFSN_PLATFORM_SOURCE_WINDOWS);
#else
      static_cast<std::uint64_t>(OFSN_PLATFORM_SOURCE_LINUX);
#endif
  check(jsonUInt64(root.at("meta").at("source")) == expSrc, "meta.source");
  const auto& data = root.at("data");
  const auto& pid = data.at("processId").string();
  check(!pid.empty(), "pid 非空");
  for (char c : pid) check(c >= '0' && c <= '9', "pid 数字");
  const auto& exe = data.at("executableName").string(), cwd = data.at("workingDirectoryName").string();
  check(!exe.empty() && exe.find('/') == std::string::npos && exe.find('\\') == std::string::npos, "exe 无分隔符");
  check(!cwd.empty() && cwd.find('/') == std::string::npos && cwd.find('\\') == std::string::npos && cwd.find(':') == std::string::npos, "cwd 无绝对路径");
  bool hasM = false, hasR = false;
  for (const auto& item : data.at("whitelistedArguments").array) {
    const auto& arg = item.string();
    if (arg == "--ofsl-app-mode=test") hasM = true;
    if (arg == "--app-region=cn") hasR = true;
    check(arg.find("LEAK_ME") == std::string::npos && arg.find("NO_LEAK") == std::string::npos, "arg 无令牌");
  }
  check(hasM && hasR && out.find("LEAK_ME") == std::string::npos && out.find("NO_LEAK") == std::string::npos, "ProcessInfo 防泄漏");
  std::printf("PROCESS_INFO_JSON=%s\n", out.c_str());
}

void testAppDirectoryExtendedKinds() {
  LegacyContextGuard emptyCtx("[]"), dirCtx("[\"platform.directory.read\"]");
  for (std::int32_t k = 1; k <= 12; ++k) {
    const std::string json = resolveAppDir(dirCtx.get(), k, "demo.app-v215", OFSN_OK);
    const auto parsed = parse(u8(json.data()), json.size(), 65536, 16, 262144, true);
    const auto& p = parsed.at("data").at("path").string();
    check(!p.empty() && p.find("..") == std::string::npos, "AppDirectory 非空无 ..");
    if (k <= 5) check(p.find("OpenFSN") != std::string::npos && p.find("demo.app-v215") != std::string::npos, "AppDirectory(1..5)");
#if defined(_WIN32)
    else check(p.size() >= 3 && p[1] == ':' && (p[2] == '\\' || p[2] == '/'), "Win 绝对路径");
#else
    else check(p[0] == '/', "POSIX 绝对路径");
#endif
  }
  (void)resolveAppDir(dirCtx.get(), 13, "demo.app-v215", OFSN_ERR_INVALID_ARG);
  (void)resolveAppDir(emptyCtx.get(), 6, "demo.app-v215", OFSN_ERR_PERMISSION_DENIED);
}

#include "platform_app_capabilities_security_regressions.inc"

}  // namespace

int main() {
  try {
    testLegacyContextFailClosed();
    testManagedPolicyEnvironment();
    testManagedPolicySecretStoreAndIsolation();
#if defined(_WIN32)
    testWindowsRealSecretStoreEndToEnd();
#endif
    testManagedPolicyShellOpen();
    testProcessInfoWhitelistAndRedaction();
    testAppDirectoryExtendedKinds();
    testPayloadHardLimits();
    testPublicCAbiManagedPlatformEndToEnd();
    testP22Regressions();
    std::printf("PLATFORM_APP_CAPABILITIES_SECURITY_OK\n");
    return 0;
  } catch (const Failure& f) {
    std::fprintf(stderr, "未捕获 policy::Failure status=%d\n", f.status);
    return 1;
  } catch (const std::exception& ex) {
    std::fprintf(stderr, "%s\n", ex.what());
    return 1;
  }
}
