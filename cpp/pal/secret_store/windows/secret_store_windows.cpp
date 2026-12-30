// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2d-platform-split-and-6d
// Windows OS 加密凭据保管库 PAL 实现：Credential Manager + V1/V2 分片存储与 SecureZeroMemory 清零。

#include "../secret_store_provider.hpp"
#include "../../../c_api/ofsn_secret_store.h"

#include <atomic>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <mutex>
#include <string>
#include <utility>
#include <vector>

#if defined(_WIN32)
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <wincred.h>
#endif

namespace ofsl::secret_store::pal {
namespace {

constexpr std::size_t kMaxSecretBytes = 16u * 1024u;
constexpr std::size_t kSingleCredMaxBytes = 2560u;
constexpr std::size_t kSecretChunkMaxBytes = 2048u;
constexpr std::uint32_t kMaxSecretChunks = 8u;
constexpr std::uint8_t kSecretChunkMagic[16] = {
    'O', 'F', 'S', 'N', '_', 'C', 'R', 'E', 'D', '_', 'C', 'H', 'K', '_', 'V', '1'};
constexpr std::uint8_t kSecretChunkMagicV2[16] = {
    'O', 'F', 'S', 'N', '_', 'C', 'R', 'E', 'D', '_', 'C', 'H', 'K', '_', 'V', '2'};
constexpr std::size_t kSecretChunkHeaderBytes = 24u;
constexpr std::size_t kSecretChunkHeaderV2Bytes = 32u;

#if defined(_WIN32)

bool utf8ToWide(const char* src, std::size_t len, std::wstring* out) {
  if (out == nullptr) return false;
  out->clear();
  if (len == 0) return true;
  if (src == nullptr || len > static_cast<std::size_t>((std::numeric_limits<int>::max)())) {
    return false;
  }
  const int needed = MultiByteToWideChar(
      CP_UTF8, MB_ERR_INVALID_CHARS, src, static_cast<int>(len), nullptr, 0);
  if (needed <= 0) return false;
  std::wstring wide(static_cast<std::size_t>(needed), L'\0');
  const int written = MultiByteToWideChar(
      CP_UTF8, MB_ERR_INVALID_CHARS, src, static_cast<int>(len), wide.data(), needed);
  if (written != needed) return false;
  out->swap(wide);
  return true;
}

class CredGuard final {
public:
  CredGuard() noexcept = default;
  ~CredGuard() noexcept {
    if (cred_ != nullptr) {
      if (cred_->CredentialBlob != nullptr && cred_->CredentialBlobSize > 0) {
        SecureZeroMemory(cred_->CredentialBlob, cred_->CredentialBlobSize);
      }
      CredFree(cred_);
    }
  }
  CredGuard(const CredGuard&) = delete;
  CredGuard& operator=(const CredGuard&) = delete;

  PCREDENTIALW* address() noexcept { return &cred_; }
  const CREDENTIALW* get() const noexcept { return cred_; }

private:
  PCREDENTIALW cred_ = nullptr;
};

// 退出作用域前使用 SecureZeroMemory 清零临时明文缓冲。
class ZeroBlobGuard final {
public:
  explicit ZeroBlobGuard(std::vector<std::uint8_t>& buf) noexcept : buf_(buf) {}
  ~ZeroBlobGuard() noexcept {
    if (!buf_.empty()) SecureZeroMemory(buf_.data(), buf_.size());
  }
  ZeroBlobGuard(const ZeroBlobGuard&) = delete;
  ZeroBlobGuard& operator=(const ZeroBlobGuard&) = delete;

private:
  std::vector<std::uint8_t>& buf_;
};

ofsn_status_t mapCredentialError(DWORD err) noexcept {
  if (err == ERROR_NO_SUCH_LOGON_SESSION || err == ERROR_NOT_LOGGED_ON) {
    return OFSN_SECRET_STORE_ERR_HEADLESS_SESSION;
  }
  return OFSN_SECRET_STORE_ERR_SECRET_STORE_UNAVAILABLE;
}

void encodeU32Le(std::uint8_t* dst, std::uint32_t value) noexcept {
  dst[0] = static_cast<std::uint8_t>(value & 0xFFu);
  dst[1] = static_cast<std::uint8_t>((value >> 8u) & 0xFFu);
  dst[2] = static_cast<std::uint8_t>((value >> 16u) & 0xFFu);
  dst[3] = static_cast<std::uint8_t>((value >> 24u) & 0xFFu);
}

std::uint32_t decodeU32Le(const std::uint8_t* src) noexcept {
  return static_cast<std::uint32_t>(src[0])
      | (static_cast<std::uint32_t>(src[1]) << 8u)
      | (static_cast<std::uint32_t>(src[2]) << 16u)
      | (static_cast<std::uint32_t>(src[3]) << 24u);
}

bool hasSecretChunkMagic(const std::uint8_t* data, std::size_t len) noexcept {
  if (data == nullptr) return false;
  return (len >= sizeof(kSecretChunkMagic)
          && std::memcmp(data, kSecretChunkMagic, sizeof(kSecretChunkMagic)) == 0)
      || (len >= sizeof(kSecretChunkMagicV2)
          && std::memcmp(data, kSecretChunkMagicV2, sizeof(kSecretChunkMagicV2)) == 0);
}

void encodeU64Le(std::uint8_t* dst, std::uint64_t value) noexcept {
  for (int i = 0; i < 8; ++i) {
    dst[i] = static_cast<std::uint8_t>((value >> (i * 8)) & 0xFFu);
  }
}

std::uint64_t decodeU64Le(const std::uint8_t* src) noexcept {
  std::uint64_t v = 0;
  for (int i = 0; i < 8; ++i) {
    v |= (static_cast<std::uint64_t>(src[i]) << (i * 8));
  }
  return v;
}

// 进程内互斥锁，序列化 Windows SecretStore 分片读/写/删，防止并发撕裂。
std::mutex& secretStoreMutex() noexcept {
  static std::mutex mutex;
  return mutex;
}

std::uint64_t nextSecretChunkGeneration(std::uint64_t avoidGen) noexcept {
  static std::atomic<std::uint64_t> counter{1u};
  std::uint64_t gen = counter.fetch_add(1u, std::memory_order_relaxed);
  if (gen == 0 || gen == avoidGen) {
    gen = counter.fetch_add(1u, std::memory_order_relaxed);
    if (gen == 0) gen = 1u;
    if (gen == avoidGen) {
      gen = (avoidGen == (std::numeric_limits<std::uint64_t>::max)()) ? 1u : (avoidGen + 1u);
    }
  }
  return gen;
}

bool tryParseSecretChunkHeader(
    const std::uint8_t* data,
    std::size_t len,
    std::uint32_t* outTotalLen,
    std::uint32_t* outChunkCount) noexcept {
  if (data == nullptr || len != kSecretChunkHeaderBytes
      || std::memcmp(data, kSecretChunkMagic, sizeof(kSecretChunkMagic)) != 0) {
    return false;
  }
  const std::uint32_t totalLen = decodeU32Le(data + sizeof(kSecretChunkMagic));
  const std::uint32_t chunkCount = decodeU32Le(data + sizeof(kSecretChunkMagic) + sizeof(std::uint32_t));
  if (totalLen == 0 || totalLen > kMaxSecretBytes || chunkCount == 0 || chunkCount > kMaxSecretChunks) {
    return false;
  }
  const std::uint32_t expectedChunks =
      (totalLen + static_cast<std::uint32_t>(kSecretChunkMaxBytes) - 1u)
      / static_cast<std::uint32_t>(kSecretChunkMaxBytes);
  if (chunkCount != expectedChunks) return false;
  *outTotalLen = totalLen;
  *outChunkCount = chunkCount;
  return true;
}

bool tryParseSecretChunkHeaderV2(
    const std::uint8_t* data,
    std::size_t len,
    std::uint32_t* outTotalLen,
    std::uint32_t* outChunkCount,
    std::uint64_t* outGeneration) noexcept {
  if (data == nullptr || len != kSecretChunkHeaderV2Bytes
      || std::memcmp(data, kSecretChunkMagicV2, sizeof(kSecretChunkMagicV2)) != 0) {
    return false;
  }
  const std::uint32_t totalLen = decodeU32Le(data + sizeof(kSecretChunkMagicV2));
  const std::uint32_t chunkCount = decodeU32Le(data + sizeof(kSecretChunkMagicV2) + sizeof(std::uint32_t));
  const std::uint64_t gen = decodeU64Le(data + sizeof(kSecretChunkMagicV2) + sizeof(std::uint32_t) * 2u);
  if (totalLen == 0 || totalLen > kMaxSecretBytes || chunkCount == 0 || chunkCount > kMaxSecretChunks || gen == 0) {
    return false;
  }
  const std::uint32_t expectedChunks =
      (totalLen + static_cast<std::uint32_t>(kSecretChunkMaxBytes) - 1u)
      / static_cast<std::uint32_t>(kSecretChunkMaxBytes);
  if (chunkCount != expectedChunks) return false;
  *outTotalLen = totalLen;
  *outChunkCount = chunkCount;
  *outGeneration = gen;
  return true;
}

std::wstring buildChunkTargetWide(const std::wstring& baseTarget, std::uint32_t chunkIndex) {
  std::wstring chunkTarget;
  chunkTarget.reserve(baseTarget.size() + 3u);
  chunkTarget.append(baseTarget);
  chunkTarget.append(L"#c");
  chunkTarget.push_back(static_cast<wchar_t>(L'0' + chunkIndex));
  return chunkTarget;
}

std::wstring buildChunkTargetWideV2(
    const std::wstring& baseTarget, std::uint64_t generation, std::uint32_t chunkIndex) {
  return baseTarget + L"#g" + std::to_wstring(generation) + L"#c" + std::to_wstring(chunkIndex);
}

ofsn_status_t writeSingleCredBlob(
    const std::wstring& target,
    const std::wstring& account,
    const std::uint8_t* data,
    std::size_t len) {
  if (len > kSingleCredMaxBytes) return OFSN_SECRET_STORE_ERR_PAYLOAD_TOO_LARGE;
  std::vector<std::uint8_t> blob;
  if (len > 0) blob.assign(data, data + len);
  ZeroBlobGuard blobGuard(blob);

  std::wstring targetCopy = target;
  std::wstring accountCopy = account;
  CREDENTIALW cred{};
  cred.Type = CRED_TYPE_GENERIC;
  cred.TargetName = targetCopy.data();
  cred.CredentialBlobSize = static_cast<DWORD>(blob.size());
  cred.CredentialBlob = blob.empty() ? nullptr : blob.data();
  cred.Persist = CRED_PERSIST_LOCAL_MACHINE;
  cred.UserName = accountCopy.data();

  if (CredWriteW(&cred, 0) == FALSE) {
    return mapCredentialError(GetLastError());
  }
  return OFSN_OK;
}

void deleteSecretChunks(const std::wstring& baseTarget, std::uint32_t count) {
  const std::uint32_t limit = count <= kMaxSecretChunks ? count : kMaxSecretChunks;
  for (std::uint32_t i = 0; i < limit; ++i) {
    const std::wstring chunkTarget = buildChunkTargetWide(baseTarget, i);
    (void)CredDeleteW(chunkTarget.c_str(), CRED_TYPE_GENERIC, 0);
  }
}

void deleteSecretChunksV2(const std::wstring& baseTarget, std::uint64_t generation, std::uint32_t count) {
  if (generation == 0) return;
  const std::uint32_t limit = count <= kMaxSecretChunks ? count : kMaxSecretChunks;
  for (std::uint32_t i = 0; i < limit; ++i) {
    const std::wstring chunkTarget = buildChunkTargetWideV2(baseTarget, generation, i);
    (void)CredDeleteW(chunkTarget.c_str(), CRED_TYPE_GENERIC, 0);
  }
}

ofsn_status_t inspectExistingSecretChunks(
    const std::wstring& baseTarget,
    int* outVersion,
    std::uint64_t* outGeneration,
    std::uint32_t* outChunkCount) {
  *outVersion = 0;
  *outGeneration = 0;
  *outChunkCount = 0;
  CredGuard existing;
  if (CredReadW(baseTarget.c_str(), CRED_TYPE_GENERIC, 0, existing.address()) == FALSE) {
    const DWORD err = GetLastError();
    if (err == ERROR_NOT_FOUND) return OFSN_OK;
    return mapCredentialError(err);
  }
  const CREDENTIALW* entry = existing.get();
  if (entry == nullptr) return OFSN_OK;
  std::uint32_t oldTotalLen = 0;
  std::uint32_t oldChunkCount = 0;
  std::uint64_t oldGen = 0;
  if (tryParseSecretChunkHeaderV2(entry->CredentialBlob, entry->CredentialBlobSize, &oldTotalLen, &oldChunkCount, &oldGen)) {
    *outVersion = 2;
    *outGeneration = oldGen;
    *outChunkCount = oldChunkCount;
  } else if (tryParseSecretChunkHeader(entry->CredentialBlob, entry->CredentialBlobSize, &oldTotalLen, &oldChunkCount)) {
    *outVersion = 1;
    *outChunkCount = oldChunkCount;
  }
  return OFSN_OK;
}

void deleteExistingSecretChunks(
    const std::wstring& baseTarget, int version, std::uint64_t generation, std::uint32_t chunkCount) {
  if (version == 2) {
    deleteSecretChunksV2(baseTarget, generation, chunkCount);
  } else if (version == 1) {
    deleteSecretChunks(baseTarget, chunkCount);
  }
}

bool buildCredTargetWide(
    const char* scopedTarget,
    std::size_t targetLen,
    const char* account,
    std::size_t accountLen,
    std::wstring* outTarget,
    std::wstring* outAccount) {
  if (scopedTarget == nullptr || targetLen == 0 || targetLen > 1024u) return false;
  if (account == nullptr || accountLen == 0 || accountLen > 256u) return false;
  std::wstring wTarget;
  std::wstring wAccount;
  if (!utf8ToWide(scopedTarget, targetLen, &wTarget)) return false;
  if (!utf8ToWide(account, accountLen, &wAccount)) return false;
  if (wTarget.find(L'\0') != std::wstring::npos || wAccount.find(L'\0') != std::wstring::npos) {
    return false;
  }
  outTarget->clear();
  outTarget->reserve(wTarget.size() + 1 + wAccount.size());
  outTarget->append(wTarget);
  outTarget->push_back(L'/');
  outTarget->append(wAccount);
  *outAccount = std::move(wAccount);
  return true;
}

#endif

}  // namespace

ofsn_status_t setPlatformSecret(
    const char* scopedTarget,
    std::size_t targetLen,
    const char* account,
    std::size_t accountLen,
    const std::uint8_t* secret,
    std::size_t secretLen) noexcept {
  if (secret == nullptr && secretLen != 0) return OFSN_ERR_NULL_PTR;
  if (secretLen > kMaxSecretBytes) return OFSN_SECRET_STORE_ERR_PAYLOAD_TOO_LARGE;
#if defined(_WIN32)
  try {
    std::wstring wTarget;
    std::wstring wAccount;
    if (!buildCredTargetWide(scopedTarget, targetLen, account, accountLen, &wTarget, &wAccount)) {
      return OFSN_ERR_INVALID_ARG;
    }

    std::lock_guard<std::mutex> lock(secretStoreMutex());

    int oldVersion = 0;
    std::uint64_t oldGen = 0;
    std::uint32_t oldChunkCount = 0;
    const ofsn_status_t inspectSt = inspectExistingSecretChunks(wTarget, &oldVersion, &oldGen, &oldChunkCount);
    if (inspectSt != OFSN_OK) return inspectSt;

    const bool needsChunking = secretLen > kSingleCredMaxBytes || hasSecretChunkMagic(secret, secretLen);
    if (!needsChunking) {
      const ofsn_status_t writeSt = writeSingleCredBlob(wTarget, wAccount, secret, secretLen);
      if (writeSt != OFSN_OK) return writeSt;
      deleteExistingSecretChunks(wTarget, oldVersion, oldGen, oldChunkCount);
      return OFSN_OK;
    }

    const auto totalLen = static_cast<std::uint32_t>(secretLen);
    const std::uint32_t chunkCount =
        (totalLen + static_cast<std::uint32_t>(kSecretChunkMaxBytes) - 1u)
        / static_cast<std::uint32_t>(kSecretChunkMaxBytes);
    if (chunkCount == 0 || chunkCount > kMaxSecretChunks) {
      return OFSN_SECRET_STORE_ERR_PAYLOAD_TOO_LARGE;
    }

    const std::uint64_t newGen = nextSecretChunkGeneration(oldGen);
    for (std::uint32_t i = 0; i < chunkCount; ++i) {
      const std::size_t offset = static_cast<std::size_t>(i) * kSecretChunkMaxBytes;
      const std::size_t remain = secretLen - offset;
      const std::size_t chunkLen = remain < kSecretChunkMaxBytes ? remain : kSecretChunkMaxBytes;
      const std::wstring chunkTarget = buildChunkTargetWideV2(wTarget, newGen, i);
      const ofsn_status_t chunkSt = writeSingleCredBlob(chunkTarget, wAccount, secret + offset, chunkLen);
      if (chunkSt != OFSN_OK) {
        deleteSecretChunksV2(wTarget, newGen, i);
        return chunkSt;
      }
    }

    std::uint8_t header[kSecretChunkHeaderV2Bytes]{};
    std::memcpy(header, kSecretChunkMagicV2, sizeof(kSecretChunkMagicV2));
    encodeU32Le(header + sizeof(kSecretChunkMagicV2), totalLen);
    encodeU32Le(header + sizeof(kSecretChunkMagicV2) + sizeof(std::uint32_t), chunkCount);
    encodeU64Le(header + sizeof(kSecretChunkMagicV2) + sizeof(std::uint32_t) * 2u, newGen);
    const ofsn_status_t headerSt = writeSingleCredBlob(wTarget, wAccount, header, sizeof(header));
    SecureZeroMemory(header, sizeof(header));
    if (headerSt != OFSN_OK) {
      deleteSecretChunksV2(wTarget, newGen, chunkCount);
      return headerSt;
    }
    deleteExistingSecretChunks(wTarget, oldVersion, oldGen, oldChunkCount);
    return OFSN_OK;
  } catch (...) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
#else
  (void)scopedTarget;
  (void)targetLen;
  (void)account;
  (void)accountLen;
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t getPlatformSecret(
    const char* scopedTarget,
    std::size_t targetLen,
    const char* account,
    std::size_t accountLen,
    bool* outFound,
    std::uint8_t* outBuf,
    std::size_t outCap,
    std::size_t* outLen) noexcept {
  if (outFound == nullptr || outLen == nullptr) return OFSN_ERR_NULL_PTR;
  *outFound = false;
  *outLen = 0;
#if defined(_WIN32)
  try {
    std::wstring wTarget;
    std::wstring wAccount;
    if (!buildCredTargetWide(scopedTarget, targetLen, account, accountLen, &wTarget, &wAccount)) {
      return OFSN_ERR_INVALID_ARG;
    }

    std::lock_guard<std::mutex> lock(secretStoreMutex());

    CredGuard cred;
    if (CredReadW(wTarget.c_str(), CRED_TYPE_GENERIC, 0, cred.address()) == FALSE) {
      const DWORD err = GetLastError();
      if (err == ERROR_NOT_FOUND) {
        *outFound = false;
        *outLen = 0;
        return OFSN_OK;
      }
      return mapCredentialError(err);
    }
    const CREDENTIALW* entry = cred.get();
    if (entry == nullptr) return OFSN_SECRET_STORE_ERR_SECRET_STORE_UNAVAILABLE;

    std::uint32_t totalLen = 0;
    std::uint32_t chunkCount = 0;
    std::uint64_t chunkGen = 0;
    const bool isV2Chunked = tryParseSecretChunkHeaderV2(
        entry->CredentialBlob, entry->CredentialBlobSize, &totalLen, &chunkCount, &chunkGen);
    const bool isV1Chunked = !isV2Chunked && tryParseSecretChunkHeader(
        entry->CredentialBlob, entry->CredentialBlobSize, &totalLen, &chunkCount);
    if (isV2Chunked || isV1Chunked) {
      std::vector<std::uint8_t> assembled;
      assembled.reserve(totalLen);
      ZeroBlobGuard assembledGuard(assembled);

      for (std::uint32_t i = 0; i < chunkCount; ++i) {
        const std::wstring chunkTarget = isV2Chunked
            ? buildChunkTargetWideV2(wTarget, chunkGen, i)
            : buildChunkTargetWide(wTarget, i);
        CredGuard chunkCred;
        if (CredReadW(chunkTarget.c_str(), CRED_TYPE_GENERIC, 0, chunkCred.address()) == FALSE) {
          const DWORD err = GetLastError();
          if (err == ERROR_NOT_FOUND) return OFSN_SECRET_STORE_ERR_SECRET_STORE_UNAVAILABLE;
          return mapCredentialError(err);
        }
        const CREDENTIALW* chunkEntry = chunkCred.get();
        if (chunkEntry == nullptr || chunkEntry->CredentialBlob == nullptr
            || chunkEntry->CredentialBlobSize == 0
            || chunkEntry->CredentialBlobSize > kSecretChunkMaxBytes
            || assembled.size() + chunkEntry->CredentialBlobSize > totalLen) {
          return OFSN_SECRET_STORE_ERR_SECRET_STORE_UNAVAILABLE;
        }
        assembled.insert(
            assembled.end(),
            chunkEntry->CredentialBlob,
            chunkEntry->CredentialBlob + chunkEntry->CredentialBlobSize);
      }

      if (assembled.size() != totalLen) return OFSN_SECRET_STORE_ERR_SECRET_STORE_UNAVAILABLE;
      *outFound = true;
      *outLen = static_cast<std::size_t>(totalLen);
      if (outBuf == nullptr || outCap < totalLen) return OFSN_ERR_BUFFER_TOO_SMALL;
      std::memcpy(outBuf, assembled.data(), totalLen);
      return OFSN_OK;
    }

    if (hasSecretChunkMagic(entry->CredentialBlob, entry->CredentialBlobSize)) {
      return OFSN_SECRET_STORE_ERR_SECRET_STORE_UNAVAILABLE;
    }

    if (entry->CredentialBlobSize > kMaxSecretBytes) return OFSN_SECRET_STORE_ERR_PAYLOAD_TOO_LARGE;
    *outFound = true;
    *outLen = static_cast<std::size_t>(entry->CredentialBlobSize);
    if (entry->CredentialBlobSize == 0) return OFSN_OK;
    if (outBuf == nullptr || outCap < entry->CredentialBlobSize) return OFSN_ERR_BUFFER_TOO_SMALL;
    std::memcpy(outBuf, entry->CredentialBlob, entry->CredentialBlobSize);
    return OFSN_OK;
  } catch (...) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
#else
  (void)scopedTarget;
  (void)targetLen;
  (void)account;
  (void)accountLen;
  (void)outBuf;
  (void)outCap;
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t deletePlatformSecret(
    const char* scopedTarget,
    std::size_t targetLen,
    const char* account,
    std::size_t accountLen,
    bool* outDeleted) noexcept {
  if (outDeleted == nullptr) return OFSN_ERR_NULL_PTR;
  *outDeleted = false;
#if defined(_WIN32)
  try {
    std::wstring wTarget;
    std::wstring wAccount;
    if (!buildCredTargetWide(scopedTarget, targetLen, account, accountLen, &wTarget, &wAccount)) {
      return OFSN_ERR_INVALID_ARG;
    }

    std::lock_guard<std::mutex> lock(secretStoreMutex());

    int oldVersion = 0;
    std::uint64_t oldGen = 0;
    std::uint32_t oldChunkCount = 0;
    const ofsn_status_t inspectSt = inspectExistingSecretChunks(wTarget, &oldVersion, &oldGen, &oldChunkCount);
    if (inspectSt != OFSN_OK) return inspectSt;

    if (CredDeleteW(wTarget.c_str(), CRED_TYPE_GENERIC, 0) == FALSE) {
      const DWORD err = GetLastError();
      if (err == ERROR_NOT_FOUND) {
        *outDeleted = false;
        return OFSN_OK;
      }
      return mapCredentialError(err);
    }
    deleteExistingSecretChunks(wTarget, oldVersion, oldGen, oldChunkCount);
    *outDeleted = true;
    return OFSN_OK;
  } catch (...) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
#else
  (void)scopedTarget;
  (void)targetLen;
  (void)account;
  (void)accountLen;
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

}  // namespace ofsl::secret_store::pal
