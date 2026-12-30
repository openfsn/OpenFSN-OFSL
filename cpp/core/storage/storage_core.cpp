// storage Core 实现：复用 cpp/core/crypto_primitives 共享 Botan 3 原语实现 PBKDF2-HMAC-SHA256 + AES-256-GCM 加密 KV。
// @aiep ofsl-storage-plan-0001-overview#feature/core-real
#include "storage_core.h"

#include "storage_persistence.hpp"
#include "../crypto_primitives/crypto_primitives.hpp"
#include "../ofstd/ofstd_binary.h"

#include <algorithm>
#include <array>
#include <cstring>
#include <limits>
#include <string_view>
#include <utility>
#include <vector>

namespace ofsl::storage {
namespace {

constexpr std::array<std::uint8_t, 8> kEntryMagic = {'O', 'F', 'S', 'L', 'S', 'T', '2', 'E'};
constexpr std::array<std::uint8_t, 8> kContainerMagic = {'O', 'F', 'S', 'L', 'S', 'T', '2', '\0'};
constexpr std::uint16_t kContainerVersion = 2;
constexpr std::uint8_t kKdfPbkdf2Sha256 = 1;
constexpr std::uint8_t kCipherAes256Gcm = 1;
constexpr std::uint32_t kDefaultPbkdf2Iterations = 100000U;
constexpr std::uint32_t kMinPbkdf2Iterations = 10000U;
constexpr std::uint32_t kMaxPbkdf2Iterations = 2000000U;
constexpr std::size_t kSaltBytes = 16;
constexpr std::size_t kContainerHeaderBytes =
    kContainerMagic.size() + 2 + 1 + 1 + 4 + kSaltBytes + ofsl::crypto::primitives::kGcmNonceBytes;
constexpr std::size_t kMaxContainerBytes = persistence::kMaxContainerFileBytes;
constexpr std::uint32_t kMaxEntryCount = 100000U;

StorageCore::Status mapPersistenceStatus(persistence::IoStatus status) noexcept {
  switch (status) {
    case persistence::IoStatus::ok: return StorageCore::Status::ok;
    case persistence::IoStatus::invalid_argument: return StorageCore::Status::invalid_argument;
    case persistence::IoStatus::not_supported: return StorageCore::Status::not_supported;
    case persistence::IoStatus::resource_exhausted: return StorageCore::Status::resource_exhausted;
    case persistence::IoStatus::io_error: return StorageCore::Status::io_error;
  }
  return StorageCore::Status::io_error;
}

std::uint16_t readU16Be(const std::uint8_t* ptr) noexcept {
  return static_cast<std::uint16_t>((static_cast<std::uint16_t>(ptr[0]) << 8U) | ptr[1]);
}

void appendU16Be(StorageCore::Bytes& out, std::uint16_t value) {
  out.push_back(static_cast<std::uint8_t>((value >> 8U) & 0xFFU));
  out.push_back(static_cast<std::uint8_t>(value & 0xFFU));
}

void appendBytes(StorageCore::Bytes& out, const std::uint8_t* data, std::size_t len) {
  if (len > 0) {
    out.insert(out.end(), data, data + static_cast<std::ptrdiff_t>(len));
  }
}

StorageCore::Bytes buildEntryAad(const StorageCore::Bytes& key) {
  StorageCore::Bytes aad;
  aad.reserve(kEntryMagic.size() + 4 + key.size());
  appendBytes(aad, kEntryMagic.data(), kEntryMagic.size());
  ofsl::ofstd::appendU32Be(aad, static_cast<std::uint32_t>(key.size()));
  appendBytes(aad, key.data(), key.size());
  return aad;
}

bool deriveKeyInto(
    const StorageCore::Bytes& password,
    const std::uint8_t* salt,
    std::size_t saltLen,
    std::uint32_t iterations,
    StorageCore::Bytes& outKey) {
  auto derived = ofsl::crypto::primitives::pbkdf2Derive(
      "SHA-256",
      password.data(),
      password.size(),
      salt,
      saltLen,
      iterations,
      ofsl::crypto::primitives::kAes256KeyBytes);
  ofsl::crypto::primitives::ScrubGuard scrubDerived(derived);
  if (derived.size() != ofsl::crypto::primitives::kAes256KeyBytes) {
    return false;
  }
  outKey.assign(derived.begin(), derived.end());
  return true;
}

}  // namespace

StorageCore::~StorageCore() noexcept {
  wipeSecrets();
}

void StorageCore::scrubBytes(Bytes& bytes) noexcept {
  if (!bytes.empty()) {
    ofsl::crypto::primitives::secureScrub(bytes.data(), bytes.size());
    bytes.clear();
  }
}

void StorageCore::wipeSecrets() noexcept {
  scrubBytes(password_);
  scrubBytes(masterKey_);
  for (auto& entry : store_) {
    scrubBytes(entry.key);
    scrubBytes(entry.sealed);
  }
  store_.clear();
  persistencePath_.clear();
  initialized_ = false;
}

bool StorageCore::validateKey(const Bytes& key) noexcept {
  return !key.empty() && key.size() <= static_cast<std::size_t>(std::numeric_limits<std::uint32_t>::max());
}

// WHY：按字节词典序定位，保留原映射对键的有序检索语义。
bool StorageCore::keyLess(const Bytes& left, const Bytes& right) noexcept {
  return std::lexicographical_compare(left.begin(), left.end(), right.begin(), right.end());
}

bool StorageCore::keysEqual(const Bytes& left, const Bytes& right) noexcept {
  return left.size() == right.size() && std::equal(left.begin(), left.end(), right.begin());
}

StorageCore::Entries::iterator StorageCore::findEntry(Entries& entries, const Bytes& key) {
  return std::lower_bound(entries.begin(), entries.end(), key, [](const Entry& entry, const Bytes& candidate) {
    return keyLess(entry.key, candidate);
  });
}

StorageCore::Entries::const_iterator StorageCore::findEntry(const Entries& entries, const Bytes& key) {
  return std::lower_bound(entries.begin(), entries.end(), key, [](const Entry& entry, const Bytes& candidate) {
    return keyLess(entry.key, candidate);
  });
}

StorageCore::Status StorageCore::sealValueWithKey(
    const Bytes& masterKey,
    const Bytes& key,
    const Bytes& value,
    Bytes& sealed) {
  if (masterKey.size() != ofsl::crypto::primitives::kAes256KeyBytes) {
    return Status::not_initialized;
  }
  std::array<std::uint8_t, ofsl::crypto::primitives::kGcmNonceBytes> nonce{};
  if (!ofsl::crypto::primitives::fillRandomBytes(nonce.data(), nonce.size())) {
    return Status::io_error;
  }
  const auto aad = buildEntryAad(key);
  std::array<std::uint8_t, ofsl::crypto::primitives::kAeadTagBytes> tag{};
  const auto ciphertext = ofsl::crypto::primitives::aeadEncrypt(
      "AES-256/GCM",
      masterKey.data(),
      masterKey.size(),
      nonce.data(),
      nonce.size(),
      aad.data(),
      aad.size(),
      value.data(),
      value.size(),
      tag.data());

  sealed.clear();
  sealed.reserve(kEntryMagic.size() + nonce.size() + ciphertext.size() + tag.size());
  appendBytes(sealed, kEntryMagic.data(), kEntryMagic.size());
  appendBytes(sealed, nonce.data(), nonce.size());
  appendBytes(sealed, ciphertext.data(), ciphertext.size());
  appendBytes(sealed, tag.data(), tag.size());
  return Status::ok;
}

StorageCore::Status StorageCore::openValueWithKey(
    const Bytes& masterKey,
    const Bytes& key,
    const Bytes& sealed,
    Bytes& value) {
  if (masterKey.size() != ofsl::crypto::primitives::kAes256KeyBytes) {
    return Status::not_initialized;
  }
  constexpr std::size_t kMinSealedBytes =
      kEntryMagic.size() + ofsl::crypto::primitives::kGcmNonceBytes + ofsl::crypto::primitives::kAeadTagBytes;
  if (sealed.size() < kMinSealedBytes) return Status::corrupt_blob;
  if (std::memcmp(sealed.data(), kEntryMagic.data(), kEntryMagic.size()) != 0) {
    return Status::corrupt_blob;
  }
  const std::uint8_t* noncePtr = sealed.data() + kEntryMagic.size();
  const std::uint8_t* ctPtr = noncePtr + ofsl::crypto::primitives::kGcmNonceBytes;
  const std::size_t ctLen = sealed.size() - kMinSealedBytes;
  const std::uint8_t* tagPtr = ctPtr + ctLen;

  const auto aad = buildEntryAad(key);
  std::vector<std::uint8_t> opened;
  ofsl::crypto::primitives::ScrubGuard scrubOpened(opened);
  if (!ofsl::crypto::primitives::aeadDecrypt(
          "AES-256/GCM",
          masterKey.data(),
          masterKey.size(),
          noncePtr,
          ofsl::crypto::primitives::kGcmNonceBytes,
          aad.data(),
          aad.size(),
          ctPtr,
          ctLen,
          tagPtr,
          opened)) {
    return Status::corrupt_blob;
  }
  value.assign(opened.begin(), opened.end());
  return Status::ok;
}

StorageCore::Status StorageCore::exportEntriesContainer(
    const Bytes& password,
    const Bytes& masterKey,
    const Entries& entries,
    Bytes& snapshot) {
  if (entries.size() > kMaxEntryCount) return Status::resource_exhausted;

  Bytes plaintext;
  ofsl::crypto::primitives::ScrubGuard scrubPlaintext(plaintext);
  ofsl::ofstd::appendU32Be(plaintext, static_cast<std::uint32_t>(entries.size()));
  for (const auto& entry : entries) {
    Bytes value;
    ofsl::crypto::primitives::ScrubGuard scrubValue(value);
    const auto openStatus = openValueWithKey(masterKey, entry.key, entry.sealed, value);
    if (openStatus != Status::ok) return openStatus;
    if (entry.key.size() > kMaxContainerBytes || value.size() > kMaxContainerBytes
        || plaintext.size() + 8 + entry.key.size() + value.size() > kMaxContainerBytes) {
      return Status::resource_exhausted;
    }
    ofsl::ofstd::appendU32Be(plaintext, static_cast<std::uint32_t>(entry.key.size()));
    appendBytes(plaintext, entry.key.data(), entry.key.size());
    ofsl::ofstd::appendU32Be(plaintext, static_cast<std::uint32_t>(value.size()));
    appendBytes(plaintext, value.data(), value.size());
  }

  std::array<std::uint8_t, kSaltBytes> salt{};
  std::array<std::uint8_t, ofsl::crypto::primitives::kGcmNonceBytes> nonce{};
  if (!ofsl::crypto::primitives::fillRandomBytes(salt.data(), salt.size())
      || !ofsl::crypto::primitives::fillRandomBytes(nonce.data(), nonce.size())) {
    return Status::io_error;
  }

  Bytes containerKey;
  ofsl::crypto::primitives::ScrubGuard scrubKey(containerKey);
  if (!deriveKeyInto(password, salt.data(), salt.size(), kDefaultPbkdf2Iterations, containerKey)) {
    return Status::io_error;
  }

  Bytes header;
  header.reserve(kContainerHeaderBytes);
  appendBytes(header, kContainerMagic.data(), kContainerMagic.size());
  appendU16Be(header, kContainerVersion);
  header.push_back(kKdfPbkdf2Sha256);
  header.push_back(kCipherAes256Gcm);
  ofsl::ofstd::appendU32Be(header, kDefaultPbkdf2Iterations);
  appendBytes(header, salt.data(), salt.size());
  appendBytes(header, nonce.data(), nonce.size());

  std::array<std::uint8_t, ofsl::crypto::primitives::kAeadTagBytes> tag{};
  const auto ciphertext = ofsl::crypto::primitives::aeadEncrypt(
      "AES-256/GCM",
      containerKey.data(),
      containerKey.size(),
      nonce.data(),
      nonce.size(),
      header.data(),
      header.size(),
      plaintext.data(),
      plaintext.size(),
      tag.data());

  if (header.size() + ciphertext.size() + tag.size() > kMaxContainerBytes) {
    return Status::resource_exhausted;
  }
  snapshot.clear();
  snapshot.reserve(header.size() + ciphertext.size() + tag.size());
  appendBytes(snapshot, header.data(), header.size());
  appendBytes(snapshot, ciphertext.data(), ciphertext.size());
  appendBytes(snapshot, tag.data(), tag.size());
  return Status::ok;
}

StorageCore::Status StorageCore::decodeContainerEntries(
    const Bytes& password,
    const Bytes& masterKey,
    const Bytes& snapshot,
    Entries& outEntries) {
  constexpr std::size_t kMinContainerBytes =
      kContainerHeaderBytes + ofsl::crypto::primitives::kAeadTagBytes;
  if (snapshot.size() < kMinContainerBytes) return Status::corrupt_blob;
  if (snapshot.size() > kMaxContainerBytes) return Status::resource_exhausted;
  if (std::memcmp(snapshot.data(), kContainerMagic.data(), kContainerMagic.size()) != 0) {
    return Status::corrupt_blob;
  }
  std::size_t offset = kContainerMagic.size();
  const std::uint16_t version = readU16Be(snapshot.data() + offset);
  offset += 2;
  const std::uint8_t kdfId = snapshot[offset++];
  const std::uint8_t cipherId = snapshot[offset++];
  const std::uint32_t iterations = ofsl::ofstd::readU32Be(snapshot.data() + offset);
  offset += 4;
  if (version != kContainerVersion || kdfId != kKdfPbkdf2Sha256 || cipherId != kCipherAes256Gcm) {
    return Status::corrupt_blob;
  }
  if (iterations < kMinPbkdf2Iterations || iterations > kMaxPbkdf2Iterations) {
    return Status::corrupt_blob;
  }
  const std::uint8_t* saltPtr = snapshot.data() + offset;
  offset += kSaltBytes;
  const std::uint8_t* noncePtr = snapshot.data() + offset;
  offset += ofsl::crypto::primitives::kGcmNonceBytes;

  Bytes containerKey;
  ofsl::crypto::primitives::ScrubGuard scrubKey(containerKey);
  if (!deriveKeyInto(password, saltPtr, kSaltBytes, iterations, containerKey)) {
    return Status::io_error;
  }

  const std::uint8_t* ctPtr = snapshot.data() + kContainerHeaderBytes;
  const std::size_t ctLen = snapshot.size() - kMinContainerBytes;
  const std::uint8_t* tagPtr = ctPtr + ctLen;

  std::vector<std::uint8_t> plaintext;
  ofsl::crypto::primitives::ScrubGuard scrubPlaintext(plaintext);
  if (!ofsl::crypto::primitives::aeadDecrypt(
          "AES-256/GCM",
          containerKey.data(),
          containerKey.size(),
          noncePtr,
          ofsl::crypto::primitives::kGcmNonceBytes,
          snapshot.data(),
          kContainerHeaderBytes,
          ctPtr,
          ctLen,
          tagPtr,
          plaintext)) {
    return Status::corrupt_blob;
  }

  if (plaintext.size() < 4) return Status::corrupt_blob;
  std::size_t pos = 0;
  const std::uint32_t count = ofsl::ofstd::readU32Be(plaintext.data() + pos);
  pos += 4;
  // 每条非空 key 条目至少编码 4(keyLen) + 1(key) + 4(valLen) = 9 字节，先校验防大 count 预分配 DoS。
  if (count > kMaxEntryCount || count > (plaintext.size() - 4) / 9) {
    return Status::corrupt_blob;
  }

  Entries decoded;
  decoded.reserve(count);
  for (std::uint32_t i = 0; i < count; ++i) {
    if (pos + 4 > plaintext.size()) return Status::corrupt_blob;
    const std::uint32_t keyLen = ofsl::ofstd::readU32Be(plaintext.data() + pos);
    pos += 4;
    if (keyLen == 0 || keyLen > plaintext.size() - pos) return Status::corrupt_blob;
    Bytes key(plaintext.begin() + static_cast<std::ptrdiff_t>(pos),
              plaintext.begin() + static_cast<std::ptrdiff_t>(pos + keyLen));
    pos += keyLen;

    if (pos + 4 > plaintext.size()) return Status::corrupt_blob;
    const std::uint32_t valLen = ofsl::ofstd::readU32Be(plaintext.data() + pos);
    pos += 4;
    if (valLen > plaintext.size() - pos) return Status::corrupt_blob;
    Bytes value(plaintext.begin() + static_cast<std::ptrdiff_t>(pos),
                plaintext.begin() + static_cast<std::ptrdiff_t>(pos + valLen));
    ofsl::crypto::primitives::ScrubGuard scrubVal(value);
    pos += valLen;

    const auto existing = findEntry(decoded, key);
    if (existing != decoded.end() && keysEqual(existing->key, key)) {
      return Status::corrupt_blob;
    }
    Bytes sealed;
    const auto sealStatus = sealValueWithKey(masterKey, key, value, sealed);
    if (sealStatus != Status::ok) return sealStatus;
    decoded.insert(existing, Entry{std::move(key), std::move(sealed)});
  }
  if (pos != plaintext.size()) return Status::corrupt_blob;

  outEntries = std::move(decoded);
  return Status::ok;
}

StorageCore::Status StorageCore::persistEntriesIfEnabled(const Entries& candidateEntries) const {
  if (persistencePath_.empty()) return Status::ok;
  Bytes container;
  const auto expStatus = exportEntriesContainer(password_, masterKey_, candidateEntries, container);
  if (expStatus != Status::ok) return expStatus;
  const std::string_view pathView(
      reinterpret_cast<const char*>(persistencePath_.data()),
      persistencePath_.size());
  return mapPersistenceStatus(persistence::writeContainerFileAtomic(pathView, container));
}

StorageCore::Status StorageCore::create(const Bytes& payload) {
  if (payload.size() < 4) return Status::invalid_argument;
  const std::uint32_t passwordLength = ofsl::ofstd::readU32Be(payload.data());
  if (passwordLength == 0 || static_cast<std::size_t>(passwordLength) > payload.size() - 4) {
    return Status::invalid_argument;
  }
  std::size_t offset = 4 + static_cast<std::size_t>(passwordLength);
  Bytes newPassword(payload.begin() + 4, payload.begin() + static_cast<std::ptrdiff_t>(offset));
  ofsl::crypto::primitives::ScrubGuard scrubNewPassword(newPassword);

  Bytes newPath;
  if (offset < payload.size()) {
    if (payload.size() - offset < 4) return Status::invalid_argument;
    const std::uint32_t pathLength = ofsl::ofstd::readU32Be(payload.data() + offset);
    offset += 4;
    if (pathLength == 0 || static_cast<std::size_t>(pathLength) != payload.size() - offset) {
      return Status::invalid_argument;
    }
    const std::string_view pathView(
        reinterpret_cast<const char*>(payload.data() + offset),
        static_cast<std::size_t>(pathLength));
    if (!persistence::validatePathSyntax(pathView)) return Status::invalid_argument;
    if (!persistence::isSupported()) return Status::not_supported;
    newPath.assign(payload.begin() + static_cast<std::ptrdiff_t>(offset), payload.end());
  }

  std::array<std::uint8_t, kSaltBytes> salt{};
  if (!ofsl::crypto::primitives::fillRandomBytes(salt.data(), salt.size())) {
    return Status::io_error;
  }
  Bytes newMasterKey;
  ofsl::crypto::primitives::ScrubGuard scrubNewKey(newMasterKey);
  if (!deriveKeyInto(newPassword, salt.data(), salt.size(), kDefaultPbkdf2Iterations, newMasterKey)) {
    return Status::io_error;
  }

  Entries newEntries;
  if (!newPath.empty()) {
    const std::string_view pathView(
        reinterpret_cast<const char*>(newPath.data()),
        newPath.size());
    bool exists = false;
    Bytes diskBlob;
    const auto readStatus = mapPersistenceStatus(persistence::readContainerFile(pathView, exists, diskBlob));
    if (readStatus != Status::ok) return readStatus;
    if (exists) {
      const auto decStatus = decodeContainerEntries(newPassword, newMasterKey, diskBlob, newEntries);
      if (decStatus != Status::ok) return decStatus;
    } else {
      Bytes initialContainer;
      const auto expStatus = exportEntriesContainer(newPassword, newMasterKey, newEntries, initialContainer);
      if (expStatus != Status::ok) return expStatus;
      const auto writeStatus = mapPersistenceStatus(
          persistence::writeContainerFileAtomic(pathView, initialContainer));
      if (writeStatus != Status::ok) return writeStatus;
    }
  }

  wipeSecrets();
  password_.swap(newPassword);
  masterKey_.swap(newMasterKey);
  persistencePath_.swap(newPath);
  store_.swap(newEntries);
  initialized_ = true;
  return Status::ok;
}

StorageCore::Status StorageCore::set(const Bytes& key, const Bytes& value) {
  if (!initialized_) return Status::not_initialized;
  if (!validateKey(key)) return Status::invalid_argument;
  if (key.size() > kMaxContainerBytes || value.size() > kMaxContainerBytes) {
    return Status::resource_exhausted;
  }

  Bytes sealed;
  const auto sealStatus = sealValueWithKey(masterKey_, key, value, sealed);
  if (sealStatus != Status::ok) return sealStatus;

  if (!persistencePath_.empty()) {
    Entries candidate = store_;
    auto found = findEntry(candidate, key);
    if (found != candidate.end() && keysEqual(found->key, key)) {
      scrubBytes(found->sealed);
      found->sealed = std::move(sealed);
    } else {
      if (candidate.size() >= kMaxEntryCount) return Status::resource_exhausted;
      candidate.insert(found, Entry{key, std::move(sealed)});
    }
    const auto persistStatus = persistEntriesIfEnabled(candidate);
    if (persistStatus != Status::ok) return persistStatus;
    for (auto& oldEntry : store_) {
      scrubBytes(oldEntry.key);
      scrubBytes(oldEntry.sealed);
    }
    store_.swap(candidate);
    return Status::ok;
  }

  auto found = findEntry(store_, key);
  if (found != store_.end() && keysEqual(found->key, key)) {
    scrubBytes(found->sealed);
    found->sealed = std::move(sealed);
    return Status::ok;
  }
  if (store_.size() >= kMaxEntryCount) return Status::resource_exhausted;
  store_.insert(found, Entry{key, std::move(sealed)});
  return Status::ok;
}

StorageCore::Status StorageCore::get(const Bytes& key, Bytes& value) {
  if (!initialized_) return Status::not_initialized;
  if (!validateKey(key)) return Status::invalid_argument;
  const auto found = findEntry(store_, key);
  if (found == store_.end() || !keysEqual(found->key, key)) return Status::not_found;
  return openValueWithKey(masterKey_, key, found->sealed, value);
}

StorageCore::Status StorageCore::remove(const Bytes& key) {
  if (!initialized_) return Status::not_initialized;
  if (!validateKey(key)) return Status::invalid_argument;

  if (!persistencePath_.empty()) {
    Entries candidate = store_;
    const auto found = findEntry(candidate, key);
    if (found == candidate.end() || !keysEqual(found->key, key)) return Status::not_found;
    scrubBytes(found->key);
    scrubBytes(found->sealed);
    candidate.erase(found);
    const auto persistStatus = persistEntriesIfEnabled(candidate);
    if (persistStatus != Status::ok) return persistStatus;
    for (auto& oldEntry : store_) {
      scrubBytes(oldEntry.key);
      scrubBytes(oldEntry.sealed);
    }
    store_.swap(candidate);
    return Status::ok;
  }

  const auto found = findEntry(store_, key);
  if (found == store_.end() || !keysEqual(found->key, key)) return Status::not_found;
  scrubBytes(found->key);
  scrubBytes(found->sealed);
  store_.erase(found);
  return Status::ok;
}

StorageCore::Status StorageCore::clear() {
  if (!initialized_) return Status::not_initialized;
  if (!persistencePath_.empty()) {
    Entries emptyEntries;
    const auto persistStatus = persistEntriesIfEnabled(emptyEntries);
    if (persistStatus != Status::ok) return persistStatus;
  }
  for (auto& entry : store_) {
    scrubBytes(entry.key);
    scrubBytes(entry.sealed);
  }
  store_.clear();
  return Status::ok;
}

StorageCore::Status StorageCore::exportSnapshot(Bytes& snapshot) const {
  if (!initialized_) return Status::not_initialized;
  return exportEntriesContainer(password_, masterKey_, store_, snapshot);
}

StorageCore::Status StorageCore::importSnapshot(const Bytes& snapshot) {
  if (!initialized_) return Status::not_initialized;
  Entries decoded;
  const auto decStatus = decodeContainerEntries(password_, masterKey_, snapshot, decoded);
  if (decStatus != Status::ok) return decStatus;
  const auto persistStatus = persistEntriesIfEnabled(decoded);
  if (persistStatus != Status::ok) return persistStatus;
  store_.swap(decoded);
  for (auto& oldEntry : decoded) {
    scrubBytes(oldEntry.key);
    scrubBytes(oldEntry.sealed);
  }
  return Status::ok;
}

}  // namespace ofsl::storage
