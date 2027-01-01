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

  auto parseOptionalBytes = [](const jl::JsonValue& v) -> openfsn::Optional<openfsn::Bytes> {
    if (v.kind == jl::JsonValue::Kind::null_value) return openfsn::nullopt;
    const auto& raw = jl::asBytes(v);
    return openfsn::Bytes::fromCopy(raw.data(), raw.size());
  };
  auto toStdVec = [](const openfsn::Bytes& b) -> std::vector<std::uint8_t> {
    return std::vector<std::uint8_t>(b.begin(), b.end());
  };

  if (request.method == "zlibEncode") {
    const auto& input = jl::asBytes(request.arg("input"));
    const auto level = jl::asI32(request.arg("level"));
    const auto dict = parseOptionalBytes(request.arg("dictionary"));
    const auto encoded = openfsn::compression::Zlib::encode(
        openfsn::ByteSpan(input.data(), input.size()), level, dict);
    if (!encoded.ok()) return jl::errorResponse(kModule, encoded.code());
    return jl::successBytes(toStdVec(encoded.value()));
  }
  if (request.method == "zlibDecode") {
    const auto& input = jl::asBytes(request.arg("input"));
    const auto maxOutputBytes = jl::asU64(request.arg("maxOutputBytes"));
    const auto dict = parseOptionalBytes(request.arg("dictionary"));
    const auto decoded = openfsn::compression::Zlib::decode(
        openfsn::ByteSpan(input.data(), input.size()), maxOutputBytes, dict);
    if (!decoded.ok()) return jl::errorResponse(kModule, decoded.code());
    return jl::successBytes(toStdVec(decoded.value()));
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

template <typename T>
T requireOk(openfsn::Result<T>&& res, const char* message) {
  if (!res.ok()) throw std::runtime_error(message);
  if constexpr (!std::is_void_v<T>) return std::move(res.value());
}

void requireOk(const openfsn::Status& status, const char* message) {
  if (!status.ok()) throw std::runtime_error(message);
}

int runNativeSmoke() {
  using openfsn::compression::Deflate;
  using openfsn::compression::Gzip;
  using openfsn::compression::ZlibMode;
  using openfsn::compression::ZlibStream;

  const openfsn::String text("Hello, OFSL compression smoke!");
  const openfsn::Bytes payload = openfsn::Bytes::fromSpan(openfsn::ByteSpan(text.view()));

  const auto gz = requireOk(Gzip::encode(payload, 6), "Gzip::encode 成功");
  const auto gzDecoded = requireOk(Gzip::decode(gz, 4096), "Gzip::decode 成功");
  check(gzDecoded == payload, "Gzip C++ SDK 往返一致");

  const auto raw = requireOk(Deflate::encode(payload, 6), "Deflate::encode 成功");
  const auto rawDecoded = requireOk(Deflate::decode(raw, 4096), "Deflate::decode 成功");
  check(rawDecoded == payload, "Deflate C++ SDK 往返一致");

  // 并发多流实例与 ownerCleanup 校验。
  std::vector<std::thread> workers;
  for (int i = 0; i < 4; ++i) {
    workers.emplace_back([&]() {
      auto enc = requireOk(ZlibStream::create(ZlibMode::GZIP_COMPRESS, 6, 4096),
          "并发 ZlibStream::create 成功");
      requireOk(enc.write(payload), "并发 ZlibStream::write 成功");
      requireOk(enc.complete(), "并发 ZlibStream::complete 成功");
      const auto compressed = requireOk(enc.read(4096), "并发 ZlibStream::read 成功");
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

  const auto badLevelRes = Gzip::encode(payload, 99);
  check(!badLevelRes.ok() && badLevelRes.code() == OFSN_ERR_INVALID_ARG,
      "非法 level 返回 OFSN_ERR_INVALID_ARG");

  // RFC 1950 zlib（无词典 + 预置词典 + ZlibStream ZLIB 模式 + 炸弹）往返与负例验收（bzip2/xz/brotli/zstd 已拆入 compression_xz_bzip2）。
  using openfsn::compression::Zlib;

  const openfsn::Bytes empty;
  openfsn::Bytes bombPlain;
  bombPlain.resize(65536U);
  for (std::size_t i = 0; i < bombPlain.size(); ++i) bombPlain[i] = static_cast<std::uint8_t>('A');
  const openfsn::String dictStr("Hello, OFSL compression dictionary prefix shared tokens!");
  const openfsn::Bytes dict = openfsn::Bytes::fromSpan(openfsn::ByteSpan(dictStr.view()));
  const openfsn::Bytes wrongDict{'x', 'y', 'z'};

  auto expectCode = [](auto&& fn, ofsn_status_t expected, const char* msg) {
    const auto res = fn();
    check(!res.ok() && res.code() == expected, msg);
  };

  const auto zl = requireOk(Zlib::encode(payload, 6, openfsn::nullopt), "Zlib 无词典编码");
  check(requireOk(Zlib::decode(zl, 4096, openfsn::nullopt), "Zlib 无词典解码") == payload,
      "Zlib 无词典往返一致");
  const auto zlEmpty = requireOk(Zlib::encode(empty, -1, openfsn::nullopt), "Zlib 空输入编码");
  check(requireOk(Zlib::decode(zlEmpty, 64, openfsn::nullopt), "Zlib 空输入解码").empty(),
      "Zlib 空输入往返一致");
  const auto zlDict = requireOk(Zlib::encode(payload, 6, openfsn::Optional<openfsn::Bytes>(dict)),
      "Zlib 预置词典编码");
  check(requireOk(Zlib::decode(zlDict, 4096, openfsn::Optional<openfsn::Bytes>(dict)),
      "Zlib 预置词典解码") == payload, "Zlib 预置词典往返一致");
  expectCode([&]() { return Zlib::decode(zlDict, 4096, openfsn::nullopt); },
      OFSN_COMPRESSION_ERR_INVALID_DATA, "Zlib 缺词典拒绝");
  expectCode([&]() { return Zlib::decode(zlDict, 4096, openfsn::Optional<openfsn::Bytes>(wrongDict)); },
      OFSN_COMPRESSION_ERR_INVALID_DATA, "Zlib 错词典拒绝");
  const auto zlBomb = requireOk(Zlib::encode(bombPlain, 6, openfsn::nullopt), "Zlib 炸弹编码");
  expectCode([&]() { return Zlib::decode(zlBomb, 1024, openfsn::nullopt); },
      OFSN_COMPRESSION_ERR_OUTPUT_LIMIT_EXCEEDED, "Zlib 膨胀炸弹拦截");
  {
    auto zsEnc = requireOk(ZlibStream::create(ZlibMode::ZLIB_COMPRESS, 6, 4096), "ZlibStream ZLIB 压缩创建");
    requireOk(zsEnc.write(payload), "ZlibStream ZLIB write");
    requireOk(zsEnc.complete(), "ZlibStream ZLIB complete");
    const auto zsOut = requireOk(zsEnc.read(4096), "ZlibStream ZLIB read");
    zsEnc.dispose();
    auto zsDec = requireOk(ZlibStream::create(ZlibMode::ZLIB_DECOMPRESS, -1, 4096), "ZlibStream ZLIB 解压创建");
    requireOk(zsDec.write(zsOut), "ZlibStream ZLIB 解压 write");
    requireOk(zsDec.complete(), "ZlibStream ZLIB 解压 complete");
    check(requireOk(zsDec.read(4096), "ZlibStream ZLIB 解压 read") == payload,
        "ZlibStream ZLIB 模式往返一致");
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
