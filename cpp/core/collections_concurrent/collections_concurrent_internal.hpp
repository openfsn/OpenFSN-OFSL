// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2c-ofstd-db-compression-split
#ifndef OPENFSN_OFSL_CPP_CORE_COLLECTIONS_CONCURRENT_INTERNAL_HPP_
#define OPENFSN_OFSL_CPP_CORE_COLLECTIONS_CONCURRENT_INTERNAL_HPP_

// WHY：实现线程安全并发容器 ConcurrentList/ConcurrentMap/ConcurrentSet，采用 shared_mutex 读写并发控制
// 与单调令牌 O(1) 注册表（销毁即擦除并释放，消除 tombstone 泄漏），全程零递归、零未受管 STL 标识符。

#include "collections_concurrent_core.h"
#include "../json/collections_json.hpp"
#include "../ofstd/ofstd_storage.h"
#include "../ofstd/ofstd_value_kind_registry.generated.h"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_utf8.h"

#include <algorithm>
#include <bit>
#include <cmath>
#include <condition_variable>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <mutex>
#include <new>
#include <shared_mutex>
#include <utility>

namespace ofsl::collections_concurrent {

ofsn_status_t generatedCanonicalDecodeValue(
    const std::uint8_t*, std::uint64_t, Value*) noexcept;
ofsn_status_t generatedCanonicalEncodeValue(
    const Value&, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept;

namespace detail {

inline constexpr std::uint64_t kConcurrentMaxEntries = 65536ULL;
constexpr std::uint64_t kConcurrentMaxSerializedBytes = 4ULL * 1024ULL * 1024ULL;
constexpr std::uint64_t kMaxValuePayloadBytes = 1U << 20;
constexpr std::uint32_t kValueCanonicalMaxDepth = 64U;
constexpr std::uint64_t kValueCanonicalMaxNodes = 65536ULL;

using TextBuffer = ofstd::TextStorage;
using ByteBuffer = ofstd::ByteStorage;

enum class ConcurrentEnvelopeState : std::uint8_t {
  active,
  closing,
  tombstone,
};

struct StoredValue final {
  Value value;
  ByteBuffer canonicalJson;
};

struct MapEntry final {
  TextBuffer key;
  TextBuffer quotedKey;
  StoredValue stored;
};

struct ConcurrentListState final {
  ofstd::ValueStorage<StoredValue> items;
  std::uint64_t totalItemBytes = 0;

  void release() noexcept {
    ofstd::ValueStorage<StoredValue>().swap(items);
    totalItemBytes = 0;
  }
};

struct ConcurrentMapState final {
  ofstd::ValueStorage<MapEntry> entries;
  std::uint64_t totalEntryBytes = 0;
  std::uint64_t totalQuotedKeyBytes = 0;

  void release() noexcept {
    ofstd::ValueStorage<MapEntry>().swap(entries);
    totalEntryBytes = 0;
    totalQuotedKeyBytes = 0;
  }
};

struct ConcurrentSetState final {
  ofstd::ValueStorage<StoredValue> entries;
  std::uint64_t totalItemBytes = 0;

  void release() noexcept {
    ofstd::ValueStorage<StoredValue>().swap(entries);
    totalItemBytes = 0;
  }
};

class ConcurrentRegistryOwner;

}  // namespace detail
}  // namespace ofsl::collections_concurrent

struct ofsn_collections_concurrent_list final {
  ofsl::collections_concurrent::detail::ConcurrentRegistryOwner* owner = nullptr;
  ofsl::collections_concurrent::detail::ConcurrentEnvelopeState state =
      ofsl::collections_concurrent::detail::ConcurrentEnvelopeState::active;
  std::size_t activeOperations = 0;
  mutable std::shared_mutex mutex;
  ofsl::collections_concurrent::detail::ConcurrentListState data;
};

struct ofsn_collections_concurrent_map final {
  ofsl::collections_concurrent::detail::ConcurrentRegistryOwner* owner = nullptr;
  ofsl::collections_concurrent::detail::ConcurrentEnvelopeState state =
      ofsl::collections_concurrent::detail::ConcurrentEnvelopeState::active;
  std::size_t activeOperations = 0;
  mutable std::shared_mutex mutex;
  ofsl::collections_concurrent::detail::ConcurrentMapState data;
};

struct ofsn_collections_concurrent_set final {
  ofsl::collections_concurrent::detail::ConcurrentRegistryOwner* owner = nullptr;
  ofsl::collections_concurrent::detail::ConcurrentEnvelopeState state =
      ofsl::collections_concurrent::detail::ConcurrentEnvelopeState::active;
  std::size_t activeOperations = 0;
  mutable std::shared_mutex mutex;
  ofsl::collections_concurrent::detail::ConcurrentSetState data;
};

namespace ofsl::collections_concurrent {
namespace detail {

class ConcurrentRegistryOwner final {
public:
  struct Entry final {
    void* ptr = nullptr;
    void (*destroyAndFree)(void*) noexcept = nullptr;
    std::size_t activeIndex = 0;
  };

  using Table = ofsl::runtime::l0::GenerationalHandleTable<Entry, 16U>;

  std::mutex registryMutex;
  std::condition_variable registryCondition;
  std::size_t activeOperations = 0;
  bool destroying = false;
  // 采用 L0 分层代际句柄表 + 轻量内存值配额，销毁即擦除释放句柄节点并递增代次，消除 tombstone 泄漏与 ABA。
  Table table{
      ofsl::runtime::l0::resolveHandleLimit(ofsl::runtime::l0::HandleLimitProfile::LightweightDefault),
      Table::maxPlatformPointerGeneration()};
  ofstd::ValueStorage<std::uint64_t> activeTokens;

  ~ConcurrentRegistryOwner() noexcept {
    std::unique_lock<std::mutex> lock(registryMutex);
    destroying = true;
    registryCondition.wait(lock, [this] { return activeOperations == 0; });
    for (const std::uint64_t token : activeTokens) {
      if (const auto* entry = table.borrow(token);
          entry != nullptr && entry->destroyAndFree != nullptr && entry->ptr != nullptr) {
        entry->destroyAndFree(entry->ptr);
      }
      table.release(token);
    }
    activeTokens.clear();
  }
};

ConcurrentRegistryOwner& concurrentOwner() noexcept;

inline void removeActiveConcurrentToken(
    ConcurrentRegistryOwner& owner, const std::size_t index) noexcept {
  if (index >= owner.activeTokens.size()) return;
  const std::size_t lastIndex = owner.activeTokens.size() - 1U;
  if (index != lastIndex) {
    const std::uint64_t movedToken = owner.activeTokens[lastIndex];
    owner.activeTokens[index] = movedToken;
    if (auto* movedEntry = owner.table.borrow(movedToken); movedEntry != nullptr) {
      movedEntry->activeIndex = index;
    }
  }
  owner.activeTokens.pop_back();
}

template <typename Handle>
void destroyHandleNode(void* raw) noexcept {
  auto* handle = static_cast<Handle*>(raw);
  if (handle == nullptr) return;
  handle->data.release();
  handle->owner = nullptr;
  handle->state = ConcurrentEnvelopeState::tombstone;
  delete handle;
}

template <typename Handle>
Handle* findActiveConcurrentEntry(
    ConcurrentRegistryOwner& owner,
    Handle* opaqueHandle,
    std::uint64_t* outToken = nullptr,
    std::size_t* outActiveIndex = nullptr) noexcept {
  const auto token = static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(opaqueHandle));
  auto* entry = owner.table.borrow(token);
  if (entry == nullptr || entry->destroyAndFree != &destroyHandleNode<Handle>) {
    return nullptr;
  }
  auto* handle = static_cast<Handle*>(entry->ptr);
  if (handle == nullptr
      || handle->owner != &owner
      || handle->state != ConcurrentEnvelopeState::active) {
    return nullptr;
  }
  if (outToken != nullptr) *outToken = token;
  if (outActiveIndex != nullptr) *outActiveIndex = entry->activeIndex;
  return handle;
}

template <typename Handle>
class ConcurrentLease final {
public:
  explicit ConcurrentLease(Handle* opaqueHandle) noexcept
      : owner_(&concurrentOwner()) {
    if (opaqueHandle == nullptr) return;
    std::lock_guard<std::mutex> lock(owner_->registryMutex);
    if (owner_->destroying) return;
    auto* handle = findActiveConcurrentEntry(*owner_, opaqueHandle);
    if (handle == nullptr) return;
    ++handle->activeOperations;
    ++owner_->activeOperations;
    handle_ = handle;
    active_ = true;
  }

  ~ConcurrentLease() {
    if (!active_) return;
    std::lock_guard<std::mutex> lock(owner_->registryMutex);
    if (handle_->activeOperations != 0) --handle_->activeOperations;
    if (owner_->activeOperations != 0) --owner_->activeOperations;
    if (owner_->activeOperations == 0) owner_->registryCondition.notify_all();
  }

  ConcurrentLease(const ConcurrentLease&) = delete;
  ConcurrentLease& operator=(const ConcurrentLease&) = delete;

  explicit operator bool() const noexcept { return active_; }
  Handle* operator->() const noexcept { return handle_; }

private:
  ConcurrentRegistryOwner* owner_ = nullptr;
  Handle* handle_ = nullptr;
  bool active_ = false;
};

template <typename Handle>
ofsn_status_t createConcurrentHandle(Handle** outHandle) noexcept {
  if (outHandle == nullptr) return OFSN_ERR_NULL_PTR;
  *outHandle = nullptr;
  auto& owner = concurrentOwner();
  struct HandleGuard final {
    Handle* ptr = nullptr;
    ~HandleGuard() noexcept { delete ptr; }
  } guard{new (std::nothrow) Handle()};
  if (guard.ptr == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
  guard.ptr->owner = &owner;
  guard.ptr->state = ConcurrentEnvelopeState::active;

  ofsn_status_t status = OFSN_OK;
  const ofsn_status_t exStatus = ofsl::runtime::invokeWithExceptionStatus([&] {
    std::lock_guard<std::mutex> lock(owner.registryMutex);
    if (owner.destroying) { status = OFSN_ERR_NOT_INITIALIZED; return; }
    const std::uint64_t token = owner.table.allocate(ConcurrentRegistryOwner::Entry{
        guard.ptr, &destroyHandleNode<Handle>, owner.activeTokens.size()});
    if (token == 0) {
      status = OFSN_ERR_RESOURCE_EXHAUSTED;
      return;
    }
    try {
      owner.activeTokens.push_back(token);
    } catch (...) {
      owner.table.release(token);
      throw;
    }
    *outHandle = reinterpret_cast<Handle*>(static_cast<std::uintptr_t>(token));
    guard.ptr = nullptr;
  });
  return exStatus != OFSN_OK ? exStatus : status;
}

template <typename Handle>
ofsn_status_t destroyConcurrentHandle(Handle* opaqueHandle) noexcept {
  if (opaqueHandle == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  auto& owner = concurrentOwner();
  std::lock_guard<std::mutex> lock(owner.registryMutex);
  if (owner.destroying) return OFSN_ERR_NOT_INITIALIZED;
  std::uint64_t token = 0;
  std::size_t activeIndex = 0;
  auto* handle = findActiveConcurrentEntry(owner, opaqueHandle, &token, &activeIndex);
  if (handle == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (handle->activeOperations != 0) return OFSN_ERR_BUSY;
  // 先释放底层存储并从代际句柄表移除，再立即 delete 句柄节点，彻底消除 tombstone 泄漏与 ABA。
  handle->state = ConcurrentEnvelopeState::closing;
  handle->data.release();
  handle->owner = nullptr;
  handle->state = ConcurrentEnvelopeState::tombstone;
  removeActiveConcurrentToken(owner, activeIndex);
  owner.table.release(token);
  delete handle;
  return OFSN_OK;
}

inline bool isValidUtf8NoNul(const std::uint8_t* data, std::uint64_t length) noexcept {
  if (data == nullptr) return length == 0;
  if (length > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    return false;
  }
  if (length != 0 && std::memchr(data, 0, static_cast<std::size_t>(length)) != nullptr) {
    return false;
  }
  return ofsl::runtime::is_valid_utf8(data, length);
}

inline bool hasCanonicalSignedPayload(std::uint64_t payload, std::uint32_t width) noexcept {
  if (width == 64) return true;
  const std::uint64_t valueMask = (UINT64_C(1) << width) - 1;
  const std::uint64_t signBit = UINT64_C(1) << (width - 1);
  const std::uint64_t high = payload & ~valueMask;
  return (payload & signBit) == 0 ? high == 0 : high == ~valueMask;
}

inline bool hasCanonicalUnsignedPayload(std::uint64_t payload, std::uint32_t width) noexcept {
  return width == 64 || (payload >> width) == 0;
}

template <typename ByteVec>
bool validateCanonicalCollectionPayload(std::int32_t kind, const ByteVec& bytes) {
  if (!isValidUtf8NoNul(bytes.data(), bytes.size())) return false;
  ofsl::json::json_detail::Rfc8259Parser parser(
      bytes.data(), bytes.size(), kValueCanonicalMaxDepth,
      kValueCanonicalMaxNodes, kMaxValuePayloadBytes);
  const auto outcome = parser.parse();
  if (outcome.error != ofsl::json::json_detail::JsonErrorKind::none) return false;
  const bool isArrayKind = kind == 16 || kind == 17 || kind == 19;
  if (isArrayKind && outcome.guard.value.kind != ofstd::CanonicalJsonValue::Kind::array) {
    return false;
  }
  if (kind == 18 && outcome.guard.value.kind != ofstd::CanonicalJsonValue::Kind::object) {
    return false;
  }
  ofsl::json::json_detail::TextBuffer canonical;
  if (!ofsl::json::json_detail::renderFormattedValue(outcome.guard.value, 0, kMaxValuePayloadBytes, canonical)) {
    return false;
  }
  return canonical.size() == bytes.size()
      && (bytes.empty() || std::memcmp(canonical.data(), bytes.data(), bytes.size()) == 0);
}

inline bool validateValue(const Value& value) {
  if (ofstd::findValueKind(value.kind) == nullptr) return false;
  if (value.bytesPayload.size() > kMaxValuePayloadBytes) return false;

  switch (value.kind) {
    case 1:
      return value.scalarPayload == 0 && value.bytesPayload.empty();
    case 2:
      return value.scalarPayload <= 1 && value.bytesPayload.empty();
    case 3:
      return hasCanonicalSignedPayload(value.scalarPayload, 8) && value.bytesPayload.empty();
    case 4:
      return hasCanonicalUnsignedPayload(value.scalarPayload, 8) && value.bytesPayload.empty();
    case 5:
      return hasCanonicalSignedPayload(value.scalarPayload, 16) && value.bytesPayload.empty();
    case 6:
      return hasCanonicalUnsignedPayload(value.scalarPayload, 16) && value.bytesPayload.empty();
    case 7:
      return hasCanonicalSignedPayload(value.scalarPayload, 32) && value.bytesPayload.empty();
    case 8:
      return hasCanonicalUnsignedPayload(value.scalarPayload, 32) && value.bytesPayload.empty();
    case 9:
    case 10:
      return value.bytesPayload.empty();
    case 11:
      return (value.scalarPayload >> 32) == 0
          && std::isfinite(std::bit_cast<float>(static_cast<std::uint32_t>(value.scalarPayload)))
          && value.bytesPayload.empty();
    case 12:
      return std::isfinite(std::bit_cast<double>(value.scalarPayload))
          && value.bytesPayload.empty();
    case 13:
      return value.scalarPayload <= 0x10ffffU
          && !(value.scalarPayload >= 0xd800U && value.scalarPayload <= 0xdfffU)
          && value.bytesPayload.empty();
    case 14:
      return value.scalarPayload == 0
          && isValidUtf8NoNul(value.bytesPayload.data(), value.bytesPayload.size());
    case 15:
      return value.scalarPayload == 0;
    case 16:
    case 17:
    case 18:
    case 19:
      return value.scalarPayload == 0
          && validateCanonicalCollectionPayload(value.kind, value.bytesPayload);
    default:
      return false;
  }
}

inline ofsn_status_t decodeAndStoreValue(const std::uint8_t* raw,
                                  std::uint64_t rawLen,
                                  StoredValue& outStored) {
  if (raw == nullptr && rawLen != 0) return OFSN_ERR_NULL_PTR;
  if (rawLen > kConcurrentMaxSerializedBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;

  Value decoded;
  auto status = generatedCanonicalDecodeValue(raw, rawLen, &decoded);
  if (status != OFSN_OK) return status;
  if (!validateValue(decoded)) return OFSN_ERR_INVALID_ARG;

  std::uint64_t canonicalLen = 0;
  status = generatedCanonicalEncodeValue(decoded, nullptr, 0, &canonicalLen);
  if (status != OFSN_OK) return status;
  if (canonicalLen > kConcurrentMaxSerializedBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;

  ByteBuffer canonicalBytes(static_cast<std::size_t>(canonicalLen));
  std::uint64_t written = 0;
  status = generatedCanonicalEncodeValue(
      decoded, canonicalBytes.empty() ? nullptr : canonicalBytes.data(),
      canonicalLen, &written);
  if (status != OFSN_OK) return status;
  if (written != canonicalLen) return OFSN_ERR_INTERNAL;

  outStored.value = std::move(decoded);
  outStored.canonicalJson = std::move(canonicalBytes);
  return OFSN_OK;
}

inline ofsn_status_t writeByteBuffer(const ByteBuffer& bytes,
                              std::uint8_t* outBuf,
                              std::uint64_t outCap,
                              std::uint64_t* outLen) noexcept {
  if (outLen == nullptr) return OFSN_ERR_NULL_PTR;
  if (outBuf == nullptr && outCap != 0) return OFSN_ERR_NULL_PTR;
  *outLen = static_cast<std::uint64_t>(bytes.size());
  if (outBuf == nullptr && outCap == 0) return OFSN_OK;
  if (outCap < bytes.size()) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (!bytes.empty()) std::memcpy(outBuf, bytes.data(), bytes.size());
  return OFSN_OK;
}

inline std::uint64_t arraySerializedSize(std::uint64_t count,
                                  std::uint64_t totalItemBytes) noexcept {
  return 2ULL + totalItemBytes + (count > 0 ? count - 1ULL : 0ULL);
}

template <typename ItemAccessor>
ofsn_status_t writeJsonArrayResult(std::size_t count,
                                   std::uint64_t totalItemBytes,
                                   ItemAccessor&& getItemBytes,
                                   std::uint8_t* outBuf,
                                   std::uint64_t outCap,
                                   std::uint64_t* outLen) noexcept {
  if (outLen == nullptr) return OFSN_ERR_NULL_PTR;
  if (outBuf == nullptr && outCap != 0) return OFSN_ERR_NULL_PTR;
  const std::uint64_t required = arraySerializedSize(
      static_cast<std::uint64_t>(count), totalItemBytes);
  if (required > kConcurrentMaxSerializedBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
  *outLen = required;
  if (outBuf == nullptr && outCap == 0) return OFSN_OK;
  if (outCap < required) return OFSN_ERR_BUFFER_TOO_SMALL;

  std::size_t offset = 0;
  outBuf[offset++] = static_cast<std::uint8_t>('[');
  for (std::size_t i = 0; i < count; ++i) {
    if (i != 0) outBuf[offset++] = static_cast<std::uint8_t>(',');
    const auto& bytes = getItemBytes(i);
    if (!bytes.empty()) {
      std::memcpy(outBuf + offset, bytes.data(), bytes.size());
      offset += bytes.size();
    }
  }
  outBuf[offset++] = static_cast<std::uint8_t>(']');
  return OFSN_OK;
}

inline bool lessUtf8Key(const TextBuffer& left, const TextBuffer& right) noexcept {
  return std::lexicographical_compare(
      left.begin(), left.end(), right.begin(), right.end(),
      [](char lhs, char rhs) {
        return static_cast<unsigned char>(lhs) < static_cast<unsigned char>(rhs);
      });
}

inline bool lessUnsignedBytes(const ByteBuffer& left, const ByteBuffer& right) noexcept {
  return std::lexicographical_compare(left.begin(), left.end(), right.begin(), right.end());
}

inline TextBuffer quoteUtf8JsonString(const TextBuffer& value) {
  TextBuffer output;
  output.reserve(value.size() + 2);
  output.push_back('"');
  constexpr char hexDigits[] = "0123456789abcdef";
  for (const char ch : value) {
    const auto byte = static_cast<unsigned char>(ch);
    switch (byte) {
      case '"': output += "\\\""; break;
      case '\\': output += "\\\\"; break;
      case '\b': output += "\\b"; break;
      case '\f': output += "\\f"; break;
      case '\n': output += "\\n"; break;
      case '\r': output += "\\r"; break;
      case '\t': output += "\\t"; break;
      default:
        if (byte < 0x20U) {
          output += "\\u00";
          output.push_back(hexDigits[byte >> 4U]);
          output.push_back(hexDigits[byte & 0x0FU]);
        } else {
          output.push_back(static_cast<char>(byte));
        }
        break;
    }
  }
  output.push_back('"');
  return output;
}

inline ofsn_status_t validateKeyBytes(const char* key,
                               std::uint64_t keyLen,
                               TextBuffer& outKey) {
  if (key == nullptr && keyLen != 0) return OFSN_ERR_NULL_PTR;
  if (keyLen > kConcurrentMaxSerializedBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
  if (!isValidUtf8NoNul(reinterpret_cast<const std::uint8_t*>(key), keyLen)) {
    return OFSN_ERR_INVALID_ARG;
  }
  if (keyLen == 0) {
    outKey.clear();
  } else {
    outKey.assign(key, static_cast<std::size_t>(keyLen));
  }
  return OFSN_OK;
}

}  // namespace detail
}  // namespace ofsl::collections_concurrent

#endif
