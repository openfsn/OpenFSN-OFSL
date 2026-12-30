// @aiep ofsl-zero-trust-permission-runtime-closure-plan#feature/context-runtime
// RFC-0031 在既有 Context owner 下接入可信授权。
// 权限 Context 运行时：解析最小 JSON scope 数组，并为 C ABI 提供只读权限查询句柄。
#include "ofsn_context.h"
#include "ofsn_context_internal.hpp"
#include "ofsn_exception_status.h"
#include "ofsn_l0_security.hpp"
#include "ofsn_utf8.h"
#include "ofsn_tls_reentrancy_guard.hpp"
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <ctime>
#include <limits>
#include <memory>
#include <new>
#include <string>
#include <utility>
#include <vector>

struct ofsn_context {
  std::vector<std::string> permissions;
  std::shared_ptr<const ofsl::runtime::ContextCacheIdentity> cacheIdentity =
      std::make_shared<ofsl::runtime::ContextCacheIdentity>();
  mutable std::mutex tlsResolverMutex;
  ofsn_tls_material_resolve_fn tlsResolve = nullptr;
  ofsn_tls_material_release_fn tlsRelease = nullptr;
  void* tlsResolverUserData = nullptr;
  bool tlsResolverRegistered = false;
  mutable bool tlsResolveAttempted = false;
  std::shared_ptr<ofsl::runtime::ContextPermissionBinding> binding;
  std::atomic<bool> active{true};
};

namespace {

// 只管理不透明代际句柄与 proxy 存活租约，绝不解引用外部裸指针；授权状态仍由唯一 authority 持有。
constexpr std::size_t kContextHandleSlotBits = 16U;
using ContextHandleTable = ofsl::runtime::l0::GenerationalHandleTable<
    std::shared_ptr<ofsn_context_t>, kContextHandleSlotBits>;

std::mutex contextRegistryMutex;
ContextHandleTable contextHandleTable(
    ofsl::runtime::l0::resolveHandleLimit(ofsl::runtime::l0::HandleLimitProfile::OsIoHardMax),
    ContextHandleTable::maxPlatformPointerGeneration());

std::uint64_t decode_context_handle(const ofsn_context_t* context) noexcept {
  if (context == nullptr) return 0U;
  return static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(context));
}

ofsn_context_t* encode_context_handle(const std::uint64_t handle) noexcept {
  return reinterpret_cast<ofsn_context_t*>(static_cast<std::uintptr_t>(handle));
}

std::shared_ptr<ofsn_context_t> borrow_context(const ofsn_context_t* context) noexcept {
  const std::uint64_t handle = decode_context_handle(context);
  if (handle == 0U) return nullptr;
  std::lock_guard lock(contextRegistryMutex);
  auto* const entry = contextHandleTable.borrow(handle);
  return entry == nullptr ? nullptr : *entry;
}

struct JsonCursor {
  const uint8_t* data;
  uint64_t length;
  uint64_t index;
};

bool is_json_whitespace(uint8_t byte) {
  return byte == ' ' || byte == '\n' || byte == '\r' || byte == '\t';
}

void skip_json_whitespace(JsonCursor* cursor) {
  while (cursor->index < cursor->length && is_json_whitespace(cursor->data[cursor->index])) {
    ++cursor->index;
  }
}

bool contains_nul_byte(const uint8_t* data, uint64_t length) {
  for (uint64_t i = 0; i < length; ++i) {
    if (data[i] == 0) return true;
  }
  return false;
}

bool parse_hex_digit(uint8_t byte, uint32_t* out_value) {
  if (byte >= '0' && byte <= '9') {
    *out_value = static_cast<uint32_t>(byte - '0');
    return true;
  }
  if (byte >= 'A' && byte <= 'F') {
    *out_value = 10U + static_cast<uint32_t>(byte - 'A');
    return true;
  }
  if (byte >= 'a' && byte <= 'f') {
    *out_value = 10U + static_cast<uint32_t>(byte - 'a');
    return true;
  }
  return false;
}

bool parse_hex_quad(JsonCursor* cursor, uint32_t* out_value) {
  if (cursor->index + 4 > cursor->length) return false;

  uint32_t value = 0;
  for (int i = 0; i < 4; ++i) {
    uint32_t digit = 0;
    if (!parse_hex_digit(cursor->data[cursor->index + i], &digit)) return false;
    value = static_cast<uint32_t>((value << 4U) | digit);
  }

  cursor->index += 4;
  *out_value = value;
  return true;
}

bool append_utf8_code_point(uint32_t code_point, std::string* out_string) {
  if (code_point == 0 || code_point > 0x10FFFFU) return false;
  if (code_point >= 0xD800U && code_point <= 0xDFFFU) return false;

  if (code_point <= 0x7FU) {
    out_string->push_back(static_cast<char>(code_point));
    return true;
  }
  if (code_point <= 0x7FFU) {
    out_string->push_back(static_cast<char>(0xC0U | (code_point >> 6U)));
    out_string->push_back(static_cast<char>(0x80U | (code_point & 0x3FU)));
    return true;
  }
  if (code_point <= 0xFFFFU) {
    out_string->push_back(static_cast<char>(0xE0U | (code_point >> 12U)));
    out_string->push_back(static_cast<char>(0x80U | ((code_point >> 6U) & 0x3FU)));
    out_string->push_back(static_cast<char>(0x80U | (code_point & 0x3FU)));
    return true;
  }

  out_string->push_back(static_cast<char>(0xF0U | (code_point >> 18U)));
  out_string->push_back(static_cast<char>(0x80U | ((code_point >> 12U) & 0x3FU)));
  out_string->push_back(static_cast<char>(0x80U | ((code_point >> 6U) & 0x3FU)));
  out_string->push_back(static_cast<char>(0x80U | (code_point & 0x3FU)));
  return true;
}

bool parse_json_escape(JsonCursor* cursor, std::string* out_string) {
  if (cursor->index >= cursor->length) return false;

  const uint8_t escape = cursor->data[cursor->index++];
  switch (escape) {
    case '"':
    case '\\':
    case '/':
      out_string->push_back(static_cast<char>(escape));
      return true;
    case 'b':
      out_string->push_back('\b');
      return true;
    case 'f':
      out_string->push_back('\f');
      return true;
    case 'n':
      out_string->push_back('\n');
      return true;
    case 'r':
      out_string->push_back('\r');
      return true;
    case 't':
      out_string->push_back('\t');
      return true;
    case 'u': {
      uint32_t code_point = 0;
      if (!parse_hex_quad(cursor, &code_point)) return false;

      if (code_point >= 0xD800U && code_point <= 0xDBFFU) {
        if (cursor->index + 6 > cursor->length) return false;
        if (cursor->data[cursor->index] != '\\' || cursor->data[cursor->index + 1] != 'u') return false;
        cursor->index += 2;

        uint32_t low_surrogate = 0;
        if (!parse_hex_quad(cursor, &low_surrogate)) return false;
        if (low_surrogate < 0xDC00U || low_surrogate > 0xDFFFU) return false;

        code_point = 0x10000U + (((code_point - 0xD800U) << 10U) | (low_surrogate - 0xDC00U));
      } else if (code_point >= 0xDC00U && code_point <= 0xDFFFU) {
        return false;
      }

      return append_utf8_code_point(code_point, out_string);
    }
    default:
      return false;
  }
}

bool parse_json_string(JsonCursor* cursor, std::string* out_string) {
  if (cursor->index >= cursor->length || cursor->data[cursor->index] != '"') return false;
  ++cursor->index;

  while (cursor->index < cursor->length) {
    const uint8_t byte = cursor->data[cursor->index];
    if (byte == '"') {
      ++cursor->index;
      return true;
    }
    if (byte < 0x20U) return false;

    if (byte == '\\') {
      ++cursor->index;
      if (!parse_json_escape(cursor, out_string)) return false;
      continue;
    }

    if (byte < 0x80U) {
      out_string->push_back(static_cast<char>(byte));
      ++cursor->index;
      continue;
    }

    uint64_t utf8_width = 0;
    if (!ofsl::runtime::strict_utf8_sequence_width(
            cursor->data, cursor->length, cursor->index, &utf8_width)) return false;

    out_string->append(reinterpret_cast<const char*>(cursor->data + cursor->index),
                       static_cast<std::size_t>(utf8_width));
    cursor->index += utf8_width;
  }

  return false;
}

bool parse_permissions_array(JsonCursor* cursor, std::vector<std::string>* out_permissions) {
  skip_json_whitespace(cursor);
  if (cursor->index >= cursor->length || cursor->data[cursor->index] != '[') return false;
  ++cursor->index;

  skip_json_whitespace(cursor);
  if (cursor->index < cursor->length && cursor->data[cursor->index] == ']') {
    ++cursor->index;
    return true;
  }

  while (cursor->index < cursor->length) {
    std::string permission;
    if (!parse_json_string(cursor, &permission) || permission.empty()) return false;
    out_permissions->push_back(std::move(permission));

    skip_json_whitespace(cursor);
    if (cursor->index >= cursor->length) return false;

    const uint8_t byte = cursor->data[cursor->index];
    if (byte == ',') {
      ++cursor->index;
      skip_json_whitespace(cursor);
      continue;
    }
    if (byte == ']') {
      ++cursor->index;
      return true;
    }
    return false;
  }

  return false;
}

bool grant_descriptor_allows(const std::string& descriptor, const std::string& scope) {
  const auto metadata_start = descriptor.find(';');
  if (metadata_start == std::string::npos || descriptor.substr(0, metadata_start) != scope) return false;
  const auto base = descriptor.substr(0, metadata_start);
  if (base.rfind("filesystem.grant.", 0) != 0) return false;
  bool revoked = false;
  bool seen_revoked = false;
  bool seen_expiry = false;
  std::int64_t expires_at_ms = 0;
  bool expires = false;
  std::size_t field_start = metadata_start + 1;
  while (field_start < descriptor.size()) {
    const auto field_end = descriptor.find(';', field_start);
    const auto field = descriptor.substr(field_start, field_end == std::string::npos ? std::string::npos : field_end - field_start);
    if (field == "revoked=1") {
      if (seen_revoked) return false;
      seen_revoked = true;
      revoked = true;
    } else if (field == "revoked=0") {
      if (seen_revoked) return false;
      seen_revoked = true;
    } else if (field.rfind("expiresAtMs=", 0) == 0) {
      if (seen_expiry) return false;
      seen_expiry = true;
      const auto value = field.substr(std::string("expiresAtMs=").size());
      if (value != "none") {
        try {
          std::size_t parsed = 0;
          expires_at_ms = std::stoll(value, &parsed);
          if (parsed != value.size()) return false;
          expires = true;
        } catch (...) {
          return false;
        }
      }
    } else {
      return false;
    }
    if (field_end == std::string::npos) break;
    field_start = field_end + 1;
  }
  const auto now_ms = static_cast<std::int64_t>(std::time(nullptr)) * 1000;
  return seen_revoked && seen_expiry && !revoked && (!expires || expires_at_ms > now_ms);
}

ofsn_status_t has_permission_on_context(
    const ofsn_context_t& context,
    const char* scope,
    uint64_t scope_len,
    int32_t* out_allowed) noexcept {
  if (scope == nullptr || out_allowed == nullptr) return OFSN_ERR_NULL_PTR;
  if (scope_len == 0) return OFSN_ERR_INVALID_ARG;
  if (scope_len > static_cast<uint64_t>((std::numeric_limits<std::size_t>::max)())) return OFSN_ERR_RESOURCE_EXHAUSTED;
  if (contains_nul_byte(reinterpret_cast<const uint8_t*>(scope), scope_len)) return OFSN_ERR_INVALID_ARG;
  if (context.binding) return context.binding->hasPermission(
      std::string_view(scope, static_cast<std::size_t>(scope_len)), out_allowed);
  *out_allowed = 0;
  return ofsl::runtime::invokeWithExceptionStatus([&]() {
    for (const std::string& permission : context.permissions) {
      if (permission.size() != scope_len) continue;
      if (std::memcmp(permission.data(), scope, static_cast<std::size_t>(scope_len)) == 0) {
        *out_allowed = 1;
        return;
      }
    }
    for (std::size_t i = 0; i < context.permissions.size(); ++i) {
      if (context.permissions[i].size() <= scope_len || context.permissions[i].rfind("filesystem.grant.", 0) != 0) continue;
      const std::string requested(scope, static_cast<std::size_t>(scope_len));
      for (const std::string& permission : context.permissions) {
        if (grant_descriptor_allows(permission, requested)) {
          *out_allowed = 1;
          return;
        }
      }
      break;
    }
  });
}

}  // namespace

namespace ofsl::runtime {

namespace {
ofsn_status_t resolve_tls_material_on_context(
    ofsn_context_t& context,
    std::string_view reference,
    std::uint32_t purpose,
    std::uint64_t maximumBytes,
    std::vector<std::uint8_t>* outMaterial) noexcept;
}  // namespace

struct ContextLease::State {
  virtual ~State() = default;
  virtual ofsn_status_t hasPermission(std::string_view scope, std::int32_t* allowed) const noexcept = 0;
  virtual std::shared_ptr<const ContextCacheIdentity> cacheIdentity() const noexcept = 0;
  virtual ofsn_status_t resolveTLSMaterial(std::string_view reference, std::uint32_t purpose,
      std::uint64_t maximumBytes, MaterialCopy copy, void* destination) const noexcept = 0;
};

struct ContextLease::OwnedState final : ContextLease::State {
  explicit OwnedState(std::shared_ptr<ofsn_context_t> owner) : owner_(std::move(owner)) {}

  ofsn_status_t hasPermission(std::string_view scope, std::int32_t* allowed) const noexcept override {
    try {
      if (!owner_ || !owner_->active.load(std::memory_order_acquire)) return OFSN_ERR_PERMISSION_DENIED;
      return has_permission_on_context(*owner_, scope.data(), scope.size(), allowed);
    } catch (...) {
      return statusFromException(std::current_exception());
    }
  }

  std::shared_ptr<const ContextCacheIdentity> cacheIdentity() const noexcept override {
    return owner_->cacheIdentity;
  }

  ofsn_status_t resolveTLSMaterial(std::string_view reference, std::uint32_t purpose,
      std::uint64_t maximumBytes, MaterialCopy copy, void* destination) const noexcept override {
    std::vector<std::uint8_t> bytes;
    struct ClearMaterial final {
      std::vector<std::uint8_t>& bytes;
      ~ClearMaterial() {
        l0::secure_zero(bytes.data(), bytes.size());
      }
    } clear{bytes};
    if (!owner_ || !owner_->active.load(std::memory_order_acquire)) return OFSN_ERR_PERMISSION_DENIED;
    const auto status = resolve_tls_material_on_context(*owner_, reference, purpose, maximumBytes, &bytes);
    if (status != OFSN_OK) return status;
    // 目标缓冲区由 Provider 自己的 CRT 分配；所属 Runtime 只借出有界字节。
    return copy(destination, bytes.data(), bytes.size());
  }

private:
  std::shared_ptr<ofsn_context_t> owner_;
};

ContextLease::ContextLease(const ofsn_context_t* context) {
  const auto owner = borrow_context(context);
  if (owner && owner->active.load(std::memory_order_acquire)) {
    state_ = std::make_shared<OwnedState>(owner);
  }
}

ContextLease::operator bool() const noexcept { return state_ != nullptr; }

ofsn_status_t ContextLease::hasPermission(std::string_view scope, std::int32_t* allowed) const noexcept {
  return state_ ? state_->hasPermission(scope, allowed) : OFSN_ERR_PERMISSION_DENIED;
}

std::shared_ptr<const ContextCacheIdentity> ContextLease::cacheIdentity() const noexcept {
  return state_ ? state_->cacheIdentity() : std::shared_ptr<const ContextCacheIdentity>{};
}

ofsn_status_t ContextLease::resolveTLSMaterial(std::string_view reference, std::uint32_t purpose,
    std::uint64_t maximumBytes, MaterialCopy copy, void* destination) const noexcept {
  if (copy == nullptr || destination == nullptr) return OFSN_ERR_NULL_PTR;
  return state_ ? state_->resolveTLSMaterial(reference, purpose, maximumBytes, copy, destination)
                : OFSN_ERR_PERMISSION_DENIED;
}

ofsn_status_t parseContextPermissions(const uint8_t* json, uint64_t length,
    std::vector<std::string>* permissions) noexcept {
  if (json == nullptr || permissions == nullptr) return OFSN_ERR_NULL_PTR;
  if (length == 0) return OFSN_ERR_INVALID_ARG;
  if (length > static_cast<uint64_t>((std::numeric_limits<std::size_t>::max)())) return OFSN_ERR_RESOURCE_EXHAUSTED;
  if (contains_nul_byte(json, length)) return OFSN_ERR_INVALID_ARG;
  try {
    JsonCursor cursor{json, length, 0};
    std::vector<std::string> parsed;
    if (!parse_permissions_array(&cursor, &parsed)) return OFSN_ERR_INVALID_ARG;
    skip_json_whitespace(&cursor);
    if (cursor.index != length) return OFSN_ERR_INVALID_ARG;
    *permissions = std::move(parsed);
    return OFSN_OK;
  } catch (...) { return statusFromException(std::current_exception()); }
}

ofsn_status_t createVerifiedContext(std::shared_ptr<ContextPermissionBinding> binding,
    ofsn_context_t** outContext) noexcept {
  if (!binding || outContext == nullptr) return OFSN_ERR_NULL_PTR;
  try {
    auto context = std::make_shared<ofsn_context_t>();
    context->binding = std::move(binding);
    std::uint64_t handle = 0U;
    {
      std::lock_guard lock(contextRegistryMutex);
      handle = contextHandleTable.allocate(context);
    }
    if (handle == 0U) return OFSN_ERR_RESOURCE_EXHAUSTED;
    *outContext = encode_context_handle(handle);
    return OFSN_OK;
  } catch (...) { return statusFromException(std::current_exception()); }
}

std::shared_ptr<ContextPermissionBinding> borrowContextPermissionBinding(
    const ofsn_context_t* context, bool includeInactive) noexcept {
  const auto lease = borrow_context(context);
  return lease && (includeInactive || lease->active.load(std::memory_order_acquire)) ? lease->binding : nullptr;
}

void deactivateVerifiedContext(const ofsn_context_t* context) noexcept {
  const auto lease = borrow_context(context);
  if (!lease || !lease->binding) return;
  if (!lease->active.exchange(false, std::memory_order_acq_rel)) return;
  invalidateContextCacheIdentity(lease->cacheIdentity);
}

void releaseVerifiedContext(const ofsn_context_t* context) noexcept {
  const std::uint64_t handle = decode_context_handle(context);
  if (handle == 0U) return;
  std::lock_guard lock(contextRegistryMutex);
  (void)contextHandleTable.release(handle);
}

namespace {

constexpr std::uint64_t kMaximumTLSReferenceBytes = 4096U;
constexpr std::uint64_t kMaximumTLSMaterialBytes = 1024U * 1024U;

class TLSMaterialToken final {
public:
  TLSMaterialToken(ofsn_tls_material_release_fn release, void* userData, void* token) noexcept
      : release_(release), userData_(userData), token_(token) {}

  TLSMaterialToken(const TLSMaterialToken&) = delete;
  TLSMaterialToken& operator=(const TLSMaterialToken&) = delete;

  ~TLSMaterialToken() noexcept {
    if (release_ == nullptr || token_ == nullptr) return;
    try {
      release_(userData_, token_);
    } catch (...) {
    }
  }

private:
  ofsn_tls_material_release_fn release_;
  void* userData_;
  void* token_;
};

}  // namespace

std::shared_ptr<const ContextCacheIdentity> borrowContextCacheIdentity(
    const ofsn_context_t* context) noexcept {
  const auto lease = borrow_context(context);
  return lease ? lease->cacheIdentity : std::shared_ptr<const ContextCacheIdentity>{};
}

void bindContextCacheInvalidation(
    const std::shared_ptr<const ContextCacheIdentity>& identity,
    const std::shared_ptr<ContextCacheInvalidationState>& state) noexcept {
  if (!identity || !state) return;
  std::lock_guard lock(identity->invalidationMutex);
  if (identity->alive.load(std::memory_order_acquire)) {
    identity->invalidationState = state;
  }
}

void invalidateContextCacheIdentity(
    const std::shared_ptr<const ContextCacheIdentity>& identity) noexcept {
  if (!identity) return;
  identity->alive.store(false, std::memory_order_release);
  std::shared_ptr<ContextCacheInvalidationState> state;
  {
    std::lock_guard lock(identity->invalidationMutex);
    state = identity->invalidationState.lock();
  }
  if (!state) return;
  std::lock_guard lock(state->mutex);
  if (state->owner != nullptr && state->callback != nullptr) {
    state->callback(state->owner, identity.get());
  }
}

bool contextCacheIdentityAlive(
    const std::shared_ptr<const ContextCacheIdentity>& identity) noexcept {
  return identity == nullptr || identity->alive.load(std::memory_order_acquire);
}

namespace {

ofsn_status_t resolve_tls_material_on_context(
    ofsn_context_t& context,
    std::string_view reference,
    std::uint32_t purpose,
    std::uint64_t maximumBytes,
    std::vector<std::uint8_t>* outMaterial) noexcept {
  if (outMaterial == nullptr) return OFSN_ERR_NULL_PTR;
  outMaterial->clear();
  if (reference.empty() || reference.size() > kMaximumTLSReferenceBytes
      || reference.find('\0') != std::string_view::npos
      || !is_valid_utf8(reinterpret_cast<const std::uint8_t*>(reference.data()), reference.size())) {
    return OFSN_ERR_INVALID_ARG;
  }
  if (purpose != OFSN_TLS_MATERIAL_PURPOSE_CERTIFICATE
      && purpose != OFSN_TLS_MATERIAL_PURPOSE_PRIVATE_KEY
      && purpose != OFSN_TLS_MATERIAL_PURPOSE_TRUST_BUNDLE) {
    return OFSN_ERR_INVALID_ARG;
  }
  if (maximumBytes == 0U) return OFSN_ERR_INVALID_ARG;
  const auto boundedMaximum = (std::min)(maximumBytes, kMaximumTLSMaterialBytes);

  if (ActiveTlsResolveScope::isActive(&context)) return OFSN_ERR_BUSY;
  std::unique_lock lock(context.tlsResolverMutex); ActiveTlsResolveScope activeScope(&context);
  context.tlsResolveAttempted = true;
  if (!context.tlsResolverRegistered || context.tlsResolve == nullptr
      || context.tlsRelease == nullptr) {
    return OFSN_ERR_PERMISSION_DENIED;
  }

  const std::uint8_t* bytes = nullptr;
  std::uint64_t length = 0;
  void* token = nullptr;
  ofsn_status_t status = OFSN_ERR_INTERNAL;
  try {
    status = context.tlsResolve(
        context.tlsResolverUserData, reference.data(), reference.size(), purpose,
        boundedMaximum, &bytes, &length, &token);
  } catch (...) {
    status = OFSN_ERR_INTERNAL;
  }
  TLSMaterialToken release(
      context.tlsRelease, context.tlsResolverUserData, token);
  if (status != OFSN_OK) return status;
  if (bytes == nullptr || length == 0U || token == nullptr) return OFSN_ERR_INVALID_ARG;
  if (length > boundedMaximum || length > kMaximumTLSMaterialBytes
      || length > static_cast<std::uint64_t>((std::numeric_limits<std::size_t>::max)())) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  try {
    outMaterial->assign(bytes, bytes + static_cast<std::size_t>(length));
    return OFSN_OK;
  } catch (...) {
    outMaterial->clear();
    return statusFromException(std::current_exception());
  }
}

}  // namespace

ofsn_status_t resolveContextTLSMaterial(
    const ofsn_context_t* context,
    std::string_view reference,
    std::uint32_t purpose,
    std::uint64_t maximumBytes,
    std::vector<std::uint8_t>* outMaterial) noexcept {
  if (context == nullptr || outMaterial == nullptr) return OFSN_ERR_NULL_PTR;
  const auto lease = borrow_context(context);
  if (!lease || !lease->active.load(std::memory_order_acquire)) return OFSN_ERR_PERMISSION_DENIED;
  return resolve_tls_material_on_context(*lease, reference, purpose, maximumBytes, outMaterial);
}

}  // namespace ofsl::runtime

ofsn_status_t ofsn_context_create_from_json(
    const uint8_t* permissions_json,
    uint64_t permissions_len,
    ofsn_context_t** out_context) {
  if (permissions_json == nullptr || out_context == nullptr) return OFSN_ERR_NULL_PTR;

  *out_context = nullptr;

  if (permissions_len == 0) return OFSN_ERR_INVALID_ARG;
  if (permissions_len > static_cast<uint64_t>(std::numeric_limits<std::size_t>::max())) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  if (contains_nul_byte(permissions_json, permissions_len)) return OFSN_ERR_INVALID_ARG;

  try {
    JsonCursor cursor{permissions_json, permissions_len, 0};
    std::vector<std::string> permissions;
    if (!parse_permissions_array(&cursor, &permissions)) return OFSN_ERR_INVALID_ARG;

    skip_json_whitespace(&cursor);
    if (cursor.index != cursor.length) return OFSN_ERR_INVALID_ARG;

    auto context = std::make_shared<ofsn_context>();
    context->permissions = std::move(permissions);
    std::uint64_t handle = 0U;
    {
      std::lock_guard lock(contextRegistryMutex);
      handle = contextHandleTable.allocate(context);
    }
    if (handle == 0U) return OFSN_ERR_RESOURCE_EXHAUSTED;
    *out_context = encode_context_handle(handle);
    return OFSN_OK;
  } catch (...) {
    return ofsl::runtime::statusFromException(std::current_exception());
  }
}

ofsn_status_t ofsn_context_destroy(ofsn_context_t* context) {
  if (context == nullptr) return OFSN_OK;
  const std::uint64_t handle = decode_context_handle(context);
  if (handle == 0U) return OFSN_ERR_PERMISSION_DENIED;
  std::shared_ptr<ofsn_context_t> lease;
  {
    std::lock_guard lock(contextRegistryMutex);
    auto* const entry = contextHandleTable.borrow(handle);
    if (entry == nullptr || !(*entry) || (*entry)->binding) return OFSN_ERR_PERMISSION_DENIED;
    if (!(*entry)->active.exchange(false)) return OFSN_ERR_PERMISSION_DENIED;
    (void)contextHandleTable.release(handle, &lease);
  }
  if (lease) {
    ofsl::runtime::invalidateContextCacheIdentity(lease->cacheIdentity);
  }
  return OFSN_OK;
}

ofsn_status_t ofsn_context_has_permission(
    const ofsn_context_t* context,
    const char* scope,
    uint64_t scope_len,
    int32_t* out_allowed) {
  if (context == nullptr || scope == nullptr || out_allowed == nullptr) return OFSN_ERR_NULL_PTR;
  const auto lease = borrow_context(context);
  if (!lease || !lease->active.load(std::memory_order_acquire)) return OFSN_ERR_PERMISSION_DENIED;
  return has_permission_on_context(*lease, scope, scope_len, out_allowed);
}

ofsn_status_t ofsn_context_set_tls_material_resolver(
    ofsn_context_t* context,
    ofsn_tls_material_resolve_fn resolve,
    ofsn_tls_material_release_fn release,
    void* user_data) {
  if (context == nullptr || resolve == nullptr || release == nullptr) return OFSN_ERR_NULL_PTR;
  const auto lease = borrow_context(context);
  if (!lease || !lease->active.load(std::memory_order_acquire)) return OFSN_ERR_PERMISSION_DENIED;
  context = lease.get();
  std::unique_lock lock(context->tlsResolverMutex, std::try_to_lock);
  if (!lock.owns_lock() || context->tlsResolverRegistered || context->tlsResolveAttempted) {
    return OFSN_ERR_BUSY;
  }
  context->tlsResolve = resolve;
  context->tlsRelease = release;
  context->tlsResolverUserData = user_data;
  context->tlsResolverRegistered = true;
  return OFSN_OK;
}

ofsn_status_t ofsn_context_check_authorization_route_v1(const ofsn_context_t* context, uint32_t route) {
  if (!context) return OFSN_ERR_NULL_PTR;
  if (route != OFSN_AUTHORIZATION_ROUTE_LEGACY_LITERAL && route != OFSN_AUTHORIZATION_ROUTE_MANAGED_R1)
    return OFSN_ERR_INVALID_ARG;
  const auto lease = borrow_context(context);
  if (!lease || !lease->active.load(std::memory_order_acquire)) return OFSN_ERR_PERMISSION_DENIED;
  if (lease->binding) return lease->binding->checkRoute(route);
  return route == OFSN_AUTHORIZATION_ROUTE_LEGACY_LITERAL ? OFSN_OK : OFSN_ERR_PERMISSION_DENIED;
}

ofsn_status_t ofsn_context_verify_condition_v1(const ofsn_context_t* context, const char* condition,
    uint64_t length, int32_t* satisfied) {
  if (!context || !condition || !satisfied) return OFSN_ERR_NULL_PTR;
  if (!length || length > 64 || !ofsl::runtime::is_valid_utf8(reinterpret_cast<const uint8_t*>(condition),length))
    return OFSN_ERR_INVALID_ARG;
  const std::string_view id(condition,static_cast<size_t>(length));
  if (id != "filesystem.grant_valid") return OFSN_ERR_INVALID_ARG;
  const auto lease = borrow_context(context);
  if (!lease || !lease->active.load(std::memory_order_acquire) || !lease->binding) return OFSN_ERR_PERMISSION_DENIED;
  return lease->binding->verifyCondition(id,satisfied);
}
