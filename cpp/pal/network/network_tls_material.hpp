// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-unified-pal
#ifndef OPENFSN_OFSL_CPP_PAL_NETWORK_TLS_MATERIAL_HPP_
#define OPENFSN_OFSL_CPP_PAL_NETWORK_TLS_MATERIAL_HPP_

// TLS 凭证与信任束纯内存解析校验：全部使用 AWS-LC（严禁落盘），临时私钥缓冲即时清零。

#include "network_provider.hpp"
#include "../../runtime/ofsn_context_internal.hpp"

#include <openssl/bio.h>
#include <openssl/crypto.h>
#include <openssl/err.h>
#include <openssl/evp.h>
#include <openssl/pem.h>
#include <openssl/sha.h>
#include <openssl/x509.h>

#include <algorithm>
#include <array>
#include <cstdint>
#include <memory>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace ofsl::network::pal {

namespace detail {

struct BioCloser final {
  void operator()(BIO* bio) const noexcept {
    if (bio != nullptr) BIO_free(bio);
  }
};

struct X509Closer final {
  void operator()(X509* cert) const noexcept {
    if (cert != nullptr) X509_free(cert);
  }
};

struct EvpPkeyCloser final {
  void operator()(EVP_PKEY* key) const noexcept {
    if (key != nullptr) EVP_PKEY_free(key);
  }
};

using UniqueBio = std::unique_ptr<BIO, BioCloser>;
using UniqueX509 = std::unique_ptr<X509, X509Closer>;
using UniqueEvpPkey = std::unique_ptr<EVP_PKEY, EvpPkeyCloser>;

[[nodiscard]] inline bool hasPemPrefix(std::span<const std::uint8_t> bytes) noexcept {
  constexpr std::string_view kPemPrefix{"-----BEGIN"};
  return bytes.size() >= kPemPrefix.size()
      && std::equal(kPemPrefix.begin(), kPemPrefix.end(),
                    reinterpret_cast<const char*>(bytes.data()));
}

inline int rejectEncryptedPemPassphrase(char*, int, int, void*) noexcept {
  return 0;
}

class CleanseVectorGuard final {
public:
  explicit CleanseVectorGuard(std::vector<std::uint8_t>& buffer) noexcept : buffer_(buffer) {}
  CleanseVectorGuard(const CleanseVectorGuard&) = delete;
  CleanseVectorGuard& operator=(const CleanseVectorGuard&) = delete;
  ~CleanseVectorGuard() noexcept {
    if (!buffer_.empty()) OPENSSL_cleanse(buffer_.data(), buffer_.size());
  }

private:
  std::vector<std::uint8_t>& buffer_;
};

[[nodiscard]] inline std::vector<UniqueX509> parseMemoryX509Certificates(
    std::span<const std::uint8_t> bytes) {
  constexpr std::size_t kMaxMaterialBytes = 1024U * 1024U;
  if (bytes.empty() || bytes.size() > kMaxMaterialBytes) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "TLS 证书材料长度非法");
  }
  ERR_clear_error();
  UniqueBio bio(BIO_new_mem_buf(bytes.data(), static_cast<int>(bytes.size())));
  if (!bio) {
    throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "AWS-LC BIO 分配失败");
  }
  std::vector<UniqueX509> certs;
  if (hasPemPrefix(bytes)) {
    for (;;) {
      UniqueX509 next(PEM_read_bio_X509(bio.get(), nullptr, &rejectEncryptedPemPassphrase, nullptr));
      if (!next) {
        const auto err = ERR_peek_last_error();
        if (err != 0U && ERR_GET_LIB(err) == ERR_LIB_PEM && ERR_GET_REASON(err) == PEM_R_NO_START_LINE) {
          ERR_clear_error();
          break;
        }
        ERR_clear_error();
        throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "TLS PEM 证书格式非法");
      }
      certs.push_back(std::move(next));
    }
  } else {
    while (BIO_ctrl_pending(bio.get()) > 0U) {
      UniqueX509 next(d2i_X509_bio(bio.get(), nullptr));
      if (!next) {
        ERR_clear_error();
        throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "TLS DER 证书格式非法");
      }
      certs.push_back(std::move(next));
    }
  }
  if (certs.empty()) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "TLS 证书材料为空");
  }
  return certs;
}

[[nodiscard]] inline UniqueEvpPkey parseMemoryPrivateKey(std::span<const std::uint8_t> bytes) {
  constexpr std::size_t kMaxMaterialBytes = 1024U * 1024U;
  if (bytes.empty() || bytes.size() > kMaxMaterialBytes) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "TLS 私钥长度非法");
  }
  ERR_clear_error();
  if (hasPemPrefix(bytes)) {
    UniqueBio bio(BIO_new_mem_buf(bytes.data(), static_cast<int>(bytes.size())));
    if (!bio) {
      throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "AWS-LC BIO 分配失败");
    }
    UniqueEvpPkey key(PEM_read_bio_PrivateKey(
        bio.get(), nullptr, &rejectEncryptedPemPassphrase, nullptr));
    ERR_clear_error();
    if (!key) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "TLS PEM 私钥格式非法或带口令加密");
    }
    return key;
  }
  const unsigned char* cursor = bytes.data();
  UniqueEvpPkey key(d2i_AutoPrivateKey(nullptr, &cursor, static_cast<long>(bytes.size())));
  ERR_clear_error();
  if (!key || cursor != bytes.data() + bytes.size()) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "TLS DER 私钥格式非法");
  }
  return key;
}

}  // namespace detail

inline void validateTLSCertificateMaterial(
    const std::vector<std::uint8_t>& bytes,
    std::uint32_t purpose) {
  if (purpose == OFSN_TLS_MATERIAL_PURPOSE_PRIVATE_KEY) {
    (void)detail::parseMemoryPrivateKey(bytes);
    return;
  }
  if (purpose != OFSN_TLS_MATERIAL_PURPOSE_CERTIFICATE
      && purpose != OFSN_TLS_MATERIAL_PURPOSE_TRUST_BUNDLE) {
    return;
  }
  const auto certs = detail::parseMemoryX509Certificates(bytes);
  if (purpose == OFSN_TLS_MATERIAL_PURPOSE_CERTIFICATE) {
    const X509* leaf = certs.front().get();
    if (X509_cmp_current_time(X509_get0_notBefore(leaf)) >= 0
        || X509_cmp_current_time(X509_get0_notAfter(leaf)) <= 0) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "TLS certificate material 有效期非法");
    }
  }
}

inline void validateTLSCertificatePrivateKeyPair(
    std::span<const std::uint8_t> certificate,
    std::span<const std::uint8_t> privateKey) {
  std::vector<std::uint8_t> certCopy(certificate.begin(), certificate.end());
  std::vector<std::uint8_t> keyCopy(privateKey.begin(), privateKey.end());
  detail::CleanseVectorGuard certGuard(certCopy);
  detail::CleanseVectorGuard keyGuard(keyCopy);

  const auto certs = detail::parseMemoryX509Certificates(certCopy);
  const auto key = detail::parseMemoryPrivateKey(keyCopy);
  if (X509_check_private_key(certs.front().get(), key.get()) != 1) {
    ERR_clear_error();
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "TLS certificate/private key 配对非法");
  }
}

class ResolvedTLSMaterial final {
public:
  ResolvedTLSMaterial() = default;
  ResolvedTLSMaterial(std::vector<std::uint8_t> bytes, std::string cacheIdentity)
      : bytes_(std::move(bytes)), cacheIdentity_(std::move(cacheIdentity)), explicit_(true) {}
  ResolvedTLSMaterial(const ResolvedTLSMaterial&) = delete;
  ResolvedTLSMaterial& operator=(const ResolvedTLSMaterial&) = delete;
  ResolvedTLSMaterial(ResolvedTLSMaterial&& other) noexcept
      : bytes_(std::move(other.bytes_)), cacheIdentity_(std::move(other.cacheIdentity_)),
        explicit_(std::exchange(other.explicit_, false)) {}
  ResolvedTLSMaterial& operator=(ResolvedTLSMaterial&& other) noexcept {
    if (this == &other) return *this;
    clear();
    bytes_ = std::move(other.bytes_);
    cacheIdentity_ = std::move(other.cacheIdentity_);
    explicit_ = std::exchange(other.explicit_, false);
    return *this;
  }
  ~ResolvedTLSMaterial() noexcept { clear(); }

  [[nodiscard]] bool explicitMaterial() const noexcept { return explicit_; }
  [[nodiscard]] std::span<const std::uint8_t> bytes() const noexcept { return bytes_; }
  [[nodiscard]] const std::string& cacheIdentity() const noexcept { return cacheIdentity_; }

  void clear() noexcept {
    if (!bytes_.empty()) OPENSSL_cleanse(bytes_.data(), bytes_.size());
    bytes_.clear();
    bytes_.shrink_to_fit();
  }

private:
  std::vector<std::uint8_t> bytes_;
  std::string cacheIdentity_ = "tls-platform-default";
  bool explicit_ = false;
};

[[nodiscard]] inline ResolvedTLSMaterial resolveTLSMaterial(
    const ofsl::runtime::ContextLease& context,
    const std::optional<std::string>& reference,
    std::uint32_t purpose) {
  if (!reference.has_value()) return {};
  std::vector<std::uint8_t> bytes;
  const auto copy = [](void* destination, const std::uint8_t* source, std::uint64_t length) noexcept {
    if (length == 0U || length > 1024U * 1024U) return OFSN_ERR_RESOURCE_EXHAUSTED;
    try {
      auto& output = *static_cast<std::vector<std::uint8_t>*>(destination);
      output.assign(source, source + static_cast<std::size_t>(length));
      return OFSN_OK;
    } catch (...) {
      return OFSN_ERR_RESOURCE_EXHAUSTED;
    }
  };
  const auto status = context.resolveTLSMaterial(
      *reference, purpose, 1024U * 1024U, copy, &bytes);
  if (status != OFSN_OK) {
    throw NetworkProviderError(status, "TLS material resolve 失败");
  }
  try {
    validateTLSCertificateMaterial(bytes, purpose);
  } catch (...) {
    if (!bytes.empty()) OPENSSL_cleanse(bytes.data(), bytes.size());
    throw;
  }
  std::array<unsigned char, SHA256_DIGEST_LENGTH> digest{};
  if (SHA256(bytes.data(), bytes.size(), digest.data()) == nullptr) {
    OPENSSL_cleanse(bytes.data(), bytes.size());
    throw NetworkProviderError(OFSN_ERR_INTERNAL, "TLS material digest 失败");
  }
  constexpr char hex[] = "0123456789abcdef";
  std::string identity = "tls-ref-sha256:";
  identity.reserve(identity.size() + digest.size() * 2U);
  for (const auto value : digest) {
    identity.push_back(hex[value >> 4U]);
    identity.push_back(hex[value & 0x0fU]);
  }
  OPENSSL_cleanse(digest.data(), digest.size());
  return {std::move(bytes), std::move(identity)};
}

}  // namespace ofsl::network::pal

#endif  // OPENFSN_OFSL_CPP_PAL_NETWORK_TLS_MATERIAL_HPP_
