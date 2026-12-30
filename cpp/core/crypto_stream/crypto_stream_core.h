// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2a-crypto-split-no-ext
#ifndef OPENFSN_OFSL_CPP_CORE_CRYPTO_STREAM_CRYPTO_STREAM_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_CRYPTO_STREAM_CRYPTO_STREAM_CORE_H_

// crypto_stream Core 对外生成 C ABI 锚点声明；三端共用 Botan 3.7.1，零公开第三方符号。

#include "ofsn_crypto_stream.h"

#include <cstdint>

namespace ofsl::crypto_stream {

ofsn_status_t ownerCleanup() noexcept;

ofsn_status_t hashStreamCreate(
    const ofsn_context_t* context,
    const char* algorithm,
    std::uint64_t algorithm_len,
    std::uint32_t output_length,
    ofsn_hash_stream_t** out_handle) noexcept;

ofsn_status_t hashStreamUpdate(
    const ofsn_context_t* context,
    ofsn_hash_stream_t* stream,
    const std::uint8_t* data,
    std::uint64_t data_len) noexcept;

ofsn_status_t hashStreamDigest(
    const ofsn_context_t* context,
    ofsn_hash_stream_t* stream,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t hashStreamDestroy(ofsn_hash_stream_t* stream) noexcept;

ofsn_status_t hmacStreamCreate(
    const ofsn_context_t* context,
    const char* algorithm,
    std::uint64_t algorithm_len,
    const std::uint8_t* key,
    std::uint64_t key_len,
    const std::uint8_t* customization,
    std::uint64_t customization_len,
    std::uint32_t output_length,
    ofsn_hmac_stream_t** out_handle) noexcept;

ofsn_status_t hmacStreamUpdate(
    const ofsn_context_t* context,
    ofsn_hmac_stream_t* stream,
    const std::uint8_t* data,
    std::uint64_t data_len) noexcept;

ofsn_status_t hmacStreamFinalize(
    const ofsn_context_t* context,
    ofsn_hmac_stream_t* stream,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t hmacStreamDestroy(ofsn_hmac_stream_t* stream) noexcept;

ofsn_status_t aeadStreamCreate(
    const ofsn_context_t* context,
    const char* algorithm,
    std::uint64_t algorithm_len,
    std::int32_t encrypt_mode,
    const std::uint8_t* key,
    std::uint64_t key_len,
    const std::uint8_t* nonce,
    std::uint64_t nonce_len,
    const std::uint8_t* aad,
    std::uint64_t aad_len,
    ofsn_aead_stream_t** out_handle) noexcept;

ofsn_status_t aeadStreamUpdate(
    const ofsn_context_t* context,
    ofsn_aead_stream_t* stream,
    const std::uint8_t* chunk,
    std::uint64_t chunk_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t aeadStreamFinish(
    const ofsn_context_t* context,
    ofsn_aead_stream_t* stream,
    const std::uint8_t* final_chunk,
    std::uint64_t final_chunk_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t aeadStreamDestroy(ofsn_aead_stream_t* stream) noexcept;

// RFC-0054 有界背压与协作取消令牌绑定入口。
ofsn_status_t aeadStreamCreateBounded(
    const ofsn_context_t* context,
    const char* algorithm,
    std::uint64_t algorithm_len,
    std::int32_t encrypt_mode,
    const std::uint8_t* key,
    std::uint64_t key_len,
    const std::uint8_t* nonce,
    std::uint64_t nonce_len,
    const std::uint8_t* aad,
    std::uint64_t aad_len,
    std::uint64_t max_buffered_bytes,
    const std::uint8_t* cancel_id,
    std::uint64_t cancel_id_len,
    ofsn_aead_stream_t** out_handle) noexcept;

ofsn_status_t hashStreamBindCancel(
    const ofsn_context_t* context,
    ofsn_hash_stream_t* stream,
    std::uint64_t cancel_id) noexcept;

ofsn_status_t hmacStreamBindCancel(
    const ofsn_context_t* context,
    ofsn_hmac_stream_t* stream,
    std::uint64_t cancel_id) noexcept;

ofsn_status_t aeadStreamBindCancel(
    const ofsn_context_t* context,
    ofsn_aead_stream_t* stream,
    std::uint64_t cancel_id) noexcept;

}  // namespace ofsl::crypto_stream

#endif  // OPENFSN_OFSL_CPP_CORE_CRYPTO_STREAM_CRYPTO_STREAM_CORE_H_
