// @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1c-unified-stream-rollout
// RFC-0054 多模块流背压（OFSN_ERR_BUSY）、排空恢复、cancelId 实时中止、ownerCleanup 零泄漏与 B7/B8/B9/M6/M7/m9 回归实机驱动。
#include "filesystem_io_core.h"
#include "compression_core.h"
#include "compression_xz_bzip2_core.h"
#include "archive_core.h"
#include "text_codec_core.h"
#include "ofsn_cancel_id_registry.hpp"
#include "ofsn_context.h"

#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <thread>
#include <vector>

namespace ofsl::text_codec {
ofsn_status_t generatedCanonicalEncodeTextCodecListLabelsResult(
    const ofsl::ofstd::ValueStorage<ofsl::ofstd::TextStorage>&, std::uint8_t*, std::uint64_t, std::uint64_t*) noexcept {
  return OFSN_OK;
}
}  // namespace ofsl::text_codec

namespace ofsl::filesystem_io {
ofsn_status_t cleanupLegacyHandles() noexcept { return OFSN_OK; }
}  // namespace ofsl::filesystem_io

namespace {
void check(bool cond, const char* msg) {
  if (!cond) {
    std::fprintf(stderr, "[STREAM FAIL] %s\n", msg);
    std::exit(1);
  }
}
}  // namespace

int main() {
  // 1. filesystem_io 有界文件流：背压 -> 排空恢复 -> 读写往返 -> cancelId 中止 -> M6 外部取消后 close 不刷盘 -> ownerCleanup
  {
    const char* permsJson =
        "[\"filesystem.grant.datafile.read:datafile://stream\","
        "\"filesystem.grant.datafile.write:datafile://stream\","
        "\"filesystem.read\",\"filesystem.scheme.datafile\",\"filesystem.write\"]";
    ofsn_context_t* ctx = nullptr;
    check(ofsn_context_create_from_json(
              reinterpret_cast<const std::uint8_t*>(permsJson), std::strlen(permsJson), &ctx) == OFSN_OK
              && ctx != nullptr,
          "创建 fs 上下文失败");
    const char* overCap =
        "{\"chunkBytes\":1024,\"maxBufferedBytes\":\"999999999\",\"mode\":\"rw\",\"uri\":\"datafile://stream/a.bin\"}";
    ofsn_file_stream_t* h = nullptr;
    check(ofsl::filesystem_io::fileStreamOpen(
              ctx, reinterpret_cast<const std::uint8_t*>(overCap), std::strlen(overCap), &h) == OFSN_ERR_INVALID_ARG,
          "fs 超 64 MiB 应拒");

    std::uint64_t cid = 0ULL;
    check(ofsl::runtime::cancelIdCreate(&cid) == OFSN_OK, "创建 cancelId");
    std::string opts = std::string("{\"cancelId\":\"") + std::to_string(cid)
        + "\",\"chunkBytes\":64,\"maxBufferedBytes\":\"16\",\"mode\":\"rw\",\"uri\":\"datafile://stream/a.bin\"}";
    check(ofsl::filesystem_io::fileStreamOpen(
              ctx, reinterpret_cast<const std::uint8_t*>(opts.data()), opts.size(), &h) == OFSN_OK
              && h != nullptr,
          "打开有界文件流失败");

    std::uint64_t written = 0ULL;
    const std::uint8_t p1[10] = {1, 2, 3, 4, 5, 6, 7, 8, 9, 10};
    check(ofsl::filesystem_io::fileStreamWrite(ctx, h, p1, 10, &written) == OFSN_OK && written == 10, "首块写入失败");
    check(ofsl::filesystem_io::fileStreamWrite(ctx, h, p1, 10, &written) == OFSN_ERR_BUSY,
          "超水位写必须返回 OFSN_ERR_BUSY");

    std::uint8_t rbuf[32]{};
    std::uint64_t rlen = 0ULL;
    check(ofsl::filesystem_io::fileStreamRead(ctx, h, 32, rbuf, sizeof(rbuf), &rlen) == OFSN_OK
              && rlen == 10 && std::memcmp(rbuf, p1, 10) == 0,
          "读排空并校验数据失败");
    check(ofsl::filesystem_io::fileStreamWrite(ctx, h, p1, 10, &written) == OFSN_OK, "排空后应恢复写入");

    std::int32_t trig = 0;
    check(ofsl::runtime::cancelIdTrigger(cid, &trig) == OFSN_OK && trig == 1, "触发 fs cancelId");
    check(ofsl::filesystem_io::fileStreamWrite(ctx, h, p1, 1, &written) == OFSN_ERR_NOT_INITIALIZED,
          "取消后写入必须中止");
    check(ofsl::filesystem_io::fileStreamClose(h) == OFSN_OK, "关闭流句柄幂等");

    // M6 回归：写入待刷缓冲后仅外部触发 cancelId 再直接 close()，严禁将已取消缓冲落盘。
    std::uint64_t cidClose = 0ULL;
    check(ofsl::runtime::cancelIdCreate(&cidClose) == OFSN_OK, "创建 close-cancel cancelId");
    std::string optsClose = std::string("{\"cancelId\":\"") + std::to_string(cidClose)
        + "\",\"chunkBytes\":64,\"maxBufferedBytes\":\"64\",\"mode\":\"w\",\"uri\":\"datafile://stream/cancelled_close.bin\"}";
    ofsn_file_stream_t* hc = nullptr;
    check(ofsl::filesystem_io::fileStreamOpen(
              ctx, reinterpret_cast<const std::uint8_t*>(optsClose.data()), optsClose.size(), &hc) == OFSN_OK
              && hc != nullptr,
          "打开取消关闭回归写流失败");
    check(ofsl::filesystem_io::fileStreamWrite(ctx, hc, p1, 8, &written) == OFSN_OK && written == 8,
          "写入未刷缓冲失败");
    std::int32_t trigClose = 0;
    check(ofsl::runtime::cancelIdTrigger(cidClose, &trigClose) == OFSN_OK && trigClose == 1,
          "触发 close-cancel cancelId");
    check(ofsl::filesystem_io::fileStreamClose(hc) == OFSN_OK, "外部取消后 close 必须幂等返回 OK");
    const char* readCancelledOpts =
        "{\"chunkBytes\":64,\"maxBufferedBytes\":\"64\",\"mode\":\"r\",\"uri\":\"datafile://stream/cancelled_close.bin\"}";
    ofsn_file_stream_t* hr = nullptr;
    check(ofsl::filesystem_io::fileStreamOpen(
              ctx, reinterpret_cast<const std::uint8_t*>(readCancelledOpts), std::strlen(readCancelledOpts), &hr)
              == OFSN_FILESYSTEM_IO_ERR_NOT_FOUND,
          "M6 回归：外部取消后 close 不得将待写缓冲刷盘");
    ofsl::runtime::cancelIdRelease(cidClose);
    check(ofsl::filesystem_io::ownerCleanup() == OFSN_OK, "fs ownerCleanup 幂等");
    ofsl::runtime::cancelIdRelease(cid);
    ofsn_context_destroy(ctx);
  }

  // 2. compression 有界 zlib 流：背压 OFSN_ERR_BUSY、排空恢复、显式取消与 B7 > 1.2 MiB 流式压缩回归
  {
    ofsn_zlib_stream_t* zs = nullptr;
    check(ofsl::compression::zlibStreamCreateBoundedCore(
              OFSN_COMPRESSION_ZLIB_MODE_GZIP_COMPRESS, 6, 32, 65536, nullptr, 0, &zs) == OFSN_OK
              && zs != nullptr,
          "创建有界 zlib 流失败");
    std::vector<std::uint8_t> raw(4096U);
    for (std::size_t i = 0U; i < raw.size(); ++i) {
      raw[i] = static_cast<std::uint8_t>((i * 73U + 19U) & 0xFFU);
    }
    check(ofsl::compression::zlibStreamWriteCore(zs, raw.data(), raw.size()) == OFSN_OK, "zlib 首块写入失败");
    check(ofsl::compression::zlibStreamFlushCore(zs) == OFSN_OK, "zlib flush 失败");
    check(ofsl::compression::zlibStreamWriteCore(zs, raw.data(), 16) == OFSN_ERR_BUSY,
          "zlib 队列满必须返回 OFSN_ERR_BUSY");
    std::vector<std::uint8_t> drain(8192U);
    std::uint64_t outLen = 0ULL;
    check(ofsl::compression::zlibStreamReadCore(zs, 8192, drain.data(), drain.size(), &outLen) == OFSN_OK
              && outLen > 0,
          "zlib 排空失败");
    check(ofsl::compression::zlibStreamWriteCore(zs, raw.data(), 16) == OFSN_OK, "zlib 排空后恢复写入失败");
    check(ofsl::compression::zlibStreamCancelCore(zs, nullptr, 0) == OFSN_OK, "zlib cancel 失败");
    check(ofsl::compression::zlibStreamWriteCore(zs, raw.data(), 16) == OFSN_ERR_NOT_INITIALIZED,
          "zlib 取消后必须拒写");

    // B7 回归：流式压缩 > 1.2 MiB 伪随机高熵数据（压缩输出 > 1.1 MiB）不得误触解压膨胀比失败，且往返逐字节一致。
    {
      const std::size_t bigSize = 1280U * 1024U;
      std::vector<std::uint8_t> bigIn(bigSize);
      std::uint32_t prng = 0x9E3779B9U;
      for (std::size_t i = 0U; i < bigSize; ++i) {
        prng ^= prng << 13U;
        prng ^= prng >> 17U;
        prng ^= prng << 5U;
        bigIn[i] = static_cast<std::uint8_t>(prng & 0xFFU);
      }
      ofsn_zlib_stream_t* bigEnc = nullptr;
      check(ofsl::compression::zlibStreamCreateBoundedCore(
                OFSN_COMPRESSION_ZLIB_MODE_ZLIB_COMPRESS, 1, 4ULL * 1024ULL * 1024ULL, 0, nullptr, 0, &bigEnc)
                == OFSN_OK
                && bigEnc != nullptr,
            "B7 创建大流压缩句柄失败");
      std::vector<std::uint8_t> bigComp;
      std::vector<std::uint8_t> readScratch(65536U);
      std::uint64_t gotLen = 0ULL;
      for (std::size_t off = 0U; off < bigSize; off += 65536U) {
        const std::size_t step = (off + 65536U <= bigSize) ? 65536U : (bigSize - off);
        check(ofsl::compression::zlibStreamWriteCore(bigEnc, bigIn.data() + off, step) == OFSN_OK,
              "B7 超过 1 MiB 流式压缩写入失败");
        while (true) {
          check(ofsl::compression::zlibStreamReadCore(
                    bigEnc, readScratch.size(), readScratch.data(), readScratch.size(), &gotLen) == OFSN_OK,
                "B7 读取压缩块失败");
          if (gotLen == 0ULL) break;
          bigComp.insert(bigComp.end(), readScratch.data(), readScratch.data() + gotLen);
        }
      }
      check(ofsl::compression::zlibStreamCompleteCore(bigEnc) == OFSN_OK, "B7 完成大流压缩失败");
      while (true) {
        check(ofsl::compression::zlibStreamReadCore(
                  bigEnc, readScratch.size(), readScratch.data(), readScratch.size(), &gotLen) == OFSN_OK,
              "B7 读取压缩尾块失败");
        if (gotLen == 0ULL) break;
        bigComp.insert(bigComp.end(), readScratch.data(), readScratch.data() + gotLen);
      }
      check(bigComp.size() > 1024U * 1024U, "B7 压缩产物应 > 1 MiB 以验证原阈值已修复");
      check(ofsl::compression::zlibStreamDestroyCore(bigEnc) == OFSN_OK, "B7 销毁压缩句柄失败");

      ofsn_zlib_stream_t* bigDec = nullptr;
      check(ofsl::compression::zlibStreamCreateBoundedCore(
                OFSN_COMPRESSION_ZLIB_MODE_ZLIB_DECOMPRESS, 0, 4ULL * 1024ULL * 1024ULL, 0, nullptr, 0, &bigDec)
                == OFSN_OK
                && bigDec != nullptr,
            "B7 创建大流解压句柄失败");
      std::vector<std::uint8_t> bigOut;
      for (std::size_t off = 0U; off < bigComp.size(); off += 65536U) {
        const std::size_t step = (off + 65536U <= bigComp.size()) ? 65536U : (bigComp.size() - off);
        check(ofsl::compression::zlibStreamWriteCore(bigDec, bigComp.data() + off, step) == OFSN_OK,
              "B7 流式解压写入失败");
        while (true) {
          check(ofsl::compression::zlibStreamReadCore(
                    bigDec, readScratch.size(), readScratch.data(), readScratch.size(), &gotLen) == OFSN_OK,
                "B7 读取解压块失败");
          if (gotLen == 0ULL) break;
          bigOut.insert(bigOut.end(), readScratch.data(), readScratch.data() + gotLen);
        }
      }
      check(ofsl::compression::zlibStreamCompleteCore(bigDec) == OFSN_OK, "B7 完成大流解压失败");
      while (true) {
        check(ofsl::compression::zlibStreamReadCore(
                  bigDec, readScratch.size(), readScratch.data(), readScratch.size(), &gotLen) == OFSN_OK,
              "B7 读取解压尾块失败");
        if (gotLen == 0ULL) break;
        bigOut.insert(bigOut.end(), readScratch.data(), readScratch.data() + gotLen);
      }
      check(bigOut == bigIn, "B7 1.25 MiB 流式 zlib 往返内容必须逐字节一致");
      check(ofsl::compression::zlibStreamDestroyCore(bigDec) == OFSN_OK, "B7 销毁解压句柄失败");
    }
    check(ofsl::compression::zlibOwnerCleanupCore() == OFSN_OK, "zlib ownerCleanup 幂等");
  }

  // 3. compression_xz_bzip2 四算法流式往返、B8 >64 KiB ZSTD 单次喂入解压无截断、背压与取消
  {
    const std::string sample = "OFSL RFC-0054 streaming codec roundtrip payload 0123456789! ";
    std::vector<std::uint8_t> plain;
    for (int k = 0; k < 200; ++k) plain.insert(plain.end(), sample.begin(), sample.end());
    const ofsn_compression_xz_bzip2_codec_stream_algorithm_t algos[4] = {
        OFSN_COMPRESSION_XZ_BZIP2_CODEC_STREAM_ALGORITHM_BZIP2,
        OFSN_COMPRESSION_XZ_BZIP2_CODEC_STREAM_ALGORITHM_XZ,
        OFSN_COMPRESSION_XZ_BZIP2_CODEC_STREAM_ALGORITHM_BROTLI,
        OFSN_COMPRESSION_XZ_BZIP2_CODEC_STREAM_ALGORITHM_ZSTD,
    };
    for (const auto alg : algos) {
      ofsn_codec_stream_t* enc = nullptr;
      check(ofsl::compression_xz_bzip2::codecStreamOpenCore(
                alg, OFSN_COMPRESSION_XZ_BZIP2_CODEC_STREAM_MODE_COMPRESS, -1, 0, 0, nullptr, 0, &enc) == OFSN_OK,
            "打开编码流失败");
      std::vector<std::uint8_t> comp;
      std::uint64_t totalIn = 0ULL;
      check(ofsl::compression_xz_bzip2::codecStreamWriteCore(enc, plain.data(), plain.size() / 2, &totalIn) == OFSN_OK,
            "编码分块1失败");
      check(ofsl::compression_xz_bzip2::codecStreamWriteCore(
                enc, plain.data() + plain.size() / 2, plain.size() - plain.size() / 2, &totalIn) == OFSN_OK,
            "编码分块2失败");
      std::uint8_t buf[16384];
      std::uint64_t got = 0ULL;
      while (true) {
        check(ofsl::compression_xz_bzip2::codecStreamReadCore(enc, sizeof(buf), buf, sizeof(buf), &got) == OFSN_OK,
              "读取编码块失败");
        if (got == 0ULL) break;
        comp.insert(comp.end(), buf, buf + got);
      }
      std::uint64_t finLen = 0ULL;
      check(ofsl::compression_xz_bzip2::codecStreamFinishCore(enc, nullptr, 0, &finLen) == OFSN_OK, "探测编码尾块失败");
      std::vector<std::uint8_t> tail(static_cast<std::size_t>(finLen));
      check(ofsl::compression_xz_bzip2::codecStreamFinishCore(enc, tail.data(), tail.size(), &finLen) == OFSN_OK,
            "读取编码尾块失败");
      comp.insert(comp.end(), tail.begin(), tail.end());
      check(ofsl::compression_xz_bzip2::codecStreamCloseCore(enc) == OFSN_OK, "关闭编码流失败");

      ofsn_codec_stream_t* dec = nullptr;
      check(ofsl::compression_xz_bzip2::codecStreamOpenCore(
                alg, OFSN_COMPRESSION_XZ_BZIP2_CODEC_STREAM_MODE_DECOMPRESS, 0, 0, 0, nullptr, 0, &dec) == OFSN_OK,
            "打开解码流失败");
      std::vector<std::uint8_t> out;
      check(ofsl::compression_xz_bzip2::codecStreamWriteCore(dec, comp.data(), comp.size(), &totalIn) == OFSN_OK,
            "解码写入失败");
      while (true) {
        check(ofsl::compression_xz_bzip2::codecStreamReadCore(dec, sizeof(buf), buf, sizeof(buf), &got) == OFSN_OK,
              "读取解码块失败");
        if (got == 0ULL) break;
        out.insert(out.end(), buf, buf + got);
      }
      check(ofsl::compression_xz_bzip2::codecStreamFinishCore(dec, nullptr, 0, &finLen) == OFSN_OK, "探测解码尾块失败");
      tail.resize(static_cast<std::size_t>(finLen));
      check(ofsl::compression_xz_bzip2::codecStreamFinishCore(dec, tail.data(), tail.size(), &finLen) == OFSN_OK,
            "读取解码尾块失败");
      out.insert(out.end(), tail.begin(), tail.end());
      check(out == plain, "四算法流式压缩/解压往返内容必须逐字节一致");
      check(ofsl::compression_xz_bzip2::codecStreamCloseCore(dec) == OFSN_OK, "关闭解码流失败");
    }

    // B8 回归：> 64 KiB (96 KiB) ZSTD 流式单次喂入解压不得在 16 KiB scratch 处截断尾块。
    {
      std::vector<std::uint8_t> bigZstdPlain(96U * 1024U);
      for (std::size_t i = 0U; i < bigZstdPlain.size(); ++i) {
        bigZstdPlain[i] = static_cast<std::uint8_t>(((i * 31U) ^ (i >> 5U) ^ 0x5AU) & 0xFFU);
      }
      ofsn_codec_stream_t* zEnc = nullptr;
      check(ofsl::compression_xz_bzip2::codecStreamOpenCore(
                OFSN_COMPRESSION_XZ_BZIP2_CODEC_STREAM_ALGORITHM_ZSTD,
                OFSN_COMPRESSION_XZ_BZIP2_CODEC_STREAM_MODE_COMPRESS, 3, 0, 0, nullptr, 0, &zEnc) == OFSN_OK,
            "B8 打开 ZSTD 编码流");
      std::uint64_t totalIn = 0ULL;
      std::uint8_t buf[16384];
      std::uint64_t got = 0ULL;
      std::uint64_t finLen = 0ULL;
      std::vector<std::uint8_t> zComp;
      check(ofsl::compression_xz_bzip2::codecStreamWriteCore(zEnc, bigZstdPlain.data(), bigZstdPlain.size(), &totalIn)
                == OFSN_OK,
            "B8 ZSTD 写入 96 KiB");
      while (true) {
        check(ofsl::compression_xz_bzip2::codecStreamReadCore(zEnc, sizeof(buf), buf, sizeof(buf), &got) == OFSN_OK,
              "B8 ZSTD 读编码块");
        if (got == 0ULL) break;
        zComp.insert(zComp.end(), buf, buf + got);
      }
      check(ofsl::compression_xz_bzip2::codecStreamFinishCore(zEnc, nullptr, 0, &finLen) == OFSN_OK,
            "B8 探测 ZSTD 编码尾块");
      std::vector<std::uint8_t> zTail(static_cast<std::size_t>(finLen));
      check(ofsl::compression_xz_bzip2::codecStreamFinishCore(zEnc, zTail.data(), zTail.size(), &finLen) == OFSN_OK,
            "B8 读取 ZSTD 编码尾块");
      zComp.insert(zComp.end(), zTail.begin(), zTail.end());
      check(ofsl::compression_xz_bzip2::codecStreamCloseCore(zEnc) == OFSN_OK, "B8 关闭 ZSTD 编码流");

      ofsn_codec_stream_t* zDec = nullptr;
      check(ofsl::compression_xz_bzip2::codecStreamOpenCore(
                OFSN_COMPRESSION_XZ_BZIP2_CODEC_STREAM_ALGORITHM_ZSTD,
                OFSN_COMPRESSION_XZ_BZIP2_CODEC_STREAM_MODE_DECOMPRESS, 0, 0, 0, nullptr, 0, &zDec) == OFSN_OK,
            "B8 打开 ZSTD 解码流");
      check(ofsl::compression_xz_bzip2::codecStreamWriteCore(zDec, zComp.data(), zComp.size(), &totalIn) == OFSN_OK,
            "B8 ZSTD 单次喂入解压流失败");
      std::vector<std::uint8_t> zOut;
      while (true) {
        check(ofsl::compression_xz_bzip2::codecStreamReadCore(zDec, sizeof(buf), buf, sizeof(buf), &got) == OFSN_OK,
              "B8 ZSTD 读解压块");
        if (got == 0ULL) break;
        zOut.insert(zOut.end(), buf, buf + got);
      }
      check(ofsl::compression_xz_bzip2::codecStreamFinishCore(zDec, nullptr, 0, &finLen) == OFSN_OK,
            "B8 ZSTD finish 探测失败（尾块截断）");
      zTail.resize(static_cast<std::size_t>(finLen));
      check(ofsl::compression_xz_bzip2::codecStreamFinishCore(zDec, zTail.data(), zTail.size(), &finLen) == OFSN_OK,
            "B8 ZSTD finish 读取失败");
      zOut.insert(zOut.end(), zTail.begin(), zTail.end());
      check(zOut == bigZstdPlain, "B8 96 KiB ZSTD 流式解压往返必须零截断且逐字节一致");
      check(ofsl::compression_xz_bzip2::codecStreamCloseCore(zDec) == OFSN_OK, "B8 关闭 ZSTD 解码流");
    }

    // 背压测试（ZSTD 队列满返 OFSN_ERR_BUSY）与 cancelId 取消
    std::uint64_t cid = 0ULL;
    check(ofsl::runtime::cancelIdCreate(&cid) == OFSN_OK, "创建 codec cancelId");
    std::string cidJson = "\"" + std::to_string(cid) + "\"";
    ofsn_codec_stream_t* bp = nullptr;
    check(ofsl::compression_xz_bzip2::codecStreamOpenCore(
              OFSN_COMPRESSION_XZ_BZIP2_CODEC_STREAM_ALGORITHM_ZSTD,
              OFSN_COMPRESSION_XZ_BZIP2_CODEC_STREAM_MODE_COMPRESS, 3, 16, 0,
              reinterpret_cast<const std::uint8_t*>(cidJson.data()), cidJson.size(), &bp) == OFSN_OK,
          "打开背压 ZSTD 流");
    std::uint64_t totalIn = 0ULL;
    check(ofsl::compression_xz_bzip2::codecStreamWriteCore(bp, plain.data(), 512, &totalIn) == OFSN_OK,
          "首块触发队列满");
    check(ofsl::compression_xz_bzip2::codecStreamWriteCore(bp, plain.data(), 64, &totalIn) == OFSN_ERR_BUSY,
          "ZSTD 队列满必须返回 OFSN_ERR_BUSY");
    std::int32_t trig = 0;
    check(ofsl::runtime::cancelIdTrigger(cid, &trig) == OFSN_OK && trig == 1, "触发 codec cancelId");
    check(ofsl::compression_xz_bzip2::codecStreamWriteCore(bp, plain.data(), 64, &totalIn) == OFSN_ERR_NOT_INITIALIZED,
          "取消后 ZSTD 写入必须中止");
    check(ofsl::compression_xz_bzip2::codecStreamOwnerCleanupCore() == OFSN_OK, "codec ownerCleanup 幂等");
    ofsl::runtime::cancelIdRelease(cid);
  }

  // 4. archive 流式 cancelId 绑定与显式取消
  {
    ofsn_archive_stream_t* as = nullptr;
    check(ofsl::archive::streamOpen(OFSN_ARCHIVE_ARCHIVE_FORMAT_TAR, 4096, nullptr, 0, &as) == OFSN_OK && as != nullptr,
          "打开 archive 流");
    std::uint64_t cid = 0ULL;
    check(ofsl::runtime::cancelIdCreate(&cid) == OFSN_OK, "创建 archive cancelId");
    check(ofsl::archive::archiveStreamBindCancel(as, cid) == OFSN_OK, "绑定 archive cancelId");
    std::int32_t trig = 0;
    check(ofsl::runtime::cancelIdTrigger(cid, &trig) == OFSN_OK && trig == 1, "触发 archive cancelId");
    std::uint64_t pushed = 0ULL;
    const std::uint8_t z[4]{};
    check(ofsl::archive::streamPush(as, z, 4, &pushed) == OFSN_ERR_NOT_INITIALIZED, "取消后 archive push 必须中止");
    check(ofsl::archive::archiveStreamCancel(as, nullptr, 0) == OFSN_OK, "显式 archiveStreamCancel 幂等");
    check(ofsl::archive::streamOwnerCleanup() == OFSN_OK, "archive ownerCleanup 幂等");
    ofsl::runtime::cancelIdRelease(cid);
  }

  // 5. text_codec TextDecoderStream(Bounded) 与 TextEncoderStream（含 B9、m9 与 M7 并发回归）
  {
    ofsn_memory_text_encoder_stream* enc = nullptr;
    check(ofsl::text_codec::encoderStreamCreate("utf-8", 5, 1, 8, nullptr, 0, &enc) == OFSN_OK && enc != nullptr,
          "创建 TextEncoderStream");
    const char c1[2] = {static_cast<char>(0xE4), static_cast<char>(0xBD)};
    const char c2[1] = {static_cast<char>(0xA0)};
    std::uint8_t out[16]{};
    std::uint64_t len = 0ULL;
    check(ofsl::text_codec::encoderStreamEncodeChunk(enc, c1, 2, out, sizeof(out), &len) == OFSN_OK && len == 0,
          "半个 UTF-8 码点应暂存");
    check(ofsl::text_codec::encoderStreamEncodeChunk(enc, c2, 1, out, sizeof(out), &len) == OFSN_OK && len == 3,
          "跨块补齐 UTF-8 码点失败");
    check(out[0] == 0xE4U && out[1] == 0xBDU && out[2] == 0xA0U, "跨块编码字节不符");
    const char big[17] = "0123456789abcdef";
    check(ofsl::text_codec::encoderStreamEncodeChunk(enc, big, 16, out, sizeof(out), &len) == OFSN_ERR_BUSY,
          "encoder 超水位必须返回 OFSN_ERR_BUSY");
    check(ofsl::text_codec::encoderStreamFlush(enc, out, sizeof(out), &len) == OFSN_OK && len == 0,
          "encoder flush 失败");
    check(ofsl::text_codec::encoderStreamDestroy(enc) == OFSN_OK, "销毁 encoder 失败");

    // m9 回归：fatal=false 跨块截断多字节 UTF-8 后紧跟合法 ASCII 或新汉字时，仅替换失效前缀为 U+FFFD，不得吞并后续字节。
    {
      ofsn_memory_text_encoder_stream* nfEnc = nullptr;
      check(ofsl::text_codec::encoderStreamCreate("utf-8", 5, 0, 64, nullptr, 0, &nfEnc) == OFSN_OK && nfEnc != nullptr,
            "m9 创建 non-fatal encoder");
      const char brokenLead[2] = {static_cast<char>(0xE4), static_cast<char>(0xBD)};
      const char asciiTail[2] = {'A', 'B'};
      check(ofsl::text_codec::encoderStreamEncodeChunk(nfEnc, brokenLead, 2, out, sizeof(out), &len) == OFSN_OK
                && len == 0,
            "m9 暂存跨块前缀");
      check(ofsl::text_codec::encoderStreamEncodeChunk(nfEnc, asciiTail, 2, out, sizeof(out), &len) == OFSN_OK
                && len == 5,
            "m9 跨块截断后合法 ASCII 不得被吞并");
      check(out[0] == 0xEFU && out[1] == 0xBFU && out[2] == 0xBDU && out[3] == 'A' && out[4] == 'B',
            "m9 输出应为 U+FFFD + AB");

      const char brokenLead2[2] = {static_cast<char>(0xE4), static_cast<char>(0xBD)};
      const char validHan[3] = {static_cast<char>(0xE4), static_cast<char>(0xBD), static_cast<char>(0xA0)};
      check(ofsl::text_codec::encoderStreamEncodeChunk(nfEnc, brokenLead2, 2, out, sizeof(out), &len) == OFSN_OK
                && len == 0,
            "m9 暂存第二段前缀");
      check(ofsl::text_codec::encoderStreamEncodeChunk(nfEnc, validHan, 3, out, sizeof(out), &len) == OFSN_OK
                && len == 6,
            "m9 跨块截断后合法多字节字符不得被吞并");
      check(out[0] == 0xEFU && out[1] == 0xBFU && out[2] == 0xBDU
                && out[3] == 0xE4U && out[4] == 0xBDU && out[5] == 0xA0U,
            "m9 输出应为 U+FFFD + 你");
      check(ofsl::text_codec::encoderStreamDestroy(nfEnc) == OFSN_OK, "m9 销毁 non-fatal encoder");
    }

    // B9 回归：text_codec::ownerCleanup() 必须同步回收全部活跃 TextEncoderStream 句柄使其失效。
    {
      ofsn_memory_text_encoder_stream* leakedEnc = nullptr;
      check(ofsl::text_codec::encoderStreamCreate("utf-8", 5, 1, 64, nullptr, 0, &leakedEnc) == OFSN_OK
                && leakedEnc != nullptr,
            "B9 创建待清理 encoder");
      check(ofsl::text_codec::encoderStreamEncodeChunk(leakedEnc, "ok", 2, out, sizeof(out), &len) == OFSN_OK
                && len == 2,
            "B9 清理前编码应成功");
      check(ofsl::text_codec::ownerCleanup() == OFSN_OK, "B9 调用 ownerCleanup 应成功");
      check(ofsl::text_codec::encoderStreamEncodeChunk(leakedEnc, "ok", 2, out, sizeof(out), &len)
                == OFSN_ERR_NOT_INITIALIZED,
            "B9 ownerCleanup 后旧 TextEncoderStream 句柄必须失效");
      check(ofsl::text_codec::encoderStreamFlush(leakedEnc, out, sizeof(out), &len) == OFSN_ERR_NOT_INITIALIZED,
            "B9 ownerCleanup 后 flush 旧句柄必须失效");
    }

    // M7 回归：多实例并发编解码在独立实例锁下无竞态、无阻塞失败。
    {
      std::vector<std::thread> workers;
      for (int t = 0; t < 4; ++t) {
        workers.emplace_back([t]() {
          ofsn_memory_text_encoder_stream* te = nullptr;
          check(ofsl::text_codec::encoderStreamCreate("utf-8", 5, 1, 1024, nullptr, 0, &te) == OFSN_OK
                    && te != nullptr,
                "M7 并发创建 encoder");
          std::uint8_t buf[32]{};
          std::uint64_t outN = 0ULL;
          for (int k = 0; k < 50; ++k) {
            const char msg[5] = {static_cast<char>('a' + t), '0', '1', '2', '3'};
            check(ofsl::text_codec::encoderStreamEncodeChunk(te, msg, 5, buf, sizeof(buf), &outN) == OFSN_OK
                      && outN == 5,
                  "M7 并发编码失败");
          }
          check(ofsl::text_codec::encoderStreamDestroy(te) == OFSN_OK, "M7 并发销毁 encoder");
        });
      }
      for (auto& w : workers) w.join();
    }

    std::uint64_t cid = 0ULL;
    check(ofsl::runtime::cancelIdCreate(&cid) == OFSN_OK, "创建 text_codec cancelId");
    std::string cidJson = "\"" + std::to_string(cid) + "\"";
    ofsn_memory_text_decoder_stream* dec = nullptr;
    check(ofsl::text_codec::decoderStreamCreateBounded(
              "utf-8", 5, 1, 0, 8, reinterpret_cast<const std::uint8_t*>(cidJson.data()), cidJson.size(), &dec)
              == OFSN_OK,
          "创建 bounded decoder");
    check(ofsl::text_codec::textDecoderDecodeChunk(
              dec, reinterpret_cast<const std::uint8_t*>(big), 16, out, sizeof(out), &len) == OFSN_ERR_BUSY,
          "decoder 超水位必须返回 OFSN_ERR_BUSY");
    std::int32_t trig = 0;
    check(ofsl::runtime::cancelIdTrigger(cid, &trig) == OFSN_OK && trig == 1, "触发 decoder cancelId");
    check(ofsl::text_codec::textDecoderDecodeChunk(
              dec, reinterpret_cast<const std::uint8_t*>("hi"), 2, out, sizeof(out), &len) == OFSN_ERR_NOT_INITIALIZED,
          "取消后 decoder 必须中止");
    ofsl::text_codec::textDecoderCleanupAll();
    ofsl::runtime::cancelIdRelease(cid);
  }
  std::puts("RFC0054_STREAM_ROLLOUT_OK");
  return 0;
}
