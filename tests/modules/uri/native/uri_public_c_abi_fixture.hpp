// @aiep ofsl-uri-url-module-development-plan#feature/uri-core
#ifndef OPENFSN_OFSL_TESTS_MODULES_URI_NATIVE_URI_PUBLIC_C_ABI_FIXTURE_HPP_
#define OPENFSN_OFSL_TESTS_MODULES_URI_NATIVE_URI_PUBLIC_C_ABI_FIXTURE_HPP_

#include "ofsn_uri.h"

#include <cstddef>
#include <cstdint>
#include <stdexcept>
#include <string>
#include <string_view>
#include <vector>

namespace ofsl::uri::test {

inline constexpr std::size_t kFormQueryControlCount = 44000U;

inline void assertUriCAbi(bool condition, const std::string& message) {
  if (!condition) throw std::runtime_error(message);
}

inline void verifyUriPublicCAbi() {
  constexpr std::string_view relativeReference = "../g";
  std::uint64_t requiredLength = 0U;
  const ofsn_status_t probeStatus = ::ofsn_uri_parse(
      relativeReference.data(), static_cast<std::uint64_t>(relativeReference.size()),
      nullptr, 0U, &requiredLength);
  assertUriCAbi(probeStatus == OFSN_OK && requiredLength > 0U,
                  "URI parse 的 null/0 探针须返回成功和所需长度");

  std::vector<std::uint8_t> output(static_cast<std::size_t>(requiredLength), 0xA5U);
  std::uint64_t shortLength = 0U;
  const ofsn_status_t shortStatus = ::ofsn_uri_parse(
      relativeReference.data(), static_cast<std::uint64_t>(relativeReference.size()),
      output.data(), requiredLength - 1U, &shortLength);
  assertUriCAbi(shortStatus == OFSN_ERR_BUFFER_TOO_SMALL && shortLength == requiredLength,
                  "URI parse 短 buffer 须返回所需长度");
  for (const std::uint8_t byte : output) {
    assertUriCAbi(byte == 0xA5U, "URI parse 短 buffer 不得部分写入");
  }

  const ofsn_status_t writeStatus = ::ofsn_uri_parse(
      relativeReference.data(), static_cast<std::uint64_t>(relativeReference.size()),
      output.data(), requiredLength, &requiredLength);
  assertUriCAbi(writeStatus == OFSN_OK, "URI parse 完整 buffer 须成功");
  const std::string parsedJson(
      output.begin(), output.begin() + static_cast<std::ptrdiff_t>(requiredLength));
  assertUriCAbi(
      parsedJson == "{\"authority\":null,\"fragment\":null,\"path\":\"../g\",\"query\":null,\"scheme\":null}",
      "URI parse 必须保留相对路径分量");

  std::uint64_t emptyLength = 1U;
  const ofsn_status_t emptyProbe = ::ofsn_uri_normalize(nullptr, 0U, nullptr, 0U, &emptyLength);
  assertUriCAbi(emptyProbe == OFSN_OK && emptyLength == 0U,
                  "URI normalize 的空结果 null/0 探针须成功且长度为零");

  constexpr std::string_view encodedNul = "q=%00";
  std::uint64_t invalidLength = 0U;
  const ofsn_status_t nulStatus = ::ofsn_form_query_parse(
      encodedNul.data(), static_cast<std::uint64_t>(encodedNul.size()),
      nullptr, 0U, &invalidLength);
  assertUriCAbi(nulStatus == OFSN_ERR_INVALID_ARG,
                  "FormQuery 必须拒绝解码为 NUL 的值");

  // 与 core.json 的 form-query-preserves-large-control-value 向量构造相同输入。
  std::string expandedQuery = "q=";
  expandedQuery.append(kFormQueryControlCount, '\x01');
  std::uint64_t expandedLength = 0U;
  const ofsn_status_t expandedProbe = ::ofsn_form_query_parse(
      expandedQuery.data(), static_cast<std::uint64_t>(expandedQuery.size()),
      nullptr, 0U, &expandedLength);
  assertUriCAbi(
      expandedProbe == OFSN_OK && expandedLength > 256ULL * 1024ULL
          && expandedLength < 512ULL * 1024ULL,
      "FormQuery 的 44,000 个 U+0001 须产生 256 KiB 到 512 KiB 间的 JSON");

  std::vector<std::uint8_t> expandedOutput(static_cast<std::size_t>(expandedLength), 0xA5U);
  std::uint64_t expandedShortLength = 0U;
  const ofsn_status_t expandedShortStatus = ::ofsn_form_query_parse(
      expandedQuery.data(), static_cast<std::uint64_t>(expandedQuery.size()),
      expandedOutput.data(), expandedLength - 1U, &expandedShortLength);
  assertUriCAbi(
      expandedShortStatus == OFSN_ERR_BUFFER_TOO_SMALL && expandedShortLength == expandedLength,
      "FormQuery 大结果短 buffer 须返回所需长度");
  for (const std::uint8_t byte : expandedOutput) {
    assertUriCAbi(byte == 0xA5U, "FormQuery 短 buffer 不得部分写入");
  }

  const ofsn_status_t expandedWriteStatus = ::ofsn_form_query_parse(
      expandedQuery.data(), static_cast<std::uint64_t>(expandedQuery.size()),
      expandedOutput.data(), expandedLength, &expandedLength);
  assertUriCAbi(expandedWriteStatus == OFSN_OK,
                  "FormQuery 大于 256 KiB 的 JSON 结果须完整写入");
  const std::string expandedJson(
      expandedOutput.begin(), expandedOutput.begin() + static_cast<std::ptrdiff_t>(expandedLength));
  std::size_t escapedControls = 0U;
  for (std::size_t pos = 0U;
       (pos = expandedJson.find("\\u0001", pos)) != std::string::npos;
       pos += 6U) {
    ++escapedControls;
  }
  assertUriCAbi(escapedControls == kFormQueryControlCount,
                  "FormQuery JSON 结果须保留全部 44,000 个控制字符");

  constexpr std::uint64_t kStructuredInputByteLimit = 256ULL * 1024ULL;
  constexpr std::string_view validUriReferenceJson =
      R"({"authority":null,"fragment":null,"path":"p","query":null,"scheme":null})";
  const auto makePaddedUriReferenceJson = [validUriReferenceJson](std::size_t byteLength) {
    std::string input(validUriReferenceJson);
    assertUriCAbi(input.size() <= byteLength, "URI structured fixture 基础 JSON 超出目标长度");
    input.append(byteLength - input.size(), ' ');
    return input;
  };

  const std::string structuredAtLimit =
      makePaddedUriReferenceJson(static_cast<std::size_t>(kStructuredInputByteLimit));
  assertUriCAbi(structuredAtLimit.size() == kStructuredInputByteLimit,
                  "URI structured 正边界须恰为 256 KiB");
  std::vector<std::uint8_t> structuredOutput(4U, 0xA5U);
  std::uint64_t structuredLength = 0U;
  const ofsn_status_t structuredAtLimitStatus = ::ofsn_uri_format(
      reinterpret_cast<const std::uint8_t*>(structuredAtLimit.data()),
      static_cast<std::uint64_t>(structuredAtLimit.size()), structuredOutput.data(),
      static_cast<std::uint64_t>(structuredOutput.size()), &structuredLength);
  assertUriCAbi(structuredAtLimitStatus == OFSN_OK
                    || structuredAtLimitStatus == OFSN_ERR_INVALID_ARG,
                  "URI structured 256 KiB 输入须按 JSON codec 语义接受或拒绝");
  if (structuredAtLimitStatus == OFSN_OK) {
    assertUriCAbi(structuredLength == 1U && structuredOutput[0] == static_cast<std::uint8_t>('p'),
                    "URI structured 256 KiB 输入接受时须完整格式化固定 path");
  } else {
    for (const std::uint8_t byte : structuredOutput) {
      assertUriCAbi(byte == 0xA5U, "URI structured 正边界解码失败不得部分写入");
    }
  }

  const std::string structuredOverLimit = makePaddedUriReferenceJson(
      static_cast<std::size_t>(kStructuredInputByteLimit + 1U));
  assertUriCAbi(structuredOverLimit.size() == kStructuredInputByteLimit + 1U,
                  "URI structured 超限输入须恰为 256 KiB + 1 字节");
  for (std::uint8_t& byte : structuredOutput) byte = 0xA5U;
  std::uint64_t structuredOverLength = 0U;
  const ofsn_status_t structuredOverLimitStatus = ::ofsn_uri_format(
      reinterpret_cast<const std::uint8_t*>(structuredOverLimit.data()),
      static_cast<std::uint64_t>(structuredOverLimit.size()), structuredOutput.data(),
      static_cast<std::uint64_t>(structuredOutput.size()), &structuredOverLength);
  assertUriCAbi(structuredOverLimitStatus == OFSN_ERR_RESOURCE_EXHAUSTED,
                  "URI structured 256 KiB + 1 输入须在解码前 RESOURCE_EXHAUSTED");
  for (const std::uint8_t byte : structuredOutput) {
    assertUriCAbi(byte == 0xA5U, "URI structured 超限输入不得部分写入");
  }

  // 验证新增 PosixPath / Win32Path 与 RFC 8089 C ABI 两阶段探测与错误码合同。
  constexpr std::string_view posixSample = "/a/b/../c";
  std::uint64_t posixNormLen = 0U;
  assertUriCAbi(::ofsn_posix_path_normalize(
                    posixSample.data(), static_cast<std::uint64_t>(posixSample.size()),
                    nullptr, 0U, &posixNormLen) == OFSN_OK
                    && posixNormLen == 4U,
                "PosixPath normalize null/0 探针须返回长度 4");
  std::vector<std::uint8_t> posixNormBuf(4U, 0x5AU);
  assertUriCAbi(::ofsn_posix_path_normalize(
                    posixSample.data(), static_cast<std::uint64_t>(posixSample.size()),
                    posixNormBuf.data(), 3U, &posixNormLen) == OFSN_ERR_BUFFER_TOO_SMALL
                    && posixNormBuf[0] == 0x5AU,
                "PosixPath normalize 短缓冲不得部分写入");
  assertUriCAbi(::ofsn_posix_path_normalize(
                    posixSample.data(), static_cast<std::uint64_t>(posixSample.size()),
                    posixNormBuf.data(), 4U, &posixNormLen) == OFSN_OK
                    && std::string(posixNormBuf.begin(), posixNormBuf.end()) == "/a/c",
                "PosixPath normalize 写入结果错误");

  constexpr std::string_view win32DriveUri = "file:///C:/a%20b/c.txt";
  std::uint64_t win32PathLen = 0U;
  assertUriCAbi(::ofsn_win32_path_from_file_uri_convert(
                    win32DriveUri.data(), static_cast<std::uint64_t>(win32DriveUri.size()),
                    nullptr, 0U, &win32PathLen) == OFSN_OK
                    && win32PathLen == 12U,
                "Win32Path fromFileUri null/0 探针须成功");
  std::vector<std::uint8_t> win32PathBuf(static_cast<std::size_t>(win32PathLen), 0U);
  assertUriCAbi(::ofsn_win32_path_from_file_uri_convert(
                    win32DriveUri.data(), static_cast<std::uint64_t>(win32DriveUri.size()),
                    win32PathBuf.data(), win32PathLen, &win32PathLen) == OFSN_OK
                    && std::string(win32PathBuf.begin(), win32PathBuf.end()) == "C:\\a b\\c.txt",
                "Win32Path fromFileUri 结果错误");

  std::uint64_t errLen = 0U;
  constexpr std::string_view relPosix = "a/b";
  assertUriCAbi(::ofsn_posix_path_file_uri_convert(
                    relPosix.data(), static_cast<std::uint64_t>(relPosix.size()),
                    nullptr, 0U, &errLen) == OFSN_URI_ERR_RELATIVE_PATH_NOT_ALLOWED,
                "PosixPath toFileUri 须拒绝相对路径");
  constexpr std::string_view badDrive = "1:\\foo";
  assertUriCAbi(::ofsn_win32_path_file_uri_convert(
                    badDrive.data(), static_cast<std::uint64_t>(badDrive.size()),
                    nullptr, 0U, &errLen) == OFSN_URI_ERR_INVALID_PATH,
                "Win32Path toFileUri 须拒绝非法盘符");
  constexpr std::string_view badBackslashUri = "file:///C:/a%5Cb";
  assertUriCAbi(::ofsn_win32_path_from_file_uri_convert(
                    badBackslashUri.data(), static_cast<std::uint64_t>(badBackslashUri.size()),
                    nullptr, 0U, &errLen) == OFSN_URI_ERR_INVALID_FILE_URI,
                "Win32Path fromFileUri 须拒绝 %5C");
}

}  // namespace ofsl::uri::test

#endif
