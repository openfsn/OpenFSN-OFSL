// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1c-biometrics-keystore
// Windows 不可导出硬件密钥库 PAL 生命周期编排：
// ECDSA_P256 优先走 Microsoft Platform Crypto Provider (TPM_OR_TEE, hardwareBacked=true)，
// 不可用时回落 Microsoft Software Key Storage Provider (OS_KEYSTORE, hardwareBacked=false)；
// ED25519 由 Botan 生成私钥并通过 DPAPI CryptProtectData 加密原子落盘（OS_KEYSTORE）。
// overwrite=true 采用“先建新代际密钥并原子替换元数据、最后再删旧密钥”策略，防止新键失败破坏旧键。
#include "hardware_keystore_windows_cng.hpp"

#include <ctime>
#include <limits>
#include <mutex>
#include <string>
#include <vector>

namespace ofsl::pal::hardware_keystore {
namespace {

#if defined(_WIN32)
using namespace win_detail;

struct WindowsPalKeyImpl final {
  std::mutex opMutex;
  PalKeyMetadata meta{};
  std::wstring metaPath;
  std::wstring blobPath;
  std::wstring cngKeyNameW;
  std::string providerKeyNameUtf8;
};
#endif

}  // namespace

ofsn_status_t probe_keystore_capabilities(PalKeystoreCapabilities* const out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  *out = PalKeystoreCapabilities{};
#if defined(_WIN32)
  WinCryptoApis& api = winApis();
  bool pcpOk = false, kspOk = false;
  if (api.ncryptReady()) {
    {
      std::lock_guard<std::mutex> lock(pcpHardwareMutex());
      NcryptHandle hPcp = 0U;
      if (api.openProvider(&hPcp, kProviderPcp, 0UL) == ERROR_SUCCESS && hPcp != 0U) {
        pcpOk = true;
        api.freeObject(hPcp);
      }
    }
    NcryptHandle hKsp = 0U;
    if (api.openProvider(&hKsp, kProviderKsp, 0UL) == ERROR_SUCCESS && hKsp != 0U) {
      kspOk = true;
      api.freeObject(hKsp);
    }
  }
  out->platformProviderAvailable = pcpOk;
  out->osKeystoreAvailable = kspOk || api.dpapiReady();
  if (pcpOk) {
    out->hardwareBacked = true;
    out->protectionLevel = OFSN_HARDWARE_KEYSTORE_HARDWARE_KEY_PROTECTION_LEVEL_TPM_OR_TEE;
    detail::copyText(out->storageClass, sizeof(out->storageClass), "WINDOWS_CNG_PCP_TPM2");
    detail::copyText(out->detail, sizeof(out->detail), "Windows CNG PCP (TPM 2.0) persistent non-exportable store active");
  } else if (kspOk) {
    out->hardwareBacked = false;
    out->protectionLevel = OFSN_HARDWARE_KEYSTORE_HARDWARE_KEY_PROTECTION_LEVEL_OS_KEYSTORE;
    detail::copyText(out->storageClass, sizeof(out->storageClass), "WINDOWS_CNG_KSP_DPAPI");
    detail::copyText(out->detail, sizeof(out->detail), "Windows CNG KSP + DPAPI persistent store active");
  } else {
    out->hardwareBacked = false;
    out->protectionLevel = OFSN_HARDWARE_KEYSTORE_HARDWARE_KEY_PROTECTION_LEVEL_SOFTWARE_ISOLATED;
    detail::copyText(out->storageClass, sizeof(out->storageClass), "WINDOWS_ISOLATED_NON_EXPORTABLE");
    detail::copyText(out->detail, sizeof(out->detail), "Windows CNG unavailable; process-isolated fallback active");
  }
  return OFSN_OK;
#else
  detail::copyText(out->storageClass, sizeof(out->storageClass), "UNSUPPORTED_HOST");
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t probe_keystore_protection_level(std::int32_t* const out_level) noexcept {
  if (out_level == nullptr) return OFSN_ERR_NULL_PTR;
  PalKeystoreCapabilities caps{};
  const ofsn_status_t st = probe_keystore_capabilities(&caps);
  *out_level = caps.protectionLevel;
  return st;
}

std::int64_t current_unix_seconds() noexcept {
  const std::time_t now = std::time(nullptr);
  return now > 0 ? static_cast<std::int64_t>(now) : 0;
}

ofsn_status_t pal_owner_cleanup() noexcept { return OFSN_OK; }

ofsn_status_t pal_generate_key(
    const PalGenerateKeyRequest& req,
    PalKeyHandle* const out_handle,
    PalKeyMetadata* const out_meta) noexcept {
  if (out_handle == nullptr || out_meta == nullptr) return OFSN_ERR_NULL_PTR;
  out_handle->opaque = nullptr;
  *out_meta = PalKeyMetadata{};
#if defined(_WIN32)
  ofsn_status_t status = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    std::wstring dir;
    bool isCustomDir = false;
    if (!resolveStorageDirectory(dir, &isCustomDir)) {
      status = OFSN_HARDWARE_KEYSTORE_ERR_KEYSTORE_UNAVAILABLE;
      return;
    }
    std::string keyId, aliasTag16;
    detail::deriveStorageAndAliasIds(req.principalId, req.principalIdLen, req.alias, req.aliasLen, keyId, aliasTag16);
    const std::wstring metaPath = buildEntryPath(dir, aliasTag16, keyId, ".meta.json");

    std::vector<std::uint8_t> existingRaw;
    detail::PersistedMetaRecord oldPm{};
    const bool hasOld = readFileAll(metaPath, existingRaw, 16'384U) && detail::parsePersistedMeta(existingRaw, oldPm);
    if (hasOld && !req.overwrite) {
      status = OFSN_HARDWARE_KEYSTORE_ERR_KEY_ALREADY_EXISTS;
      return;
    }

    // M-3 原子覆盖：使用唯一代际后缀创建新 CNG 键或新 DPAPI 密文文件，不预先销毁旧键。
    const std::string genTag = generateWinGenTag();
    const std::string cngNameUtf8 = deriveCngKeyName(
        dir, isCustomDir, keyId, req.principalId, req.principalIdLen, req.alias, req.aliasLen, genTag);
    const std::string dpapiFileName = "a-" + aliasTag16 + "-" + keyId + ".g" + genTag + ".key.bin";
    const std::wstring newBlobPath = resolveDpapiBlobPath(dir, aliasTag16, keyId, dpapiFileName);

    std::wstring cngNameW;
    if (!utf8ToWide(cngNameUtf8.c_str(), cngNameUtf8.size(), cngNameW)) {
      status = OFSN_ERR_INVALID_ARG;
      return;
    }

    detail::PersistedMetaRecord pm{};
    detail::copyText(pm.meta.alias, sizeof(pm.meta.alias), std::string(req.alias, req.aliasLen).c_str());
    detail::copyText(pm.meta.principalId, sizeof(pm.meta.principalId), std::string(req.principalId, req.principalIdLen).c_str());
    pm.meta.algorithm = req.algorithm;
    pm.meta.createdAtUnixSec = current_unix_seconds();
    pm.meta.signCounter = 0U;
    pm.meta.requireBiometric = req.requireBiometric;
    detail::copyText(pm.meta.storageKeyId, sizeof(pm.meta.storageKeyId), keyId.c_str());

    std::string spkiB64;
    if (req.algorithm == OFSN_HARDWARE_KEYSTORE_HARDWARE_KEY_ALGORITHM_ECDSA_P256) {
      pm.providerKeyName = cngNameUtf8;
      if (!createCngPersistedEcdsaP256(
              cngNameW, pm.meta.providerKind, pm.meta.protectionLevel, pm.meta.hardwareBacked, spkiB64)) {
        status = OFSN_HARDWARE_KEYSTORE_ERR_KEYSTORE_UNAVAILABLE;
        return;
      }
    } else if (req.algorithm == OFSN_HARDWARE_KEYSTORE_HARDWARE_KEY_ALGORITHM_ED25519) {
      pm.providerKeyName = dpapiFileName;
      if (!createDpapiPersistedEd25519(newBlobPath, keyId, spkiB64)) {
        status = OFSN_HARDWARE_KEYSTORE_ERR_KEYSTORE_UNAVAILABLE;
        return;
      }
      pm.meta.providerKind = static_cast<std::int32_t>(PalKeyProviderKind::WINDOWS_DPAPI_FILE);
      pm.meta.protectionLevel = OFSN_HARDWARE_KEYSTORE_HARDWARE_KEY_PROTECTION_LEVEL_OS_KEYSTORE;
      pm.meta.hardwareBacked = false;
    } else {
      status = OFSN_HARDWARE_KEYSTORE_ERR_UNSUPPORTED_ALGORITHM;
      return;
    }

    detail::copyText(pm.meta.publicKeySpkiBase64, sizeof(pm.meta.publicKeySpkiBase64), spkiB64.c_str());
    const std::string metaJson = detail::serializePersistedMeta(pm);
    if (!writeFileAtomic(metaPath, reinterpret_cast<const std::uint8_t*>(metaJson.data()), metaJson.size())) {
      cleanupPersistedArtifactBestEffort(dir, aliasTag16, keyId, pm);
      status = OFSN_HARDWARE_KEYSTORE_ERR_KEYSTORE_UNAVAILABLE;
      return;
    }
    if (hasOld && oldPm.providerKeyName != pm.providerKeyName) {
      cleanupPersistedArtifactBestEffort(dir, aliasTag16, keyId, oldPm);
    }

    auto* const impl = new WindowsPalKeyImpl();
    impl->meta = pm.meta;
    impl->metaPath = metaPath;
    impl->blobPath = newBlobPath;
    impl->cngKeyNameW = std::move(cngNameW);
    impl->providerKeyNameUtf8 = std::move(pm.providerKeyName);
    out_handle->opaque = impl;
    *out_meta = pm.meta;
  });
  return exSt == OFSN_OK ? status : exSt;
#else
  static_cast<void>(req);
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t pal_open_key(
    const char* const alias, const std::size_t alias_len,
    const char* const principal_id, const std::size_t principal_id_len,
    PalKeyHandle* const out_handle, PalKeyMetadata* const out_meta) noexcept {
  if (out_handle == nullptr || out_meta == nullptr) return OFSN_ERR_NULL_PTR;
  out_handle->opaque = nullptr;
  *out_meta = PalKeyMetadata{};
#if defined(_WIN32)
  ofsn_status_t status = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    std::wstring dir;
    bool isCustomDir = false;
    if (!resolveStorageDirectory(dir, &isCustomDir)) {
      status = OFSN_HARDWARE_KEYSTORE_ERR_KEYSTORE_UNAVAILABLE;
      return;
    }
    std::string keyId, aliasTag16;
    detail::deriveStorageAndAliasIds(principal_id, principal_id_len, alias, alias_len, keyId, aliasTag16);
    const std::wstring metaPath = buildEntryPath(dir, aliasTag16, keyId, ".meta.json");

    std::vector<std::uint8_t> raw;
    if (!readFileAll(metaPath, raw, 16'384U)) {
      status = hasPersistedAliasConflict(dir, aliasTag16, alias, alias_len, principal_id, principal_id_len)
          ? OFSN_HARDWARE_KEYSTORE_ERR_PRINCIPAL_MISMATCH : OFSN_HARDWARE_KEYSTORE_ERR_KEY_NOT_FOUND;
      return;
    }
    detail::PersistedMetaRecord pm{};
    if (!detail::parsePersistedMeta(raw, pm)) {
      status = OFSN_HARDWARE_KEYSTORE_ERR_KEY_NOT_FOUND;
      return;
    }

    std::wstring cngKeyW;
    std::wstring blobPath = resolveDpapiBlobPath(dir, aliasTag16, keyId, pm.providerKeyName);
    if (pm.meta.providerKind == static_cast<std::int32_t>(PalKeyProviderKind::WINDOWS_CNG_PCP)
        || pm.meta.providerKind == static_cast<std::int32_t>(PalKeyProviderKind::WINDOWS_CNG_KSP)) {
      WinCryptoApis& api = winApis();
      if (!api.ncryptReady() || !utf8ToWide(pm.providerKeyName.c_str(), pm.providerKeyName.size(), cngKeyW)) {
        status = OFSN_HARDWARE_KEYSTORE_ERR_KEYSTORE_UNAVAILABLE;
        return;
      }
      const bool isPcp = (pm.meta.providerKind == static_cast<std::int32_t>(PalKeyProviderKind::WINDOWS_CNG_PCP));
      std::unique_lock<std::mutex> pcpLock(pcpHardwareMutex(), std::defer_lock);
      if (isPcp) pcpLock.lock();
      NcryptHandle hProv = 0U, hKey = 0U;
      if (api.openProvider(&hProv, isPcp ? kProviderPcp : kProviderKsp, 0UL) != ERROR_SUCCESS || hProv == 0U) {
        status = OFSN_HARDWARE_KEYSTORE_ERR_KEYSTORE_UNAVAILABLE;
        return;
      }
      const LONG st = api.openKey(hProv, &hKey, cngKeyW.c_str(), 0UL, 0UL);
      if (hKey != 0U) api.freeObject(hKey);
      api.freeObject(hProv);
      if (st != ERROR_SUCCESS) {
        status = OFSN_HARDWARE_KEYSTORE_ERR_KEY_NOT_FOUND;
        return;
      }
    } else if (pm.meta.providerKind == static_cast<std::int32_t>(PalKeyProviderKind::WINDOWS_DPAPI_FILE)) {
      const DWORD attr = GetFileAttributesW(blobPath.c_str());
      if (attr == INVALID_FILE_ATTRIBUTES || (attr & FILE_ATTRIBUTE_DIRECTORY) != 0U) {
        status = OFSN_HARDWARE_KEYSTORE_ERR_KEY_NOT_FOUND;
        return;
      }
    } else {
      status = OFSN_HARDWARE_KEYSTORE_ERR_KEY_NOT_FOUND;
      return;
    }

    auto* const impl = new WindowsPalKeyImpl();
    impl->meta = pm.meta;
    impl->metaPath = metaPath;
    impl->blobPath = std::move(blobPath);
    impl->cngKeyNameW = std::move(cngKeyW);
    impl->providerKeyNameUtf8 = std::move(pm.providerKeyName);
    out_handle->opaque = impl;
    *out_meta = pm.meta;
  });
  return exSt == OFSN_OK ? status : exSt;
#else
  static_cast<void>(alias); static_cast<void>(alias_len);
  static_cast<void>(principal_id); static_cast<void>(principal_id_len);
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t pal_get_public_info(const PalKeyHandle& handle, PalKeyMetadata* const out_meta) noexcept {
  if (out_meta == nullptr) return OFSN_ERR_NULL_PTR;
  *out_meta = PalKeyMetadata{};
#if defined(_WIN32)
  if (handle.opaque == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  auto* const impl = static_cast<WindowsPalKeyImpl*>(handle.opaque);
  std::lock_guard<std::mutex> lock(impl->opMutex);
  *out_meta = impl->meta;
  return OFSN_OK;
#else
  static_cast<void>(handle);
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t pal_sign(
    const PalKeyHandle& handle,
    const std::uint8_t* const payload, const std::size_t payload_len,
    std::uint8_t* const out_sig, const std::size_t out_sig_cap,
    std::size_t* const out_sig_len, std::uint64_t* const out_new_sign_counter) noexcept {
  if (out_sig == nullptr || out_sig_len == nullptr || out_new_sign_counter == nullptr) return OFSN_ERR_NULL_PTR;
  *out_sig_len = 0U;
  *out_new_sign_counter = 0U;
#if defined(_WIN32)
  if (handle.opaque == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  auto* const impl = static_cast<WindowsPalKeyImpl*>(handle.opaque);
  ofsn_status_t status = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    std::lock_guard<std::mutex> lock(impl->opMutex);
    std::vector<std::uint8_t> diskRaw;
    detail::PersistedMetaRecord diskPm{};
    if (readFileAll(impl->metaPath, diskRaw, 16'384U) && detail::parsePersistedMeta(diskRaw, diskPm)
        && diskPm.meta.signCounter > impl->meta.signCounter) {
      impl->meta.signCounter = diskPm.meta.signCounter;
    }
    if (impl->meta.signCounter == (std::numeric_limits<std::uint64_t>::max)()) {
      status = OFSN_ERR_RESOURCE_EXHAUSTED;
      return;
    }

    if (impl->meta.providerKind == static_cast<std::int32_t>(PalKeyProviderKind::WINDOWS_CNG_PCP)
        || impl->meta.providerKind == static_cast<std::int32_t>(PalKeyProviderKind::WINDOWS_CNG_KSP)) {
      const bool isPcp = (impl->meta.providerKind == static_cast<std::int32_t>(PalKeyProviderKind::WINDOWS_CNG_PCP));
      status = signWithCngEcdsaP256(isPcp, impl->cngKeyNameW, payload, payload_len, out_sig, out_sig_cap, out_sig_len);
    } else if (impl->meta.providerKind == static_cast<std::int32_t>(PalKeyProviderKind::WINDOWS_DPAPI_FILE)) {
      status = signWithDpapiEd25519(
          impl->blobPath, impl->meta.storageKeyId, payload, payload_len, out_sig, out_sig_cap, out_sig_len);
    } else {
      status = OFSN_HARDWARE_KEYSTORE_ERR_SIGN_FAILED;
    }
    if (status != OFSN_OK) return;

    const std::uint64_t nextCounter = impl->meta.signCounter + 1U;
    detail::PersistedMetaRecord upd{impl->meta, impl->providerKeyNameUtf8};
    upd.meta.signCounter = nextCounter;
    const std::string json = detail::serializePersistedMeta(upd);
    if (!writeFileAtomic(impl->metaPath, reinterpret_cast<const std::uint8_t*>(json.data()), json.size())) {
      ofsl::runtime::l0::secure_zero(out_sig, *out_sig_len);
      *out_sig_len = 0U;
      status = OFSN_HARDWARE_KEYSTORE_ERR_SIGN_FAILED;
      return;
    }
    impl->meta.signCounter = nextCounter;
    *out_new_sign_counter = nextCounter;
  });
  return exSt == OFSN_OK ? status : OFSN_HARDWARE_KEYSTORE_ERR_SIGN_FAILED;
#else
  static_cast<void>(handle); static_cast<void>(payload); static_cast<void>(payload_len); static_cast<void>(out_sig_cap);
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t pal_delete_key(
    const char* const alias, const std::size_t alias_len,
    const char* const principal_id, const std::size_t principal_id_len,
    bool* const out_deleted) noexcept {
  if (out_deleted == nullptr) return OFSN_ERR_NULL_PTR;
  *out_deleted = false;
#if defined(_WIN32)
  ofsn_status_t status = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    std::wstring dir;
    bool isCustomDir = false;
    if (!resolveStorageDirectory(dir, &isCustomDir)) {
      status = OFSN_HARDWARE_KEYSTORE_ERR_KEYSTORE_UNAVAILABLE;
      return;
    }
    std::string keyId, aliasTag16;
    detail::deriveStorageAndAliasIds(principal_id, principal_id_len, alias, alias_len, keyId, aliasTag16);
    const std::wstring metaPath = buildEntryPath(dir, aliasTag16, keyId, ".meta.json");
    const std::wstring legacyBlobPath = buildEntryPath(dir, aliasTag16, keyId, ".key.bin");

    std::vector<std::uint8_t> raw;
    if (!readFileAll(metaPath, raw, 16'384U)) {
      if (hasPersistedAliasConflict(dir, aliasTag16, alias, alias_len, principal_id, principal_id_len)) {
        status = OFSN_HARDWARE_KEYSTORE_ERR_PRINCIPAL_MISMATCH;
      }
      return;
    }
    detail::PersistedMetaRecord pm{};
    if (detail::parsePersistedMeta(raw, pm)) {
      cleanupPersistedArtifactBestEffort(dir, aliasTag16, keyId, pm);
    }
    DeleteFileW(legacyBlobPath.c_str());
    if (DeleteFileW(metaPath.c_str()) || GetLastError() == ERROR_FILE_NOT_FOUND) *out_deleted = true;
  });
  return exSt == OFSN_OK ? status : exSt;
#else
  static_cast<void>(alias); static_cast<void>(alias_len);
  static_cast<void>(principal_id); static_cast<void>(principal_id_len);
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

void pal_close_key(PalKeyHandle* const handle) noexcept {
  if (handle == nullptr || handle->opaque == nullptr) return;
#if defined(_WIN32)
  auto* const impl = static_cast<WindowsPalKeyImpl*>(handle->opaque);
  handle->opaque = nullptr;
  ofsl::runtime::l0::secure_zero(&impl->meta, sizeof(impl->meta));
  delete impl;
#else
  handle->opaque = nullptr;
#endif
}

}  // namespace ofsl::pal::hardware_keystore
