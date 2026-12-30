// @aiep ofsl-compression-plan-0001-v2-12-zlib-module#feature/compression-core-and-vectors
// compression Native C ABI 与 C++ SDK 测试驱动（供 matrix runner --matrix 与独立 smoke 共用）。

#include "Compression.hpp"
#include "json_line_driver.h"
#include "ofsn_compression.h"

#include <cstdint>
#include <cstdio>
#include <exception>
#include <iostream>
#include <stdexcept>
#include <string>
#include <string_view>
#include <thread>
#include <vector>

namespace jl = ofsl::test::jsonline;

namespace {

constexpr std::string_view kModule = "compression";
constexpr std::string_view kStreamResource = "ZlibStream";

const std::uint8_t* dataOrNull(const std::vector<std::uint8_t>& value) noexcept {
  return value.empty() ? nullptr : value.data();
}

std::string dispatch(const jl::Request& request, jl::ResourceStore& resources) {
  auto context = jl::ContextHandle::fromRequest(request);
  if (context.status() != OFSN_OK) {
    return jl::errorResponse(kModule, context.status());
  }

  if (request.method == "zlibOwnerCleanup") {
    const auto status = ofsn_compression_owner_cleanup();
    if (status != OFSN_OK) return jl::errorResponse(kModule, status);
    return jl::successJson(jl::JsonValue::null());
  }

  if (request.method == "gzipEncode") {
    const auto& input = jl::asBytes(request.arg("input"));
    const auto level = jl::asI32(request.arg("level"));
    const auto result = jl::invokeTwoPhase([&](std::uint8_t* out, std::uint64_t cap, std::uint64_t* len) {
      return ofsn_compression_gzip_encode(dataOrNull(input), input.size(), level, out, cap, len);
    });
    if (result.status != OFSN_OK) {
      return jl::errorResponse(kModule, result.status,
          result.contractFailure ? "compression gzipEncode two-phase contract failure" : std::string_view{});
    }
    return jl::successBytes(result.bytes);
  }

  if (request.method == "gzipDecode") {
    const auto& input = jl::asBytes(request.arg("input"));
    const auto maxOutputBytes = jl::asU64(request.arg("maxOutputBytes"));
    const auto result = jl::invokeTwoPhase([&](std::uint8_t* out, std::uint64_t cap, std::uint64_t* len) {
      return ofsn_compression_gzip_decode(dataOrNull(input), input.size(), maxOutputBytes, out, cap, len);
    });
    if (result.status != OFSN_OK) {
      return jl::errorResponse(kModule, result.status,
          result.contractFailure ? "compression gzipDecode two-phase contract failure" : std::string_view{});
    }
    return jl::successBytes(result.bytes);
  }

  if (request.method == "deflateEncode") {
    const auto& input = jl::asBytes(request.arg("input"));
    const auto level = jl::asI32(request.arg("level"));
    const auto result = jl::invokeTwoPhase([&](std::uint8_t* out, std::uint64_t cap, std::uint64_t* len) {
      return ofsn_compression_deflate_encode(dataOrNull(input), input.size(), level, out, cap, len);
    });
    if (result.status != OFSN_OK) {
      return jl::errorResponse(kModule, result.status,
          result.contractFailure ? "compression deflateEncode two-phase contract failure" : std::string_view{});
    }
    return jl::successBytes(result.bytes);
  }

  if (request.method == "deflateDecode") {
    const auto& input = jl::asBytes(request.arg("input"));
    const auto maxOutputBytes = jl::asU64(request.arg("maxOutputBytes"));
    const auto result = jl::invokeTwoPhase([&](std::uint8_t* out, std::uint64_t cap, std::uint64_t* len) {
      return ofsn_compression_deflate_decode(dataOrNull(input), input.size(), maxOutputBytes, out, cap, len);
    });
    if (result.status != OFSN_OK) {
      return jl::errorResponse(kModule, result.status,
          result.contractFailure ? "compression deflateDecode two-phase contract failure" : std::string_view{});
    }
    return jl::successBytes(result.bytes);
  }

  if (request.method == "zlibStreamCreate") {
    const auto mode = static_cast<ofsn_compression_zlib_mode_t>(jl::asI32(request.arg("mode")));
    const auto level = jl::asI32(request.arg("level"));
    const auto maxOutputBytes = jl::asU64(request.arg("maxOutputBytes"));
    ofsn_zlib_stream_t* handle = nullptr;
    const auto status = ofsn_zlib_stream_create(mode, level, maxOutputBytes, &handle);
    if (status != OFSN_OK) {
      if (handle != nullptr) static_cast<void>(ofsn_zlib_stream_destroy(handle));
      return jl::errorResponse(kModule, status);
    }
    const auto token = resources.insert(handle, kStreamResource, [](ofsn_zlib_stream_t* raw) {
      return ofsn_zlib_stream_destroy(raw);
    });
    return jl::successJson(jl::resourceEnvelope(token));
  }

  if (request.method == "zlibStreamWrite") {
    auto* stream = resources.lookupOrNull<ofsn_zlib_stream_t>(request.arg("stream"), kStreamResource);
    const auto& chunk = jl::asBytes(request.arg("chunk"));
    const auto status = ofsn_zlib_stream_write(stream, dataOrNull(chunk), chunk.size());
    if (status != OFSN_OK) return jl::errorResponse(kModule, status);
    return jl::successJson(jl::JsonValue::null());
  }

  if (request.method == "zlibStreamFlush") {
    auto* stream = resources.lookupOrNull<ofsn_zlib_stream_t>(request.arg("stream"), kStreamResource);
    const auto status = ofsn_zlib_stream_flush(stream);
    if (status != OFSN_OK) return jl::errorResponse(kModule, status);
    return jl::successJson(jl::JsonValue::null());
  }

  if (request.method == "zlibStreamRead") {
    auto* stream = resources.lookupOrNull<ofsn_zlib_stream_t>(request.arg("stream"), kStreamResource);
    const auto maxOutputBytes = jl::asU64(request.arg("maxOutputBytes"));
    const auto result = jl::invokeTwoPhase([&](std::uint8_t* out, std::uint64_t cap, std::uint64_t* len) {
      return ofsn_zlib_stream_read(stream, maxOutputBytes, out, cap, len);
    });
    if (result.status != OFSN_OK) {
      return jl::errorResponse(kModule, result.status,
          result.contractFailure ? "compression zlibStreamRead two-phase contract failure" : std::string_view{});
    }
    return jl::successBytes(result.bytes);
  }

  if (request.method == "zlibStreamComplete") {
    auto* stream = resources.lookupOrNull<ofsn_zlib_stream_t>(request.arg("stream"), kStreamResource);
    const auto status = ofsn_zlib_stream_complete(stream);
    if (status != OFSN_OK) return jl::errorResponse(kModule, status);
    return jl::successJson(jl::JsonValue::null());
  }

  if (request.method == "zlibStreamReset") {
    auto* stream = resources.lookupOrNull<ofsn_zlib_stream_t>(request.arg("stream"), kStreamResource);
    const auto status = ofsn_zlib_stream_reset(stream);
    if (status != OFSN_OK) return jl::errorResponse(kModule, status);
    return jl::successJson(jl::JsonValue::null());
  }

  if (request.method == "zlibStreamDestroy") {
    auto* stream = resources.lookupOrNull<ofsn_zlib_stream_t>(request.arg("stream"), kStreamResource);
    const auto status = ofsn_zlib_stream_destroy(stream);
    if (status != OFSN_OK) return jl::errorResponse(kModule, status);
    resources.consume(request.arg("stream"), kStreamResource);
    return jl::successJson(jl::JsonValue::null());
  }

  auto parseOptionalBytes = [](const jl::JsonValue& v) -> std::optional<std::vector<std::uint8_t>> {
    if (v.kind == jl::JsonValue::Kind::null_value) return std::nullopt;
    return jl::asBytes(v);
  };

  try {
    if (request.method == "zlibEncode") {
      const auto& input = jl::asBytes(request.arg("input"));
      const auto level = jl::asI32(request.arg("level"));
      const auto dict = parseOptionalBytes(request.arg("dictionary"));
      return jl::successBytes(openfsn::compression::Zlib::encode(input, level, dict));
    }
    if (request.method == "zlibDecode") {
      const auto& input = jl::asBytes(request.arg("input"));
      const auto maxOutputBytes = jl::asU64(request.arg("maxOutputBytes"));
      const auto dict = parseOptionalBytes(request.arg("dictionary"));
      return jl::successBytes(openfsn::compression::Zlib::decode(input, maxOutputBytes, dict));
    }
  } catch (const openfsn::compression::OFSLError& err) {
    return jl::errorResponse(kModule, err.code);
  }

  return jl::errorResponse(kModule, OFSN_ERR_INVALID_ARG, "unknown method");
}

int runMatrix() {
  jl::ResourceStore resources;
  std::string line;
  while (std::getline(std::cin, line)) {
    if (line.empty()) continue;
    try {
      jl::emitLine(dispatch(jl::parseRequest(line), resources));
    } catch (...) {
      jl::emitLine(jl::errorFromCurrentException(kModule));
    }
  }
  return 0;
}

void check(bool condition, const char* message) {
  if (!condition) throw std::runtime_error(message);
}

int runNativeSmoke() {
  using openfsn::compression::Deflate;
  using openfsn::compression::Gzip;
  using openfsn::compression::OFSLError;
  using openfsn::compression::ZlibMode;
  using openfsn::compression::ZlibStream;

  const std::string text = "Hello, OFSL compression smoke!";
  const std::vector<std::uint8_t> payload(text.begin(), text.end());

  const auto gz = Gzip::encode(payload, 6);
  const auto gzDecoded = Gzip::decode(gz, 4096);
  check(gzDecoded == payload, "Gzip C++ SDK 往返一致");

  const auto raw = Deflate::encode(payload, 6);
  const auto rawDecoded = Deflate::decode(raw, 4096);
  check(rawDecoded == payload, "Deflate C++ SDK 往返一致");

  // 并发多流实例与 ownerCleanup 校验。
  std::vector<std::thread> workers;
  for (int i = 0; i < 4; ++i) {
    workers.emplace_back([&]() {
      auto enc = ZlibStream::create(ZlibMode::GZIP_COMPRESS, 6, 4096);
      enc.write(payload);
      enc.complete();
      const auto compressed = enc.read(4096);
      check(compressed == gz, "并发 ZlibStream 压缩产出一致");
      enc.dispose();
    });
  }
  for (auto& worker : workers) worker.join();

  // 验证 ownerCleanup 可清理悬空 C 句柄且二次访问安全返回 NOT_INITIALIZED。
  ofsn_zlib_stream_t* rawHandle = nullptr;
  check(ofsn_zlib_stream_create(OFSN_COMPRESSION_ZLIB_MODE_DEFLATE_COMPRESS, -1, 4096, &rawHandle) == OFSN_OK,
      "C ABI 创建 ZlibStream 成功");
  check(ofsn_compression_owner_cleanup() == OFSN_OK, "ownerCleanup 成功");
  check(ofsn_zlib_stream_flush(rawHandle) == OFSN_ERR_NOT_INITIALIZED, "cleanup 后句柄安全失效");

  bool threwInvalidArg = false;
  try {
    static_cast<void>(Gzip::encode(payload, 99));
  } catch (const OFSLError& err) {
    threwInvalidArg = err.code == OFSN_ERR_INVALID_ARG;
  }
  check(threwInvalidArg, "非法 level 抛出 OFSLError(OFSN_ERR_INVALID_ARG)");

  // RFC 1950 zlib（无词典 + 预置词典 + ZlibStream ZLIB 模式 + 炸弹）往返与负例验收（bzip2/xz/brotli/zstd 已拆入 compression_xz_bzip2）。
  using openfsn::compression::Zlib;

  const std::vector<std::uint8_t> empty;
  const std::vector<std::uint8_t> bombPlain(65536, static_cast<std::uint8_t>('A'));
  const std::string dictStr = "Hello, OFSL compression dictionary prefix shared tokens!";
  const std::vector<std::uint8_t> dict(dictStr.begin(), dictStr.end());
  const std::vector<std::uint8_t> wrongDict{'x', 'y', 'z'};

  auto expectCode = [](auto&& fn, ofsn_status_t expected, const char* msg) {
    bool matched = false;
    try {
      static_cast<void>(fn());
    } catch (const OFSLError& err) {
      matched = (err.code == expected);
    }
    check(matched, msg);
  };

  const auto zl = Zlib::encode(payload, 6, std::nullopt);
  check(Zlib::decode(zl, 4096, std::nullopt) == payload, "Zlib 无词典往返一致");
  check(Zlib::decode(Zlib::encode(empty, -1, std::nullopt), 64, std::nullopt).empty(), "Zlib 空输入往返一致");
  const auto zlDict = Zlib::encode(payload, 6, dict);
  check(Zlib::decode(zlDict, 4096, dict) == payload, "Zlib 预置词典往返一致");
  expectCode([&]() { return Zlib::decode(zlDict, 4096, std::nullopt); }, OFSN_COMPRESSION_ERR_INVALID_DATA, "Zlib 缺词典拒绝");
  expectCode([&]() { return Zlib::decode(zlDict, 4096, wrongDict); }, OFSN_COMPRESSION_ERR_INVALID_DATA, "Zlib 错词典拒绝");
  const auto zlBomb = Zlib::encode(bombPlain, 6, std::nullopt);
  expectCode([&]() { return Zlib::decode(zlBomb, 1024, std::nullopt); }, OFSN_COMPRESSION_ERR_OUTPUT_LIMIT_EXCEEDED, "Zlib 膨胀炸弹拦截");
  {
    auto zsEnc = ZlibStream::create(ZlibMode::ZLIB_COMPRESS, 6, 4096);
    zsEnc.write(payload);
    zsEnc.complete();
    const auto zsOut = zsEnc.read(4096);
    zsEnc.dispose();
    auto zsDec = ZlibStream::create(ZlibMode::ZLIB_DECOMPRESS, -1, 4096);
    zsDec.write(zsOut);
    zsDec.complete();
    check(zsDec.read(4096) == payload, "ZlibStream ZLIB 模式往返一致");
    zsDec.dispose();
  }

  std::puts("COMPRESSION_NATIVE_SMOKE checks=passed failures=0");
  return 0;
}

}  // namespace

int main(int argc, char** argv) {
  try {
    if (argc == 2 && std::string_view(argv[1]) == "--matrix") return runMatrix();
    if (argc == 1) return runNativeSmoke();
    return 2;
  } catch (const std::exception& error) {
    std::fprintf(stderr, "COMPRESSION NATIVE ERROR: %s\n", error.what());
    return 1;
  } catch (...) {
    std::fputs("COMPRESSION NATIVE UNKNOWN ERROR\n", stderr);
    return 1;
  }
}
