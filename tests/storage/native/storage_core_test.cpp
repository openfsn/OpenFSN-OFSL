#include "ofsn_storage.h"
#include "ofsn_alloc.h"
#include "ofsn_random.h"

#include <cassert>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <cstdio>
#include <limits>
#include <vector>

#if defined(_WIN32)
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <bcrypt.h>
#else
#include <fstream>
#endif

extern "C" void* ofsn_alloc(std::uint64_t size) {
  return std::malloc(static_cast<std::size_t>(size));
}

extern "C" void ofsn_free(void* pointer) {
  std::free(pointer);
}

// 聚焦 Core 锚点测试直接接入 OS CSPRNG 作为 ofsn_random_fill 实现。
extern "C" ofsn_status_t ofsn_random_fill(std::uint8_t* out, std::uint64_t out_len) {
  if (out_len == 0) return OFSN_OK;
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
#if defined(_WIN32)
  const NTSTATUS st = BCryptGenRandom(
      nullptr, out, static_cast<ULONG>(out_len), BCRYPT_USE_SYSTEM_PREFERRED_RNG);
  return st == 0 ? OFSN_OK : OFSN_ERR_INTERNAL;
#else
  std::ifstream urandom("/dev/urandom", std::ios::binary);
  urandom.read(reinterpret_cast<char*>(out), static_cast<std::streamsize>(out_len));
  return urandom.good() ? OFSN_OK : OFSN_ERR_INTERNAL;
#endif
}

namespace ofsl::storage {
ofsn_status_t create(
    const ofsn_context_t* context,
    const std::uint8_t* payload,
    std::uint64_t payload_len,
    ofsn_storage_t** out_handle) noexcept;
ofsn_status_t set(
    const ofsn_context_t* context,
    ofsn_storage_t* store,
    const std::uint8_t* key,
    std::uint64_t key_len,
    const std::uint8_t* value,
    std::uint64_t value_len) noexcept;
ofsn_status_t get(
    const ofsn_context_t* context,
    ofsn_storage_t* store,
    const std::uint8_t* key,
    std::uint64_t key_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;
ofsn_status_t remove(
    const ofsn_context_t* context,
    ofsn_storage_t* store,
    const std::uint8_t* key,
    std::uint64_t key_len) noexcept;
ofsn_status_t clear(const ofsn_context_t* context, ofsn_storage_t* store) noexcept;
ofsn_status_t exportSnapshot(
    const ofsn_context_t* context,
    ofsn_storage_t* store,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
ofsn_status_t importSnapshot(
    const ofsn_context_t* context,
    ofsn_storage_t* store,
    const std::uint8_t* snapshot,
    std::uint64_t snapshotLength) noexcept;
ofsn_status_t dispose(ofsn_storage_t* store) noexcept;
ofsn_status_t ownerCleanup() noexcept;
}  // namespace ofsl::storage

namespace {

using Bytes = std::vector<std::uint8_t>;

Bytes passwordPayload() {
  return {0, 0, 0, 3, 'k', 'e', 'y'};
}

const std::uint8_t* dataOrNull(const Bytes& bytes) {
  return bytes.empty() ? nullptr : bytes.data();
}

std::uint8_t* mutableDataOrNull(Bytes& bytes) {
  return bytes.empty() ? nullptr : bytes.data();
}

ofsn_status_t callGet(ofsn_storage_t* store, const Bytes& key, Bytes& value) {
  std::uint64_t required = 0;
  const auto probe = ofsl::storage::get(
      nullptr, store, dataOrNull(key), key.size(), nullptr, 0, &required);
  if (probe != OFSN_OK) return probe;
  value.assign(static_cast<std::size_t>(required), 0);
  return ofsl::storage::get(
      nullptr, store, dataOrNull(key), key.size(), mutableDataOrNull(value), value.size(), &required);
}

}  // namespace

int main() {
  const std::uint8_t smallCarrier = 0x5a;
  const auto overPointerRange = static_cast<std::uint64_t>(
      std::numeric_limits<std::ptrdiff_t>::max()) + std::uint64_t{1};
  std::uint64_t outputLength = 0;

  auto invalidPayload = Bytes{0, 0, 0, 0};
  auto* failed = reinterpret_cast<ofsn_storage_t*>(static_cast<std::uintptr_t>(1));
  assert(ofsl::storage::create(nullptr, invalidPayload.data(), invalidPayload.size(), &failed) == OFSN_ERR_INVALID_ARG);
  assert(failed == nullptr);
  failed = reinterpret_cast<ofsn_storage_t*>(static_cast<std::uintptr_t>(1));
  assert(ofsl::storage::create(nullptr, &smallCarrier, overPointerRange, &failed)
      == OFSN_ERR_RESOURCE_EXHAUSTED);
  assert(failed == nullptr);

  const auto createPayload = passwordPayload();
  ofsn_storage_t* first = nullptr;
  ofsn_storage_t* second = nullptr;
  assert(ofsl::storage::create(nullptr, createPayload.data(), createPayload.size(), &first) == OFSN_OK);
  assert(first != nullptr);
  assert(ofsl::storage::create(nullptr, createPayload.data(), createPayload.size(), &second) == OFSN_OK);
  assert(second != nullptr);
  assert(first != second);

  assert(ofsl::storage::set(nullptr, first, &smallCarrier, overPointerRange, nullptr, 0)
      == OFSN_ERR_RESOURCE_EXHAUSTED);
  assert(ofsl::storage::set(nullptr, first, nullptr, 0, &smallCarrier, overPointerRange)
      == OFSN_ERR_RESOURCE_EXHAUSTED);
  outputLength = 99;
  assert(ofsl::storage::get(
      nullptr, first, &smallCarrier, overPointerRange, nullptr, 0, &outputLength)
      == OFSN_ERR_RESOURCE_EXHAUSTED);
  assert(outputLength == 99);
  assert(ofsl::storage::remove(nullptr, first, &smallCarrier, overPointerRange)
      == OFSN_ERR_RESOURCE_EXHAUSTED);

  const Bytes key{'k'};
  const Bytes value{'v', 0, '2'};
  assert(ofsl::storage::set(
      nullptr, first, key.data(), key.size(), value.data(), value.size()) == OFSN_OK);

  Bytes actual;
  assert(callGet(first, key, actual) == OFSN_OK);
  assert(actual == value);
  const Bytes replacement{'r'};
  assert(ofsl::storage::set(
      nullptr, first, key.data(), key.size(), replacement.data(), replacement.size()) == OFSN_OK);
  assert(callGet(first, key, actual) == OFSN_OK);
  assert(actual == replacement);
  assert(ofsl::storage::set(
      nullptr, first, key.data(), key.size(), value.data(), value.size()) == OFSN_OK);

  std::uint8_t tooSmall[1]{};
  tooSmall[0] = 0xA5U;
  assert(ofsl::storage::get(
      nullptr, first, key.data(), key.size(), tooSmall, sizeof(tooSmall), &outputLength)
      == OFSN_ERR_BUFFER_TOO_SMALL);
  assert(outputLength == value.size());
  assert(tooSmall[0] == 0xA5U);

  const Bytes secondKey{'k', '2'};
  const Bytes secondValue{'s', 'v'};
  assert(ofsl::storage::set(
      nullptr, first, secondKey.data(), secondKey.size(), secondValue.data(), secondValue.size()) == OFSN_OK);

  outputLength = 99;
  assert(ofsl::storage::get(nullptr, first, nullptr, 1, nullptr, 0, &outputLength) == OFSN_ERR_NULL_PTR);
  assert(outputLength == 99);
  assert(callGet(first, key, actual) == OFSN_OK);
  assert(actual == value);
  assert(ofsl::storage::set(
      nullptr, first, nullptr, 1, value.data(), value.size()) == OFSN_ERR_NULL_PTR);
  assert(ofsl::storage::set(
      nullptr, first, key.data(), key.size(), nullptr, 1) == OFSN_ERR_NULL_PTR);
  assert(ofsl::storage::set(nullptr, first, nullptr, 0, value.data(), value.size()) == OFSN_ERR_INVALID_ARG);
  assert(callGet(first, key, actual) == OFSN_OK);
  assert(actual == value);

  const Bytes emptyValueKey{'e'};
  assert(ofsl::storage::set(nullptr, first, emptyValueKey.data(), emptyValueKey.size(), nullptr, 0) == OFSN_OK);
  assert(callGet(first, emptyValueKey, actual) == OFSN_OK);
  assert(actual.empty());
  assert(ofsl::storage::remove(nullptr, first, emptyValueKey.data(), emptyValueKey.size()) == OFSN_OK);

  assert(callGet(second, key, actual) == OFSN_STORAGE_ERR_NOT_FOUND);
  assert(ofsl::storage::remove(nullptr, second, key.data(), key.size()) == OFSN_STORAGE_ERR_NOT_FOUND);
  assert(ofsl::storage::remove(nullptr, first, nullptr, 1) == OFSN_ERR_NULL_PTR);
  assert(callGet(first, key, actual) == OFSN_OK);
  assert(actual == value);
  assert(ofsl::storage::remove(nullptr, first, key.data(), key.size()) == OFSN_OK);
  assert(callGet(first, key, actual) == OFSN_STORAGE_ERR_NOT_FOUND);

  assert(ofsl::storage::set(
      nullptr, first, key.data(), key.size(), value.data(), value.size()) == OFSN_OK);
  assert(ofsl::storage::clear(nullptr, first) == OFSN_OK);
  assert(callGet(first, key, actual) == OFSN_STORAGE_ERR_NOT_FOUND);
  assert(callGet(first, secondKey, actual) == OFSN_STORAGE_ERR_NOT_FOUND);
  assert(callGet(second, key, actual) == OFSN_STORAGE_ERR_NOT_FOUND);

  assert(ofsl::storage::dispose(first) == OFSN_OK);
  assert(ofsl::storage::set(
      nullptr, second, key.data(), key.size(), value.data(), value.size()) == OFSN_OK);
  assert(callGet(second, key, actual) == OFSN_OK);
  assert(actual == value);

  // 验证 exportSnapshot / importSnapshot 锚点两阶段传输与篡改拒绝。
  std::uint64_t snapLen = 0;
  assert(ofsl::storage::exportSnapshot(nullptr, second, nullptr, 0, &snapLen) == OFSN_OK);
  assert(snapLen >= 60);
  Bytes snapshot(static_cast<std::size_t>(snapLen), 0);
  assert(ofsl::storage::exportSnapshot(
      nullptr, second, snapshot.data(), snapshot.size(), &snapLen) == OFSN_OK);
  snapshot.back() ^= 0x01U;
  assert(ofsl::storage::importSnapshot(
      nullptr, second, snapshot.data(), snapshot.size()) == OFSN_STORAGE_ERR_CORRUPT_BLOB);
  snapshot.back() ^= 0x01U;
  assert(ofsl::storage::importSnapshot(
      nullptr, second, snapshot.data(), snapshot.size()) == OFSN_OK);
  assert(callGet(second, key, actual) == OFSN_OK);
  assert(actual == value);

  assert(ofsl::storage::dispose(second) == OFSN_OK);
  assert(ofsl::storage::dispose(second) == OFSN_ERR_NOT_INITIALIZED);
  assert(ofsl::storage::get(nullptr, second, key.data(), key.size(), tooSmall, sizeof(tooSmall), &outputLength)
      == OFSN_ERR_NOT_INITIALIZED);

  ofsn_storage_t* third = nullptr;
  assert(ofsl::storage::create(nullptr, createPayload.data(), createPayload.size(), &third) == OFSN_OK);
  assert(third != nullptr);
  assert(ofsl::storage::set(nullptr, third, key.data(), key.size(), value.data(), value.size()) == OFSN_OK);
  assert(ofsl::storage::ownerCleanup() == OFSN_OK);
  assert(ofsl::storage::ownerCleanup() == OFSN_OK);
  assert(ofsl::storage::set(nullptr, third, key.data(), key.size(), value.data(), value.size())
      == OFSN_ERR_NOT_INITIALIZED);
  assert(ofsl::storage::dispose(third) == OFSN_ERR_NOT_INITIALIZED);

  std::puts("storage v2 Core anchor checks passed");
  return 0;
}
