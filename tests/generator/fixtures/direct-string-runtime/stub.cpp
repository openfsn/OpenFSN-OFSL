#include "ofsn_direct_string_matrix.h"

#include <algorithm>
#include <atomic>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <mutex>
#include <new>
#include <string>
#include <unordered_set>
#include <vector>

#define OFSL_FIXTURE_EXPORT extern "C"

struct ofsn_direct_string_matrix {
  std::uint32_t marker = 0x4f46534c;
};

struct ofsn_context {
  std::uint32_t marker = 0;
};

namespace {

std::atomic<std::int32_t> call_count{0};
std::mutex allocations_mutex;
std::unordered_set<void*> allocations;

bool equals(const char* value, std::uint64_t length, const char* expected) {
  const auto expected_length = std::strlen(expected);
  return length == expected_length && (length == 0 || std::memcmp(value, expected, length) == 0);
}

std::int32_t outstanding_allocations(const void* first, const void* second) {
  std::lock_guard lock(allocations_mutex);
  auto count = static_cast<std::int32_t>(allocations.size());
  if (first != nullptr && allocations.contains(const_cast<void*>(first))) --count;
  if (second != nullptr && allocations.contains(const_cast<void*>(second))) --count;
  return std::max(0, count);
}

ofsn_status_t validate_call(
    ofsn_direct_string_matrix_t* ctx, const char* text, std::uint64_t text_len) {
  if (ctx == nullptr || (text == nullptr && text_len != 0)) return OFSN_ERR_NULL_PTR;
  return OFSN_OK;
}

ofsn_status_t write_buffer(
    const std::vector<std::uint8_t>& value,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = value.size();
  if (out_buf == nullptr) return OFSN_OK;
  if (out_cap < value.size()) return OFSN_ERR_BUFFER_TOO_SMALL;
  if (!value.empty()) std::memcpy(out_buf, value.data(), value.size());
  return OFSN_OK;
}

std::vector<std::uint8_t> bytes_of(const char* text, std::uint64_t text_len) {
  if (text_len == 0) return {};
  const auto* begin = reinterpret_cast<const std::uint8_t*>(text);
  return std::vector<std::uint8_t>(begin, begin + text_len);
}

}  // namespace

OFSL_FIXTURE_EXPORT void* ofsn_alloc(std::uint64_t size) {
  const auto actual_size = static_cast<std::size_t>(std::max<std::uint64_t>(size, 1));
  void* pointer = std::malloc(actual_size);
  if (pointer != nullptr) {
    std::lock_guard lock(allocations_mutex);
    allocations.insert(pointer);
  }
  return pointer;
}

OFSL_FIXTURE_EXPORT void ofsn_free(void* pointer) {
  if (pointer == nullptr) return;
  {
    std::lock_guard lock(allocations_mutex);
    allocations.erase(pointer);
  }
  std::free(pointer);
}

OFSL_FIXTURE_EXPORT const char* ofsn_status_name_get(ofsn_status_t status) {
  switch (status) {
    case OFSN_OK: return "OFSN_OK";
    case OFSN_ERR_NULL_PTR: return "OFSN_ERR_NULL_PTR";
    case OFSN_ERR_INVALID_ARG: return "OFSN_ERR_INVALID_ARG";
    case OFSN_ERR_BUFFER_TOO_SMALL: return "OFSN_ERR_BUFFER_TOO_SMALL";
    default: return "OFSN_ERR_INTERNAL";
  }
}

OFSL_FIXTURE_EXPORT const char* ofsn_status_message_get(ofsn_status_t status) {
  switch (status) {
    case OFSN_OK: return "success";
    case OFSN_ERR_NULL_PTR: return "null pointer";
    case OFSN_ERR_INVALID_ARG: return "invalid argument";
    case OFSN_ERR_BUFFER_TOO_SMALL: return "buffer too small";
    default: return "fixture internal error";
  }
}

OFSL_FIXTURE_EXPORT ofsn_status_t ofsn_context_create_from_json(
    const std::uint8_t*, std::uint64_t, ofsn_context_t** out_context) {
  if (out_context == nullptr) return OFSN_ERR_NULL_PTR;
  *out_context = new (std::nothrow) ofsn_context{};
  return *out_context == nullptr ? OFSN_ERR_RESOURCE_EXHAUSTED : OFSN_OK;
}

OFSL_FIXTURE_EXPORT ofsn_status_t ofsn_context_destroy(ofsn_context_t* context) {
  delete context;
  return OFSN_OK;
}

OFSL_FIXTURE_EXPORT ofsn_status_t ofsn_context_has_permission(
    const ofsn_context_t*, const char*, std::uint64_t, std::int32_t* out_allowed) {
  if (out_allowed == nullptr) return OFSN_ERR_NULL_PTR;
  *out_allowed = 0;
  return OFSN_OK;
}

OFSL_FIXTURE_EXPORT ofsn_status_t ofsn_direct_string_matrix_create(
    ofsn_direct_string_matrix_t** out_ctx) {
  if (out_ctx == nullptr) return OFSN_ERR_NULL_PTR;
  *out_ctx = new (std::nothrow) ofsn_direct_string_matrix{};
  return *out_ctx == nullptr ? OFSN_ERR_RESOURCE_EXHAUSTED : OFSN_OK;
}

OFSL_FIXTURE_EXPORT ofsn_status_t ofsn_direct_string_matrix_destroy(
    ofsn_direct_string_matrix_t* ctx) {
  delete ctx;
  return OFSN_OK;
}

OFSL_FIXTURE_EXPORT ofsn_status_t ofsn_direct_string_matrix_scalar(
    ofsn_direct_string_matrix_t* ctx,
    const char* text,
    std::uint64_t text_len,
    std::int32_t* out_value) {
  const auto status = validate_call(ctx, text, text_len);
  if (status != OFSN_OK || out_value == nullptr) return status == OFSN_OK ? OFSN_ERR_NULL_PTR : status;
  if (equals(text, text_len, "metrics:calls")) {
    *out_value = call_count.load();
    return OFSN_OK;
  }
  if (equals(text, text_len, "metrics:allocations")) {
    *out_value = outstanding_allocations(text, out_value);
    return OFSN_OK;
  }
  ++call_count;
  *out_value = static_cast<std::int32_t>(text_len);
  return OFSN_OK;
}

OFSL_FIXTURE_EXPORT ofsn_status_t ofsn_direct_string_matrix_string(
    ofsn_direct_string_matrix_t* ctx,
    const char* text,
    std::uint64_t text_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) {
  const auto status = validate_call(ctx, text, text_len);
  if (status != OFSN_OK) return status;
  ++call_count;
  return write_buffer(bytes_of(text, text_len), out_buf, out_cap, out_len);
}

OFSL_FIXTURE_EXPORT ofsn_status_t ofsn_direct_string_matrix_optional_string(
    ofsn_direct_string_matrix_t* ctx,
    const char* text,
    std::uint64_t text_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len,
    std::int32_t* out_present) {
  const auto status = validate_call(ctx, text, text_len);
  if (status != OFSN_OK || out_len == nullptr || out_present == nullptr) {
    return status == OFSN_OK ? OFSN_ERR_NULL_PTR : status;
  }
  ++call_count;
  if (equals(text, text_len, "absent") ||
      (equals(text, text_len, "final-absent") && out_buf != nullptr)) {
    *out_present = 0;
    *out_len = 0;
    return OFSN_OK;
  }
  *out_present = 1;
  const std::vector<std::uint8_t> value = equals(text, text_len, "final-absent")
      ? std::vector<std::uint8_t>{'l', 'i', 'v', 'e'}
      : bytes_of(text, text_len);
  return write_buffer(value, out_buf, out_cap, out_len);
}

OFSL_FIXTURE_EXPORT ofsn_status_t ofsn_direct_string_matrix_bytes(
    ofsn_direct_string_matrix_t* ctx,
    const char* text,
    std::uint64_t text_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) {
  const auto status = validate_call(ctx, text, text_len);
  if (status != OFSN_OK || out_len == nullptr) return status == OFSN_OK ? OFSN_ERR_NULL_PTR : status;
  ++call_count;
  if (equals(text, text_len, "retry")) {
    if (out_buf == nullptr || out_cap == 0) {
      *out_len = 2;
      return OFSN_OK;
    }
    if (out_cap < 4) {
      *out_len = 4;
      return OFSN_ERR_BUFFER_TOO_SMALL;
    }
    const std::uint8_t value[] = {0x00, 0xff, 0x41, 0x00};
    std::memcpy(out_buf, value, sizeof(value));
    *out_len = sizeof(value);
    return OFSN_OK;
  }
  return write_buffer(bytes_of(text, text_len), out_buf, out_cap, out_len);
}

OFSL_FIXTURE_EXPORT ofsn_status_t ofsn_direct_string_matrix_json(
    ofsn_direct_string_matrix_t* ctx,
    const char* text,
    std::uint64_t text_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) {
  const auto status = validate_call(ctx, text, text_len);
  if (status != OFSN_OK) return status;
  ++call_count;
  static const std::string json = R"({"displayName":"汉字"})";
  return write_buffer(
      std::vector<std::uint8_t>(json.begin(), json.end()), out_buf, out_cap, out_len);
}
