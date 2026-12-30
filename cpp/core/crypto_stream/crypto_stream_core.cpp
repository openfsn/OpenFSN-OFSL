// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
// crypto_stream 流式 Hash / HMAC / AEAD 句柄表及生命周期管理实现。

#include "crypto_stream_core.h"

#include "ofsn_utf8.h"
#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_security_limits.h"
#include "../../runtime/ofsn_cancel_id_registry.hpp"
#include <botan/aead.h>
#include <botan/exceptn.h>
#include <botan/hash.h>
#include <botan/mac.h>
#include <botan/mem_ops.h>

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <memory>
#include <mutex>
#include <span>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace ofsl::crypto_stream {
namespace {

constexpr std::uint64_t kMaxXofBytes = 1048576ULL;
constexpr std::size_t kMaxStreamHandlesPerKind =
    static_cast<std::size_t>(OFSN_LIMIT_HANDLES_PER_INSTANCE_MAX_OS_IO_DEFAULT);
// 流式 AEAD 解密缓存硬上限（16 MiB），防止未认证密文无限堆积耗尽内存。
constexpr std::size_t kMaxAeadDecryptBufferBytes = 16U * 1024U * 1024U;

bool fitsSizeT(std::uint64_t len) noexcept {
  return len <= static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max());
}

ofsn_status_t checkInputSpan(const std::uint8_t* ptr,
                             std::uint64_t len,
                             std::span<const std::uint8_t>* outSpan) noexcept {
  if (outSpan == nullptr) return OFSN_ERR_NULL_PTR;
  if (ptr == nullptr && len != 0ULL) return OFSN_ERR_NULL_PTR;
  if (!fitsSizeT(len)) return OFSN_ERR_RESOURCE_EXHAUSTED;
  *outSpan = std::span<const std::uint8_t>(ptr, static_cast<std::size_t>(len));
  return OFSN_OK;
}

ofsn_status_t checkUtf8Arg(const char* ptr,
                           std::uint64_t len,
                           std::string_view* outView) noexcept {
  if (outView == nullptr) return OFSN_ERR_NULL_PTR;
  if (ptr == nullptr && len != 0ULL) return OFSN_ERR_NULL_PTR;
  if (!fitsSizeT(len)) return OFSN_ERR_RESOURCE_EXHAUSTED;
  if (!ofsl::runtime::is_valid_utf8(reinterpret_cast<const std::uint8_t*>(ptr), len)) {
    return OFSN_ERR_INVALID_ARG;
  }
  *outView = std::string_view(ptr == nullptr ? "" : ptr, static_cast<std::size_t>(len));
  return OFSN_OK;
}

ofsn_status_t checkOutputArgs(const std::uint8_t* outBuf,
                              std::uint64_t outCap,
                              const std::uint64_t* outLen) noexcept {
  if (outLen == nullptr || (outBuf == nullptr && outCap != 0ULL)) {
    return OFSN_ERR_NULL_PTR;
  }
  return OFSN_OK;
}

ofsn_status_t mapExceptionToStatus(const std::exception& ex) noexcept {
  if (dynamic_cast<const Botan::Invalid_Authentication_Tag*>(&ex) != nullptr ||
      dynamic_cast<const Botan::Integrity_Failure*>(&ex) != nullptr) {
    return OFSN_CRYPTO_STREAM_ERR_INVALID_CIPHERTEXT;
  }
  if (dynamic_cast<const Botan::Lookup_Error*>(&ex) != nullptr ||
      dynamic_cast<const Botan::Not_Implemented*>(&ex) != nullptr) {
    return OFSN_CRYPTO_STREAM_ERR_UNSUPPORTED_ALGORITHM;
  }
  if (dynamic_cast<const Botan::Invalid_Key_Length*>(&ex) != nullptr) {
    return OFSN_CRYPTO_STREAM_ERR_INVALID_KEY;
  }
  if (dynamic_cast<const Botan::Invalid_IV_Length*>(&ex) != nullptr ||
      dynamic_cast<const Botan::Invalid_Argument*>(&ex) != nullptr ||
      dynamic_cast<const std::invalid_argument*>(&ex) != nullptr ||
      dynamic_cast<const Botan::Decoding_Error*>(&ex) != nullptr) {
    return OFSN_ERR_INVALID_ARG;
  }
  return OFSN_ERR_INTERNAL;
}

template <typename Fn>
ofsn_status_t runNoexcept(Fn&& fn) noexcept {
  try {
    return fn();
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (const std::exception& ex) {
    return mapExceptionToStatus(ex);
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

// 通用分层代际句柄表（基于 L0 GenerationalHandleTable，OS/I/O 实例级默认限额 1024，32/64 位无截断代次）。
template <typename HandlePtr, typename SlotData>
class StreamHandleTable final {
public:
  using Table = ofsl::runtime::l0::GenerationalHandleTable<SlotData, 16U>;

  StreamHandleTable() noexcept
      : table_(kMaxStreamHandlesPerKind, Table::maxPlatformPointerGeneration()) {}

  ofsn_status_t insert(SlotData&& slotData, HandlePtr* outHandle) noexcept {
    if (outHandle == nullptr) return OFSN_ERR_NULL_PTR;
    std::lock_guard<std::mutex> lock(mutex_);
    if (table_.activeCount() >= kMaxStreamHandlesPerKind) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    try {
      activeIds_.reserve(activeIds_.size() + 1U);
    } catch (const std::bad_alloc&) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    } catch (...) {
      return OFSN_ERR_INTERNAL;
    }
    const std::uint64_t handleId = table_.allocate(std::move(slotData));
    if (handleId == 0U) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
    activeIds_.push_back(handleId);
    *outHandle = reinterpret_cast<HandlePtr>(static_cast<std::uintptr_t>(handleId));
    return OFSN_OK;
  }

  template <typename Fn>
  ofsn_status_t withSlot(HandlePtr handle, Fn&& fn) noexcept {
    if (handle == nullptr) return OFSN_ERR_NOT_INITIALIZED;
    const auto handleId = static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(handle));
    std::lock_guard<std::mutex> lock(mutex_);
    auto* const slot = table_.borrow(handleId);
    if (slot == nullptr) {
      return OFSN_ERR_NOT_INITIALIZED;
    }
    return fn(*slot);
  }

  ofsn_status_t destroy(HandlePtr handle) noexcept {
    if (handle == nullptr) return OFSN_ERR_NOT_INITIALIZED;
    const auto handleId = static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(handle));
    SlotData removed{};
    {
      std::lock_guard<std::mutex> lock(mutex_);
      if (!table_.release(handleId, &removed)) {
        return OFSN_ERR_NOT_INITIALIZED;
      }
      const auto it = std::find(activeIds_.begin(), activeIds_.end(), handleId);
      if (it != activeIds_.end()) {
        *it = activeIds_.back();
        activeIds_.pop_back();
      }
    }
    // removed 在互斥锁外析构，SlotData 中的敏感密钥缓冲随之清零回收。
    return OFSN_OK;
  }

  void clearAll() noexcept {
    std::vector<SlotData> drained;
    {
      std::lock_guard<std::mutex> lock(mutex_);
      for (const std::uint64_t id : activeIds_) {
        SlotData removed{};
        if (table_.release(id, &removed)) {
          drained.push_back(std::move(removed));
        }
      }
      activeIds_.clear();
    }
    drained.clear();
  }

private:
  std::mutex mutex_;
  Table table_;
  std::vector<std::uint64_t> activeIds_;
};

struct HashSlot final {
  std::unique_ptr<Botan::HashFunction> hash;
  bool finalized = false; bool aborted = false; std::uint64_t cancelId = 0ULL;
};

struct HmacSlot final {
  std::unique_ptr<Botan::MessageAuthenticationCode> mac;
  bool finalized = false; bool aborted = false; std::uint64_t cancelId = 0ULL;
};

struct AeadSlot final {
  std::unique_ptr<Botan::AEAD_Mode> aead;
  Botan::secure_vector<std::uint8_t> pending;
  std::size_t tagSize = 16U;
  bool encryptMode = true;
  bool finalized = false; bool aborted = false; bool bounded = false; std::uint64_t cancelId = 0ULL; std::size_t maxBufferedBytes = kMaxAeadDecryptBufferBytes;
};

StreamHandleTable<ofsn_hash_stream_t*, HashSlot>& hashTable() noexcept {
  static StreamHandleTable<ofsn_hash_stream_t*, HashSlot> table;
  return table;
}

StreamHandleTable<ofsn_hmac_stream_t*, HmacSlot>& hmacTable() noexcept {
  static StreamHandleTable<ofsn_hmac_stream_t*, HmacSlot> table;
  return table;
}

StreamHandleTable<ofsn_aead_stream_t*, AeadSlot>& aeadTable() noexcept {
  static StreamHandleTable<ofsn_aead_stream_t*, AeadSlot> table;
  return table;
}

ofsn_status_t resolveHashSpec(std::string_view algo,
                              std::uint32_t outputLength,
                              std::string* outBotanName) noexcept {
  if (algo == "SHAKE-128" || algo == "SHAKE-256") {
    if (outputLength == 0U) return OFSN_ERR_INVALID_ARG;
    if (outputLength > kMaxXofBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
    const std::uint64_t bits = static_cast<std::uint64_t>(outputLength) * 8ULL;
    *outBotanName = std::string(algo) + "(" + std::to_string(bits) + ")";
    return OFSN_OK;
  }

  std::string_view mapped;
  std::uint32_t expectedLen = 0U;
  if (algo == "SHA-256") { mapped = "SHA-256"; expectedLen = 32U; }
  else if (algo == "SHA-384") { mapped = "SHA-384"; expectedLen = 48U; }
  else if (algo == "SHA-512") { mapped = "SHA-512"; expectedLen = 64U; }
  else if (algo == "SHA3-256") { mapped = "SHA-3(256)"; expectedLen = 32U; }
  else if (algo == "SHA3-384") { mapped = "SHA-3(384)"; expectedLen = 48U; }
  else if (algo == "SHA3-512") { mapped = "SHA-3(512)"; expectedLen = 64U; }
  else if (algo == "BLAKE2b-256") { mapped = "BLAKE2b(256)"; expectedLen = 32U; }
  else if (algo == "BLAKE2b-512") { mapped = "BLAKE2b(512)"; expectedLen = 64U; }
  else if (algo == "SM3") { mapped = "SM3"; expectedLen = 32U; }
  else {
    return OFSN_CRYPTO_STREAM_ERR_UNSUPPORTED_ALGORITHM;
  }

  if (outputLength != 0U && outputLength != expectedLen) {
    return OFSN_ERR_INVALID_ARG;
  }
  *outBotanName = std::string(mapped);
  return OFSN_OK;
}

ofsn_status_t resolveMacSpec(std::string_view algo,
                             std::size_t customizationLen,
                             std::uint32_t outputLength,
                             std::string* outBotanName,
                             bool* outIsKmac) noexcept {
  *outIsKmac = false;
  if (algo == "KMAC-128" || algo == "KMAC-256") {
    if (outputLength == 0U) return OFSN_ERR_INVALID_ARG;
    if (outputLength > kMaxXofBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
    const std::uint64_t bits = static_cast<std::uint64_t>(outputLength) * 8ULL;
    *outBotanName = std::string(algo) + "(" + std::to_string(bits) + ")";
    *outIsKmac = true;
    return OFSN_OK;
  }

  if (customizationLen != 0U) {
    return OFSN_ERR_INVALID_ARG;
  }

  std::string_view mapped;
  std::uint32_t expectedLen = 0U;
  if (algo == "HMAC-SHA256") { mapped = "HMAC(SHA-256)"; expectedLen = 32U; }
  else if (algo == "HMAC-SHA384") { mapped = "HMAC(SHA-384)"; expectedLen = 48U; }
  else if (algo == "HMAC-SHA512") { mapped = "HMAC(SHA-512)"; expectedLen = 64U; }
  else if (algo == "HMAC-SHA3-256") { mapped = "HMAC(SHA-3(256))"; expectedLen = 32U; }
  else if (algo == "HMAC-SHA3-384") { mapped = "HMAC(SHA-3(384))"; expectedLen = 48U; }
  else if (algo == "HMAC-SHA3-512") { mapped = "HMAC(SHA-3(512))"; expectedLen = 64U; }
  else if (algo == "HMAC-SM3") { mapped = "HMAC(SM3)"; expectedLen = 32U; }
  else {
    return OFSN_CRYPTO_STREAM_ERR_UNSUPPORTED_ALGORITHM;
  }

  if (outputLength != 0U && outputLength != expectedLen) {
    return OFSN_ERR_INVALID_ARG;
  }
  *outBotanName = std::string(mapped);
  return OFSN_OK;
}

ofsn_status_t resolveAeadSpec(std::string_view algo,
                              std::size_t keyLen,
                              std::size_t nonceLen,
                              std::string* outBotanName) noexcept {
  std::size_t expectedKey = 0U;
  std::size_t expectedNonce = 12U;
  if (algo == "AES-128-GCM") { *outBotanName = "AES-128/GCM"; expectedKey = 16U; }
  else if (algo == "AES-192-GCM") { *outBotanName = "AES-192/GCM"; expectedKey = 24U; }
  else if (algo == "AES-256-GCM") { *outBotanName = "AES-256/GCM"; expectedKey = 32U; }
  else if (algo == "ChaCha20-Poly1305") { *outBotanName = "ChaCha20Poly1305"; expectedKey = 32U; }
  else if (algo == "XChaCha20-Poly1305") {
    *outBotanName = "ChaCha20Poly1305";
    expectedKey = 32U;
    expectedNonce = 24U;
  }
  else if (algo == "SM4-GCM") { *outBotanName = "SM4/GCM"; expectedKey = 16U; }
  else {
    return OFSN_CRYPTO_STREAM_ERR_UNSUPPORTED_ALGORITHM;
  }

  if (keyLen != expectedKey) return OFSN_CRYPTO_STREAM_ERR_INVALID_KEY;
  if (nonceLen != expectedNonce) return OFSN_ERR_INVALID_ARG;
  return OFSN_OK;
}

}  // namespace

ofsn_status_t ownerCleanup() noexcept {
  return runNoexcept([]() -> ofsn_status_t {
    hashTable().clearAll();
    hmacTable().clearAll();
    aeadTable().clearAll();
    return OFSN_OK;
  });
}

ofsn_status_t hashStreamCreate(
    const ofsn_context_t*,
    const char* algorithm,
    std::uint64_t algorithm_len,
    std::uint32_t output_length,
    ofsn_hash_stream_t** out_handle) noexcept {
  if (out_handle == nullptr) return OFSN_ERR_NULL_PTR;
  return runNoexcept([&]() -> ofsn_status_t {
    std::string_view algoView;
    if (const auto s = checkUtf8Arg(algorithm, algorithm_len, &algoView); s != OFSN_OK) {
      return s;
    }
    std::string botanName;
    if (const auto s = resolveHashSpec(algoView, output_length, &botanName); s != OFSN_OK) {
      return s;
    }
    HashSlot slot{};
    slot.hash = Botan::HashFunction::create_or_throw(botanName);
    return hashTable().insert(std::move(slot), out_handle);
  });
}

ofsn_status_t hashStreamUpdate(
    const ofsn_context_t*,
    ofsn_hash_stream_t* stream,
    const std::uint8_t* data,
    std::uint64_t data_len) noexcept {
  return runNoexcept([&]() -> ofsn_status_t {
    std::span<const std::uint8_t> dataSpan;
    if (const auto s = checkInputSpan(data, data_len, &dataSpan); s != OFSN_OK) {
      return s;
    }
    return hashTable().withSlot(stream, [&](HashSlot& slot) -> ofsn_status_t {
      if (slot.aborted || (slot.cancelId != 0ULL && ofsl::runtime::isCancelIdTriggered(slot.cancelId, ofsl::runtime::resolveExternalCancelIdQueryFn()))) { slot.aborted = true; slot.hash.reset(); return OFSN_ERR_NOT_INITIALIZED; } if (slot.finalized || !slot.hash) return OFSN_CRYPTO_STREAM_ERR_INVALID_STATE;
      if (!dataSpan.empty()) {
        slot.hash->update(dataSpan);
      }
      return OFSN_OK;
    });
  });
}

ofsn_status_t hashStreamDigest(
    const ofsn_context_t*,
    ofsn_hash_stream_t* stream,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (const auto s = checkOutputArgs(out_buf, out_cap, out_len); s != OFSN_OK) {
    return s;
  }
  return runNoexcept([&]() -> ofsn_status_t {
    return hashTable().withSlot(stream, [&](HashSlot& slot) -> ofsn_status_t {
      if (slot.aborted || (slot.cancelId != 0ULL && ofsl::runtime::isCancelIdTriggered(slot.cancelId, ofsl::runtime::resolveExternalCancelIdQueryFn()))) { slot.aborted = true; slot.hash.reset(); return OFSN_ERR_NOT_INITIALIZED; } if (slot.finalized || !slot.hash) return OFSN_CRYPTO_STREAM_ERR_INVALID_STATE;
      const std::size_t outSize = slot.hash->output_length();
      *out_len = static_cast<std::uint64_t>(outSize);
      // 探测或容量不足时不消耗流式状态，允许调用方分配缓冲区后重试。
      if (out_buf == nullptr && out_cap == 0ULL) return OFSN_OK;
      if (out_cap < outSize) return OFSN_ERR_BUFFER_TOO_SMALL;
      auto snapshot = slot.hash->copy_state();
      const auto digest = snapshot->final_stdvec();
      if (digest.size() != outSize) return OFSN_ERR_INTERNAL;
      if (!digest.empty()) std::memcpy(out_buf, digest.data(), digest.size());
      slot.finalized = true;
      slot.hash.reset();
      return OFSN_OK;
    });
  });
}

ofsn_status_t hashStreamDestroy(ofsn_hash_stream_t* stream) noexcept {
  return hashTable().destroy(stream);
}

ofsn_status_t hmacStreamCreate(
    const ofsn_context_t*,
    const char* algorithm,
    std::uint64_t algorithm_len,
    const std::uint8_t* key,
    std::uint64_t key_len,
    const std::uint8_t* customization,
    std::uint64_t customization_len,
    std::uint32_t output_length,
    ofsn_hmac_stream_t** out_handle) noexcept {
  if (out_handle == nullptr) return OFSN_ERR_NULL_PTR;
  return runNoexcept([&]() -> ofsn_status_t {
    std::string_view algoView;
    if (const auto s = checkUtf8Arg(algorithm, algorithm_len, &algoView); s != OFSN_OK) {
      return s;
    }
    std::span<const std::uint8_t> keySpan;
    std::span<const std::uint8_t> customSpan;
    if (const auto s = checkInputSpan(key, key_len, &keySpan); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(customization, customization_len, &customSpan); s != OFSN_OK) {
      return s;
    }
    if (keySpan.empty()) return OFSN_CRYPTO_STREAM_ERR_INVALID_KEY;

    std::string botanName;
    bool isKmac = false;
    if (const auto s = resolveMacSpec(
            algoView, customSpan.size(), output_length, &botanName, &isKmac);
        s != OFSN_OK) {
      return s;
    }

    auto mac = Botan::MessageAuthenticationCode::create_or_throw(botanName);
    Botan::secure_vector<std::uint8_t> secKey(keySpan.begin(), keySpan.end());
    try {
      mac->set_key(secKey);
      if (isKmac) {
        mac->start(customSpan);
      }
    } catch (const Botan::Invalid_Key_Length&) {
      return OFSN_CRYPTO_STREAM_ERR_INVALID_KEY;
    }

    HmacSlot slot{};
    slot.mac = std::move(mac);
    return hmacTable().insert(std::move(slot), out_handle);
  });
}

ofsn_status_t hmacStreamUpdate(
    const ofsn_context_t*,
    ofsn_hmac_stream_t* stream,
    const std::uint8_t* data,
    std::uint64_t data_len) noexcept {
  return runNoexcept([&]() -> ofsn_status_t {
    std::span<const std::uint8_t> dataSpan;
    if (const auto s = checkInputSpan(data, data_len, &dataSpan); s != OFSN_OK) {
      return s;
    }
    return hmacTable().withSlot(stream, [&](HmacSlot& slot) -> ofsn_status_t {
      if (slot.aborted || (slot.cancelId != 0ULL && ofsl::runtime::isCancelIdTriggered(slot.cancelId, ofsl::runtime::resolveExternalCancelIdQueryFn()))) { slot.aborted = true; slot.mac.reset(); return OFSN_ERR_NOT_INITIALIZED; } if (slot.finalized || !slot.mac) return OFSN_CRYPTO_STREAM_ERR_INVALID_STATE;
      if (!dataSpan.empty()) {
        slot.mac->update(dataSpan);
      }
      return OFSN_OK;
    });
  });
}

ofsn_status_t hmacStreamFinalize(
    const ofsn_context_t*,
    ofsn_hmac_stream_t* stream,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (const auto s = checkOutputArgs(out_buf, out_cap, out_len); s != OFSN_OK) {
    return s;
  }
  return runNoexcept([&]() -> ofsn_status_t {
    return hmacTable().withSlot(stream, [&](HmacSlot& slot) -> ofsn_status_t {
      if (slot.aborted || (slot.cancelId != 0ULL && ofsl::runtime::isCancelIdTriggered(slot.cancelId, ofsl::runtime::resolveExternalCancelIdQueryFn()))) { slot.aborted = true; slot.mac.reset(); return OFSN_ERR_NOT_INITIALIZED; } if (slot.finalized || !slot.mac) return OFSN_CRYPTO_STREAM_ERR_INVALID_STATE;
      const std::size_t outSize = slot.mac->output_length();
      *out_len = static_cast<std::uint64_t>(outSize);
      // 探测或容量不足时不消耗 MAC 状态。
      if (out_buf == nullptr && out_cap == 0ULL) return OFSN_OK;
      if (out_cap < outSize) return OFSN_ERR_BUFFER_TOO_SMALL;
      Botan::secure_vector<std::uint8_t> tag(outSize);
      slot.mac->final(tag.data());
      if (!tag.empty()) std::memcpy(out_buf, tag.data(), tag.size());
      slot.finalized = true;
      slot.mac.reset();
      return OFSN_OK;
    });
  });
}

ofsn_status_t hmacStreamDestroy(ofsn_hmac_stream_t* stream) noexcept {
  return hmacTable().destroy(stream);
}

ofsn_status_t aeadStreamCreate(
    const ofsn_context_t*,
    const char* algorithm,
    std::uint64_t algorithm_len,
    std::int32_t encrypt_mode,
    const std::uint8_t* key,
    std::uint64_t key_len,
    const std::uint8_t* nonce,
    std::uint64_t nonce_len,
    const std::uint8_t* aad,
    std::uint64_t aad_len,
    ofsn_aead_stream_t** out_handle) noexcept {
  if (out_handle == nullptr) return OFSN_ERR_NULL_PTR;
  return runNoexcept([&]() -> ofsn_status_t {
    std::string_view algoView;
    if (const auto s = checkUtf8Arg(algorithm, algorithm_len, &algoView); s != OFSN_OK) {
      return s;
    }
    std::span<const std::uint8_t> keySpan;
    std::span<const std::uint8_t> nonceSpan;
    std::span<const std::uint8_t> aadSpan;
    if (const auto s = checkInputSpan(key, key_len, &keySpan); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(nonce, nonce_len, &nonceSpan); s != OFSN_OK) return s;
    if (const auto s = checkInputSpan(aad, aad_len, &aadSpan); s != OFSN_OK) return s;

    std::string botanName;
    if (const auto s = resolveAeadSpec(
            algoView, keySpan.size(), nonceSpan.size(), &botanName);
        s != OFSN_OK) {
      return s;
    }

    const bool enc = (encrypt_mode != 0);
    auto aead = Botan::AEAD_Mode::create_or_throw(
        botanName, enc ? Botan::Cipher_Dir::Encryption : Botan::Cipher_Dir::Decryption);
    Botan::secure_vector<std::uint8_t> secKey(keySpan.begin(), keySpan.end());
    aead->set_key(secKey);
    aead->set_associated_data(aadSpan);
    aead->start(nonceSpan);

    AeadSlot slot{};
    slot.tagSize = aead->tag_size();
    slot.aead = std::move(aead);
    slot.encryptMode = enc;
    return aeadTable().insert(std::move(slot), out_handle);
  });
}

ofsn_status_t aeadStreamUpdate(
    const ofsn_context_t*,
    ofsn_aead_stream_t* stream,
    const std::uint8_t* chunk,
    std::uint64_t chunk_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (const auto s = checkOutputArgs(out_buf, out_cap, out_len); s != OFSN_OK) {
    return s;
  }
  return runNoexcept([&]() -> ofsn_status_t {
    std::span<const std::uint8_t> chunkSpan;
    if (const auto s = checkInputSpan(chunk, chunk_len, &chunkSpan); s != OFSN_OK) {
      return s;
    }
    return aeadTable().withSlot(stream, [&](AeadSlot& slot) -> ofsn_status_t {
      if (slot.aborted || (slot.cancelId != 0ULL && ofsl::runtime::isCancelIdTriggered(slot.cancelId, ofsl::runtime::resolveExternalCancelIdQueryFn()))) { Botan::zap(slot.pending); slot.aead.reset(); slot.aborted = true; return OFSN_ERR_NOT_INITIALIZED; } if (slot.finalized || !slot.aead) return OFSN_CRYPTO_STREAM_ERR_INVALID_STATE;
      if (chunkSpan.size() > std::numeric_limits<std::size_t>::max() - slot.pending.size()) {
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
      if (!slot.encryptMode) {
        // 解密模式下严格禁止提前处理或输出未认证明文（防 RUP 漏洞），仅在预算内缓存密文。
        if (chunkSpan.size() > slot.maxBufferedBytes - slot.pending.size()) {
          if (slot.bounded) { return OFSN_ERR_BUSY; } Botan::zap(slot.pending);
          slot.aead.reset();
          slot.finalized = true;
          return OFSN_ERR_RESOURCE_EXHAUSTED;
        }
        *out_len = 0ULL;
        if (out_buf == nullptr && out_cap == 0ULL) return OFSN_OK;
        if (!chunkSpan.empty()) {
          slot.pending.insert(slot.pending.end(), chunkSpan.begin(), chunkSpan.end());
        }
        return OFSN_OK;
      }

      const std::size_t totalPending = slot.pending.size() + chunkSpan.size();
      const std::size_t gran = slot.aead->update_granularity();
      const std::size_t processable =
          (totalPending > 0U && gran > 0U)
              ? ((totalPending / gran) * gran)
              : 0U;

      *out_len = static_cast<std::uint64_t>(processable);
      // 探测或容量不足时绝不写入 pending 或推进 cipher 状态，保证两阶段调用幂等。
      if (out_buf == nullptr && out_cap == 0ULL) return OFSN_OK;
      if (out_cap < processable) return OFSN_ERR_BUFFER_TOO_SMALL;

      if (!chunkSpan.empty()) {
        slot.pending.insert(slot.pending.end(), chunkSpan.begin(), chunkSpan.end());
      }
      if (processable > 0U) {
        const std::size_t written = slot.aead->process(slot.pending.data(), processable);
        if (written > out_cap) {
          Botan::zap(slot.pending);
          slot.aead.reset();
          slot.finalized = true;
          return OFSN_ERR_INTERNAL;
        }
        if (written > 0U) std::memcpy(out_buf, slot.pending.data(), written);
        *out_len = static_cast<std::uint64_t>(written);
        slot.pending.erase(slot.pending.begin(),
                           slot.pending.begin() + static_cast<std::ptrdiff_t>(processable));
      } else {
        *out_len = 0ULL;
      }
      return OFSN_OK;
    });
  });
}

ofsn_status_t aeadStreamFinish(
    const ofsn_context_t*,
    ofsn_aead_stream_t* stream,
    const std::uint8_t* final_chunk,
    std::uint64_t final_chunk_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (const auto s = checkOutputArgs(out_buf, out_cap, out_len); s != OFSN_OK) {
    return s;
  }
  return runNoexcept([&]() -> ofsn_status_t {
    std::span<const std::uint8_t> finalSpan;
    if (const auto s = checkInputSpan(final_chunk, final_chunk_len, &finalSpan);
        s != OFSN_OK) {
      return s;
    }
    return aeadTable().withSlot(stream, [&](AeadSlot& slot) -> ofsn_status_t {
      if (slot.aborted || (slot.cancelId != 0ULL && ofsl::runtime::isCancelIdTriggered(slot.cancelId, ofsl::runtime::resolveExternalCancelIdQueryFn()))) { Botan::zap(slot.pending); slot.aead.reset(); slot.aborted = true; return OFSN_ERR_NOT_INITIALIZED; } if (slot.finalized || !slot.aead) return OFSN_CRYPTO_STREAM_ERR_INVALID_STATE;
      if (finalSpan.size() > std::numeric_limits<std::size_t>::max() - slot.pending.size()) {
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
      if (!slot.encryptMode && finalSpan.size() > slot.maxBufferedBytes - slot.pending.size()) {
        Botan::zap(slot.pending);
        slot.aead.reset();
        slot.finalized = true;
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
      const std::size_t totalInput = slot.pending.size() + finalSpan.size();
      if (!slot.encryptMode && totalInput < slot.tagSize) {
        Botan::zap(slot.pending);
        slot.aead.reset();
        slot.finalized = true;
        return OFSN_CRYPTO_STREAM_ERR_INVALID_CIPHERTEXT;
      }
      if (slot.encryptMode && totalInput > std::numeric_limits<std::size_t>::max() - slot.tagSize) {
        return OFSN_ERR_RESOURCE_EXHAUSTED;
      }
      const std::size_t expectedOut =
          slot.encryptMode ? (totalInput + slot.tagSize) : (totalInput - slot.tagSize);

      *out_len = static_cast<std::uint64_t>(expectedOut);
      // 探测或容量不足时不消耗流式状态。
      if (out_buf == nullptr && out_cap == 0ULL) return OFSN_OK;
      if (out_cap < expectedOut) return OFSN_ERR_BUFFER_TOO_SMALL;

      if (!finalSpan.empty()) {
        slot.pending.insert(slot.pending.end(), finalSpan.begin(), finalSpan.end());
      }
      try {
        slot.aead->finish(slot.pending, 0U);
      } catch (const Botan::Exception&) {
        Botan::zap(slot.pending);
        slot.aead.reset();
        slot.finalized = true;
        return OFSN_CRYPTO_STREAM_ERR_INVALID_CIPHERTEXT;
      }

      if (slot.pending.size() > out_cap) {
        Botan::zap(slot.pending);
        slot.aead.reset();
        slot.finalized = true;
        return OFSN_ERR_INTERNAL;
      }
      if (!slot.pending.empty()) {
        std::memcpy(out_buf, slot.pending.data(), slot.pending.size());
      }
      *out_len = static_cast<std::uint64_t>(slot.pending.size());
      Botan::zap(slot.pending);
      slot.aead.reset();
      slot.finalized = true;
      return OFSN_OK;
    });
  });
}

ofsn_status_t aeadStreamDestroy(ofsn_aead_stream_t* stream) noexcept {
  return aeadTable().destroy(stream);
}

namespace {

constexpr std::uint64_t kDefaultAeadStreamBufferedBytes = 4ULL * 1024ULL * 1024ULL;
#if defined(__EMSCRIPTEN__) || defined(__wasm__)
constexpr std::uint64_t kHardMaxAeadStreamBufferedBytes = 16ULL * 1024ULL * 1024ULL;
#else
constexpr std::uint64_t kHardMaxAeadStreamBufferedBytes = OFSN_LIMIT_FILE_SINGLE_IO_MAX_BYTES_HARD_MAX;
#endif

[[nodiscard]] bool parseOptionalCryptoCancelIdJson(
    const std::uint8_t* const bytes,
    const std::uint64_t len,
    std::uint64_t* const outVal) noexcept {
  *outVal = 0ULL;
  if (len == 0ULL) return true;
  if (bytes == nullptr || len > 32ULL) return false;
  std::size_t start = 0U;
  std::size_t end = static_cast<std::size_t>(len);
  while (start < end && (bytes[start] == ' ' || bytes[start] == '\t' || bytes[start] == '\r' || bytes[start] == '\n')) ++start;
  while (end > start && (bytes[end - 1U] == ' ' || bytes[end - 1U] == '\t' || bytes[end - 1U] == '\r' || bytes[end - 1U] == '\n')) --end;
  const std::size_t trimmedLen = end - start;
  if (trimmedLen == 4U && std::memcmp(bytes + start, "null", 4U) == 0) return true;
  if (trimmedLen >= 2U && bytes[start] == '"' && bytes[end - 1U] == '"') { ++start; --end; }
  if (start >= end || (end - start) > 20U) return false;
  if ((end - start) > 1U && bytes[start] == '0') return false;
  std::uint64_t acc = 0ULL;
  for (std::size_t i = start; i < end; ++i) {
    const std::uint8_t c = bytes[i];
    if (c < '0' || c > '9') return false;
    const auto d = static_cast<std::uint64_t>(c - '0');
    if (acc > (UINT64_MAX - d) / 10ULL) return false;
    acc = acc * 10ULL + d;
  }
  *outVal = acc;
  return true;
}

}  // namespace

ofsn_status_t aeadStreamCreateBounded(
    const ofsn_context_t* const context,
    const char* const algorithm,
    const std::uint64_t algorithm_len,
    const std::int32_t encrypt_mode,
    const std::uint8_t* const key,
    const std::uint64_t key_len,
    const std::uint8_t* const nonce,
    const std::uint64_t nonce_len,
    const std::uint8_t* const aad,
    const std::uint64_t aad_len,
    const std::uint64_t max_buffered_bytes,
    const std::uint8_t* const cancel_id,
    const std::uint64_t cancel_id_len,
    ofsn_aead_stream_t** const out_handle) noexcept {
  if (out_handle == nullptr) return OFSN_ERR_NULL_PTR;
  *out_handle = nullptr;
  if (cancel_id == nullptr && cancel_id_len != 0ULL) return OFSN_ERR_NULL_PTR;
  const std::uint64_t effBuffered =
      (max_buffered_bytes == 0ULL) ? kDefaultAeadStreamBufferedBytes : max_buffered_bytes;
  if (effBuffered > kHardMaxAeadStreamBufferedBytes) return OFSN_ERR_INVALID_ARG;
  std::uint64_t parsedCancelId = 0ULL;
  if (!parseOptionalCryptoCancelIdJson(cancel_id, cancel_id_len, &parsedCancelId)) {
    return OFSN_ERR_INVALID_ARG;
  }
  if (parsedCancelId != 0ULL
      && ofsl::runtime::isCancelIdTriggered(
             parsedCancelId,
             parsedCancelId != ofsl::runtime::kCancelIdTriggeredSentinel
                 ? ofsl::runtime::resolveExternalCancelIdQueryFn()
                 : nullptr)) {
    return OFSN_ERR_NOT_INITIALIZED;
  }
  ofsn_aead_stream_t* created = nullptr;
  const ofsn_status_t createSt = aeadStreamCreate(
      context, algorithm, algorithm_len, encrypt_mode, key, key_len, nonce, nonce_len, aad, aad_len, &created);
  if (createSt != OFSN_OK) return createSt;
  const ofsn_status_t cfgSt = aeadTable().withSlot(created, [&](AeadSlot& slot) -> ofsn_status_t {
    slot.maxBufferedBytes = static_cast<std::size_t>(effBuffered);
    slot.bounded = true;
    slot.cancelId = parsedCancelId;
    return OFSN_OK;
  });
  if (cfgSt != OFSN_OK) {
    (void)aeadStreamDestroy(created);
    return cfgSt;
  }
  *out_handle = created;
  return OFSN_OK;
}

ofsn_status_t hashStreamBindCancel(
    const ofsn_context_t*,
    ofsn_hash_stream_t* const stream,
    const std::uint64_t cancel_id) noexcept {
  return hashTable().withSlot(stream, [&](HashSlot& slot) -> ofsn_status_t {
    if (slot.finalized || slot.aborted || !slot.hash) return OFSN_CRYPTO_STREAM_ERR_INVALID_STATE;
    slot.cancelId = cancel_id;
    if (cancel_id != 0ULL
        && ofsl::runtime::isCancelIdTriggered(
               cancel_id,
               cancel_id != ofsl::runtime::kCancelIdTriggeredSentinel
                   ? ofsl::runtime::resolveExternalCancelIdQueryFn()
                   : nullptr)) {
      slot.aborted = true;
      slot.hash.reset();
      return OFSN_ERR_NOT_INITIALIZED;
    }
    return OFSN_OK;
  });
}

ofsn_status_t hmacStreamBindCancel(
    const ofsn_context_t*,
    ofsn_hmac_stream_t* const stream,
    const std::uint64_t cancel_id) noexcept {
  return hmacTable().withSlot(stream, [&](HmacSlot& slot) -> ofsn_status_t {
    if (slot.finalized || slot.aborted || !slot.mac) return OFSN_CRYPTO_STREAM_ERR_INVALID_STATE;
    slot.cancelId = cancel_id;
    if (cancel_id != 0ULL
        && ofsl::runtime::isCancelIdTriggered(
               cancel_id,
               cancel_id != ofsl::runtime::kCancelIdTriggeredSentinel
                   ? ofsl::runtime::resolveExternalCancelIdQueryFn()
                   : nullptr)) {
      slot.aborted = true;
      slot.mac.reset();
      return OFSN_ERR_NOT_INITIALIZED;
    }
    return OFSN_OK;
  });
}

ofsn_status_t aeadStreamBindCancel(
    const ofsn_context_t*,
    ofsn_aead_stream_t* const stream,
    const std::uint64_t cancel_id) noexcept {
  return aeadTable().withSlot(stream, [&](AeadSlot& slot) -> ofsn_status_t {
    if (slot.finalized || slot.aborted || !slot.aead) return OFSN_CRYPTO_STREAM_ERR_INVALID_STATE;
    slot.cancelId = cancel_id;
    if (cancel_id != 0ULL
        && ofsl::runtime::isCancelIdTriggered(
               cancel_id,
               cancel_id != ofsl::runtime::kCancelIdTriggeredSentinel
                   ? ofsl::runtime::resolveExternalCancelIdQueryFn()
                   : nullptr)) {
      Botan::zap(slot.pending);
      slot.aead.reset();
      slot.aborted = true;
      return OFSN_ERR_NOT_INITIALIZED;
    }
    return OFSN_OK;
  });
}

}  // namespace ofsl::crypto_stream
