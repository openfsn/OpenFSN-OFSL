// @aiep ofsl-plan-0005-filesystem-original-chain-cross-platform#feature/filesystem-security
#include "ofsn_authority.h"
#include "ofsn_authority_internal.hpp"
#include "ofsn_authority_state.hpp"
#include "functionalAuthority.hpp"

#include <algorithm>
#include <array>
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <limits>
#include <stdexcept>
#include <string_view>
#include <utility>
#if !defined(__EMSCRIPTEN__)
#include <atomic>
#include <condition_variable>
#include <mutex>
#include <thread>
#endif

namespace {
using ofsl::test::bindFunctionalAuthority;
using ofsl::test::Token;
using ofsl::test::expectStatus;
using ofsl::test::check;
using ofsl::test::rejected;
using ofsl::test::sentinelToken;
using ofsl::test::zero;
using ofsl::test::sentinelContext;
using ofsl::test::nowMs;
using ofsl::test::Mutation;
using ofsl::test::mutate;
using ofsl::test::unchanged;
using ofsl::test::cleanup;
using ofsl::test::ResourceCommit;
using ofsl::test::mutateAndPublish;
using ofsl::runtime::OperationTicket;
using ofsl::runtime::ResourceReservation;
constexpr std::string_view uri = "datafile://root/a";
constexpr std::string_view scope = "filesystem.read";
constexpr std::string_view scopes = "[\"filesystem.read\"]";

Token authority() {
  Token value{};
  uint64_t length = 777;
  expectStatus(bindFunctionalAuthority(value.data(), value.size(), &length), OFSN_OK,
      "同一Runtime功能bootstrap签发authority");
  check(length == value.size() && !zero(value), "authority必须为完整非零Token32");
  return value;
}
ofsn_status_t createOwner(const Token& auth, uint64_t maximum, uint8_t* out, uint64_t capacity, uint64_t* length) {
  return ofsn_resource_owner_create_v1(auth.data(), auth.size(), "subject", 7,
      "filesystem", 10, maximum, out, capacity, length);
}
Token owner(const Token& auth, uint64_t maximum = 64) {
  Token value{};
  uint64_t length = 777;
  expectStatus(createOwner(auth, maximum, value.data(), value.size(), &length), OFSN_OK, "签发owner");
  check(length == value.size() && !zero(value), "owner必须为完整非零Token32");
  return value;
}
ofsn_status_t issue(const Token& auth, const Token& own, std::string_view requestedURI,
    int32_t kind, uint64_t expiry, uint8_t* out, uint64_t capacity, uint64_t* length, uint64_t* generation) {
  return ofsn_grant_issue_v1(auth.data(), auth.size(), own.data(), own.size(),
      requestedURI.data(), requestedURI.size(), kind, reinterpret_cast<const uint8_t*>(scopes.data()),
      scopes.size(), expiry, out, capacity, length, generation);
}
Token grant(const Token& auth, const Token& own, int32_t kind = OFSN_GRANT_SCOPE_EXACT,
    std::string_view requestedURI = uri, uint64_t expiry = 0) {
  Token value{};
  uint64_t length = 777;
  uint64_t generation = 777;
  expectStatus(issue(auth, own, requestedURI, kind, expiry, value.data(), value.size(), &length, &generation),
      OFSN_OK, "签发grant");
  check(length == value.size() && generation == 1 && !zero(value), "新grant完整发布且generation=1");
  return value;
}
ofsn_status_t bindContext(const Token& auth, const Token& own, const Token& permission,
    uint64_t generation, ofsn_context_t** out) {
  return ofsn_verified_context_bind_v1(auth.data(), auth.size(), own.data(), own.size(),
      permission.data(), permission.size(), generation, out);
}
ofsn_context_t* context(const Token& auth, const Token& own, const Token& permission) {
  ofsn_context_t* value = nullptr;
  expectStatus(bindContext(auth, own, permission, 1, &value), OFSN_OK, "创建可信Context");
  check(value != nullptr, "可信Context不得为空");
  return value;
}
void destroy(const Token& own, ofsn_context_t*& value) {
  expectStatus(ofsn_verified_context_destroy_v1(own.data(), own.size(), &value), OFSN_OK, "销毁可信Context");
  check(value == nullptr, "销毁成功清调用方指针");
}
void shutdown(Token& auth) {
  expectStatus(ofsn_host_authority_shutdown_v1(auth.data(), auth.size()), OFSN_OK, "关闭authority");
  check(zero(auth), "authority关闭成功清零");
}
void generationExhaustionVector() {
  auto auth = authority();
  const auto own = owner(auth);
  auto permission = grant(auth, own);
  const auto stale = permission;
  std::shared_ptr<ofsl::runtime::GrantState> state;
  {
    std::lock_guard lock(ofsl::runtime::authorityRegistry().mutex);
    state = ofsl::runtime::findGrant(permission.data());
    state->generation = (std::numeric_limits<uint64_t>::max)();
  }
  uint64_t generation = 0;
  expectStatus(ofsn_grant_revoke_v1(auth.data(), auth.size(), permission.data(), permission.size(),
      (std::numeric_limits<uint64_t>::max)(), &generation), OFSN_OK, "代次耗尽仍须完成撤销");
  check(!state->alive && generation == (std::numeric_limits<uint64_t>::max)(), "终态代次不得回绕");
  ofsn_context_t* ctx = sentinelContext();
  rejected(bindContext(auth, own, stale, generation, &ctx), "耗尽旧token不能重建Context");
  shutdown(auth);
}
ofsn_status_t begin(const Token& own, const ofsn_context_t* ctx, OperationTicket* out,
    std::string_view requestedURI = uri, std::string_view requestedScope = scope) {
  return ofsl::runtime::beginOperation(own.data(), own.size(), ctx, requestedURI, requestedScope, out);
}
void resourceCommitVectors() {
  auto auth = authority();
  auto own = owner(auth);
  auto permission = grant(auth, own);
  auto ctx = context(auth, own, permission);
  ResourceReservation reservation;
  expectStatus(ofsl::runtime::reserveResource(own.data(), own.size(), 1, &reservation), OFSN_OK,
      "提交前预留所有资源发布能力");
  Token unpublished{};
  {
    std::lock_guard lock(ofsl::runtime::authorityRegistry().mutex);
    const auto pending = ofsl::runtime::findOwner(own.data())->resources.front();
    check(pending->token.size() == unpublished.size(), "prepare已完成完整CSPRNG token");
    std::copy(pending->token.begin(), pending->token.end(), unpublished.begin());
    check(ofsl::runtime::authorityRegistry().tokens.count(pending->token) == 1,
        "prepare已完成同一registry节点分配");
  }
  rejected(ofsn_resource_cleanup_v1(own.data(), own.size(), unpublished.data(), unpublished.size()),
      "保留态token即使被内部测试读取也不能当活动resource消费");
  OperationTicket ticket;
  expectStatus(begin(own, ctx, &ticket), OFSN_OK, "资源提交begin");
  ResourceCommit state{&reservation};
  expectStatus(ticket.commitResource(mutateAndPublish, &state, reservation, &state.cleanups, cleanup,
      state.output.data(), state.output.size(), &state.length), OFSN_OK,
      "Provider成功与不可失败资源发布必须同fence完成");
  check(state.mutation.count == 1 && state.length == 32 && state.output != sentinelToken(),
      "资源提交返回准确副作用与完整handle");
  expectStatus(ofsn_resource_cleanup_v1(own.data(), own.size(), state.output.data(), state.output.size()),
      OFSN_OK, "提交产生的resource必须可用");
  check(state.cleanups == 1 && zero(state.output), "提交resource恰好回收一次");
  for (int kind = 0; kind != 2; ++kind) {
    ResourceReservation pending;
    expectStatus(ofsl::runtime::reserveResource(own.data(), own.size(), 1, &pending), OFSN_OK,
        "回调取消前预留quota");
    ResourceCommit failed{&pending};
    expectStatus(begin(own, ctx, &ticket), OFSN_OK, "回调取消当前ticket前begin");
    const auto callback = kind == 0 ? +[](void* payload) -> ofsn_status_t {
      static_cast<OperationTicket*>(payload)->abort();
      return OFSN_ERR_NOT_SUPPORTED;
    } : +[](void* payload) -> ofsn_status_t {
      static_cast<OperationTicket*>(payload)->abort();
      throw std::invalid_argument("可信回调取消后异常");
    };
    expectStatus(ticket.commitResource(callback, &ticket, pending, &failed.cleanups, cleanup,
        failed.output.data(), failed.output.size(), &failed.length),
        kind == 0 ? OFSN_ERR_NOT_SUPPORTED : OFSN_ERR_INVALID_ARG, "回调取消后保留真实失败状态");
    unchanged(failed.mutation);
    check(!ticket && failed.output == sentinelToken() && failed.length == 777 && failed.cleanups == 0,
        "回调取消不发布out或接管payload");
    {
      std::lock_guard lock(ofsl::runtime::authorityRegistry().mutex);
      const auto internalOwner = ofsl::runtime::findOwner(own.data());
      check(internalOwner->tickets == 0 && internalOwner->resources.empty() && internalOwner->reservations == 0,
          "回调取消立即归还ticket及准备态quota");
    }
    rejected(pending.publish(&failed.cleanups, cleanup, failed.output.data(), failed.output.size(),
        &failed.length), "取消的准备态不得重新发布");
    ResourceReservation reusable;
    expectStatus(ofsl::runtime::reserveResource(own.data(), own.size(), 1, &reusable), OFSN_OK,
        "回调取消后同owner立即重用quota");
    expectStatus(reusable.publish(&failed.cleanups, cleanup, failed.output.data(), failed.output.size(),
        &failed.length), OFSN_OK, "重用quota真实发布resource");
    expectStatus(ofsn_resource_cleanup_v1(own.data(), own.size(), failed.output.data(), failed.output.size()),
        OFSN_OK, "回调取消后重用资源可回收");
    check(failed.cleanups == 1 && zero(failed.output), "重用资源恰好cleanup一次");
  }
  for (int kind = 0; kind != 3; ++kind) {
    ResourceReservation pending;
    expectStatus(ofsl::runtime::reserveResource(own.data(), own.size(), 1, &pending), OFSN_OK,
        "资源提交失败后预算必须可复用");
    ResourceCommit failed{&pending};
    expectStatus(begin(own, ctx, &ticket), OFSN_OK, "失败资源提交begin");
    const auto callback = kind == 1 ? +[](void*) -> ofsn_status_t { return OFSN_ERR_NOT_SUPPORTED; }
        : mutateAndPublish;
    if (kind == 2) {
      uint64_t generation = 777;
      expectStatus(ofsn_grant_revoke_v1(auth.data(), auth.size(), permission.data(), permission.size(),
          1, &generation), OFSN_OK, "资源提交前revoke先赢");
    }
    expectStatus(ticket.commitResource(callback, &failed, pending, &failed.cleanups, cleanup,
        failed.output.data(), kind == 0 ? 31 : failed.output.size(), &failed.length),
        kind == 0 ? OFSN_ERR_BUFFER_TOO_SMALL : kind == 1 ? OFSN_ERR_NOT_SUPPORTED : OFSN_ERR_PERMISSION_DENIED,
        "容量、Provider拒绝或撤销失败均不得发布资源");
    unchanged(failed.mutation);
    check(failed.output == sentinelToken() && failed.length == (kind == 0 ? 32 : 777)
        && failed.cleanups == 0, "失败不改token、不接管或清理调用方payload");
    std::lock_guard lock(ofsl::runtime::authorityRegistry().mutex);
    const auto internalOwner = ofsl::runtime::findOwner(own.data());
    check(internalOwner->resources.empty() && internalOwner->reservations == 0,
        "失败必须立即且恰好归还准备态及quota");
  }
  permission = grant(auth, own);
  destroy(own, ctx);
  ctx = context(auth, own, permission);
  auto other = owner(auth);
  ResourceReservation foreign;
  expectStatus(ofsl::runtime::reserveResource(other.data(), other.size(), 1, &foreign), OFSN_OK,
      "另一owner独立预留");
  ResourceCommit wrong{&foreign};
  expectStatus(begin(own, ctx, &ticket), OFSN_OK, "错owner提交begin");
  expectStatus(ticket.commitResource(mutateAndPublish, &wrong, foreign, &wrong.cleanups, cleanup,
      wrong.output.data(), wrong.output.size(), &wrong.length), OFSN_ERR_PERMISSION_DENIED,
      "ticket不能接管其它owner预留");
  unchanged(wrong.mutation);
  expectStatus(foreign.publish(&wrong.cleanups, cleanup, wrong.output.data(), wrong.output.size(), &wrong.length),
      OFSN_OK, "错owner拒绝不能取消他人预留");
  expectStatus(ofsn_resource_cleanup_v1(other.data(), other.size(), wrong.output.data(), wrong.output.size()),
      OFSN_OK, "另一owner资源仍可独立回收");
  check(wrong.cleanups == 1, "错owner拒绝后payload仅释放一次");
  destroy(own, ctx);
  shutdown(auth);
}

void publicAndTokenVectors() {
  Token production{};
  production.fill(0xA5);
  const Token sentinel = production;
  uint64_t length = 777;
  expectStatus(ofsn_host_authority_bind_v1(production.data(), production.size(), &length),
      OFSN_ERR_NOT_SUPPORTED, "生产Bind拒绝未认证宿主");
  check(production == sentinel && length == 777, "生产Bind非OK不得发布任何out");
  expectStatus(ofsn_host_authority_bind_v1(nullptr, 0, &length), OFSN_ERR_NOT_SUPPORTED,
      "生产Bind不得通过probe绕过启动证明");
  check(length == 777, "生产Bind无证明时probe也不得发布长度");
  expectStatus(bindFunctionalAuthority(nullptr, 0, &length), OFSN_ERR_BUFFER_TOO_SMALL,
      "功能bootstrap Token32 probe");
  check(length == 32, "probe只发布所需长度32");
  auto auth = authority();
  auto auth2 = authority();
  check(auth != auth2, "真实CSPRNG不得重用活动authority token");
  Token out = sentinelToken();
  length = 777;
  expectStatus(createOwner(auth, 1, out.data(), 31, &length), OFSN_ERR_BUFFER_TOO_SMALL, "owner短缓冲");
  check(out == sentinelToken() && length == 32, "owner短缓冲只写length");
  length = 777;
  rejected(createOwner(auth, 0, out.data(), out.size(), &length), "maximum_contexts必须正整数");
  check(out == sentinelToken() && length == 777, "非法owner创建不写out");
  Token forged{};
  forged.fill(0x42);
  rejected(createOwner(forged, 1, out.data(), out.size(), &length), "伪造authority拒绝");
  check(out == sentinelToken() && length == 777, "伪造authority不写out");
  rejected(ofsn_resource_owner_create_v1(auth.data(), 31, "subject", 7, "filesystem", 10, 1,
      out.data(), out.size(), &length), "截断authority拒绝");
  check(out == sentinelToken() && length == 777, "截断authority不写out");
  auto own = owner(auth);
  auto other = owner(auth);
  auto foreign = owner(auth2);
  uint64_t generation = 777;
  length = 777;
  expectStatus(issue(auth, own, uri, OFSN_GRANT_SCOPE_EXACT, 0, nullptr, 0, &length, &generation),
      OFSN_ERR_BUFFER_TOO_SMALL, "grant probe");
  check(length == 32 && generation == 777, "grant probe不消耗或发布generation");
  length = 777;
  expectStatus(issue(auth, own, uri, OFSN_GRANT_SCOPE_EXACT, 0, out.data(), 31, &length, &generation),
      OFSN_ERR_BUFFER_TOO_SMALL, "grant短缓冲");
  check(out == sentinelToken() && length == 32 && generation == 777, "grant短缓冲只写length");
  auto permission = grant(auth, own);
  auto ctx = sentinelContext();
  rejected(bindContext(auth2, own, permission, 1, &ctx), "错instance拒绝");
  check(ctx == sentinelContext(), "错instance保持Context out");
  rejected(bindContext(auth, other, permission, 1, &ctx), "错owner拒绝");
  check(ctx == sentinelContext(), "错owner保持Context out");
  rejected(bindContext(auth, foreign, permission, 1, &ctx), "跨instance owner拒绝");
  rejected(bindContext(auth, own, permission, 2, &ctx), "旧或错generation拒绝");
  rejected(bindContext(auth, own, forged, 1, &ctx), "伪造grant拒绝");
  rejected(ofsn_verified_context_bind_v1(auth.data(), auth.size(), own.data(), own.size(),
      permission.data(), 31, 1, &ctx), "截断grant拒绝");
  check(ctx == sentinelContext(), "所有失败保持Context out sentinel");
  ctx = context(auth, own, permission);
  const auto ownSaved = own;
  expectStatus(ofsn_resource_owner_close_v1(own.data(), own.size()), OFSN_ERR_BUSY, "活跃Context令close BUSY");
  check(own == ownSaved, "BUSY保持owner token");
  auto wrongPointer = ctx;
  rejected(ofsn_verified_context_destroy_v1(other.data(), other.size(), &wrongPointer), "错owner不可destroy Context");
  check(wrongPointer == ctx, "错误destroy保持inout");
  Token empty{};
  expectStatus(ofsn_verified_context_destroy_v1(empty.data(), empty.size(), &wrongPointer), OFSN_OK,
      "零owner只清调用方指针");
  check(wrongPointer == nullptr, "零owner destroy清调用方指针");
  rejected(ofsn_context_destroy(ctx), "旧destroy不得销毁可信Context");
  OperationTicket operation;
  expectStatus(begin(own, ctx, &operation), OFSN_OK, "零owner与旧destroy均未释放可信Context");
  operation.abort();
  destroy(own, ctx);
  const auto staleOwner = own;
  expectStatus(ofsn_resource_owner_close_v1(own.data(), own.size()), OFSN_OK, "无活跃资源可close");
  check(zero(own), "close成功清零owner");
  expectStatus(ofsn_resource_owner_close_v1(own.data(), own.size()), OFSN_OK, "零owner close幂等");
  auto stale = staleOwner;
  rejected(ofsn_resource_owner_close_v1(stale.data(), stale.size()), "旧owner副本不可复活");
  check(stale == staleOwner, "旧owner失败保持token");
  shutdown(auth);
  expectStatus(ofsn_host_authority_shutdown_v1(auth.data(), auth.size()), OFSN_OK, "零authority shutdown幂等");
  shutdown(auth2);
}

void contextAndURIVectors() {
  auto auth = authority();
  auto own = owner(auth, 2);
  auto permission = grant(auth, own);
  auto first = context(auth, own, permission);
  const auto stale = first;
  destroy(own, first);
  auto second = context(auth, own, permission);
  check(second != stale, "同owner Context wrapper禁止地址ABA");
  OperationTicket operation;
  rejected(begin(own, stale, &operation), "旧Context地址拒绝新route");
  check(!operation, "旧Context不发布ticket");
  auto out = sentinelContext();
  expectStatus(bindContext(auth, own, permission, 1, &out), OFSN_ERR_RESOURCE_EXHAUSTED, "Context累计预算耗尽");
  check(out == sentinelContext(), "预算耗尽保持Context out");
  destroy(own, second);
  expectStatus(bindContext(auth, own, permission, 1, &out), OFSN_ERR_RESOURCE_EXHAUSTED, "destroy不重置累计预算");
  check(out == sentinelContext(), "预算耗尽后仍不发布指针");
  auto liveOwner = owner(auth);
  auto liveGrant = grant(auth, liveOwner);
  auto liveContext = context(auth, liveOwner, liveGrant);
  ofsn_context_t* legacy = nullptr;
  expectStatus(ofsn_context_create_from_json(reinterpret_cast<const uint8_t*>(scopes.data()), scopes.size(), &legacy),
      OFSN_OK, "旧JSON Context保持旧创建语义");
  rejected(begin(liveOwner, legacy, &operation), "旧JSON Context不得升级新授权");
  check(!operation, "JSON Context不发布ticket");
  expectStatus(ofsn_context_destroy(legacy), OFSN_OK, "旧JSON Context仍可旧destroy");
  rejected(begin(liveOwner, liveContext, &operation, uri, "filesystem.write"), "实际DSL scope不匹配拒绝");
  rejected(begin(liveOwner, liveContext, &operation, "datafile://root/ab"), "exact拒绝不同路径");
  for (const std::string_view invalid : {"C:/root/a", "\\\\server\\root\\a", "/root/a", "datafile:/root/a", "datafile://root/../a",
      "datafile://root/./a", "datafile://root\\a", "datafile://root/%2e%2e/a", "datafile://root/%61",
      "datafile://root/a?x=1", "datafile://root/a#x", "datafile://root/\na"}) {
    Token token = sentinelToken();
    uint64_t length = 777;
    uint64_t generation = 777;
    rejected(issue(auth, liveOwner, invalid, OFSN_GRANT_SCOPE_EXACT, 0, token.data(), token.size(), &length,
        &generation), "非规范URI不得签grant");
    check(token == sentinelToken() && length == 777 && generation == 777, "URI拒绝不写任何out");
  }
  auto subtree = grant(auth, liveOwner, OFSN_GRANT_SCOPE_SUBTREE, "datafile://root/a");
  auto subtreeContext = context(auth, liveOwner, subtree);
  expectStatus(begin(liveOwner, subtreeContext, &operation, "datafile://root/a/child"), OFSN_OK,
      "subtree允许完整子路径段");
  operation.abort();
  rejected(begin(liveOwner, subtreeContext, &operation, "datafile://root/ab/child"),
      "subtree不得前缀越权到相邻路径段");
  destroy(liveOwner, subtreeContext);
  destroy(liveOwner, liveContext);
  shutdown(auth);
}

void resourceVectors() {
  auto auth = authority();
  auto own = owner(auth);
  auto other = owner(auth);
  int cleanups = 0;
  int sideEffects = 0;
  Token resource = sentinelToken();
  uint64_t length = 777;
  {
    ResourceReservation first;
    expectStatus(ofsl::runtime::reserveResource(own.data(), own.size(), 1, &first), OFSN_OK, "资源预算预留");
    ResourceReservation denied;
    const auto reserveStatus = ofsl::runtime::reserveResource(own.data(), own.size(), 1, &denied);
    if (reserveStatus == OFSN_OK) ++sideEffects;
    expectStatus(reserveStatus, OFSN_ERR_RESOURCE_EXHAUSTED, "quota必须在Provider副作用前拒绝");
    check(sideEffects == 0 && cleanups == 0, "预留失败不调用Provider或cleanup");
    first.abort();
  }
  {
    ResourceReservation prepared;
    expectStatus(ofsl::runtime::reserveResource(own.data(), own.size(), 1, &prepared), OFSN_OK, "取消prepare释放预算");
    expectStatus(prepared.publish(&cleanups, cleanup, resource.data(), 31, &length), OFSN_ERR_BUFFER_TOO_SMALL,
        "resource发布短缓冲");
    check(resource == sentinelToken() && length == 32 && cleanups == 0, "短缓冲不转移payload所有权");
  }
  {
    ResourceReservation prepared;
    expectStatus(ofsl::runtime::reserveResource(own.data(), own.size(), 1, &prepared), OFSN_OK,
        "prepare析构取消释放预算");
    length = 777;
    expectStatus(prepared.publish(&cleanups, cleanup, resource.data(), resource.size(), &length), OFSN_OK,
        "resource发布成功");
    check(length == 32 && !zero(resource), "resource完整发布Token32");
  }
  auto stale = resource;
  const auto ownerSaved = own;
  expectStatus(ofsn_resource_owner_close_v1(own.data(), own.size()), OFSN_ERR_BUSY, "活跃resource令close BUSY");
  check(own == ownerSaved, "resource BUSY保持owner");
  rejected(ofsn_resource_cleanup_v1(other.data(), other.size(), resource.data(), resource.size()),
      "错owner不得cleanup resource");
  check(resource == stale && cleanups == 0, "错owner不改变token或payload");
  rejected(ofsn_resource_cleanup_v1(own.data(), own.size(), resource.data(), 31), "截断resource拒绝");
  check(resource == stale && cleanups == 0, "截断resource不改变token或payload");
  expectStatus(ofsn_resource_cleanup_v1(own.data(), own.size(), resource.data(), resource.size()), OFSN_OK,
      "cleanup成功");
  check(zero(resource) && cleanups == 1, "cleanup清零且恰好释放一次");
  expectStatus(ofsn_resource_cleanup_v1(own.data(), own.size(), resource.data(), resource.size()), OFSN_OK,
      "零resource重复cleanup幂等");
  rejected(ofsn_resource_cleanup_v1(own.data(), own.size(), stale.data(), stale.size()), "旧resource副本拒绝");
  check(cleanups == 1, "重复或旧副本不再释放");
  expectStatus(ofsl::runtime::registerOwnedResource(own.data(), own.size(), 1, &cleanups, cleanup,
      resource.data(), resource.size(), &length), OFSN_OK, "已释放资源预算可复用");
  const auto newResource = resource;
  rejected(ofsn_resource_cleanup_v1(own.data(), own.size(), stale.data(), stale.size()),
      "旧resource副本不得释放新resource");
  check(resource == newResource && cleanups == 1, "旧副本拒绝保持新resource与payload");
  expectStatus(ofsn_resource_owner_shutdown_v1(own.data(), own.size()), OFSN_OK, "shutdown回收abandoned资源");
  check(zero(own) && cleanups == 2, "owner shutdown清零且恰好cleanup");
  expectStatus(ofsn_resource_owner_shutdown_v1(own.data(), own.size()), OFSN_OK, "零owner shutdown幂等");
  check(cleanups == 2, "重复shutdown不重复cleanup");
  shutdown(auth);
}

struct Reentry final { const Token* own; ofsn_context_t* ctx; ofsn_status_t nested = 123; Mutation mutation; };
ofsn_status_t reenter(void* payload) {
  auto* state = static_cast<Reentry*>(payload);
  OperationTicket nested;
  state->nested = begin(*state->own, state->ctx, &nested);
  return mutate(&state->mutation);
}
ofsn_status_t throwing(void*) { throw std::invalid_argument("可信prepare异常"); }

void operationVectors() {
  auto auth = authority();
  auto own = owner(auth);
  auto permission = grant(auth, own);
  auto ctx = context(auth, own, permission);
  int32_t initialAllowed = 777;
  expectStatus(ofsn_context_has_permission(ctx, scope.data(), scope.size(), &initialAllowed), OFSN_OK,
      "可信Context沿唯一grant读取权限");
  check(initialAllowed == 1, "权限查询返回实际已授权结果");
  OperationTicket operation;
  expectStatus(begin(own, ctx, &operation), OFSN_OK, "正常begin只持有租约");
  Mutation value;
  unchanged(value);
  const auto savedOwner = own;
  expectStatus(ofsn_resource_owner_close_v1(own.data(), own.size()), OFSN_ERR_BUSY, "在途ticket令close BUSY");
  check(own == savedOwner, "ticket BUSY保持inout");
  expectStatus(operation.commit(mutate, &value), OFSN_OK, "commit赢时准确返回OK");
  check(value.output == 456 && value.count == 1 && value.cursor == 4, "commit恰好发布输出计数游标");
  rejected(operation.commit(mutate, &value), "ticket不可重复commit");
  check(value.count == 1 && value.cursor == 4, "重复commit无副作用");
  expectStatus(begin(own, ctx, &operation), OFSN_OK, "异常向量begin");
  expectStatus(operation.commit(throwing, nullptr), OFSN_ERR_INVALID_ARG, "可信prepare异常映射且abort");
  expectStatus(begin(own, ctx, &operation), OFSN_OK, "异常后租约正常释放");
  operation.abort();
  operation.abort();
  expectStatus(begin(own, ctx, &operation), OFSN_OK, "显式abort幂等");
  Reentry reentry{&own, ctx, 123, {}};
  expectStatus(operation.commit(reenter, &reentry), OFSN_OK, "可信commit外层提交");
  expectStatus(reentry.nested, OFSN_ERR_BUSY, "同线程重入必须BUSY");
  check(reentry.mutation.count == 1, "重入未阻止外层准确提交");
  expectStatus(begin(own, ctx, &operation), OFSN_OK, "撤销前begin");
  auto staleGrant = permission;
  uint64_t generation = 777;
  rejected(ofsn_grant_revoke_v1(auth.data(), auth.size(), permission.data(), permission.size(), 2, &generation),
      "错generation不得revoke");
  check(permission == staleGrant && generation == 777, "错误revoke不写inout或generation");
  expectStatus(ofsn_grant_revoke_v1(auth.data(), auth.size(), permission.data(), permission.size(), 1, &generation),
      OFSN_OK, "revoke先赢");
  check(zero(permission) && generation == 2, "revoke原子清零并发布新代次");
  Mutation revoked;
  rejected(operation.commit(mutate, &revoked), "撤销后已pin ticket拒绝提交");
  unchanged(revoked);
  int32_t allowed = 777;
  rejected(ofsn_context_has_permission(ctx, scope.data(), scope.size(), &allowed), "已pin Context立即看到grant失活");
  check(allowed == 777, "失活Context不写permission out");
  generation = 777;
  expectStatus(ofsn_grant_revoke_v1(auth.data(), auth.size(), permission.data(), permission.size(), 1, &generation),
      OFSN_OK, "零grant重复revoke幂等");
  check(generation == 777, "零grant重复revoke保留generation out");
  rejected(ofsn_grant_revoke_v1(auth.data(), auth.size(), staleGrant.data(), staleGrant.size(), 1, &generation),
      "旧非零grant副本拒绝");
  check(generation == 777, "旧grant拒绝保持generation out");
  auto contextOut = sentinelContext();
  rejected(bindContext(auth, own, staleGrant, 1, &contextOut), "旧token不再bind");
  check(contextOut == sentinelContext(), "旧token bind不写out");
  destroy(own, ctx);
  const auto expiry = nowMs() + 100;
  auto expiring = grant(auth, own, OFSN_GRANT_SCOPE_EXACT, uri, expiry);
  ctx = context(auth, own, expiring);
  expectStatus(begin(own, ctx, &operation), OFSN_OK, "到期前begin");
  while (nowMs() <= expiry) {}
  Mutation expired;
  rejected(operation.commit(mutate, &expired), "commit时逐操作重验expiry");
  unchanged(expired);
  rejected(begin(own, ctx, &operation), "过期后begin拒绝");
  destroy(own, ctx);
  auto fresh = grant(auth, own);
  ctx = context(auth, own, fresh);
  expectStatus(begin(own, ctx, &operation), OFSN_OK, "Context销毁前begin");
  destroy(own, ctx);
  Mutation destroyed;
  rejected(operation.commit(mutate, &destroyed), "销毁Context使未commit ticket失活");
  unchanged(destroyed);
  shutdown(auth);
}

void contextDerivedOperationVectors() {
  auto auth = authority();
  auto own = owner(auth);
  auto permission = grant(auth, own);
  auto ctx = context(auth, own, permission);
  OperationTicket ticket;
  const auto start = [&](const ofsn_context_t* c, uint64_t expected, std::string_view u = uri,
      std::string_view s = scope) { return ofsl::runtime::beginOperation(nullptr, 0, c, u, s, &ticket, &expected); };
  const auto deny = [&](ofsn_status_t result) {
    expectStatus(result, OFSN_ERR_PERMISSION_DENIED, "拒绝无权Context");
    check(!ticket, "拒绝不发布ticket");
  };
  const uint64_t incarnation = ofsl::test::ownerIncarnation(own);
  deny(start(ctx, 0));
  Mutation unbound;
  expectStatus(ticket.commit(mutate, &unbound), OFSN_ERR_PERMISSION_DENIED, "未绑定owner不得提交");
  unchanged(unbound);
  expectStatus(start(ctx, incarnation), OFSN_OK, "可信owner绑定首次签ticket");
  expectStatus(start(ctx, incarnation), OFSN_ERR_BUSY, "已有ticket不得覆盖");
  check(static_cast<bool>(ticket), "拒绝覆盖保持原ticket");
  Mutation executed;
  expectStatus(ticket.commit(mutate, &executed), OFSN_OK, "可信Context提交成功");
  check(executed.count == 1 && executed.output == 456 && executed.cursor == 4, "成功只执行一次");

  auto siblingGrant = grant(auth, own);
  auto sibling = context(auth, own, siblingGrant);
  expectStatus(start(sibling, incarnation), OFSN_OK, "同一owner的新可信Context可继续会话");
  ticket.abort();
  auto other = owner(auth);
  auto otherGrant = grant(auth, other);
  auto otherContext = context(auth, other, otherGrant);
  deny(start(otherContext, incarnation));
  const auto otherIncarnation = ofsl::test::ownerIncarnation(other);
  check(otherIncarnation != incarnation, "不同受控owner代次不同");
  expectStatus(start(otherContext, otherIncarnation), OFSN_OK, "不同owner可建立独立会话");
  ticket.abort();

  ofsn_context_t* legacy = nullptr;
  expectStatus(ofsn_context_create_from_json(reinterpret_cast<const uint8_t*>(scopes.data()), scopes.size(), &legacy),
      OFSN_OK, "创建旧literal Context");
  deny(start(legacy, incarnation));
  expectStatus(ofsn_context_destroy(legacy), OFSN_OK, "销毁旧Context");
  deny(start(ctx, incarnation, "datafile://root/ab"));
  deny(start(ctx, incarnation, uri, "filesystem.write"));
  const auto stale = ctx;
  destroy(own, ctx);
  deny(start(stale, incarnation));

  expectStatus(start(sibling, incarnation), OFSN_OK, "撤销前签ticket");
  uint64_t generation = 777;
  expectStatus(ofsn_grant_revoke_v1(auth.data(), auth.size(), siblingGrant.data(), siblingGrant.size(), 1, &generation),
      OFSN_OK, "ticket提交前撤销");
  Mutation revoked;
  expectStatus(ticket.commit(mutate, &revoked), OFSN_ERR_PERMISSION_DENIED, "提交时重验撤权");
  unchanged(revoked);
  deny(start(sibling, incarnation));
  destroy(own, sibling);
  destroy(other, otherContext);
  shutdown(auth);
}

#if !defined(__EMSCRIPTEN__)
class Gate final {
public:
  void signal() { std::lock_guard<std::mutex> lock(mutex_); ready_ = true; changed_.notify_all(); }
  void wait() { std::unique_lock<std::mutex> lock(mutex_); changed_.wait(lock, [&] { return ready_; }); }
private:
  std::mutex mutex_;
  std::condition_variable changed_;
  bool ready_ = false;
};
struct BlockingMutation final { Gate entered; Gate release; Mutation mutation; };
ofsn_status_t blockingMutation(void* payload) {
  auto* state = static_cast<BlockingMutation*>(payload);
  state->entered.signal();
  state->release.wait();
  return mutate(&state->mutation);
}

void nativeResourceRaces() {
  for (int first = 0; first != 2; ++first) {
    auto auth = authority();
    auto own = owner(auth);
    const auto borrowedOwner = own;
    auto permission = grant(auth, own);
    auto ctx = context(auth, own, permission);
    OperationTicket ticket;
    ResourceReservation reservation;
    expectStatus(begin(own, ctx, &ticket), OFSN_OK, "资源shutdown竞争begin");
    expectStatus(ofsl::runtime::reserveResource(own.data(), own.size(), 1, &reservation), OFSN_OK,
        "资源shutdown竞争prepare");
    BlockingMutation state;
    Token output = sentinelToken();
    uint64_t length = 777;
    int cleanups = 0;
    std::atomic<bool> started{false};
    std::atomic<bool> finished{false};
    ofsn_status_t committed = 123;
    ofsn_status_t closed = 123;
    std::thread committer;
    if (first == 1) {
      committer = std::thread([&] {
        committed = ticket.commitResource(blockingMutation, &state, reservation, &cleanups, cleanup,
            output.data(), output.size(), &length);
      });
      state.entered.wait();
    }
    std::thread closer([&] {
      started.store(true);
      closed = ofsn_resource_owner_shutdown_v1(own.data(), own.size());
      finished.store(true);
    });
    while (!started.load()) std::this_thread::yield();
    if (first == 0) {
      for (;;) {
        std::lock_guard lock(ofsl::runtime::authorityRegistry().mutex);
        if (ofsl::runtime::findOwner(borrowedOwner.data())->closing) break;
      }
      committed = ticket.commitResource(mutate, &state.mutation, reservation, &cleanups, cleanup,
          output.data(), output.size(), &length);
      expectStatus(committed, OFSN_ERR_PERMISSION_DENIED, "shutdown先赢资源提交明确拒绝");
      unchanged(state.mutation);
      check(output == sentinelToken() && length == 777 && cleanups == 0,
          "shutdown先赢不提交、不发handle、不接管payload");
    } else {
      std::this_thread::sleep_for(std::chrono::milliseconds(10));
      check(!finished.load(), "资源commit锁必须保持到Provider及发布结束");
      state.release.signal();
      committer.join();
      expectStatus(committed, OFSN_OK, "资源commit先赢必须准确返回OK");
      check(state.mutation.count == 1 && length == 32 && output != sentinelToken(),
          "资源commit先赢准确交付token与副作用");
    }
    closer.join();
    expectStatus(closed, OFSN_OK, "资源竞争shutdown最终完成");
    check(zero(own) && cleanups == first, "shutdown仅回收成功接管payload且恰好一次");
    reservation.abort();
    check(cleanups == first, "shutdown后reservation析构不重复cleanup");
    shutdown(auth);
  }
}

void nativeRaceVectors() {
  auto auth = authority();
  auto own = owner(auth);
  auto permission = grant(auth, own);
  auto ctx = context(auth, own, permission);
  OperationTicket operation;
  const auto incarnation = ofsl::test::ownerIncarnation(own);
  expectStatus(ofsl::runtime::beginOperation(nullptr, 0, ctx, uri, scope, &operation, &incarnation), OFSN_OK, "真实线程revoke先赢：begin");
  Gate start;
  ofsn_status_t revokeResult = 123;
  uint64_t generation = 777;
  std::thread revoker([&] {
    start.wait();
    revokeResult = ofsn_grant_revoke_v1(auth.data(), auth.size(), permission.data(), permission.size(), 1, &generation);
  });
  start.signal();
  revoker.join();
  expectStatus(revokeResult, OFSN_OK, "真实线程revoke先赢：撤销成功");
  Mutation revoked;
  rejected(operation.commit(mutate, &revoked), "真实线程revoke先赢：零提交");
  unchanged(revoked);
  destroy(own, ctx);
  permission = grant(auth, own);
  ctx = context(auth, own, permission);
  expectStatus(ofsl::runtime::beginOperation(nullptr, 0, ctx, uri, scope, &operation, &incarnation), OFSN_OK, "真实线程commit先赢：begin");
  BlockingMutation state;
  ofsn_status_t commitResult = 123;
  std::thread committer([&] { commitResult = operation.commit(blockingMutation, &state); });
  state.entered.wait();
  std::atomic<bool> revokeStarted{false};
  std::atomic<bool> revokeFinished{false};
  std::thread losingRevoker([&] {
    revokeStarted.store(true);
    revokeResult = ofsn_grant_revoke_v1(auth.data(), auth.size(), permission.data(), permission.size(), 1, &generation);
    revokeFinished.store(true);
  });
  while (!revokeStarted.load()) std::this_thread::yield();
  std::this_thread::sleep_for(std::chrono::milliseconds(10));
  check(!revokeFinished.load(), "Provider commit持有同一fence阻止撤销越过");
  state.release.signal();
  committer.join();
  losingRevoker.join();
  expectStatus(commitResult, OFSN_OK, "真实竞争commit先赢必须返回准确OK");
  expectStatus(revokeResult, OFSN_OK, "commit后revoke成功");
  check(state.mutation.output == 456 && state.mutation.count == 1 && state.mutation.cursor == 4,
      "真实竞争commit先赢恰好发布一次");
  destroy(own, ctx);
  for (int attempt = 0; attempt != 16; ++attempt) {
    auto racingGrant = grant(auth, own);
    auto racingContext = context(auth, own, racingGrant);
    OperationTicket racingTicket;
    expectStatus(begin(own, racingContext, &racingTicket), OFSN_OK, "同时起跑仲裁begin");
    Gate raceStart;
    Mutation racingOutput;
    ofsn_status_t racingCommit = 123;
    ofsn_status_t racingRevoke = 123;
    uint64_t racingGeneration = 777;
    std::thread racingCommitter([&] {
      raceStart.wait();
      racingCommit = racingTicket.commit(mutate, &racingOutput);
    });
    std::thread racingRevoker([&] {
      raceStart.wait();
      racingRevoke = ofsn_grant_revoke_v1(auth.data(), auth.size(), racingGrant.data(), racingGrant.size(),
          1, &racingGeneration);
    });
    raceStart.signal();
    racingCommitter.join();
    racingRevoker.join();
    expectStatus(racingRevoke, OFSN_OK, "真实同时竞争revoke成功");
    check(zero(racingGrant) && racingGeneration == 2, "真实竞争revoke清零并推进generation");
    if (racingCommit == OFSN_OK) {
      check(racingOutput.output == 456 && racingOutput.count == 1 && racingOutput.cursor == 4,
          "同时竞争commit赢时准确发布一次");
    } else {
      expectStatus(racingCommit, OFSN_ERR_PERMISSION_DENIED, "同时竞争revoke赢时明确拒绝");
      unchanged(racingOutput);
    }
    destroy(own, racingContext);
  }
  permission = grant(auth, own);
  ctx = context(auth, own, permission);
  int cleanups = 0;
  Token resource{};
  uint64_t length = 777;
  expectStatus(ofsl::runtime::registerOwnedResource(own.data(), own.size(), 1, &cleanups, cleanup,
      resource.data(), resource.size(), &length), OFSN_OK, "shutdown等待向量注册abandoned资源");
  expectStatus(begin(own, ctx, &operation), OFSN_OK, "shutdown等待向量begin");
  const auto borrowedOwner = own;
  std::atomic<bool> shutdownStarted{false};
  std::atomic<bool> shutdownFinished{false};
  ofsn_status_t shutdownResult = 123;
  std::thread closer([&] {
    shutdownStarted.store(true);
    shutdownResult = ofsn_resource_owner_shutdown_v1(own.data(), own.size());
    shutdownFinished.store(true);
  });
  while (!shutdownStarted.load()) std::this_thread::yield();
  std::this_thread::sleep_for(std::chrono::milliseconds(10));
  check(!shutdownFinished.load(), "shutdown必须等待仍可能碰Provider的ticket");
  OperationTicket denied;
  rejected(begin(borrowedOwner, ctx, &denied), "shutdown禁止新begin");
  check(!denied && cleanups == 0, "shutdown等待期间不提前回收payload");
  operation.abort();
  closer.join();
  expectStatus(shutdownResult, OFSN_OK, "ticket释放后shutdown完成");
  check(zero(own) && cleanups == 1, "shutdown等待后恰好cleanup一次并清零");
  shutdown(auth);
}
#endif
}

#if defined(OFSL_RUNTIME_CONTRACT_SUITE)
int runAuthorityContractVector() {
#else
int main() {
#endif
  generationExhaustionVector();
  publicAndTokenVectors();
  contextAndURIVectors();
  resourceVectors();
  resourceCommitVectors();
  operationVectors();
  contextDerivedOperationVectors();
#if !defined(__EMSCRIPTEN__)
  nativeRaceVectors();
  nativeResourceRaces();
#endif
  std::puts("{\"vector\":\"rfc0031-authority-v1\",\"shared\":[\"production-bind\",\"token32-output\",\"owner-context-aba\",\"uri-scope\",\"resource-reservation-cleanup\",\"resource-atomic-commit\",\"operation-fence-expiry-abort\"],"
#if !defined(__EMSCRIPTEN__)
      "\"native\":[\"revoke-first\",\"commit-first\",\"shutdown-wait-cleanup\",\"resource-shutdown-fence\"]}");
#else
      "\"native\":[],\"unverified\":[\"wasm-threads\",\"browser-isolation\",\"protected-host-authentication\"]}");
#endif
  return 0;
}
