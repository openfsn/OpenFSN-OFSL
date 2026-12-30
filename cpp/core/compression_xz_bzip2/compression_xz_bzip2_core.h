// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2c-ofstd-db-compression-split
// compression_xz_bzip2 模块 C++ Core 头文件：封装 bzip2、xz（liblzma）、Brotli 与 Zstandard 纯内存有界编解码。
#ifndef OPENFSN_OFSL_CPP_CORE_COMPRESSION_XZ_BZIP2_COMPRESSION_XZ_BZIP2_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_COMPRESSION_XZ_BZIP2_COMPRESSION_XZ_BZIP2_CORE_H_

#include "ofsn_compression_xz_bzip2.h"
#include "ofsn_status.h"
#include "../../runtime/ofsn_security_limits.h"

#include <cstdint>

namespace ofsl::compression_xz_bzip2 {

// 单次解压硬上限：16 MiB（防 Zip Bomb 膨胀攻击）。
inline constexpr std::uint64_t kMaxOutputBytes = OFSN_LIMIT_COMPRESS_MAX_OUTPUT_BYTES_HARD_MAX;

ofsn_status_t bzip2EncodeCore(
    const std::uint8_t* input, std::uint64_t inputLen, std::int32_t blockSize100k,
    std::uint8_t* outBuf, std::uint64_t outCap, std::uint64_t* outLen) noexcept;
ofsn_status_t bzip2DecodeCore(
    const std::uint8_t* input, std::uint64_t inputLen, std::uint64_t maxOutputBytes,
    std::uint8_t* outBuf, std::uint64_t outCap, std::uint64_t* outLen) noexcept;

ofsn_status_t xzEncodeCore(
    const std::uint8_t* input, std::uint64_t inputLen, std::uint32_t preset,
    std::uint8_t* outBuf, std::uint64_t outCap, std::uint64_t* outLen) noexcept;
ofsn_status_t xzDecodeCore(
    const std::uint8_t* input, std::uint64_t inputLen, std::uint64_t maxOutputBytes,
    std::uint64_t memLimitBytes, std::uint8_t* outBuf, std::uint64_t outCap, std::uint64_t* outLen) noexcept;

ofsn_status_t brotliEncodeCore(
    const std::uint8_t* input, std::uint64_t inputLen, std::int32_t quality, std::int32_t lgwin,
    std::uint8_t* outBuf, std::uint64_t outCap, std::uint64_t* outLen) noexcept;
ofsn_status_t brotliDecodeCore(
    const std::uint8_t* input, std::uint64_t inputLen, std::uint64_t maxOutputBytes,
    std::uint8_t* outBuf, std::uint64_t outCap, std::uint64_t* outLen) noexcept;

ofsn_status_t zstdEncodeCore(
    const std::uint8_t* input, std::uint64_t inputLen, std::int32_t level,
    const std::uint8_t* dictionary, std::uint64_t dictionaryLen,
    std::uint8_t* outBuf, std::uint64_t outCap, std::uint64_t* outLen) noexcept;
ofsn_status_t zstdDecodeCore(
    const std::uint8_t* input, std::uint64_t inputLen, std::uint64_t maxOutputBytes,
    const std::uint8_t* dictionary, std::uint64_t dictionaryLen,
    std::uint8_t* outBuf, std::uint64_t outCap, std::uint64_t* outLen) noexcept;

// 支持显式配置最大膨胀比（默认 100，硬顶 10000）的内部解压辅助接口。
ofsn_status_t bzip2DecodeWithRatioCore(
    const std::uint8_t* input, std::uint64_t inputLen, std::uint64_t maxOutputBytes,
    std::uint64_t maxRatio, std::uint8_t* outBuf, std::uint64_t outCap, std::uint64_t* outLen) noexcept;
ofsn_status_t xzDecodeWithRatioCore(
    const std::uint8_t* input, std::uint64_t inputLen, std::uint64_t maxOutputBytes,
    std::uint64_t memLimitBytes, std::uint64_t maxRatio,
    std::uint8_t* outBuf, std::uint64_t outCap, std::uint64_t* outLen) noexcept;
ofsn_status_t brotliDecodeWithRatioCore(
    const std::uint8_t* input, std::uint64_t inputLen, std::uint64_t maxOutputBytes,
    std::uint64_t maxRatio, std::uint8_t* outBuf, std::uint64_t outCap, std::uint64_t* outLen) noexcept;
ofsn_status_t zstdDecodeWithOptionsCore(
    const std::uint8_t* input, std::uint64_t inputLen, std::uint64_t maxOutputBytes,
    std::uint32_t windowLogMax, std::uint64_t maxRatio,
    const std::uint8_t* dictionary, std::uint64_t dictionaryLen,
    std::uint8_t* outBuf, std::uint64_t outCap, std::uint64_t* outLen) noexcept;

// RFC-0054 多算法（BZIP2/XZ/BROTLI/ZSTD）有界背压流式编解码核心入口。
ofsn_status_t codecStreamOpenCore(
    ofsn_compression_xz_bzip2_codec_stream_algorithm_t algorithm,
    ofsn_compression_xz_bzip2_codec_stream_mode_t mode,
    std::int32_t level,
    std::uint64_t maxBufferedBytes,
    std::uint64_t maxOutputBytes,
    const std::uint8_t* cancelId,
    std::uint64_t cancelIdLen,
    ofsn_codec_stream_t** outHandle) noexcept;
ofsn_status_t codecStreamWriteCore(
    ofsn_codec_stream_t* stream,
    const std::uint8_t* chunk,
    std::uint64_t chunkLen,
    std::uint64_t* outValue) noexcept;
ofsn_status_t codecStreamReadCore(
    ofsn_codec_stream_t* stream,
    std::uint64_t maxChunkBytes,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept;
ofsn_status_t codecStreamFinishCore(
    ofsn_codec_stream_t* stream,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept;
ofsn_status_t codecStreamCloseCore(ofsn_codec_stream_t* stream) noexcept;
ofsn_status_t codecStreamOwnerCleanupCore() noexcept;

}  // namespace ofsl::compression_xz_bzip2

#endif
