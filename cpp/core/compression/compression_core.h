// @aiep ofsl-compression-plan-0001-v2-12-zlib-module#feature/compression-core-and-vectors
// compression 模块 C++ Core 头文件：基于 Layer 0 ofsl_zlib（zlib 1.3.1）的纯内存压缩与有界流式编解码接口。
#ifndef OPENFSN_OFSL_CPP_CORE_COMPRESSION_COMPRESSION_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_COMPRESSION_COMPRESSION_CORE_H_

#include "ofsn_compression.h"
#include "ofsn_status.h"
#include "../../runtime/ofsn_security_limits.h"

#include <cstdint>

namespace ofsl::compression {

// 单次解压与流式单次输出缓冲硬上限：16 MiB（防 Zip Bomb 膨胀攻击）。
inline constexpr std::uint64_t kMaxOutputBytes = OFSN_LIMIT_COMPRESS_MAX_OUTPUT_BYTES_HARD_MAX;

// 清理当前实例持有的全部 ZlibStream 资源句柄。
ofsn_status_t zlibOwnerCleanupCore() noexcept;

// 一次性 gzip 压缩（windowBits = MAX_WBITS + 16）。
ofsn_status_t gzipEncodeCore(
    const std::uint8_t* input,
    std::uint64_t inputLen,
    std::int32_t level,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept;

// 一次性 gzip 解压（windowBits = MAX_WBITS + 16，强制 16 MiB 上限）。
ofsn_status_t gzipDecodeCore(
    const std::uint8_t* input,
    std::uint64_t inputLen,
    std::uint64_t maxOutputBytes,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept;

// 一次性 raw deflate 压缩（windowBits = -MAX_WBITS）。
ofsn_status_t deflateEncodeCore(
    const std::uint8_t* input,
    std::uint64_t inputLen,
    std::int32_t level,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept;

// 一次性 raw deflate 解压（windowBits = -MAX_WBITS，强制 16 MiB 上限）。
ofsn_status_t deflateDecodeCore(
    const std::uint8_t* input,
    std::uint64_t inputLen,
    std::uint64_t maxOutputBytes,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept;

// 创建线程安全且带单次输出上限的流式 zlib 句柄。
ofsn_status_t zlibStreamCreateCore(
    ofsn_compression_zlib_mode_t mode,
    std::int32_t level,
    std::uint64_t maxOutputBytes,
    ofsn_zlib_stream_t** outHandle) noexcept;

// 向流式句柄写入输入分块并推进压缩或解压。
ofsn_status_t zlibStreamWriteCore(
    ofsn_zlib_stream_t* stream,
    const std::uint8_t* chunk,
    std::uint64_t chunkLen) noexcept;

// 对流式句柄执行同步刷新（Z_SYNC_FLUSH）。
ofsn_status_t zlibStreamFlushCore(ofsn_zlib_stream_t* stream) noexcept;

// 非破坏性探测并读取最多 maxOutputBytes 的待读取输出字节。
ofsn_status_t zlibStreamReadCore(
    ofsn_zlib_stream_t* stream,
    std::uint64_t maxOutputBytes,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept;

// 结束流式输入（Z_FINISH）并产出尾部校验块，之后仍可读取剩余输出。
ofsn_status_t zlibStreamCompleteCore(ofsn_zlib_stream_t* stream) noexcept;

// 重置流式句柄状态与缓冲区，复用底层 zlib 上下文。
ofsn_status_t zlibStreamResetCore(ofsn_zlib_stream_t* stream) noexcept;

// 销毁流式句柄并释放所有关联内存与 zlib 状态。
ofsn_status_t zlibStreamDestroyCore(ofsn_zlib_stream_t* stream) noexcept;

// 一次性 RFC 1950 zlib 压缩（支持可选 <= 32 KiB 预置词典）。
ofsn_status_t zlibEncodeCore(
    const std::uint8_t* input,
    std::uint64_t inputLen,
    std::int32_t level,
    const std::uint8_t* dictionary,
    std::uint64_t dictionaryLen,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept;

// 一次性 RFC 1950 zlib 解压（支持可选预置词典，强制 16 MiB 输出上限）。
ofsn_status_t zlibDecodeCore(
    const std::uint8_t* input,
    std::uint64_t inputLen,
    std::uint64_t maxOutputBytes,
    const std::uint8_t* dictionary,
    std::uint64_t dictionaryLen,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept;

// 一次性 gzip 解压（windowBits = MAX_WBITS + 16，支持显式配置膨胀比上限 [1..10000]）。
ofsn_status_t gzipDecodeWithRatioCore(
    const std::uint8_t* input,
    std::uint64_t inputLen,
    std::uint64_t maxOutputBytes,
    std::uint64_t maxRatio,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept;

// 一次性 raw deflate 解压（windowBits = -MAX_WBITS，支持显式配置膨胀比上限 [1..10000]）。
ofsn_status_t deflateDecodeWithRatioCore(
    const std::uint8_t* input,
    std::uint64_t inputLen,
    std::uint64_t maxOutputBytes,
    std::uint64_t maxRatio,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept;

// 一次性 RFC 1950 zlib 解压（支持可选预置词典与显式配置膨胀比上限 [1..10000]）。
ofsn_status_t zlibDecodeWithRatioCore(
    const std::uint8_t* input,
    std::uint64_t inputLen,
    std::uint64_t maxOutputBytes,
    std::uint64_t maxRatio,
    const std::uint8_t* dictionary,
    std::uint64_t dictionaryLen,
    std::uint8_t* outBuf,
    std::uint64_t outCap,
    std::uint64_t* outLen) noexcept;

// RFC-0054 有界背压与取消令牌绑定的流式 zlib 句柄创建与显式取消入口。
ofsn_status_t zlibStreamCreateBoundedCore(
    ofsn_compression_zlib_mode_t mode,
    std::int32_t level,
    std::uint64_t maxBufferedBytes,
    std::uint64_t maxOutputBytes,
    const std::uint8_t* cancelId,
    std::uint64_t cancelIdLen,
    ofsn_zlib_stream_t** outHandle) noexcept;

ofsn_status_t zlibStreamCancelCore(
    ofsn_zlib_stream_t* stream,
    const std::uint8_t* cancelId,
    std::uint64_t cancelIdLen) noexcept;

}  // namespace ofsl::compression

#endif  // OPENFSN_OFSL_CPP_CORE_COMPRESSION_COMPRESSION_CORE_H_
