// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1c-biometrics-keystore
// hardware_keystore Core 实现：独立 L0 代际句柄表、锁分离并发安全、(principalId, alias) 强主体隔离、
// 优先下沉宿主硬件/OS 持久化 PAL（closeKey/ownerCleanup 绝不删持久化键，仅 deleteKey 永久销毁）与
// requireBiometric 真实生物识别会话核验。
#include "hardware_keystore_core.h"
#include "hardware_keystore_botan_fallback.hpp"
#include "hardware_keystore_codec.hpp"
#include "biometric_session_bridge.hpp"

#include "../../pal/hardware_keystore/hardware_keystore_pal.hpp"
#include "../../runtime/ofsn_context_internal.hpp"
#include "../../runtime/ofsn_exception_status.h"
#include "../../runtime/ofsn_l0_security.hpp"

#include <botan/mem_ops.h>

#include <atomic>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <limits>
#include <memory>
#include <mutex>
#include <utility>

namespace ofsl::hardware_keystore {
namespace {

inline constexpr std::size_t kHandleSlotBits = 14U;
inline constexpr std::size_t kMaxStoredKeys = 4096U;

struct KeyRecord final {
  std::mutex opMutex;
  std::atomic<bool> revoked{false};
  bool palBacked = false;
  bool hardwareBacked = false;
  ofsl::pal::hardware_keystore::PalKeyHandle palHandle{};
  ofsl::ofstd::TextStorage alias;
  ofsl::ofstd::TextStorage principalId;
  HardwareKeyAlgorithm algorithm = HardwareKeyAlgorithm::ECDSA_P256;
  bool requireBiometric = false;
  HardwareKeyProtectionLevel protectionLevel = HardwareKeyProtectionLevel::SOFTWARE_ISOLATED;
  std::int64_t createdAtUnixSec = 0;
  ofsl::ofstd::TextStorage publicKeySpkiBase64;
  std::uint64_t signCounter = 0U;
  ofsl::ofstd::ValueStorage<std::uint8_t> privateKeyDer;
  ofsl::ofstd::ValueStorage<std::uint64_t> activeHandles;

  KeyRecord() = default;
  KeyRecord(const KeyRecord&) = delete;
  KeyRecord& operator=(const KeyRecord&) = delete;

  // 仅释放进程内句柄与内存缓存，严禁删除底层磁盘/CNG/TPM 持久化密钥。
  void releaseRuntimeMaterialLocked() noexcept {
    revoked.store(true, std::memory_order_release);
    if (palHandle.opaque != nullptr) {
      ofsl::pal::hardware_keystore::pal_close_key(&palHandle);
    }
    if (!privateKeyDer.empty()) {
      Botan::secure_scrub_memory(privateKeyDer.data(), privateKeyDer.size());
      ofsl::runtime::l0::secure_zero(privateKeyDer.data(), privateKeyDer.size());
      privateKeyDer.clear();
    }
  }

  ~KeyRecord() noexcept {
    revoked.store(true, std::memory_order_release);
    if (palHandle.opaque != nullptr) {
      ofsl::pal::hardware_keystore::pal_close_key(&palHandle);
    }
    if (!privateKeyDer.empty()) {
      Botan::secure_scrub_memory(privateKeyDer.data(), privateKeyDer.size());
      ofsl::runtime::l0::secure_zero(privateKeyDer.data(), privateKeyDer.size());
      privateKeyDer.clear();
    }
  }
};

struct KeySlot final {
  std::shared_ptr<KeyRecord> record;
  explicit KeySlot(std::shared_ptr<KeyRecord> rec) noexcept : record(std::move(rec)) {}
};

using KeyHandleTable = ofsl::runtime::l0::GenerationalHandleTable<std::shared_ptr<KeySlot>, kHandleSlotBits>;

struct KeyRegistry final {
  std::mutex mutex;
  KeyHandleTable handleTable{
      ofsl::runtime::l0::resolveHandleLimit(ofsl::runtime::l0::HandleLimitProfile::OsIoDefault),
      KeyHandleTable::maxPlatformPointerGeneration()};
  ofsl::ofstd::ValueStorage<std::shared_ptr<KeyRecord>> records;
};

KeyRegistry& registry() noexcept {
  static KeyRegistry* const instance = new KeyRegistry();
  return *instance;
}

ofsn_hardware_key_t* encodeHandle(const std::uint64_t id) noexcept {
  return reinterpret_cast<ofsn_hardware_key_t*>(static_cast<std::uintptr_t>(id));
}

std::uint64_t decodeHandle(const ofsn_hardware_key_t* const handle) noexcept {
  if (handle == nullptr) return 0U;
  return static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(handle));
}

bool ctTextEqual(const ofsl::ofstd::TextStorage& a, const char* const b, const std::size_t bLen) noexcept {
  if (a.size() != bLen) return false;
  if (bLen == 0U) return true;
  return ofsl::runtime::l0::ct_equal(a.data(), b, bLen);
}

ofsn_status_t checkContextPermission(
    const ofsn_context_t* const context,
    const char* const scope,
    const std::uint64_t scopeLen,
    bool* const outIsManagedRoute) noexcept {
  if (outIsManagedRoute != nullptr) *outIsManagedRoute = false;
  if (context == nullptr) return OFSN_ERR_PERMISSION_DENIED;
  bool isManaged = false;
  if (ofsn_context_check_authorization_route_v1(context, OFSN_AUTHORIZATION_ROUTE_MANAGED_R1) == OFSN_OK) {
    isManaged = true;
  } else {
    const ofsn_status_t routeSt = ofsn_context_check_authorization_route_v1(
        context, OFSN_AUTHORIZATION_ROUTE_LEGACY_LITERAL);
    if (routeSt != OFSN_OK) return routeSt;
  }
  std::int32_t allowed = 0;
  const ofsn_status_t st = ofsn_context_has_permission(context, scope, scopeLen, &allowed);
  if (st != OFSN_OK) return st;
  if (allowed == 0) return OFSN_ERR_PERMISSION_DENIED;
  if (outIsManagedRoute != nullptr) *outIsManagedRoute = isManaged;
  return OFSN_OK;
}

ofsn_status_t checkPrincipalBinding(
    const ofsn_context_t* const context,
    const bool isManagedRoute,
    const char* const principalId,
    const std::size_t principalLen) noexcept {
  if (context == nullptr || principalId == nullptr || principalLen == 0U) {
    return OFSN_ERR_PERMISSION_DENIED;
  }
  if (isManagedRoute) {
    ofsl::runtime::VerifiedPrincipalIdentityView verified{};
    if (ofsl::runtime::borrowVerifiedPrincipalIdentity(context, &verified) != OFSN_OK) {
      return OFSN_ERR_PERMISSION_DENIED;
    }
    if (verified.subjectId == nullptr || verified.subjectIdLen != principalLen) {
      return OFSN_ERR_PERMISSION_DENIED;
    }
    return ofsl::runtime::l0::ct_equal(verified.subjectId, principalId, principalLen)
        ? OFSN_OK : OFSN_ERR_PERMISSION_DENIED;
  }
  char scopeBuf[320]{};
  static constexpr char kPrefix[] = "secret.principal.";
  constexpr std::size_t kPrefixLen = sizeof(kPrefix) - 1U;
  if (kPrefixLen + principalLen >= sizeof(scopeBuf)) return OFSN_ERR_PERMISSION_DENIED;
  std::memcpy(scopeBuf, kPrefix, kPrefixLen);
  std::memcpy(scopeBuf + kPrefixLen, principalId, principalLen);
  std::int32_t matched = 0;
  const ofsn_status_t st = ofsn_context_has_permission(
      context, scopeBuf, static_cast<std::uint64_t>(kPrefixLen + principalLen), &matched);
  ofsl::runtime::l0::secure_zero(scopeBuf, sizeof(scopeBuf));
  if (st != OFSN_OK) return st;
  return matched != 0 ? OFSN_OK : OFSN_ERR_PERMISSION_DENIED;
}

struct HandleRollbackGuard final {
  KeyHandleTable& table;
  std::uint64_t handleId = 0U;
  HandleRollbackGuard(KeyHandleTable& t, const std::uint64_t id) noexcept : table(t), handleId(id) {}
  HandleRollbackGuard(const HandleRollbackGuard&) = delete;
  HandleRollbackGuard& operator=(const HandleRollbackGuard&) = delete;
  void dismiss() noexcept { handleId = 0U; }
  ~HandleRollbackGuard() noexcept {
    if (handleId != 0U) {
      std::shared_ptr<KeySlot> discarded;
      static_cast<void>(table.release(handleId, &discarded));
    }
  }
};

void removeHandleIdFromRecordLocked(KeyRecord& rec, const std::uint64_t handleId) noexcept {
  for (std::size_t i = 0U; i < rec.activeHandles.size(); ++i) {
    if (rec.activeHandles[i] == handleId) {
      rec.activeHandles[i] = rec.activeHandles.back();
      rec.activeHandles.pop_back();
      return;
    }
  }
}

void releaseRecordHandlesLocked(
    KeyRegistry& reg,
    KeyRecord& rec,
    ofsl::ofstd::ValueStorage<std::shared_ptr<KeySlot>>& outReleased) {
  for (const std::uint64_t h : rec.activeHandles) {
    std::shared_ptr<KeySlot> removed;
    if (reg.handleTable.release(h, &removed) && removed) {
      outReleased.push_back(std::move(removed));
    }
  }
  rec.activeHandles.clear();
}

std::size_t findRecordIndexLocked(
    const KeyRegistry& reg,
    const char* const principalId,
    const std::size_t principalLen,
    const char* const alias,
    const std::size_t aliasLen) noexcept {
  for (std::size_t i = 0U; i < reg.records.size(); ++i) {
    const auto& r = reg.records[i];
    if (r && ctTextEqual(r->principalId, principalId, principalLen)
        && ctTextEqual(r->alias, alias, aliasLen)) {
      return i;
    }
  }
  return (std::numeric_limits<std::size_t>::max)();
}

bool aliasExistsForOtherPrincipalLocked(
    const KeyRegistry& reg,
    const char* const principalId,
    const std::size_t principalLen,
    const char* const alias,
    const std::size_t aliasLen) noexcept {
  for (const auto& r : reg.records) {
    if (r && ctTextEqual(r->alias, alias, aliasLen)
        && !ctTextEqual(r->principalId, principalId, principalLen)) {
      return true;
    }
  }
  return false;
}

void populateRecordFromPalMetadata(
    KeyRecord& rec,
    const ofsl::pal::hardware_keystore::PalKeyHandle& palHandle,
    const ofsl::pal::hardware_keystore::PalKeyMetadata& palMeta) {
  rec.palBacked = true;
  rec.hardwareBacked = palMeta.hardwareBacked;
  rec.palHandle = palHandle;
  rec.alias.assign(palMeta.alias, std::strlen(palMeta.alias));
  rec.principalId.assign(palMeta.principalId, std::strlen(palMeta.principalId));
  rec.algorithm = static_cast<HardwareKeyAlgorithm>(palMeta.algorithm);
  rec.requireBiometric = palMeta.requireBiometric;
  rec.protectionLevel = static_cast<HardwareKeyProtectionLevel>(palMeta.protectionLevel);
  rec.createdAtUnixSec = palMeta.createdAtUnixSec;
  rec.publicKeySpkiBase64.assign(palMeta.publicKeySpkiBase64, std::strlen(palMeta.publicKeySpkiBase64));
  rec.signCounter = palMeta.signCounter;
}

}  // namespace

ofsn_status_t generateKey(
    const ofsn_context_t* const context,
    const std::uint8_t* const options,
    const std::uint64_t options_len,
    ofsn_hardware_key_t** const out_handle) noexcept {
  if (out_handle == nullptr) return OFSN_ERR_NULL_PTR;
  *out_handle = nullptr;

  bool isManagedRoute = false;
  if (const ofsn_status_t permSt = checkContextPermission(context, "secret.keystore.manage", 22U, &isManagedRoute);
      permSt != OFSN_OK) {
    return permSt;
  }

  detail::ParsedGenerateOptions parsed{};
  if (const ofsn_status_t parseSt = detail::parseGenerateOptionsJson(options, options_len, &parsed);
      parseSt != OFSN_OK) {
    return parseSt;
  }
  if (!detail::isValidAlias(parsed.alias, parsed.aliasLen)) return OFSN_HARDWARE_KEYSTORE_ERR_INVALID_ALIAS;
  if (!detail::isValidPrincipalId(parsed.principalId, parsed.principalIdLen)) return OFSN_ERR_INVALID_ARG;
  if (const ofsn_status_t bindSt = checkPrincipalBinding(
          context, isManagedRoute, parsed.principalId, parsed.principalIdLen);
      bindSt != OFSN_OK) {
    return bindSt;
  }
  if (parsed.algorithm != OFSN_HARDWARE_KEYSTORE_HARDWARE_KEY_ALGORITHM_ECDSA_P256
      && parsed.algorithm != OFSN_HARDWARE_KEYSTORE_HARDWARE_KEY_ALGORITHM_ED25519) {
    return OFSN_HARDWARE_KEYSTORE_ERR_UNSUPPORTED_ALGORITHM;
  }
  const auto alg = static_cast<HardwareKeyAlgorithm>(parsed.algorithm);

  KeyRegistry& reg = registry();
  {
    std::lock_guard lock(reg.mutex);
    const std::size_t existingIdx = findRecordIndexLocked(
        reg, parsed.principalId, parsed.principalIdLen, parsed.alias, parsed.aliasLen);
    if (existingIdx != (std::numeric_limits<std::size_t>::max)() && !parsed.overwrite) {
      return OFSN_HARDWARE_KEYSTORE_ERR_KEY_ALREADY_EXISTS;
    }
  }

  ofsl::pal::hardware_keystore::PalGenerateKeyRequest palReq{};
  palReq.alias = parsed.alias;
  palReq.aliasLen = parsed.aliasLen;
  palReq.principalId = parsed.principalId;
  palReq.principalIdLen = parsed.principalIdLen;
  palReq.algorithm = parsed.algorithm;
  palReq.requireBiometric = parsed.requireBiometric;
  palReq.overwrite = parsed.overwrite;

  ofsl::pal::hardware_keystore::PalKeyHandle palHandle{};
  ofsl::pal::hardware_keystore::PalKeyMetadata palMeta{};
  const ofsn_status_t palGenSt = ofsl::pal::hardware_keystore::pal_generate_key(palReq, &palHandle, &palMeta);
  if (palGenSt != OFSN_OK && palGenSt != OFSN_ERR_NOT_SUPPORTED) return palGenSt;

  std::shared_ptr<KeyRecord> newRecord;
  std::shared_ptr<KeySlot> newSlot;
  ofsn_status_t buildStatus = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    newRecord = std::make_shared<KeyRecord>();
    newRecord->activeHandles.reserve(1U);
    if (palGenSt == OFSN_OK) {
      populateRecordFromPalMetadata(*newRecord, palHandle, palMeta);
      palHandle.opaque = nullptr;
    } else {
      ofsl::pal::hardware_keystore::PalKeystoreCapabilities palCaps{};
      if (ofsl::pal::hardware_keystore::probe_keystore_capabilities(&palCaps) != OFSN_OK) {
        buildStatus = OFSN_HARDWARE_KEYSTORE_ERR_KEYSTORE_UNAVAILABLE;
        return;
      }
      newRecord->palBacked = false;
      newRecord->hardwareBacked = palCaps.hardwareBacked;
      newRecord->alias.assign(parsed.alias, parsed.aliasLen);
      newRecord->principalId.assign(parsed.principalId, parsed.principalIdLen);
      newRecord->algorithm = alg;
      newRecord->requireBiometric = parsed.requireBiometric;
      newRecord->protectionLevel = static_cast<HardwareKeyProtectionLevel>(palCaps.protectionLevel);
      newRecord->createdAtUnixSec = ofsl::pal::hardware_keystore::current_unix_seconds();
      buildStatus = botan_detail::generateSessionKeyMaterial(
          alg, &newRecord->privateKeyDer, &newRecord->publicKeySpkiBase64);
      if (buildStatus != OFSN_OK) return;
    }
    newSlot = std::make_shared<KeySlot>(newRecord);
  });
  if (palHandle.opaque != nullptr) ofsl::pal::hardware_keystore::pal_close_key(&palHandle);
  if (exSt != OFSN_OK) return exSt;
  if (buildStatus != OFSN_OK) return buildStatus;

  std::shared_ptr<KeyRecord> replacedRecord;
  ofsl::ofstd::ValueStorage<std::shared_ptr<KeySlot>> retiredSlots;
  std::uint64_t handleId = 0U;
  ofsn_status_t commitStatus = OFSN_OK;
  const ofsn_status_t commitEx = ofsl::runtime::invokeWithExceptionStatus([&]() {
    std::lock_guard lock(reg.mutex);
    const std::size_t existingIdx = findRecordIndexLocked(
        reg, parsed.principalId, parsed.principalIdLen, parsed.alias, parsed.aliasLen);
    if (existingIdx != (std::numeric_limits<std::size_t>::max)()) {
      if (!parsed.overwrite) {
        commitStatus = OFSN_HARDWARE_KEYSTORE_ERR_KEY_ALREADY_EXISTS;
        return;
      }
      retiredSlots.reserve(reg.records[existingIdx]->activeHandles.size());
      handleId = reg.handleTable.allocate(newSlot);
      if (handleId == 0U) { commitStatus = OFSN_ERR_RESOURCE_EXHAUSTED; return; }
      HandleRollbackGuard guard(reg.handleTable, handleId);
      newRecord->activeHandles.push_back(handleId);
      replacedRecord = std::move(reg.records[existingIdx]);
      reg.records[existingIdx] = newRecord;
      releaseRecordHandlesLocked(reg, *replacedRecord, retiredSlots);
      guard.dismiss();
      return;
    }
    if (reg.records.size() >= kMaxStoredKeys) { commitStatus = OFSN_ERR_RESOURCE_EXHAUSTED; return; }
    reg.records.reserve(reg.records.size() + 1U);
    handleId = reg.handleTable.allocate(newSlot);
    if (handleId == 0U) { commitStatus = OFSN_ERR_RESOURCE_EXHAUSTED; return; }
    HandleRollbackGuard guard(reg.handleTable, handleId);
    newRecord->activeHandles.push_back(handleId);
    reg.records.push_back(newRecord);
    guard.dismiss();
  });

  if (replacedRecord) {
    std::lock_guard recLock(replacedRecord->opMutex);
    replacedRecord->releaseRuntimeMaterialLocked();
  }
  retiredSlots.clear();
  replacedRecord.reset();
  if (commitEx != OFSN_OK) return commitEx;
  if (commitStatus != OFSN_OK) return commitStatus;

  *out_handle = encodeHandle(handleId);
  return OFSN_OK;
}

ofsn_status_t openKey(
    const ofsn_context_t* const context,
    const char* const alias,
    const std::uint64_t alias_len,
    const char* const principal_id,
    const std::uint64_t principal_id_len,
    ofsn_hardware_key_t** const out_handle) noexcept {
  if (out_handle == nullptr) return OFSN_ERR_NULL_PTR;
  *out_handle = nullptr;

  bool isManagedRoute = false;
  if (const ofsn_status_t permSt = checkContextPermission(context, "secret.keystore.sign", 20U, &isManagedRoute);
      permSt != OFSN_OK) {
    return permSt;
  }
  if (!detail::isValidAlias(alias, static_cast<std::size_t>(alias_len))) return OFSN_HARDWARE_KEYSTORE_ERR_INVALID_ALIAS;
  if (!detail::isValidPrincipalId(principal_id, static_cast<std::size_t>(principal_id_len))) return OFSN_ERR_INVALID_ARG;
  if (const ofsn_status_t bindSt = checkPrincipalBinding(
          context, isManagedRoute, principal_id, static_cast<std::size_t>(principal_id_len));
      bindSt != OFSN_OK) {
    return bindSt;
  }

  std::uint64_t handleId = 0U;
  bool foundInMemory = false;
  ofsn_status_t status = OFSN_OK;
  KeyRegistry& reg = registry();

  const ofsn_status_t memEx = ofsl::runtime::invokeWithExceptionStatus([&]() {
    std::lock_guard lock(reg.mutex);
    const std::size_t idx = findRecordIndexLocked(
        reg, principal_id, static_cast<std::size_t>(principal_id_len), alias, static_cast<std::size_t>(alias_len));
    if (idx == (std::numeric_limits<std::size_t>::max)()) return;
    const std::shared_ptr<KeyRecord>& rec = reg.records[idx];
    if (!rec || rec->revoked.load(std::memory_order_acquire)) return;
    rec->activeHandles.reserve(rec->activeHandles.size() + 1U);
    auto slot = std::make_shared<KeySlot>(rec);
    handleId = reg.handleTable.allocate(std::move(slot));
    if (handleId == 0U) { status = OFSN_ERR_RESOURCE_EXHAUSTED; foundInMemory = true; return; }
    HandleRollbackGuard guard(reg.handleTable, handleId);
    rec->activeHandles.push_back(handleId);
    guard.dismiss();
    foundInMemory = true;
  });
  if (memEx != OFSN_OK) return memEx;
  if (foundInMemory) {
    if (status != OFSN_OK) return status;
    *out_handle = encodeHandle(handleId);
    return OFSN_OK;
  }

  ofsl::pal::hardware_keystore::PalKeyHandle palHandle{};
  ofsl::pal::hardware_keystore::PalKeyMetadata palMeta{};
  const ofsn_status_t palOpenSt = ofsl::pal::hardware_keystore::pal_open_key(
      alias, static_cast<std::size_t>(alias_len),
      principal_id, static_cast<std::size_t>(principal_id_len),
      &palHandle, &palMeta);

  if (palOpenSt == OFSN_ERR_NOT_SUPPORTED) {
    std::lock_guard lock(reg.mutex);
    return aliasExistsForOtherPrincipalLocked(
               reg, principal_id, static_cast<std::size_t>(principal_id_len),
               alias, static_cast<std::size_t>(alias_len))
        ? OFSN_HARDWARE_KEYSTORE_ERR_PRINCIPAL_MISMATCH
        : OFSN_HARDWARE_KEYSTORE_ERR_KEY_NOT_FOUND;
  }
  if (palOpenSt != OFSN_OK) return palOpenSt;

  std::shared_ptr<KeyRecord> loadedRecord;
  const ofsn_status_t loadEx = ofsl::runtime::invokeWithExceptionStatus([&]() {
    loadedRecord = std::make_shared<KeyRecord>();
    loadedRecord->activeHandles.reserve(1U);
    populateRecordFromPalMetadata(*loadedRecord, palHandle, palMeta);
    palHandle.opaque = nullptr;

    std::lock_guard lock(reg.mutex);
    const std::size_t existingIdx = findRecordIndexLocked(
        reg, principal_id, static_cast<std::size_t>(principal_id_len), alias, static_cast<std::size_t>(alias_len));
    if (existingIdx != (std::numeric_limits<std::size_t>::max)()
        && reg.records[existingIdx]
        && !reg.records[existingIdx]->revoked.load(std::memory_order_acquire)) {
      const std::shared_ptr<KeyRecord>& rec = reg.records[existingIdx];
      rec->activeHandles.reserve(rec->activeHandles.size() + 1U);
      auto slot = std::make_shared<KeySlot>(rec);
      handleId = reg.handleTable.allocate(std::move(slot));
      if (handleId == 0U) { status = OFSN_ERR_RESOURCE_EXHAUSTED; return; }
      HandleRollbackGuard guard(reg.handleTable, handleId);
      rec->activeHandles.push_back(handleId);
      guard.dismiss();
      return;
    }
    if (reg.records.size() >= kMaxStoredKeys) { status = OFSN_ERR_RESOURCE_EXHAUSTED; return; }
    reg.records.reserve(reg.records.size() + 1U);
    auto slot = std::make_shared<KeySlot>(loadedRecord);
    handleId = reg.handleTable.allocate(std::move(slot));
    if (handleId == 0U) { status = OFSN_ERR_RESOURCE_EXHAUSTED; return; }
    HandleRollbackGuard guard(reg.handleTable, handleId);
    loadedRecord->activeHandles.push_back(handleId);
    reg.records.push_back(loadedRecord);
    guard.dismiss();
  });
  if (palHandle.opaque != nullptr) ofsl::pal::hardware_keystore::pal_close_key(&palHandle);
  if (loadEx != OFSN_OK) return loadEx;
  if (status != OFSN_OK) return status;

  *out_handle = encodeHandle(handleId);
  return OFSN_OK;
}

ofsn_status_t getPublicKey(
    const ofsn_context_t* const context,
    ofsn_hardware_key_t* const key,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0U;
  if (out_buf == nullptr && out_cap != 0U) return OFSN_ERR_NULL_PTR;
  if (key == nullptr) return OFSN_ERR_NOT_INITIALIZED;

  bool isManagedRoute = false;
  if (const ofsn_status_t permSt = checkContextPermission(context, "secret.keystore.sign", 20U, &isManagedRoute);
      permSt != OFSN_OK) {
    return permSt;
  }

  std::shared_ptr<KeySlot> slot;
  {
    const std::uint64_t handleId = decodeHandle(key);
    KeyRegistry& reg = registry();
    std::lock_guard lock(reg.mutex);
    auto* const entry = reg.handleTable.borrow(handleId);
    if (entry != nullptr) slot = *entry;
  }
  if (!slot || !slot->record) return OFSN_ERR_NOT_INITIALIZED;

  HardwareKeyPublicInfo info{};
  ofsn_status_t status = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    std::lock_guard recLock(slot->record->opMutex);
    if (slot->record->revoked.load(std::memory_order_acquire)) {
      status = OFSN_HARDWARE_KEYSTORE_ERR_KEY_NOT_FOUND;
      return;
    }
    if (const ofsn_status_t bindSt = checkPrincipalBinding(
            context, isManagedRoute, slot->record->principalId.data(), slot->record->principalId.size());
        bindSt != OFSN_OK) {
      status = bindSt;
      return;
    }
    if (slot->record->palBacked && slot->record->palHandle.opaque != nullptr) {
      ofsl::pal::hardware_keystore::PalKeyMetadata fresh{};
      if (ofsl::pal::hardware_keystore::pal_get_public_info(slot->record->palHandle, &fresh) == OFSN_OK) {
        slot->record->protectionLevel = static_cast<HardwareKeyProtectionLevel>(fresh.protectionLevel);
        slot->record->createdAtUnixSec = fresh.createdAtUnixSec;
        slot->record->publicKeySpkiBase64.assign(
            fresh.publicKeySpkiBase64, std::strlen(fresh.publicKeySpkiBase64));
      }
    }
    info.alias = slot->record->alias;
    info.principalId = slot->record->principalId;
    info.algorithm = slot->record->algorithm;
    info.publicKeySpkiBase64 = slot->record->publicKeySpkiBase64;
    info.exportable = false;
    info.requireBiometric = slot->record->requireBiometric;
    info.protectionLevel = slot->record->protectionLevel;
    info.createdAtUnixSec = slot->record->createdAtUnixSec;
  });
  if (exSt != OFSN_OK) return exSt;
  if (status != OFSN_OK) return status;

  return detail::encodePublicInfoJson(info, out_buf, out_cap, out_len);
}

ofsn_status_t sign(
    const ofsn_context_t* const context,
    ofsn_hardware_key_t* const key,
    const std::uint8_t* const payload,
    const std::uint64_t payload_len,
    const std::uint8_t* const options,
    const std::uint64_t options_len,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0U;
  if (out_buf == nullptr && out_cap != 0U) return OFSN_ERR_NULL_PTR;
  if (key == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  if (payload == nullptr && payload_len != 0U) return OFSN_ERR_NULL_PTR;
  if (payload_len > detail::kMaxPayloadBytes) return OFSN_HARDWARE_KEYSTORE_ERR_PAYLOAD_TOO_LARGE;

  bool isManagedRoute = false;
  if (const ofsn_status_t permSt = checkContextPermission(context, "secret.keystore.sign", 20U, &isManagedRoute);
      permSt != OFSN_OK) {
    return permSt;
  }

  detail::ParsedSignOptions signOpts{};
  if (const ofsn_status_t optSt = detail::parseSignOptionsJson(options, options_len, &signOpts);
      optSt != OFSN_OK) {
    return optSt;
  }

  std::shared_ptr<KeySlot> slot;
  {
    const std::uint64_t handleId = decodeHandle(key);
    KeyRegistry& reg = registry();
    std::lock_guard lock(reg.mutex);
    auto* const entry = reg.handleTable.borrow(handleId);
    if (entry != nullptr) slot = *entry;
  }
  if (!slot || !slot->record) return OFSN_ERR_NOT_INITIALIZED;

  const bool sizeProbeOnly = (out_buf == nullptr && out_cap == 0U);
  ofsn_status_t status = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    std::lock_guard recLock(slot->record->opMutex);
    const bool invalidRuntime = slot->record->revoked.load(std::memory_order_acquire)
        || (slot->record->palBacked ? (slot->record->palHandle.opaque == nullptr)
                                    : slot->record->privateKeyDer.empty());
    if (invalidRuntime) { status = OFSN_ERR_NOT_INITIALIZED; return; }
    if (const ofsn_status_t bindSt = checkPrincipalBinding(
            context, isManagedRoute, slot->record->principalId.data(), slot->record->principalId.size());
        bindSt != OFSN_OK) {
      status = bindSt;
      return;
    }

    // 真实核验 options.sessionContext 对应的未过期已验证生物识别会话或绑定摘要。
    if (slot->record->requireBiometric) {
      const bool allowPin = signOpts.hasAllowDevicePinFallback && signOpts.allowDevicePinFallback;
      const bool sessionValid = signOpts.hasSessionContext
          && ofsl::biometric_session::verifyActiveSession(
              slot->record->principalId.data(), slot->record->principalId.size(),
              slot->record->alias.data(), slot->record->alias.size(),
              signOpts.sessionContext, signOpts.sessionContextLen,
              allowPin, ofsl::pal::hardware_keystore::current_unix_seconds());
      if (!sessionValid) {
        status = OFSN_HARDWARE_KEYSTORE_ERR_BIOMETRIC_REQUIRED;
        return;
      }
    }

    if (slot->record->signCounter == (std::numeric_limits<std::uint64_t>::max)()) {
      status = OFSN_ERR_RESOURCE_EXHAUSTED;
      return;
    }
    if (sizeProbeOnly) { *out_len = 256U; status = OFSN_OK; return; }

    HardwareKeySignResult signResult{};
    signResult.algorithm = slot->record->algorithm;

    if (slot->record->palBacked) {
      std::uint8_t sigBuf[128]{};
      std::size_t sigLen = 0U;
      std::uint64_t persistedCounter = 0U;
      const ofsn_status_t palSignSt = ofsl::pal::hardware_keystore::pal_sign(
          slot->record->palHandle, payload, static_cast<std::size_t>(payload_len),
          sigBuf, sizeof(sigBuf), &sigLen, &persistedCounter);
      if (palSignSt != OFSN_OK || sigLen == 0U) {
        ofsl::runtime::l0::secure_zero(sigBuf, sizeof(sigBuf));
        status = (palSignSt == OFSN_ERR_RESOURCE_EXHAUSTED)
            ? OFSN_ERR_RESOURCE_EXHAUSTED : OFSN_HARDWARE_KEYSTORE_ERR_SIGN_FAILED;
        return;
      }
      signResult.signCounter = persistedCounter;
      detail::encodeLowerHex(sigBuf, sigLen, signResult.signatureHex);
      ofsl::runtime::l0::secure_zero(sigBuf, sizeof(sigBuf));
      slot->record->signCounter = persistedCounter;
      status = detail::encodeSignResultJson(signResult, out_buf, out_cap, out_len);
      return;
    }

    ofsl::ofstd::ValueStorage<std::uint8_t> rawSig;
    const ofsn_status_t signSt = botan_detail::signWithSessionKeyMaterial(
        slot->record->algorithm, slot->record->privateKeyDer,
        payload, static_cast<std::size_t>(payload_len), &rawSig);
    if (signSt != OFSN_OK || rawSig.empty()) {
      status = OFSN_HARDWARE_KEYSTORE_ERR_SIGN_FAILED;
      return;
    }
    signResult.signCounter = slot->record->signCounter + 1U;
    detail::encodeLowerHex(rawSig.data(), rawSig.size(), signResult.signatureHex);
    ofsl::runtime::l0::secure_zero(rawSig.data(), rawSig.size());
    status = detail::encodeSignResultJson(signResult, out_buf, out_cap, out_len);
    if (status == OFSN_OK) slot->record->signCounter = signResult.signCounter;
  });
  return exSt != OFSN_OK ? exSt : status;
}

ofsn_status_t verify(
    const char* const public_key_spki_base64,
    const std::uint64_t public_key_spki_base64_len,
    const std::int32_t algorithm,
    const std::uint8_t* const payload,
    const std::uint64_t payload_len,
    const char* const signature_hex,
    const std::uint64_t signature_hex_len,
    std::uint8_t* const out_buf,
    const std::uint64_t out_cap,
    std::uint64_t* const out_len) noexcept {
  if (out_len == nullptr) return OFSN_ERR_NULL_PTR;
  *out_len = 0U;
  if (out_buf == nullptr && out_cap != 0U) return OFSN_ERR_NULL_PTR;
  if (public_key_spki_base64 == nullptr && public_key_spki_base64_len != 0U) return OFSN_ERR_NULL_PTR;
  if (payload == nullptr && payload_len != 0U) return OFSN_ERR_NULL_PTR;
  if (signature_hex == nullptr && signature_hex_len != 0U) return OFSN_ERR_NULL_PTR;
  if (payload_len > detail::kMaxPayloadBytes) return OFSN_HARDWARE_KEYSTORE_ERR_PAYLOAD_TOO_LARGE;
  if (algorithm != OFSN_HARDWARE_KEYSTORE_HARDWARE_KEY_ALGORITHM_ECDSA_P256
      && algorithm != OFSN_HARDWARE_KEYSTORE_HARDWARE_KEY_ALGORITHM_ED25519) {
    return OFSN_HARDWARE_KEYSTORE_ERR_UNSUPPORTED_ALGORITHM;
  }
  return botan_detail::verifySignatureOffline(
      public_key_spki_base64, public_key_spki_base64_len, algorithm,
      payload, payload_len, signature_hex, signature_hex_len, out_buf, out_cap, out_len);
}

ofsn_status_t deleteKey(
    const ofsn_context_t* const context,
    const char* const alias,
    const std::uint64_t alias_len,
    const char* const principal_id,
    const std::uint64_t principal_id_len,
    std::int32_t* const out_value) noexcept {
  if (out_value == nullptr) return OFSN_ERR_NULL_PTR;
  *out_value = 0;

  bool isManagedRoute = false;
  if (const ofsn_status_t permSt = checkContextPermission(context, "secret.keystore.manage", 22U, &isManagedRoute);
      permSt != OFSN_OK) {
    return permSt;
  }
  if (!detail::isValidAlias(alias, static_cast<std::size_t>(alias_len))) return OFSN_HARDWARE_KEYSTORE_ERR_INVALID_ALIAS;
  if (!detail::isValidPrincipalId(principal_id, static_cast<std::size_t>(principal_id_len))) return OFSN_ERR_INVALID_ARG;
  if (const ofsn_status_t bindSt = checkPrincipalBinding(
          context, isManagedRoute, principal_id, static_cast<std::size_t>(principal_id_len));
      bindSt != OFSN_OK) {
    return bindSt;
  }

  std::shared_ptr<KeyRecord> removedRecord;
  ofsl::ofstd::ValueStorage<std::shared_ptr<KeySlot>> releasedSlots;
  bool memOtherPrincipalConflict = false;
  KeyRegistry& reg = registry();

  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    std::lock_guard lock(reg.mutex);
    const std::size_t idx = findRecordIndexLocked(
        reg, principal_id, static_cast<std::size_t>(principal_id_len), alias, static_cast<std::size_t>(alias_len));
    if (idx == (std::numeric_limits<std::size_t>::max)()) {
      memOtherPrincipalConflict = aliasExistsForOtherPrincipalLocked(
          reg, principal_id, static_cast<std::size_t>(principal_id_len), alias, static_cast<std::size_t>(alias_len));
      return;
    }
    removedRecord = std::move(reg.records[idx]);
    reg.records[idx] = std::move(reg.records.back());
    reg.records.pop_back();
    releaseRecordHandlesLocked(reg, *removedRecord, releasedSlots);
  });

  if (removedRecord) {
    std::lock_guard recLock(removedRecord->opMutex);
    removedRecord->releaseRuntimeMaterialLocked();
  }
  releasedSlots.clear();
  if (exSt != OFSN_OK) return exSt;

  bool palDeleted = false;
  const ofsn_status_t palDelSt = ofsl::pal::hardware_keystore::pal_delete_key(
      alias, static_cast<std::size_t>(alias_len),
      principal_id, static_cast<std::size_t>(principal_id_len),
      &palDeleted);
  if (palDelSt == OFSN_ERR_NOT_SUPPORTED) {
    if (!removedRecord && memOtherPrincipalConflict) return OFSN_HARDWARE_KEYSTORE_ERR_PRINCIPAL_MISMATCH;
    *out_value = removedRecord ? 1 : 0;
    return OFSN_OK;
  }
  if (palDelSt != OFSN_OK) return palDelSt;
  if (!removedRecord && !palDeleted && memOtherPrincipalConflict) return OFSN_HARDWARE_KEYSTORE_ERR_PRINCIPAL_MISMATCH;
  *out_value = (removedRecord || palDeleted) ? 1 : 0;
  return OFSN_OK;
}

ofsn_status_t closeKey(ofsn_hardware_key_t* const key) noexcept {
  if (key == nullptr) return OFSN_OK;
  const std::uint64_t handleId = decodeHandle(key);
  std::shared_ptr<KeySlot> removedSlot;
  std::shared_ptr<KeyRecord> detachedPalRecord;
  {
    KeyRegistry& reg = registry();
    std::lock_guard lock(reg.mutex);
    if (reg.handleTable.release(handleId, &removedSlot) && removedSlot && removedSlot->record) {
      KeyRecord& rec = *removedSlot->record;
      removeHandleIdFromRecordLocked(rec, handleId);
      if (rec.palBacked && rec.activeHandles.empty()) {
        for (std::size_t i = 0U; i < reg.records.size(); ++i) {
          if (reg.records[i].get() == &rec) {
            detachedPalRecord = std::move(reg.records[i]);
            reg.records[i] = std::move(reg.records.back());
            reg.records.pop_back();
            break;
          }
        }
      }
    }
  }
  if (detachedPalRecord) {
    std::lock_guard recLock(detachedPalRecord->opMutex);
    detachedPalRecord->releaseRuntimeMaterialLocked();
  }
  removedSlot.reset();
  detachedPalRecord.reset();
  return OFSN_OK;
}

ofsn_status_t ownerCleanup() noexcept {
  ofsl::ofstd::ValueStorage<std::shared_ptr<KeyRecord>> drainedRecords;
  ofsl::ofstd::ValueStorage<std::shared_ptr<KeySlot>> drainedSlots;
  KeyRegistry& reg = registry();
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    std::lock_guard lock(reg.mutex);
    drainedRecords.swap(reg.records);
    for (auto& rec : drainedRecords) {
      if (rec) releaseRecordHandlesLocked(reg, *rec, drainedSlots);
    }
  });

  // 仅释放进程内句柄与内存缓存，严禁删除磁盘/CNG/TPM 持久化密钥。
  for (auto& rec : drainedRecords) {
    if (!rec) continue;
    std::lock_guard recLock(rec->opMutex);
    rec->releaseRuntimeMaterialLocked();
  }
  drainedSlots.clear();
  drainedRecords.clear();
  ofsl::biometric_session::clearAllSessions();

  static_cast<void>(ofsl::pal::hardware_keystore::pal_owner_cleanup());
  static_cast<void>(exSt);
  return OFSN_OK;
}

}  // namespace ofsl::hardware_keystore
