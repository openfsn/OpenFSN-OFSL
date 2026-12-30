#pragma once

#if defined(__linux__) && (defined(__x86_64__) || defined(__amd64__)) \
    && !defined(__ANDROID__) && !defined(__EMSCRIPTEN__)
#define OFSN_LINUX_D05_PLATFORM_ENABLED 1

#include "ofsn_authority.h"
#include "ofsn_allocator_storage.hpp"
#include <array>
#include <cstdint>
#include <memory>
#include <string_view>
#include <utility>

namespace ofsl::host::linux_d05 {
class ReadyProofIssuer;
}

namespace ofsl::runtime::linux_d05 {

inline constexpr char kD05TargetId[] = "linux-x64";
inline constexpr std::uint64_t kMaximumActivationConfigBytes = 1048576;

// 视图借用 PreparedGuest::State 的 managed/rootNativePath；宿主须在 activate 消费状态前复制跨过激活点的字段。
struct PreparedDatabaseInfo final {
  std::string_view logicalDatabaseId;
  std::string_view resourceDomain;
  std::string_view rootId;
  std::string_view rootUri;
  std::string_view databaseUri;
  std::string_view rootNativePath;
  std::string_view nativePath;
  std::uint32_t schemaVersion = 0;
  bool writable = false;
  std::uint64_t maxSessionTtlMs = 0;
  std::uint64_t maxGrantTtlMs = 0;
  std::uint64_t contextsPerOwner = 0;
};

struct ActivationResult final {
  std::array<std::uint8_t, OFSN_AUTHORITY_TOKEN_BYTES> authority{};
  std::array<char, 64> compatibilityId{};
};

class PreparedGuest;
class ProtectedReadyProof;

#if defined(__GNUC__) || defined(__clang__)
#define OFSN_LINUX_D05_HIDDEN __attribute__((visibility("hidden")))
#else
#define OFSN_LINUX_D05_HIDDEN
#endif

}  // namespace ofsl::runtime::linux_d05

namespace ofsl::runtime::policy {
struct ManagedState;
OFSN_LINUX_D05_HIDDEN void loadD05PolicyCatalog(ManagedState& state);
OFSN_LINUX_D05_HIDDEN ofsl::ofstd::TextStorage createD05RandomUuid();
}

namespace ofsl::runtime::linux_d05 {

OFSN_LINUX_D05_HIDDEN ofsn_status_t prepareProtectedGuest(ProtectedReadyProof&& proof,
    PreparedGuest* out) noexcept;
OFSN_LINUX_D05_HIDDEN ofsn_status_t activateProtectedGuest(PreparedGuest&& prepared,
    ActivationResult* out) noexcept;

class OFSN_LINUX_D05_HIDDEN ProtectedReadyProof final {
public:
  ProtectedReadyProof(const ProtectedReadyProof&) = delete;
  ProtectedReadyProof& operator=(const ProtectedReadyProof&) = delete;
  ProtectedReadyProof& operator=(ProtectedReadyProof&&) = delete;
  ~ProtectedReadyProof() = default;

  ProtectedReadyProof(ProtectedReadyProof&& other) noexcept
      : configBytes_(std::move(other.configBytes_)), consumed_(std::exchange(other.consumed_, true)) {}

private:
  explicit ProtectedReadyProof(ofsl::ofstd::ByteStorage trustedConfigBytes) noexcept
      : configBytes_(std::move(trustedConfigBytes)) {}

  friend class ::ofsl::host::linux_d05::ReadyProofIssuer;
  friend ofsn_status_t prepareProtectedGuest(ProtectedReadyProof&& proof, PreparedGuest* out) noexcept;

  ofsl::ofstd::ByteStorage configBytes_;
  bool consumed_ = false;
};

class OFSN_LINUX_D05_HIDDEN PreparedGuest final {
public:
  PreparedGuest() noexcept;
  PreparedGuest(const PreparedGuest&) = delete;
  PreparedGuest& operator=(const PreparedGuest&) = delete;
  PreparedGuest(PreparedGuest&& other) noexcept;
  PreparedGuest& operator=(PreparedGuest&& other) noexcept;
  ~PreparedGuest();

  explicit operator bool() const noexcept { return static_cast<bool>(state_); }
  const PreparedDatabaseInfo& database() const noexcept;

private:
  struct State;
  explicit PreparedGuest(std::unique_ptr<State> state) noexcept;

  friend ofsn_status_t prepareProtectedGuest(ProtectedReadyProof&& proof, PreparedGuest* out) noexcept;
  friend ofsn_status_t activateProtectedGuest(PreparedGuest&& prepared, ActivationResult* out) noexcept;

  std::unique_ptr<State> state_;
};

#undef OFSN_LINUX_D05_HIDDEN

}  // namespace ofsl::runtime::linux_d05

#endif  // Linux x64, excluding Android and Emscripten
