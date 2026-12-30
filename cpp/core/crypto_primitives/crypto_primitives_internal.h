// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
#ifndef OPENFSN_OFSL_CPP_CORE_CRYPTO_PRIMITIVES_CRYPTO_PRIMITIVES_INTERNAL_H_
#define OPENFSN_OFSL_CPP_CORE_CRYPTO_PRIMITIVES_CRYPTO_PRIMITIVES_INTERNAL_H_

// crypto_primitives 内部共享基础设施（仅供本目录 .cpp 使用，严禁在 crypto_primitives_core.h 中包含）。

#include "crypto_primitives_core.h"
#include "../ofstd/ofstd_binary.h"
#include "../ofstd/ofstd_storage.h"

#include <botan/bigint.h>
#include <botan/rng.h>
#include <botan/secmem.h>

#include <cstddef>
#include <cstdint>
#include <exception>
#include <span>
#include <string>
#include <string_view>
#include <vector>

namespace ofsl::crypto_primitives {
namespace internal {

inline constexpr std::size_t kKeyLen = 32;
inline constexpr std::size_t kKeyLen128 = 16;

enum class HashKind {
  Md5,
  Sha1,
  Sha224,
  Sha256,
  Sha384,
  Sha512,
  Ripemd160,
  FipsSha3_224,
  FipsSha3_256,
  FipsSha3_384,
  FipsSha3_512,
  Keccak256
};

struct LenField {
  const std::uint8_t* data;
  std::size_t len;
  std::size_t next;
};

class OfslRandomNumberGenerator final : public Botan::RandomNumberGenerator {
public:
  bool accepts_input() const override;
  std::string name() const override;
  void clear() override;
  bool is_seeded() const override;

private:
  void fill_bytes_with_input(std::span<std::uint8_t> output, std::span<const std::uint8_t> input) override;
};

std::size_t digestSize(HashKind kind);
std::string_view hashName(HashKind kind);
std::string hmacName(HashKind kind);

std::vector<std::uint8_t> digest(HashKind kind, const std::uint8_t* data, std::size_t len);
LenField readLenField(const std::vector<std::uint8_t>& payload, std::size_t pos);
std::vector<std::uint8_t> hkdfDerive(HashKind kind,
                                     const std::uint8_t* ikm, std::size_t ikmLen,
                                     const std::uint8_t* salt, std::size_t saltLen,
                                     const std::uint8_t* info, std::size_t infoLen,
                                     std::size_t outLen);

}  // namespace internal

namespace webcrypto {

inline constexpr std::size_t kMaxPayloadBytes = 1048576U;

struct DerTlvView {
  std::uint8_t tag = 0;
  std::size_t headerLen = 0;
  std::size_t contentLen = 0;
  std::size_t totalLen = 0;
  const std::uint8_t* content = nullptr;
};

struct SliceView {
  const std::uint8_t* data = nullptr;
  std::size_t len = 0;
  std::size_t next = 0;
};

ofsn_status_t validateCarrierArgs(const std::uint8_t* input, std::uint64_t input_len,
                                  const std::uint8_t* out_buf, std::uint64_t out_cap,
                                  const std::uint64_t* out_len) noexcept;

ofsn_status_t writeTwoPhaseBytes(const std::uint8_t* data, std::size_t size,
                                 std::uint8_t* out_buf, std::uint64_t out_cap,
                                 std::uint64_t* out_len) noexcept;

bool readLenSlice(const std::uint8_t* data, std::size_t size, std::size_t pos, SliceView& out) noexcept;
bool parseDerTlv(const std::uint8_t* data, std::size_t len, DerTlvView& out) noexcept;
bool validateDerTree(const std::uint8_t* data, std::size_t len, std::size_t depth) noexcept;

bool parsePemBlockStrict(const std::uint8_t* data, std::size_t len,
                         ofsl::ofstd::TextStorage& out_label,
                         Botan::secure_vector<std::uint8_t>& out_der);

bool decodeSpkiOrPkcs8Kind(const std::uint8_t* der, std::size_t len, bool& out_is_private);
bool decodePositiveDerUint(const DerTlvView& node, std::size_t& out_value);
bool decodeNonNegativeBigInt(const DerTlvView& node, Botan::BigInt& out);
const char* curveNameFromOid(const DerTlvView& oid_node, std::size_t& out_coord_len);

bool validateRsaPrivateParams(const Botan::BigInt& n, const Botan::BigInt& e, const Botan::BigInt& d,
                              const Botan::BigInt& p, const Botan::BigInt& q,
                              const Botan::BigInt& dp, const Botan::BigInt& dq,
                              const Botan::BigInt& qi);

bool validateRsaPrivateDer(const std::uint8_t* der, std::size_t len);
bool validateSpkiDer(const std::uint8_t* der, std::size_t len);
bool validatePkcs8PrivateInfoDer(const std::uint8_t* der, std::size_t len);

}  // namespace webcrypto

namespace detail {

inline constexpr std::uint64_t kMaxRandomOrXofBytes = 1048576ULL;
inline constexpr std::uint32_t kMaxArgon2MemoryKiB = 65536U;
inline constexpr std::uint32_t kMinArgon2MemoryKiB = 8U;
inline constexpr std::uint32_t kMaxArgon2Iterations = 64U;
inline constexpr std::uint32_t kMaxArgon2Parallelism = 8U;
inline constexpr std::uint32_t kMinBcryptWorkFactor = 4U;
inline constexpr std::uint32_t kMaxBcryptWorkFactor = 16U;
inline constexpr std::size_t kMaxBcryptPasswordBytes = 72U;

internal::OfslRandomNumberGenerator& threadRng() noexcept;

ofsn_status_t checkInputSpan(const std::uint8_t* ptr,
                             std::uint64_t len,
                             std::span<const std::uint8_t>* outSpan) noexcept;
ofsn_status_t checkUtf8Arg(const char* ptr,
                           std::uint64_t len,
                           std::string_view* outView) noexcept;
ofsn_status_t checkOutputArgs(const std::uint8_t* outBuf,
                              std::uint64_t outCap,
                              const std::uint64_t* outLen) noexcept;

ofsn_status_t writeBytesOutput(std::span<const std::uint8_t> bytes,
                               std::uint8_t* outBuf,
                               std::uint64_t outCap,
                               std::uint64_t* outLen) noexcept;
ofsn_status_t writeStringOutput(std::string_view text,
                                std::uint8_t* outBuf,
                                std::uint64_t outCap,
                                std::uint64_t* outLen) noexcept;

Botan::secure_vector<std::uint8_t> copyToSecure(std::span<const std::uint8_t> bytes);
ofsn_status_t mapExceptionToStatus(const std::exception& ex) noexcept;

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

}  // namespace detail
}  // namespace ofsl::crypto_primitives

#endif  // OPENFSN_OFSL_CPP_CORE_CRYPTO_PRIMITIVES_CRYPTO_PRIMITIVES_INTERNAL_H_
