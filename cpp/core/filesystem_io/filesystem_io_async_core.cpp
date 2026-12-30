// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2b-filesystem-split-no-ext
// 异步文件读写沿唯一 PAL Provider 句柄链安全打开；平台 I/O 与关闭由 PAL 执行，Core 保持平台中立。

#include "filesystem_io_core.h"

#include "../../c_api/ofsn_filesystem_io.h"
#include "../../pal/filesystem/filesystem_provider.hpp"
#include "../../runtime/ofsn_authority_internal.hpp"
#include "../../runtime/ofsn_context.h"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_security_limits.h"
#include "../../runtime/ofsn_status.h"
#include "../ofstd/ofstd_canonical_json.h"

#include <cctype>
#include <cstdint>
#include <cstring>
#include <limits>
#include <memory>
#include <mutex>
#include <new>
#include <utility>

namespace ofsl::filesystem_io {
namespace {

namespace runtime = ofsl::runtime;
namespace provider = ofsl::pal::filesystem;

constexpr std::uint64_t kMaxSingleIoBytes = OFSN_LIMIT_FILE_SINGLE_IO_MAX_BYTES_HARD_MAX;
constexpr std::uint64_t kMaxOffset =
    static_cast<std::uint64_t>((std::numeric_limits<std::int64_t>::max)());

struct ParsedAsyncReadRequest final {
  const char* uri = nullptr;
  std::size_t uriLen = 0;
  std::uint64_t offset = 0;
  bool hasLength = false;
  std::uint64_t length = 0;
};

struct ParsedAsyncWriteRequest final {
  const char* uri = nullptr;
  std::size_t uriLen = 0;
  std::uint64_t offset = 0;
  bool truncate = true;
};

const ofsl::ofstd::CanonicalJsonValue* findJsonMember(
    const ofsl::ofstd::CanonicalJsonValue& object, const char* key) noexcept {
  if (object.kind != ofsl::ofstd::CanonicalJsonValue::Kind::object) return nullptr;
  const std::size_t keyLen = std::strlen(key);
  for (const auto& entry : object.members) {
    if (entry.first.size() == keyLen && std::memcmp(entry.first.data(), key, keyLen) == 0) {
      return &entry.second;
    }
  }
  return nullptr;
}

bool readUnsignedJsonValue(const ofsl::ofstd::CanonicalJsonValue& value, std::uint64_t* out) noexcept {
  if (value.kind == ofsl::ofstd::CanonicalJsonValue::Kind::unsigned_integer) {
    *out = value.unsignedValue;
    return true;
  }
  if (value.kind == ofsl::ofstd::CanonicalJsonValue::Kind::signed_integer && value.signedValue >= 0) {
    *out = static_cast<std::uint64_t>(value.signedValue);
    return true;
  }
  return false;
}

bool parseAsyncReadRequest(
    const ofsl::ofstd::CanonicalJsonValue& input, ParsedAsyncReadRequest* out) noexcept {
  if (out == nullptr) return false;
  const auto* uriVal = findJsonMember(input, "uri");
  const auto* offsetVal = findJsonMember(input, "offset");
  const auto* lengthVal = findJsonMember(input, "length");
  if (uriVal == nullptr || offsetVal == nullptr || lengthVal == nullptr) return false;
  if (uriVal->kind != ofsl::ofstd::CanonicalJsonValue::Kind::string) return false;
  if (!readUnsignedJsonValue(*offsetVal, &out->offset)) return false;

  out->uri = uriVal->stringValue.data();
  out->uriLen = uriVal->stringValue.size();
  if (lengthVal->kind == ofsl::ofstd::CanonicalJsonValue::Kind::null_value) {
    out->hasLength = false;
    out->length = 0;
    return true;
  }
  if (readUnsignedJsonValue(*lengthVal, &out->length)) {
    out->hasLength = true;
    return true;
  }
  return false;
}

bool parseAsyncWriteRequest(
    const ofsl::ofstd::CanonicalJsonValue& input, ParsedAsyncWriteRequest* out) noexcept {
  if (out == nullptr) return false;
  const auto* uriVal = findJsonMember(input, "uri");
  const auto* offsetVal = findJsonMember(input, "offset");
  const auto* truncateVal = findJsonMember(input, "truncate");
  if (uriVal == nullptr || offsetVal == nullptr || truncateVal == nullptr) return false;
  if (uriVal->kind != ofsl::ofstd::CanonicalJsonValue::Kind::string) return false;
  if (!readUnsignedJsonValue(*offsetVal, &out->offset)) return false;
  if (truncateVal->kind != ofsl::ofstd::CanonicalJsonValue::Kind::boolean) return false;

  out->uri = uriVal->stringValue.data();
  out->uriLen = uriVal->stringValue.size();
  out->truncate = truncateVal->booleanValue;
  return true;
}

bool startsWith(const char* data, std::size_t len, const char* prefix, std::size_t prefixLen) noexcept {
  return len >= prefixLen && std::memcmp(data, prefix, prefixLen) == 0;
}

bool isReservedSegment(const char* seg, std::size_t len) noexcept {
  std::size_t stemLen = 0;
  while (stemLen < len && seg[stemLen] != '.') ++stemLen;
  if (stemLen < 3 || stemLen > 4) return false;
  char upper[5]{};
  for (std::size_t i = 0; i < stemLen; ++i) {
    upper[i] = static_cast<char>(std::toupper(static_cast<unsigned char>(seg[i])));
  }
  upper[stemLen] = '\0';
  if (stemLen == 3) {
    return std::strcmp(upper, "CON") == 0 || std::strcmp(upper, "PRN") == 0
        || std::strcmp(upper, "AUX") == 0 || std::strcmp(upper, "NUL") == 0;
  }
  return (std::memcmp(upper, "COM", 3) == 0 || std::memcmp(upper, "LPT", 3) == 0)
      && upper[3] >= '1' && upper[3] <= '9';
}

// 复用唯一 PAL validUri 校验并补充 Windows 保留设备名检查。
bool validateCanonicalUriNoexcept(const char* uri, std::size_t len, std::size_t* schemeLenOut) noexcept {
  if (uri == nullptr || len == 0) return false;
  if (!provider::validUri({uri, len})) return false;
  std::size_t schemeLen = 0;
  if (startsWith(uri, len, "datafile://", 11U)) schemeLen = 8U;
  else if (startsWith(uri, len, "appfile://", 10U)) schemeLen = 7U;
  else if (startsWith(uri, len, "osfile://", 9U)) schemeLen = 6U;
  else return false;

  const char* path = uri + schemeLen + 3U;
  const std::size_t pathLen = len - (schemeLen + 3U);
  std::size_t segStart = 0;
  while (segStart <= pathLen) {
    std::size_t segEnd = segStart;
    while (segEnd < pathLen && path[segEnd] != '/') ++segEnd;
    if (isReservedSegment(path + segStart, segEnd - segStart)) return false;
    if (segEnd == pathLen) break;
    segStart = segEnd + 1U;
  }
  if (schemeLenOut != nullptr) *schemeLenOut = schemeLen;
  return true;
}

ofsn_status_t checkContextPermission(
    const ofsn_context_t* auth, const char* scope, std::size_t scopeLen) noexcept {
  if (auth == nullptr) return OFSN_ERR_PERMISSION_DENIED;
  std::int32_t allowed = 0;
  const auto status = ofsn_context_has_permission(auth, scope, static_cast<std::uint64_t>(scopeLen), &allowed);
  if (status != OFSN_OK) return status;
  return allowed != 0 ? OFSN_OK : OFSN_ERR_PERMISSION_DENIED;
}

ofsn_status_t requireLegacyUriGrant(
    const ofsn_context_t* auth, const char* uri, std::size_t uriLen,
    const char* action, bool writable) noexcept {
  std::size_t schemeLen = 0;
  if (!validateCanonicalUriNoexcept(uri, uriLen, &schemeLen)) return OFSN_ERR_INVALID_ARG;
  if (!provider::allowsAccess({uri, uriLen}, writable)) return OFSN_ERR_PERMISSION_DENIED;

  char schemeScope[64]{};
  constexpr const char* kSchemePrefix = "filesystem.scheme.";
  const std::size_t schemePrefixLen = std::strlen(kSchemePrefix);
  if (schemePrefixLen + schemeLen >= sizeof(schemeScope)) return OFSN_ERR_INVALID_ARG;
  std::memcpy(schemeScope, kSchemePrefix, schemePrefixLen);
  std::memcpy(schemeScope + schemePrefixLen, uri, schemeLen);
  auto status = checkContextPermission(auth, schemeScope, schemePrefixLen + schemeLen);
  if (status != OFSN_OK) return status;

  const std::size_t actionLen = std::strlen(action);
  const std::size_t prefixBudget = 17U + schemeLen + 1U + actionLen + 1U;
  const std::size_t totalBudget = prefixBudget + uriLen + 1U;
  char* grantBuf = new (std::nothrow) char[totalBudget];
  if (grantBuf == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;

  std::size_t pos = 0;
  std::memcpy(grantBuf + pos, "filesystem.grant.", 17U); pos += 17U;
  std::memcpy(grantBuf + pos, uri, schemeLen); pos += schemeLen;
  grantBuf[pos++] = '.';
  std::memcpy(grantBuf + pos, action, actionLen); pos += actionLen;
  grantBuf[pos++] = ':';
  std::memcpy(grantBuf + pos, uri, uriLen);

  const std::size_t minimum = schemeLen + 3U;
  std::size_t rootLen = uriLen;
  ofsn_status_t finalStatus = OFSN_ERR_PERMISSION_DENIED;
  while (rootLen > minimum) {
    status = checkContextPermission(auth, grantBuf, pos + rootLen);
    if (status == OFSN_OK) {
      finalStatus = OFSN_OK;
      break;
    }
    if (status != OFSN_ERR_PERMISSION_DENIED) {
      finalStatus = status;
      break;
    }
    std::size_t nextSlash = rootLen;
    while (nextSlash > minimum && uri[nextSlash - 1U] != '/') --nextSlash;
    if (nextSlash <= minimum) break;
    rootLen = nextSlash - 1U;
  }

  delete[] grantBuf;
  return finalStatus;
}

}  // namespace

int FilesystemCore::readMemoryRange(
    const char* uri, std::size_t uriLen,
    std::uint64_t offset, bool hasLength, std::uint64_t requestedLength,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* outLength) noexcept {
  if (outLength == nullptr || (output == nullptr && capacity != 0U)) return OFSN_ERR_NULL_PTR;
  if (offset > kMaxOffset || (hasLength && (requestedLength > kMaxSingleIoBytes || requestedLength > kMaxOffset - offset))) {
    return OFSN_ERR_INVALID_ARG;
  }
  for (const auto& item : files_) {
    if (item.first.size() == uriLen && std::memcmp(item.first.data(), uri, uriLen) == 0) {
      const std::uint64_t total = static_cast<std::uint64_t>(item.second.size());
      if (offset >= total) {
        *outLength = 0;
        return OFSN_OK;
      }
      const std::uint64_t available = total - offset;
      const std::uint64_t count = hasLength
          ? (requestedLength < available ? requestedLength : available)
          : available;
      if (count > kMaxSingleIoBytes) return OFSN_ERR_INVALID_ARG;
      if (count > capacity) {
        *outLength = count;
        return OFSN_ERR_BUFFER_TOO_SMALL;
      }
      if (count != 0U) {
        std::memcpy(output, item.second.data() + static_cast<std::size_t>(offset),
                    static_cast<std::size_t>(count));
      }
      *outLength = count;
      return OFSN_OK;
    }
  }
  return OFSN_FILESYSTEM_IO_ERR_NOT_FOUND;
}

int FilesystemCore::writeMemoryRange(
    const char* uri, std::size_t uriLen,
    std::uint64_t offset, bool truncate,
    const std::uint8_t* data, std::uint64_t dataLen, std::uint64_t* outWritten) noexcept {
  if (outWritten == nullptr || (data == nullptr && dataLen != 0U)) return OFSN_ERR_NULL_PTR;
  if (dataLen > kMaxSingleIoBytes || offset > kMaxOffset || dataLen > kMaxOffset - offset) {
    return OFSN_ERR_INVALID_ARG;
  }
  const std::uint64_t requiredEnd = offset + dataLen;
  if (requiredEnd > kMaxSingleIoBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
  if (hasMemoryDirectory(this, uri, uriLen)) return OFSN_ERR_INVALID_ARG;

  return ofsl::runtime::invokeWithExceptionStatus([&]() {
    decltype(PathRequest::uri) key(uri, uriLen);
    auto& bytes = files_[key];
    if (truncate) bytes.clear();
    if (requiredEnd > static_cast<std::uint64_t>(bytes.size())) {
      bytes.resize(static_cast<std::size_t>(requiredEnd), 0U);
    }
    if (dataLen != 0U) {
      std::memcpy(bytes.data() + static_cast<std::size_t>(offset), data, static_cast<std::size_t>(dataLen));
    }
    *outWritten = dataLen;
  });
}

// Managed R1 异步文件读取：通过 Runtime ticket 安全打开，再交由 PAL 执行平台异步读写。
ofsn_status_t asyncRead(
    const ofsn_context_t* context,
    const std::uint8_t* owner, std::uint64_t ownerLength,
    const ofsl::ofstd::CanonicalJsonValue& requestValue, std::uint64_t /*requestLength*/,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* outLength) noexcept {
  if (outLength == nullptr || (output == nullptr && capacity != 0U)) return OFSN_ERR_NULL_PTR;
  ParsedAsyncReadRequest parsed{};
  if (!parseAsyncReadRequest(requestValue, &parsed)) return OFSN_ERR_INVALID_ARG;
  if (parsed.hasLength && parsed.length > kMaxSingleIoBytes) return OFSN_ERR_INVALID_ARG;

  runtime::OperationTicket ticket;
  runtime::FileOperationTarget target;
  auto status = runtime::beginOperation(
      owner, ownerLength, context, parsed.uri, parsed.uriLen,
      "filesystem.read", sizeof("filesystem.read") - 1U, &ticket);
  if (status != OFSN_OK) return status;
  status = ticket.fileTarget(&target);
  if (status != OFSN_OK) return status;

  std::unique_ptr<provider::PreparedOpen> prepared;
  status = target.provider->prepareOpen(
      target.resourceDomain, target.rootId, target.canonicalURI, false, false, &prepared);
  if (status != OFSN_OK) return status;

  struct OpenState final {
    provider::PreparedOpen* prepared;
    std::unique_ptr<provider::File> file;
  } state{prepared.get(), nullptr};
  status = ticket.commit([](void* pointer) noexcept -> ofsn_status_t {
    auto& s = *static_cast<OpenState*>(pointer);
    return s.prepared->commit(&s.file);
  }, &state);
  if (status != OFSN_OK) return status;
  return state.file->readRange(parsed.offset, parsed.hasLength, parsed.length, output, capacity, outLength);
}

// Managed R1 异步文件写入：通过 Runtime ticket 安全打开，再交由 PAL 执行平台异步读写。
ofsn_status_t asyncWrite(
    const ofsn_context_t* context,
    const std::uint8_t* owner, std::uint64_t ownerLength,
    const ofsl::ofstd::CanonicalJsonValue& requestValue, std::uint64_t /*requestLength*/,
    const std::uint8_t* data, std::uint64_t dataLength, std::uint64_t* outWritten) noexcept {
  if (outWritten == nullptr || (data == nullptr && dataLength != 0U)) return OFSN_ERR_NULL_PTR;
  if (dataLength > kMaxSingleIoBytes) return OFSN_ERR_INVALID_ARG;
  ParsedAsyncWriteRequest parsed{};
  if (!parseAsyncWriteRequest(requestValue, &parsed)) return OFSN_ERR_INVALID_ARG;

  runtime::OperationTicket ticket;
  runtime::FileOperationTarget target;
  auto status = runtime::beginOperation(
      owner, ownerLength, context, parsed.uri, parsed.uriLen,
      "filesystem.write", sizeof("filesystem.write") - 1U, &ticket);
  if (status != OFSN_OK) return status;
  status = ticket.fileTarget(&target);
  if (status != OFSN_OK) return status;

  std::unique_ptr<provider::PreparedOpen> prepared;
  status = target.provider->prepareOpen(
      target.resourceDomain, target.rootId, target.canonicalURI, true, parsed.truncate, &prepared);
  if (status != OFSN_OK) return status;

  struct OpenState final {
    provider::PreparedOpen* prepared;
    std::unique_ptr<provider::File> file;
  } state{prepared.get(), nullptr};
  status = ticket.commit([](void* pointer) noexcept -> ofsn_status_t {
    auto& s = *static_cast<OpenState*>(pointer);
    return s.prepared->commit(&s.file);
  }, &state);
  if (status != OFSN_OK) return status;
  return state.file->writeRange(parsed.offset, data, dataLength, outWritten);
}

// Legacy URI 异步文件读取：osfile 经 PAL 安全句柄链打开；内存 URI 同源偏移读。
ofsn_status_t readFileAsync(
    const ofsn_context_t* auth,
    const ofsl::ofstd::CanonicalJsonValue& requestValue, std::uint64_t /*requestLength*/,
    std::uint8_t* output, std::uint64_t capacity, std::uint64_t* outLength) noexcept {
  if (outLength == nullptr || (output == nullptr && capacity != 0U)) return OFSN_ERR_NULL_PTR;
  ParsedAsyncReadRequest parsed{};
  if (!parseAsyncReadRequest(requestValue, &parsed)) return OFSN_ERR_INVALID_ARG;
  if (parsed.hasLength && parsed.length > kMaxSingleIoBytes) return OFSN_ERR_INVALID_ARG;
  const auto authorized = requireLegacyUriGrant(auth, parsed.uri, parsed.uriLen, "read", false);
  if (authorized != OFSN_OK) return authorized;

  if (startsWith(parsed.uri, parsed.uriLen, "osfile://", 9U)) {
    constexpr const char* kSmokePrefix = "osfile://provider-smoke/";
    constexpr std::size_t kSmokePrefixLen = 24U;
    if (!startsWith(parsed.uri, parsed.uriLen, kSmokePrefix, kSmokePrefixLen)
        || parsed.uriLen <= kSmokePrefixLen) {
      return OFSN_ERR_INVALID_ARG;
    }
    std::unique_ptr<provider::File> file;
    const auto opened = provider::openControlledLegacyRootFile(
        {parsed.uri + kSmokePrefixLen, parsed.uriLen - kSmokePrefixLen}, false, false, &file);
    if (opened != OFSN_OK) return opened;
    return file->readRange(parsed.offset, parsed.hasLength, parsed.length, output, capacity, outLength);
  }

  std::lock_guard<std::mutex> lock(sharedLegacyCoreMutex());
  return static_cast<ofsn_status_t>(sharedLegacyCore().readMemoryRange(
      parsed.uri, parsed.uriLen, parsed.offset, parsed.hasLength, parsed.length, output, capacity, outLength));
}

// Legacy URI 异步文件写入：osfile 经 PAL 安全句柄链打开；内存 URI 同源偏移写。
ofsn_status_t writeFileAsync(
    const ofsn_context_t* auth,
    const ofsl::ofstd::CanonicalJsonValue& requestValue, std::uint64_t /*requestLength*/,
    const std::uint8_t* data, std::uint64_t dataLength, std::uint64_t* outWritten) noexcept {
  if (outWritten == nullptr || (data == nullptr && dataLength != 0U)) return OFSN_ERR_NULL_PTR;
  if (dataLength > kMaxSingleIoBytes) return OFSN_ERR_INVALID_ARG;
  ParsedAsyncWriteRequest parsed{};
  if (!parseAsyncWriteRequest(requestValue, &parsed)) return OFSN_ERR_INVALID_ARG;
  const auto authorized = requireLegacyUriGrant(auth, parsed.uri, parsed.uriLen, "write", true);
  if (authorized != OFSN_OK) return authorized;

  if (startsWith(parsed.uri, parsed.uriLen, "osfile://", 9U)) {
    constexpr const char* kSmokePrefix = "osfile://provider-smoke/";
    constexpr std::size_t kSmokePrefixLen = 24U;
    if (!startsWith(parsed.uri, parsed.uriLen, kSmokePrefix, kSmokePrefixLen)
        || parsed.uriLen <= kSmokePrefixLen) {
      return OFSN_ERR_INVALID_ARG;
    }
    std::unique_ptr<provider::File> file;
    const auto opened = provider::openControlledLegacyRootFile(
        {parsed.uri + kSmokePrefixLen, parsed.uriLen - kSmokePrefixLen}, true, parsed.truncate, &file);
    if (opened != OFSN_OK) return opened;
    return file->writeRange(parsed.offset, data, dataLength, outWritten);
  }

  std::lock_guard<std::mutex> lock(sharedLegacyCoreMutex());
  return static_cast<ofsn_status_t>(sharedLegacyCore().writeMemoryRange(
      parsed.uri, parsed.uriLen, parsed.offset, parsed.truncate, data, dataLength, outWritten));
}

}  // namespace ofsl::filesystem_io
