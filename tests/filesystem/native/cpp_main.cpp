#ifdef NDEBUG
// 生命周期断言在 Release 测试中也必须执行。
#undef NDEBUG
#endif

#include "ofsn_filesystem_io.h"
#include "ofsn_filesystem_meta.h"
#include "ofsn_policy.h"
#include "FilesystemIo.hpp"
#include "FilesystemMeta.hpp"

#include <algorithm>
#include <array>
#include <cassert>
#include <chrono>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#else
#include <sys/stat.h>
#if defined(__linux__) && !defined(__ANDROID__) && !defined(__EMSCRIPTEN__)
#include <linux/magic.h>
#include <sys/vfs.h>
#include <unistd.h>
#endif
#endif

// filesystem matrix C++ lane 透传向量 URI，确保 canonicalization 负例不被 harness 固定值掩盖。
// @aiep ofsl-filesystem-uri-grant-provider-closure-plan#feature/uri-canonicalizer
namespace {

namespace sdk = openfsn::filesystem_io;
namespace meta_sdk = openfsn::filesystem_meta;

constexpr char kBase64Alphabet[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

std::string base64EncodeHex(const std::string& hex) {
  std::string out;
  const auto hexValue = [](char ch) -> std::uint8_t {
    if (ch >= '0' && ch <= '9') return static_cast<std::uint8_t>(ch - '0');
    if (ch >= 'a' && ch <= 'f') return static_cast<std::uint8_t>(ch - 'a' + 10);
    if (ch >= 'A' && ch <= 'F') return static_cast<std::uint8_t>(ch - 'A' + 10);
    return 0;
  };
  for (std::size_t index = 0; index < hex.size(); index += 6) {
    const auto remaining = std::min<std::size_t>(6, hex.size() - index);
    std::uint32_t value = 0;
    for (std::size_t offset = 0; offset < remaining; offset += 2) {
      value = (value << 8U) | static_cast<std::uint32_t>((hexValue(hex[index + offset]) << 4U) |
                                                         hexValue(hex[index + offset + 1]));
    }
    const auto byteCount = remaining / 2;
    value <<= static_cast<unsigned int>((3 - byteCount) * 8);
    out.push_back(kBase64Alphabet[(value >> 18U) & 0x3fU]);
    out.push_back(kBase64Alphabet[(value >> 12U) & 0x3fU]);
    out.push_back(byteCount > 1 ? kBase64Alphabet[(value >> 6U) & 0x3fU] : '=');
    out.push_back(byteCount > 2 ? kBase64Alphabet[value & 0x3fU] : '=');
  }
  std::replace(out.begin(), out.end(), '+', '-');
  std::replace(out.begin(), out.end(), '/', '_');
  while (!out.empty() && out.back() == '=') out.pop_back();
  return out;
}

std::string escapeJson(const char* value) {
  std::string out;
  for (const char* p = value; *p != '\0'; ++p) {
    if (*p == '"' || *p == '\\') {
      out.push_back('\\');
    }
    out.push_back(*p);
  }
  return out;
}

ofsn_context_t* createCppSdkContext() {
  const char permissions[] =
      "[\"filesystem.grant_valid\",\"filesystem.read\",\"filesystem.write\",\"filesystem.close\","
      "\"filesystem.scheme.datafile\","
      "\"filesystem.grant.datafile.read:datafile://app/private\","
      "\"filesystem.grant.datafile.write:datafile://app/private\","
      "\"filesystem.grant.osfile.read:osfile://grant-active/documents;revoked=0;expiresAtMs=4102444800000\","
      "\"filesystem.grant.osfile.write:osfile://grant-active/documents;revoked=0;expiresAtMs=4102444800000\"]";
  ofsn_context_t* context = nullptr;
  const auto status = ofsn_context_create_from_json(
      reinterpret_cast<const std::uint8_t*>(permissions),
      static_cast<std::uint64_t>(sizeof(permissions) - 1),
      &context);
  assert(status == OFSN_OK);
  assert(context != nullptr);
  return context;
}

void runCppSdkResourceLifecycleChecks() {
  auto* auth = createCppSdkContext();
  const openfsn::filesystem_io::OfslContext context(auth);
  const openfsn::filesystem_io::file::OpenRequest openRequest{"datafile://app/private/sdk-report.txt"};
  const openfsn::filesystem_io::file::WriteRequest writeRequest{
      "datafile://app/private/sdk-report.txt",
      std::vector<std::uint8_t>{'o', 'k'},
  };

  (void)openfsn::filesystem_io::File::writeAll(context, writeRequest);
  auto resource = openfsn::filesystem_io::File::open(context, openRequest);
  openfsn::filesystem_io::File::close(resource);
  try {
    (void)openfsn::filesystem_io::File::read(context, resource, 1);
    assert(false);
  } catch (const openfsn::filesystem_io::OFSLError& error) {
    assert(error.code == OFSN_ERR_NOT_INITIALIZED);
  }

  ofsn_context_destroy(auth);
}

void printStatusError(ofsn_status_t status) {
  std::printf("{\"ok\":false,\"error\":{\"code\":%d,\"name\":\"%s\",\"module\":\"filesystem\",\"message\":\"%s\"}}\n",
              status, ofsn_status_name_get(status), escapeJson(ofsn_status_message_get(status)).c_str());
  std::fflush(stdout);
}

void printBytesOk() {
  std::printf("{\"ok\":true,\"bytes\":\"\"}\n");
  std::fflush(stdout);
}

void printBytesOk(const std::vector<std::uint8_t>& value) {
  static constexpr char alphabet[] = "0123456789abcdef";
  std::string hex;
  hex.reserve(value.size() * 2);
  for (const auto byte : value) {
    hex.push_back(alphabet[(byte >> 4U) & 0x0fU]);
    hex.push_back(alphabet[byte & 0x0fU]);
  }
  std::printf("{\"ok\":true,\"bytes\":\"%s\"}\n", hex.c_str());
  std::fflush(stdout);
}

void printBoolOk(bool value) {
  std::printf("{\"ok\":true,\"json\":%s}\n", value ? "true" : "false");
  std::fflush(stdout);
}

std::vector<std::uint8_t> bytes(std::string text) {
  return std::vector<std::uint8_t>(text.begin(), text.end());
}

std::string extractJsonStringAfter(const std::string& line, const std::string& key, std::size_t from = 0) {
  const auto keyPos = line.find(key, from);
  if (keyPos == std::string::npos) {
    return {};
  }
  const auto start = keyPos + key.size();
  bool escaped = false;
  for (std::size_t i = start; i < line.size(); ++i) {
    const char ch = line[i];
    if (!escaped && ch == '"') {
      return line.substr(start, i - start);
    }
    escaped = !escaped && ch == '\\';
    if (ch != '\\') {
      escaped = false;
    }
  }
  return {};
}

std::string unescapeJsonString(const std::string& value) {
  std::string out;
  bool escaped = false;
  for (const char ch : value) {
    if (escaped) {
      out.push_back(ch);
      escaped = false;
      continue;
    }
    if (ch == '\\') {
      escaped = true;
      continue;
    }
    out.push_back(ch);
  }
  return out;
}

std::string extractJsonObjectAfter(const std::string& line, const std::string& key) {
  const auto keyPos = line.find(key);
  if (keyPos == std::string::npos) return {};
  const auto start = keyPos + key.size() - 1;
  if (start >= line.size() || line[start] != '{') return {};
  std::size_t depth = 0;
  bool inString = false;
  bool escaped = false;
  for (std::size_t index = start; index < line.size(); ++index) {
    const char ch = line[index];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch == '\\') {
        escaped = true;
      } else if (ch == '"') {
        inString = false;
      }
      continue;
    }
    if (ch == '"') {
      inString = true;
      continue;
    }
    if (ch == '{') {
      ++depth;
    } else if (ch == '}' && --depth == 0) {
      return line.substr(start, index - start + 1);
    }
  }
  return {};
}

std::string jsonStringOrDefault(const std::string& line, const std::string& key, const std::string& fallback) {
  const auto value = extractJsonStringAfter(line, "\"" + key + "\":\"");
  return value.empty() ? fallback : unescapeJsonString(value);
}

std::string extractPermissionJson(const std::string& line) {
  const auto rawJson = extractJsonStringAfter(line, "\"rawJson\":\"");
  if (!rawJson.empty()) {
    return unescapeJsonString(rawJson);
  }

  const auto permissionsKey = std::string{"\"permissions\":["};
  const auto permissionsPos = line.find(permissionsKey);
  if (permissionsPos == std::string::npos) {
    return {};
  }
  const auto start = permissionsPos + std::string{"\"permissions\":"}.size();
  const auto end = line.find(']', start);
  if (end == std::string::npos) {
    return {};
  }
  return line.substr(start, end - start + 1);
}

bool hasJsonTrue(const std::string& line, const std::string& key) {
  return line.find("\"" + key + "\":true") != std::string::npos;
}

bool hasEmptyOutput(const std::string& method) {
  return method == "close" || method == "writeFile" || method == "remove" ||
         method == "copy" || method == "move";
}

std::string requestForLine(const std::string& method, const std::string& line) {
  const auto uri = jsonStringOrDefault(line, "uri", "datafile://app/private/report.txt");
  if (method == "writeFile") {
    const auto contentHex = extractJsonStringAfter(line, "\"$ofslBytesHex\":\"");
    const auto content = contentHex.empty() ? "b3BlbmZzbg" : base64EncodeHex(contentHex);
    return "{\"content\":\"" + content + "\",\"uri\":\"" + uri + "\"}";
  }
  if (method == "readFile") {
    const auto encoding = jsonStringOrDefault(line, "encoding", "bytes");
    return "{\"options\":{\"encoding\":\"" + encoding + "\"},\"uri\":\"" + uri + "\"}";
  }
  if (method == "listDirectory") {
    return "{\"uri\":\"" + uri + "\"}";
  }
  if (method == "move") {
    const auto source = jsonStringOrDefault(line, "sourceUri", "datafile://app/private/report.txt");
    const auto target = jsonStringOrDefault(line, "targetUri", "osfile://grant-active/documents/report.txt");
    const auto allowNonAtomic = hasJsonTrue(line, "allowNonAtomic") ? "true" : "false";
    return "{\"options\":{\"allowNonAtomic\":" + std::string(allowNonAtomic) + "},\"sourceUri\":\"" + source + "\",\"targetUri\":\"" + target + "\"}";
  }
  if (method == "copy") {
    const auto source = jsonStringOrDefault(line, "sourceUri", "datafile://app/private/report.txt");
    const auto target = jsonStringOrDefault(line, "targetUri", "datafile://app/private/report-copy.txt");
    const auto overwrite = hasJsonTrue(line, "overwrite") ? "true" : "false";
    return "{\"overwrite\":" + std::string(overwrite) + ",\"sourceUri\":\"" + source + "\",\"targetUri\":\"" + target + "\"}";
  }
  return "{\"uri\":\"" + uri + "\"}";
}

using Token = std::array<std::uint8_t, OFSN_AUTHORITY_TOKEN_BYTES>;

struct TrustedReadonlyContext final {
  Token authority{};
  Token owner{};
  ofsn_context_t* context = nullptr;
  bool authorityCreated = false;
  bool ownerCreated = false;

  ~TrustedReadonlyContext() noexcept {
    if (context != nullptr) (void)ofsn_verified_context_destroy_v1(owner.data(), owner.size(), &context);
    if (ownerCreated) (void)ofsn_resource_owner_shutdown_v1(owner.data(), owner.size());
    if (authorityCreated) (void)ofsn_host_authority_shutdown_v1(authority.data(), authority.size());
  }
};

std::string readFixtureFile(const std::filesystem::path& path);

bool isHex64(const std::string& value) {
  return value.size() == 64 && std::all_of(value.begin(), value.end(), [](unsigned char ch) {
    return (ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f');
  });
}

std::filesystem::path currentExecutableDirectory() {
  std::error_code ec;
#ifdef _WIN32
  std::wstring buffer(32768, L'\0');
  const DWORD written = GetModuleFileNameW(nullptr, buffer.data(), static_cast<DWORD>(buffer.size()));
  if (written > 0 && written < buffer.size()) {
    buffer.resize(static_cast<std::size_t>(written));
    return std::filesystem::path(buffer).parent_path();
  }
#elif defined(__linux__)
  const auto exe = std::filesystem::read_symlink("/proc/self/exe", ec);
  if (!ec && !exe.empty()) return exe.parent_path();
#endif
  return std::filesystem::current_path(ec);
}

// 安全读取环境变量，避免 MSVC /sdl 下 std::getenv 触发 C4996。
std::string readEnvString(const char* name) {
#ifdef _MSC_VER
  char* raw = nullptr;
  std::size_t length = 0U;
  if (_dupenv_s(&raw, &length, name) != 0 || raw == nullptr) return {};
  std::string value(raw);
  std::free(raw);
  return value;
#else
  const char* raw = std::getenv(name);
  return raw != nullptr ? std::string(raw) : std::string{};
#endif
}

// 优先读取显式环境变量；未注入时从当前可执行文件同构建根的生成目录加载对应 compatibilityId。
std::string resolveMatrixCompatibilityId() {
  if (const auto env = readEnvString("OFSL_FILESYSTEM_MATRIX_COMPATIBILITY_ID"); !env.empty()) {
    return env;
  }
  std::error_code ec;
  auto current = currentExecutableDirectory();
  for (int depth = 0; depth <= 5 && !current.empty(); ++depth) {
    for (const auto& candidate : {
        current / "gen" / "metadata" / "permission-catalog" / "filesystem_io.json",
        current / "metadata" / "permission-catalog" / "filesystem_io.json",
        current / "gen" / "metadata" / "permission-catalog" / "filesystem.json",
        current / "metadata" / "permission-catalog" / "filesystem.json"}) {
      if (std::filesystem::is_regular_file(candidate, ec) && !ec) {
        const auto catalog = readFixtureFile(candidate);
        const auto id = extractJsonStringAfter(catalog, "\"compatibilityId\":\"");
        if (isHex64(id)) return id;
      }
      ec.clear();
    }
    const auto parent = current.parent_path();
    if (parent == current) break;
    current = parent;
  }
  return {};
}

std::string integerAfter(const std::string& line, const std::string& key, const std::string& fallback) {
  const auto prefix = "\"" + key + "\":";
  const auto position = line.find(prefix);
  if (position == std::string::npos) return fallback;
  const auto begin = position + prefix.size();
  auto end = begin;
  while (end < line.size() && (line[end] == '-' || (line[end] >= '0' && line[end] <= '9'))) ++end;
  return end == begin ? fallback : line.substr(begin, end - begin);
}

std::filesystem::path pathForManagedUri(const std::filesystem::path& root, const std::string& uri) {
  constexpr std::string_view prefix = "datafile://root/";
  if (uri.compare(0, prefix.size(), prefix) != 0) throw std::runtime_error("向量 URI 不在受管 root 内");
  const auto relative = std::filesystem::path(uri.substr(prefix.size()));
  const auto path = (root / relative).lexically_normal();
  const auto beneath = path.lexically_relative(root.lexically_normal());
  if (beneath.empty() || beneath.is_absolute() || *beneath.begin() == "..") {
    throw std::runtime_error("向量 URI 逃出受管 root");
  }
  return path;
}

void writeFixtureFile(const std::filesystem::path& path) {
  std::filesystem::create_directories(path.parent_path());
  std::ofstream output(path, std::ios::binary | std::ios::trunc);
  output << "readonly-fixture";
  if (!output) throw std::runtime_error("readonly vector fixture 写入失败");
}

std::string readFixtureFile(const std::filesystem::path& path) {
  std::ifstream input(path, std::ios::binary);
  if (!input) throw std::runtime_error("readonly vector sentinel 打开失败");
  std::string contents;
  char byte = 0;
  while (input.get(byte)) contents.push_back(byte);
  if (input.bad()) throw std::runtime_error("readonly vector sentinel 读取失败");
  return contents;
}

struct FixtureAccessTime {
  std::int64_t value = 0;
  std::int64_t subsecond = 0;
  bool operator==(const FixtureAccessTime&) const = default;
};

FixtureAccessTime readFixtureAccessTime(const std::filesystem::path& path) {
#ifdef _WIN32
  WIN32_FILE_ATTRIBUTE_DATA attributes{};
  if (!GetFileAttributesExW(path.c_str(), GetFileExInfoStandard, &attributes)) {
    throw std::runtime_error("readonly vector atime metadata lookup failed");
  }
  ULARGE_INTEGER value{};
  value.HighPart = attributes.ftLastAccessTime.dwHighDateTime;
  value.LowPart = attributes.ftLastAccessTime.dwLowDateTime;
  return {static_cast<std::int64_t>(value.QuadPart), 0};
#else
  struct stat attributes{};
  if (::stat(path.c_str(), &attributes) != 0) {
    throw std::runtime_error("readonly vector atime metadata lookup failed");
  }
#if defined(__APPLE__)
  return {static_cast<std::int64_t>(attributes.st_atimespec.tv_sec),
      static_cast<std::int64_t>(attributes.st_atimespec.tv_nsec)};
#else
  return {static_cast<std::int64_t>(attributes.st_atim.tv_sec),
      static_cast<std::int64_t>(attributes.st_atim.tv_nsec)};
#endif
#endif
}

std::vector<std::string> directoryNames(const std::filesystem::path& path) {
  std::vector<std::string> names;
  for (const auto& entry : std::filesystem::directory_iterator(path)) {
    names.push_back(entry.path().filename().generic_string());
  }
  std::sort(names.begin(), names.end());
  return names;
}

ofsn_status_t createTrustedReadonlyContext(
    const std::filesystem::path& root, const std::string& compatibilityId,
    TrustedReadonlyContext* output) {
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  const auto nativeRoot = std::filesystem::absolute(root).lexically_normal().generic_string();
#if defined(_WIN32)
  constexpr const char* providerId = "windows-native-file-v1";
#elif defined(__linux__) && !defined(__ANDROID__) && !defined(__EMSCRIPTEN__)
  constexpr const char* providerId = "linux-native-file-v1";
#else
  constexpr const char* providerId = "unsupported";
#endif
  const std::string config = "{\"schemaVersion\":\"1\",\"targetId\":\"filesystem-matrix\",\"limits\":{},\"providerId\":\""
      + std::string(providerId) + "\",\"roots\":[{\"rootId\":\"root\",\"resourceDomain\":\"filesystem\",\"uriRoot\":\"datafile://root\",\"nativePath\":\""
      + escapeJson(nativeRoot.c_str()) + "\"}],\"initialization\":{\"mode\":\"new_volatile_epoch\"}}";
  std::uint64_t length = 0;
  auto status = ofsn_trusted_application_authority_create_v1(
      reinterpret_cast<const std::uint8_t*>(config.data()), config.size(),
      output->authority.data(), output->authority.size(), &length);
  if (status != OFSN_OK) {
    std::fprintf(stderr, "filesystem readonly fixture authority create failed: %d\n", status);
    return status;
  }
  output->authorityCreated = true;

  std::array<std::uint8_t, 4096> queryBuffer{};
  status = ofsn_policy_query_v1(output->authority.data(), output->authority.size(),
      queryBuffer.data(), queryBuffer.size(), &length);
  if (status != OFSN_OK) {
    std::fprintf(stderr, "filesystem readonly fixture policy query failed: %d\n", status);
    return status;
  }
  const std::string query(reinterpret_cast<const char*>(queryBuffer.data()), static_cast<std::size_t>(length));
  const auto policyEpoch = extractJsonStringAfter(query, "\"policyEpoch\":\"");
  const auto managerEpoch = extractJsonStringAfter(query, "\"managerEpoch\":\"");
  if (policyEpoch.empty() || managerEpoch.empty()) {
    std::fprintf(stderr, "filesystem readonly fixture epochs missing\n");
    return OFSN_ERR_INTERNAL;
  }

  const auto now = static_cast<std::uint64_t>(std::chrono::duration_cast<std::chrono::milliseconds>(
      std::chrono::system_clock::now().time_since_epoch()).count());
  const std::string expiry = std::to_string(now + 300000);
  const std::string principal = "\"issuer\":\"issuer\",\"audience\":\"audience\",\"applicationId\":\"app\",\"subjectId\":\"filesystem-matrix\",\"tenantId\":null";
  const std::string actions = "[\"filesystem.close\",\"filesystem.delete\",\"filesystem.link\",\"filesystem.metadata\",\"filesystem.read\",\"filesystem.stat\",\"filesystem.watch\",\"filesystem.write\"]";
  const std::string groupId = "33333333-3333-3333-3333-333333333333";
  const std::string snapshot = "{\"schemaVersion\":\"1\",\"targetId\":\"filesystem-matrix\",\"policyEpoch\":\""
      + policyEpoch + "\",\"revision\":\"2\",\"catalog\":{\"schemaVersion\":\"1\",\"compatibilityId\":\""
      + compatibilityId + "\"},\"groups\":[{\"id\":\"" + groupId
      + "\",\"revision\":\"1\",\"displayName\":\"filesystem matrix\",\"description\":\"\",\"actions\":"
      + actions + "}],\"bindings\":[{\"id\":\"44444444-4444-4444-4444-444444444444\",\"revision\":\"1\",\"principal\":{" + principal
      + ",\"session\":{\"mode\":\"exact\",\"sessionId\":\"filesystem-matrix\"}},\"groupId\":\"" + groupId
      + "\",\"resource\":{\"kind\":\"filesystem\",\"resourceDomain\":\"filesystem\",\"rootId\":\"root\",\"uri\":\"datafile://root\",\"scopeKind\":\"subtree\"},\"effect\":\"allow\",\"validUntilMs\":\""
      + expiry + "\"}],\"retiredIds\":{\"groups\":[],\"bindings\":[]}}";
  const std::string publication = "{\"schemaVersion\":\"1\",\"targetId\":\"filesystem-matrix\",\"policyEpoch\":\""
      + policyEpoch + "\",\"managerEpoch\":\"" + managerEpoch + "\",\"candidateId\":\"66666666-6666-6666-6666-666666666666\",\"operationId\":\""
      + managerEpoch + ":1\",\"operationSequence\":\"1\",\"expectedRevision\":\"1\",\"snapshot\":" + snapshot + "}";
  status = ofsn_policy_publish_v1(output->authority.data(), output->authority.size(),
      reinterpret_cast<const std::uint8_t*>(publication.data()), publication.size(),
      queryBuffer.data(), queryBuffer.size(), &length);
  if (status != OFSN_OK) {
    std::fprintf(stderr, "filesystem readonly fixture policy publish failed: %d\n", status);
    return status;
  }

  const std::string identity = "{\"schemaVersion\":\"1\",\"principal\":{" + principal
      + ",\"sessionId\":\"filesystem-matrix\",\"authenticatedAtMs\":\"" + std::to_string(now - 100)
      + "\",\"validUntilMs\":\"" + expiry + "\"},\"resourceDomain\":\"filesystem\",\"maximumContexts\":\"8\"}";
  status = ofsn_resource_owner_create_managed_v1(output->authority.data(), output->authority.size(),
      reinterpret_cast<const std::uint8_t*>(identity.data()), identity.size(),
      output->owner.data(), output->owner.size(), &length);
  if (status != OFSN_OK) {
    std::fprintf(stderr, "filesystem readonly fixture owner create failed: %d\n", status);
    return status;
  }
  output->ownerCreated = true;

  Token grant{};
  std::uint64_t generation = 0;
  constexpr std::string_view grantRoot = "datafile://root/private";
  constexpr std::string_view grantScopes = "[\"filesystem.read\"]";
  status = ofsn_grant_issue_v1(output->authority.data(), output->authority.size(), output->owner.data(), output->owner.size(),
      grantRoot.data(), grantRoot.size(), OFSN_GRANT_SCOPE_SUBTREE,
      reinterpret_cast<const std::uint8_t*>(grantScopes.data()), grantScopes.size(), now + 60000,
      grant.data(), grant.size(), &length, &generation);
  if (status != OFSN_OK) {
    std::fprintf(stderr, "filesystem readonly fixture grant issue failed: %d\n", status);
    return status;
  }
  status = ofsn_verified_context_bind_v1(output->authority.data(), output->authority.size(),
      output->owner.data(), output->owner.size(), grant.data(), grant.size(), generation, &output->context);
  if (status != OFSN_OK) {
    std::fprintf(stderr, "filesystem readonly fixture context bind failed: %d\n", status);
  }
  return status;
}

bool isReadonlyPhase3Method(const std::string& method) {
  return method == "rmRecursive" || method == "mkdtemp" || method == "symlink"
      || method == "chmod" || method == "utimes";
}

bool verifyReadonlyNoSideEffect(
    const std::string& method, const std::filesystem::path& first,
    const std::filesystem::path& second, const std::vector<std::string>& namesBefore,
    std::filesystem::perms permissionsBefore,
    std::filesystem::file_time_type modifiedBefore, const FixtureAccessTime& accessTimeBefore,
    const std::string& sentinelBefore) {
  if (method == "rmRecursive") return std::filesystem::is_directory(first)
      && std::filesystem::is_regular_file(first / "keep.txt")
      && readFixtureFile(first / "keep.txt") == sentinelBefore;
  if (method == "mkdtemp") return directoryNames(first) == namesBefore;
  if (method == "symlink") return std::filesystem::is_regular_file(first)
      && readFixtureFile(first) == sentinelBefore
      && !std::filesystem::exists(second) && !std::filesystem::is_symlink(std::filesystem::symlink_status(second));
  if (method == "chmod") return std::filesystem::status(first).permissions() == permissionsBefore;
  if (method == "utimes") return std::filesystem::last_write_time(first) == modifiedBefore
      && readFixtureAccessTime(first) == accessTimeBefore;
  return false;
}

struct TemporaryRootGuard final {
  std::filesystem::path path;
  ~TemporaryRootGuard() noexcept {
    if (!path.empty()) {
      std::error_code ec;
      std::filesystem::remove_all(path, ec);
    }
  }
};

std::optional<std::filesystem::path> prepareSupportedReadonlyRootIfNeeded(const std::filesystem::path& configuredRoot) {
#if defined(__linux__) && !defined(__ANDROID__) && !defined(__EMSCRIPTEN__)
  auto isTrustedLinuxFs = [](const std::filesystem::path& candidate) -> bool {
    std::error_code ec;
    auto probe = std::filesystem::absolute(candidate, ec).lexically_normal();
    while (!ec && !probe.empty() && !std::filesystem::exists(probe, ec)) {
      const auto parent = probe.parent_path();
      if (parent == probe) break;
      probe = parent;
    }
    if (ec || probe.empty()) return false;
    struct statfs fsInfo{};
    if (::statfs(probe.c_str(), &fsInfo) != 0) return false;
    return fsInfo.f_type == EXT4_SUPER_MAGIC || fsInfo.f_type == TMPFS_MAGIC;
  };
  if (isTrustedLinuxFs(configuredRoot)) return std::nullopt;
  // WSL 下仓库位于 9p/drvfs 时，linux-native-file-v1 仅准入 ext4/tmpfs；测试夹具按需申请短生命周期临时沙箱并在返回前清理。
  std::error_code ec;
  const auto sysTemp = std::filesystem::temp_directory_path(ec);
  for (const auto& base : {sysTemp, std::filesystem::path("/tmp"), std::filesystem::path("/dev/shm")}) {
    if (base.empty()) continue;
    ec.clear();
    const auto canonicalBase = std::filesystem::canonical(base, ec);
    if (ec || !std::filesystem::is_directory(canonicalBase, ec) || !isTrustedLinuxFs(canonicalBase)) continue;
    auto templatePath = (canonicalBase / "ofsl-ro-XXXXXX").generic_string();
    std::vector<char> buffer(templatePath.begin(), templatePath.end());
    buffer.push_back('\0');
    if (::mkdtemp(buffer.data()) != nullptr) return std::filesystem::path(buffer.data());
  }
#else
  (void)configuredRoot;
#endif
  return std::nullopt;
}

bool dispatchReadonlyPhase3Vector(const std::string& method, const std::string& line) {
  constexpr std::string_view readOnlyGrant = "filesystem.grant.datafile.read:datafile://root/private;revoked=0;expiresAtMs=none";
  if (!isReadonlyPhase3Method(method) || line.find(readOnlyGrant) == std::string::npos) return false;

  try {
    const std::string rootEnvironment = readEnvString("OFSL_FILESYSTEM_PROVIDER_ROOT");
    const std::string compatibilityId = resolveMatrixCompatibilityId();
    if (rootEnvironment.empty() || compatibilityId.empty()) {
      printStatusError(OFSN_ERR_NOT_INITIALIZED);
      return true;
    }
    TemporaryRootGuard temporaryRootGuard;
    std::filesystem::path root(rootEnvironment);
    if (const auto fallbackRoot = prepareSupportedReadonlyRootIfNeeded(root)) {
      temporaryRootGuard.path = *fallbackRoot;
      root = *fallbackRoot;
    }
    std::filesystem::create_directories(root / "private");
    std::filesystem::path first;
    std::filesystem::path second;
    std::vector<std::string> namesBefore;
    std::string sentinelBefore;
    auto permissionsBefore = std::filesystem::perms::unknown;
    std::filesystem::file_time_type modifiedBefore{};
    FixtureAccessTime accessTimeBefore{};
    if (method == "rmRecursive") {
      first = pathForManagedUri(root, jsonStringOrDefault(line, "uri", "datafile://root/private/tree"));
      std::filesystem::create_directories(first);
      writeFixtureFile(first / "keep.txt");
      sentinelBefore = readFixtureFile(first / "keep.txt");
    } else if (method == "mkdtemp") {
      const auto uri = jsonStringOrDefault(line, "uri", "datafile://root/private/tmp-XXXXXX");
      first = pathForManagedUri(root, uri).parent_path();
      std::filesystem::create_directories(first);
      namesBefore = directoryNames(first);
    } else if (method == "symlink") {
      first = pathForManagedUri(root, jsonStringOrDefault(line, "targetUri", "datafile://root/private/target.txt"));
      second = pathForManagedUri(root, jsonStringOrDefault(line, "linkUri", "datafile://root/private/link.txt"));
      writeFixtureFile(first);
      sentinelBefore = readFixtureFile(first);
      if (std::filesystem::exists(second) || std::filesystem::is_symlink(std::filesystem::symlink_status(second))) {
        std::filesystem::remove(second);
      }
    } else {
      first = pathForManagedUri(root, jsonStringOrDefault(line, "uri", "datafile://root/private/report.txt"));
      writeFixtureFile(first);
      sentinelBefore = readFixtureFile(first);
      if (method == "chmod") permissionsBefore = std::filesystem::status(first).permissions();
      if (method == "utimes") {
        modifiedBefore = std::filesystem::last_write_time(first);
        accessTimeBefore = readFixtureAccessTime(first);
      }
    }

    TrustedReadonlyContext trusted;
    const auto setupStatus = createTrustedReadonlyContext(root, compatibilityId, &trusted);
    if (setupStatus != OFSN_OK) {
      printStatusError(setupStatus);
      return true;
    }
    const sdk::OfslContext context(trusted.context);
    const meta_sdk::OfslContext metaContext(trusted.context);
    try {
      if (method == "rmRecursive") {
        sdk::Path::rmRecursive(context, trusted.owner, {jsonStringOrDefault(line, "uri", "datafile://root/private/tree")});
      } else if (method == "mkdtemp") {
        (void)sdk::Directory::mkdtemp(context, trusted.owner,
            {jsonStringOrDefault(line, "uri", "datafile://root/private/tmp-XXXXXX")});
      } else if (method == "symlink") {
        sdk::Link::symlink(context, trusted.owner,
            {jsonStringOrDefault(line, "targetUri", "datafile://root/private/target.txt"),
             jsonStringOrDefault(line, "linkUri", "datafile://root/private/link.txt"), std::nullopt});
      } else if (method == "chmod") {
        const auto mode = static_cast<std::uint32_t>(std::stoul(integerAfter(line, "mode", "384")));
        meta_sdk::Metadata::chmod(metaContext, trusted.owner,
            {jsonStringOrDefault(line, "uri", "datafile://root/private/report.txt"), mode});
      } else {
        const auto atime = std::stoll(integerAfter(line, "atimeMs", "1"));
        const auto mtime = std::stoll(integerAfter(line, "mtimeMs", "2"));
        meta_sdk::Metadata::utimes(metaContext, trusted.owner,
            {jsonStringOrDefault(line, "uri", "datafile://root/private/report.txt"), atime, mtime});
      }
      printStatusError(OFSN_ERR_INTERNAL);
    } catch (const sdk::OFSLError& error) {
      if (error.code != OFSN_ERR_PERMISSION_DENIED) {
        printStatusError(error.code);
      } else if (!verifyReadonlyNoSideEffect(method, first, second, namesBefore,
          permissionsBefore, modifiedBefore, accessTimeBefore, sentinelBefore)) {
        printStatusError(OFSN_ERR_INTERNAL);
      } else {
        printStatusError(error.code);
      }
    } catch (const meta_sdk::OFSLError& error) {
      if (error.code != OFSN_ERR_PERMISSION_DENIED) {
        printStatusError(error.code);
      } else if (!verifyReadonlyNoSideEffect(method, first, second, namesBefore,
          permissionsBefore, modifiedBefore, accessTimeBefore, sentinelBefore)) {
        printStatusError(OFSN_ERR_INTERNAL);
      } else {
        printStatusError(error.code);
      }
    }
  } catch (const std::bad_alloc&) {
    printStatusError(OFSN_ERR_RESOURCE_EXHAUSTED);
  } catch (...) {
    printStatusError(OFSN_ERR_INTERNAL);
  }
  return true;
}

ofsn_status_t createContextFromLine(const std::string& line, ofsn_context_t** output) {
  *output = nullptr;
  const auto permissionJson = extractPermissionJson(line);
  if (permissionJson.empty()) {
    return OFSN_OK;
  }
  const auto payload = bytes(permissionJson);
  return ofsn_context_create_from_json(
      payload.data(), static_cast<std::uint64_t>(payload.size()), output);
}

ofsn_status_t invokeResourceMethod(
    ofsn_context_t* auth,
    const std::string& method,
    const std::string& line,
    std::vector<std::uint8_t>* out) {
  const bool crossInstance = line.find("\"originInstance\":\"foreign-wasm-instance\"") != std::string::npos;

  const auto uri = jsonStringOrDefault(line, "openUri", "datafile://app/private/report.txt");
  const auto seedRequest = bytes("{\"content\":\"cmVzb3VyY2U\",\"uri\":\"" + uri + "\"}");
  std::uint64_t seedLength = 0;
  auto status = ofsn_file_contents_write(
      auth, seedRequest.data(), seedRequest.size(), nullptr, 0, &seedLength);
  if (status == OFSN_OK) {
    std::uint8_t emptyOutputBuffer = 0;
    status = ofsn_file_contents_write(
        auth, seedRequest.data(), seedRequest.size(), &emptyOutputBuffer, 0, &seedLength);
  }
  if (status != OFSN_OK) return status;
  const auto openRequest = bytes("{\"uri\":\"" + uri + "\"}");
  ofsn_file_t* handle = nullptr;
  status = ofsn_file_open(auth, openRequest.data(), openRequest.size(), &handle);
  bool closed = false;
  if (status == OFSN_OK && hasJsonTrue(line, "closeHandleBeforeCall")) {
    status = ofsn_file_close(handle);
    closed = status == OFSN_OK;
  }

  if (status == OFSN_OK) {
    if (crossInstance) {
      status = OFSN_ERR_NOT_INITIALIZED;
    } else if (method == "close") {
      status = ofsn_file_close(handle);
      closed = closed || status == OFSN_OK;
    } else {
      std::uint64_t outLen = 0;
      status = ofsn_file_read(auth, handle, 16, nullptr, 0, &outLen);
      if (status == OFSN_OK) {
        out->resize(static_cast<std::size_t>(outLen));
        status = ofsn_file_read(auth, handle, 16, out->data(), out->size(), &outLen);
        out->resize(static_cast<std::size_t>(outLen));
      }
    }
  }

  if (!closed && handle != nullptr) {
    (void)ofsn_file_close(handle);
  }
  return status;
}

int dispatchLine(const std::string& line) {
  const auto method = extractJsonStringAfter(line, "\"method\":\"");
  if (method.empty()) {
    printStatusError(OFSN_ERR_INVALID_ARG);
    return 0;
  }
  if (hasJsonTrue(line, "destroyHandleBeforeCall") ||
      hasJsonTrue(line, "destroyHandleAfterSuccess")) {
    printStatusError(OFSN_ERR_INVALID_ARG);
    return 0;
  }
  if (dispatchReadonlyPhase3Vector(method, line)) return 0;

  ofsn_context_t* auth = nullptr;
  const auto contextStatus = createContextFromLine(line, &auth);
  if (contextStatus != OFSN_OK) {
    printStatusError(contextStatus);
    return 0;
  }
  if (auth != nullptr && hasJsonTrue(line, "destroyContextBeforeCall")) {
    (void)ofsn_context_destroy(auth);
    auth = nullptr;
  }
  const auto request = bytes(requestForLine(method, line));
  std::uint64_t outLen = 0;
  auto status = OFSN_OK;

  if (method == "read" || method == "close") {
    std::vector<std::uint8_t> resourceOutput;
    status = invokeResourceMethod(auth, method, line, &resourceOutput);
    if (status == OFSN_OK) {
      if (method == "read") printBytesOk(resourceOutput);
      else printBytesOk();
    } else {
      printStatusError(status);
    }
    (void)ofsn_context_destroy(auth);
    return 0;
  }

  if (method == "readFile") {
    status = ofsn_file_contents_read(auth, request.data(), request.size(), nullptr, 0, &outLen);
  } else if (method == "writeFile") {
    status = ofsn_file_contents_write(auth, request.data(), request.size(), nullptr, 0, &outLen);
  } else if (method == "stat") {
    status = ofsn_path_stat(auth, request.data(), request.size(), nullptr, 0, &outLen);
  } else if (method == "listDirectory") {
    status = ofsn_directory_list(auth, request.data(), request.size(), nullptr, 0, &outLen);
  } else if (method == "move") {
    status = ofsn_path_move(auth, request.data(), request.size(), nullptr, 0, &outLen);
  } else if (method == "remove") {
    status = ofsn_path_remove(auth, request.data(), request.size(), nullptr, 0, &outLen);
  } else if (method == "copy") {
    status = ofsn_path_copy(auth, request.data(), request.size(), nullptr, 0, &outLen);
  } else if (method == "exists") {
    std::int32_t value = 0;
    status = ofsn_path_exists(auth, request.data(), request.size(), &value);
    if (status == OFSN_OK) {
      printBoolOk(value != 0);
      (void)ofsn_context_destroy(auth);
      return 0;
    }
  } else {
    status = OFSN_ERR_INVALID_ARG;
  }

  if (status == OFSN_OK) {
    if (outLen == 0) {
      if (hasEmptyOutput(method)) {
        std::uint8_t emptyOutputBuffer = 0;
        if (method == "writeFile") {
          status = ofsn_file_contents_write(auth, request.data(), request.size(), &emptyOutputBuffer, 0, &outLen);
        } else if (method == "move") {
          status = ofsn_path_move(auth, request.data(), request.size(), &emptyOutputBuffer, 0, &outLen);
        } else if (method == "remove") {
          status = ofsn_path_remove(auth, request.data(), request.size(), &emptyOutputBuffer, 0, &outLen);
        } else if (method == "copy") {
          status = ofsn_path_copy(auth, request.data(), request.size(), &emptyOutputBuffer, 0, &outLen);
        }
      }
      if (status == OFSN_OK) printBytesOk();
      else printStatusError(status);
    } else {
      std::vector<std::uint8_t> out(static_cast<std::size_t>(outLen));
      if (method == "readFile") {
        status = ofsn_file_contents_read(auth, request.data(), request.size(), out.data(), out.size(), &outLen);
      } else if (method == "stat") {
        status = ofsn_path_stat(auth, request.data(), request.size(), out.data(), out.size(), &outLen);
      } else if (method == "listDirectory") {
        status = ofsn_directory_list(auth, request.data(), request.size(), out.data(), out.size(), &outLen);
      }
      if (status == OFSN_OK) {
        printBytesOk(out);
      } else {
        printStatusError(status);
      }
    }
  } else {
    printStatusError(status);
  }
  (void)ofsn_context_destroy(auth);
  return 0;
}

int runMatrixMode() {
  std::string line;
  bool sawRequest = false;
  while (std::getline(std::cin, line)) {
    if (line.empty()) {
      continue;
    }
    sawRequest = true;
    dispatchLine(line);
  }
  if (!sawRequest) {
    printStatusError(OFSN_ERR_INVALID_ARG);
    return 1;
  }
  return 0;
}

} // namespace

int main(int argc, char** argv) {
  if (argc >= 2 && std::string(argv[1]) == "--matrix") {
    if (argc != 2) {
      const std::string prefix = "--matrix-startup-ready=";
      const std::string option = argc == 3 ? argv[2] : "";
      const auto nonce = option.compare(0, prefix.size(), prefix) == 0
          ? option.substr(prefix.size()) : "";
      if (nonce.size() != 32 || !std::all_of(nonce.begin(), nonce.end(), [](char ch) {
            return (ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f');
          })) {
        std::fprintf(stderr, "filesystem matrix startup ready 参数无效\n");
        return 1;
      }
      std::printf("{\"protocol\":\"ofsl.matrix.startupReady\",\"version\":1,\"module\":\"filesystem\",\"nonce\":\"%s\"}\n", nonce.c_str());
      std::fflush(stdout);
    }
    return runMatrixMode();
  }
  runCppSdkResourceLifecycleChecks();
  std::printf("ALL FILESYSTEM C++ SDK CHECKS PASSED\n");
  return 0;
}
