// @aiep ofsl-plan-0005-filesystem-original-chain-cross-platform#feature/filesystem-security
#ifndef OFSL_TEST_FUNCTIONAL_AUTHORITY_HPP
#define OFSL_TEST_FUNCTIONAL_AUTHORITY_HPP

#include "ofsn_authority_state.hpp"
#include <array>
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <limits>

namespace ofsl::test {
// 只在测试二进制初始化同一生产registry；生产Runtime没有功能bootstrap入口。
inline ofsn_status_t bindFunctionalAuthority(uint8_t* out, uint64_t capacity, uint64_t* length) noexcept {
  using namespace ofsl::runtime;
  if (authorityCallbackActive) return OFSN_ERR_BUSY;
  try {
    std::lock_guard lock(authorityRegistry().mutex);
    auto result = outputTokenShape(out, capacity, length);
    if (result != OFSN_OK) return result;
    auto& registry = authorityRegistry();
    if (registry.nextIdentity == (std::numeric_limits<uint64_t>::max)()) return OFSN_ERR_RESOURCE_EXHAUSTED;
    auto value = std::make_shared<AuthorityState>();
    result = freshToken(&value->token);
    if (result != OFSN_OK) return result;
    value->instance = registry.nextIdentity;
    registry.tokens.emplace(value->token, ActiveToken{TokenKind::Authority, value, {}, {}, {}});
    ++registry.nextIdentity;
    publishToken(value->token, out, length);
    return OFSN_OK;
  } catch (...) { return statusFromException(std::current_exception()); }
}
using Token = std::array<uint8_t, OFSN_AUTHORITY_TOKEN_BYTES>;
inline void expectStatus(ofsn_status_t actual, ofsn_status_t expected, const char* label) {
  if (actual == expected) return;
  std::fprintf(stderr, "行为断言失败：%s，预期=%d，实际=%d\n", label, expected, actual);
  std::exit(1);
}
inline void check(bool value, const char* label) { if (!value) expectStatus(1, 0, label); }
// 模拟可信宿主配置：从受控owner token查询，而非从Context或ticket推导。
inline uint64_t ownerIncarnation(const Token& token) {
  std::lock_guard lock(runtime::authorityRegistry().mutex);
  const auto owner = runtime::findOwner(token.data());
  check(owner && runtime::ownerCurrent(owner) && owner->incarnation != 0, "受控owner代次有效");
  return owner->incarnation;
}
inline void rejected(ofsn_status_t value, const char* label) { check(value != OFSN_OK, label); }
inline Token sentinelToken() { Token value{}; value.fill(0xA5); return value; }
inline bool zero(const Token& value) { return value == Token{}; }
inline ofsn_context_t* sentinelContext() { return reinterpret_cast<ofsn_context_t*>(static_cast<uintptr_t>(1)); }
inline uint64_t nowMs() {
  return static_cast<uint64_t>(std::chrono::duration_cast<std::chrono::milliseconds>(
      std::chrono::system_clock::now().time_since_epoch()).count());
}
struct Mutation final { int output = 123; int count = 0; int cursor = 0; };
inline ofsn_status_t mutate(void* payload) {
  auto* state = static_cast<Mutation*>(payload);
  state->output = 456;
  ++state->count;
  state->cursor += 4;
  return OFSN_OK;
}
inline void unchanged(const Mutation& value) {
  check(value.output == 123 && value.count == 0 && value.cursor == 0,
      "未提交操作必须保持输出、计数和游标不变");
}
inline void cleanup(void* payload) noexcept { ++*static_cast<int*>(payload); }
struct ResourceCommit final {
  runtime::ResourceReservation* reservation;
  Token output = sentinelToken();
  uint64_t length = 777;
  int cleanups = 0;
  Mutation mutation{};
};
inline ofsn_status_t mutateAndPublish(void* payload) {
  auto* state = static_cast<ResourceCommit*>(payload);
  mutate(&state->mutation);
  expectStatus(state->reservation->publish(&state->cleanups, cleanup, state->output.data(),
      state->output.size(), &state->length), OFSN_ERR_BUSY, "普通publish仍拒绝回调重入");
  return OFSN_OK;
}
}  // namespace ofsl::test
#endif
