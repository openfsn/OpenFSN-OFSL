// @aiep ofsl-uri-url-module-development-plan#feature/uri-core
// 声明 URI、HTTP URL 与表单查询的缓冲区适配入口；结构化参数和结果使用 canonical JSON。
#ifndef OPENFSN_OFSL_CPP_CORE_URI_URI_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_URI_URI_CORE_H_

#include "../../runtime/ofsn_status.h"
#include "../ofstd/ofstd_storage.h"
#include "uri_core.hpp"

#include <cstdint>

namespace ofsl::uri {

// 供 Generator Canonical JSON 适配使用的路径解析结果五段值结构体。
struct ParsedPath final {
  ofsl::ofstd::TextStorage root;
  ofsl::ofstd::TextStorage dir;
  ofsl::ofstd::TextStorage base;
  ofsl::ofstd::TextStorage ext;
  ofsl::ofstd::TextStorage name;
};

// 解析 URI 引用文本，并将字段的 canonical JSON 写入输出缓冲区。
ofsn_status_t uriParse(
    const char* input, std::uint64_t inputLength,
    std::uint8_t* outBuffer, std::uint64_t outCapacity, std::uint64_t* outLength) noexcept;
// 将 URIReference 的 canonical JSON 格式化为 URI 文本并写入输出缓冲区。
ofsn_status_t uriFormat(
    const std::uint8_t* reference, std::uint64_t referenceLength,
    std::uint8_t* outBuffer, std::uint64_t outCapacity, std::uint64_t* outLength) noexcept;
// 将 reference 按 base 解析，并输出解析后的 URI 文本。
ofsn_status_t uriResolve(
    const char* base, std::uint64_t baseLength,
    const char* reference, std::uint64_t referenceLength,
    std::uint8_t* outBuffer, std::uint64_t outCapacity, std::uint64_t* outLength) noexcept;
// 规范化 URI 文本并将结果写入输出缓冲区。
ofsn_status_t uriNormalize(
    const char* input, std::uint64_t inputLength,
    std::uint8_t* outBuffer, std::uint64_t outCapacity, std::uint64_t* outLength) noexcept;
// 解析 HTTP URL 文本，并将各字段的 canonical JSON 写入输出缓冲区。
ofsn_status_t urlParse(
    const char* input, std::uint64_t inputLength,
    std::uint8_t* outBuffer, std::uint64_t outCapacity, std::uint64_t* outLength) noexcept;
// 将 URLParts 的 canonical JSON 格式化为 HTTP URL 文本。
ofsn_status_t urlFormat(
    const std::uint8_t* parts, std::uint64_t partsLength,
    std::uint8_t* outBuffer, std::uint64_t outCapacity, std::uint64_t* outLength) noexcept;
// 解析表单查询串，并将键值项的 canonical JSON 写入输出缓冲区。
ofsn_status_t formQueryParse(
    const char* query, std::uint64_t queryLength,
    std::uint8_t* outBuffer, std::uint64_t outCapacity, std::uint64_t* outLength) noexcept;
// 将表单查询键值项的 canonical JSON 格式化为查询串。
ofsn_status_t formQueryFormat(
    const std::uint8_t* entries, std::uint64_t entriesLength,
    std::uint8_t* outBuffer, std::uint64_t outCapacity, std::uint64_t* outLength) noexcept;

// 规范化 POSIX 路径并写入输出缓冲区。
ofsn_status_t posixPathNormalize(
    const char* path, std::uint64_t pathLength,
    std::uint8_t* outBuffer, std::uint64_t outCapacity, std::uint64_t* outLength) noexcept;
// 按 POSIX 规则拼接 paths canonical JSON 数组并规范化结果。
ofsn_status_t posixPathJoin(
    const std::uint8_t* paths, std::uint64_t pathsLength,
    std::uint8_t* outBuffer, std::uint64_t outCapacity, std::uint64_t* outLength) noexcept;
// 返回 POSIX 路径的父目录部分。
ofsn_status_t posixPathDirname(
    const char* path, std::uint64_t pathLength,
    std::uint8_t* outBuffer, std::uint64_t outCapacity, std::uint64_t* outLength) noexcept;
// 返回 POSIX 路径的末级文件名，可选剥离 canonical JSON suffix。
ofsn_status_t posixPathBasename(
    const char* path, std::uint64_t pathLength,
    const std::uint8_t* suffix, std::uint64_t suffixLength,
    std::uint8_t* outBuffer, std::uint64_t outCapacity, std::uint64_t* outLength) noexcept;
// 返回 POSIX 路径的扩展名。
ofsn_status_t posixPathExtname(
    const char* path, std::uint64_t pathLength,
    std::uint8_t* outBuffer, std::uint64_t outCapacity, std::uint64_t* outLength) noexcept;
// 判断 POSIX 路径是否为绝对路径。
ofsn_status_t posixPathIsAbsolute(
    const char* path, std::uint64_t pathLength,
    std::int32_t* outValue) noexcept;
// 计算 POSIX 绝对路径 from 到 to 的相对路径。
ofsn_status_t posixPathRelative(
    const char* from, std::uint64_t fromLength,
    const char* to, std::uint64_t toLength,
    std::uint8_t* outBuffer, std::uint64_t outCapacity, std::uint64_t* outLength) noexcept;
// 将 POSIX 路径解析为 ParsedPath 的 canonical JSON。
ofsn_status_t posixPathParse(
    const char* path, std::uint64_t pathLength,
    std::uint8_t* outBuffer, std::uint64_t outCapacity, std::uint64_t* outLength) noexcept;
// 将 ParsedPath canonical JSON 格式化为 POSIX 路径字符串。
ofsn_status_t posixPathFormat(
    const std::uint8_t* parsed, std::uint64_t parsedLength,
    std::uint8_t* outBuffer, std::uint64_t outCapacity, std::uint64_t* outLength) noexcept;
// 按 RFC 8089 将 POSIX 绝对路径转换为 file:// URI。
ofsn_status_t posixPathToFileUri(
    const char* path, std::uint64_t pathLength,
    std::uint8_t* outBuffer, std::uint64_t outCapacity, std::uint64_t* outLength) noexcept;
// 按 RFC 8089 将 file:// URI 转换为 POSIX 绝对路径。
ofsn_status_t posixPathFromFileUri(
    const char* uri, std::uint64_t uriLength,
    std::uint8_t* outBuffer, std::uint64_t outCapacity, std::uint64_t* outLength) noexcept;

// 规范化 Win32 路径并写入输出缓冲区。
ofsn_status_t win32PathNormalize(
    const char* path, std::uint64_t pathLength,
    std::uint8_t* outBuffer, std::uint64_t outCapacity, std::uint64_t* outLength) noexcept;
// 按 Win32 规则拼接 paths canonical JSON 数组并规范化结果。
ofsn_status_t win32PathJoin(
    const std::uint8_t* paths, std::uint64_t pathsLength,
    std::uint8_t* outBuffer, std::uint64_t outCapacity, std::uint64_t* outLength) noexcept;
// 返回 Win32 路径的父目录部分。
ofsn_status_t win32PathDirname(
    const char* path, std::uint64_t pathLength,
    std::uint8_t* outBuffer, std::uint64_t outCapacity, std::uint64_t* outLength) noexcept;
// 返回 Win32 路径的末级文件名，可选剥离 canonical JSON suffix。
ofsn_status_t win32PathBasename(
    const char* path, std::uint64_t pathLength,
    const std::uint8_t* suffix, std::uint64_t suffixLength,
    std::uint8_t* outBuffer, std::uint64_t outCapacity, std::uint64_t* outLength) noexcept;
// 返回 Win32 路径的扩展名。
ofsn_status_t win32PathExtname(
    const char* path, std::uint64_t pathLength,
    std::uint8_t* outBuffer, std::uint64_t outCapacity, std::uint64_t* outLength) noexcept;
// 判断 Win32 路径是否为绝对路径。
ofsn_status_t win32PathIsAbsolute(
    const char* path, std::uint64_t pathLength,
    std::int32_t* outValue) noexcept;
// 计算 Win32 绝对路径 from 到 to 的相对路径。
ofsn_status_t win32PathRelative(
    const char* from, std::uint64_t fromLength,
    const char* to, std::uint64_t toLength,
    std::uint8_t* outBuffer, std::uint64_t outCapacity, std::uint64_t* outLength) noexcept;
// 将 Win32 路径解析为 ParsedPath 的 canonical JSON。
ofsn_status_t win32PathParse(
    const char* path, std::uint64_t pathLength,
    std::uint8_t* outBuffer, std::uint64_t outCapacity, std::uint64_t* outLength) noexcept;
// 将 ParsedPath canonical JSON 格式化为 Win32 路径字符串。
ofsn_status_t win32PathFormat(
    const std::uint8_t* parsed, std::uint64_t parsedLength,
    std::uint8_t* outBuffer, std::uint64_t outCapacity, std::uint64_t* outLength) noexcept;
// 按 RFC 8089 将 Win32 盘符/UNC 路径转换为 file:// URI。
ofsn_status_t win32PathToFileUri(
    const char* path, std::uint64_t pathLength,
    std::uint8_t* outBuffer, std::uint64_t outCapacity, std::uint64_t* outLength) noexcept;
// 按 RFC 8089 将 file:// URI 转换为 Win32 盘符或 UNC 路径。
ofsn_status_t win32PathFromFileUri(
    const char* uri, std::uint64_t uriLength,
    std::uint8_t* outBuffer, std::uint64_t outCapacity, std::uint64_t* outLength) noexcept;

}  // namespace ofsl::uri

#endif
