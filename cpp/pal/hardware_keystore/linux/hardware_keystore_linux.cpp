// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1c-biometrics-keystore
// Linux 不可导出硬件密钥库 PAL 生命周期编排：
// ECDSA_P256 优先经 /dev/tpmrm0 原始 TPM 2.0 命令帧持久化密封（TPM_OR_TEE）；
// 其余路径经 Botan AES-256-GCM 原子落盘（libsecret 为 OS_KEYSTORE，机器派生为 SOFTWARE_ISOLATED），
// overwrite=true 采用“先建新代际密文并原子替换元数据、最后删旧密文”策略。
#include "hardware_keystore_linux_backend.hpp"

#include <botan/base64.h>
#include <botan/chacha_rng.h>
#include <botan/data_src.h>
#include <botan/ec_group.h>
#include <botan/ecdsa.h>
#include <botan/ed25519.h>
#include <botan/pkcs8.h>
#include <botan/pubkey.h>
#include <botan/x509_key.h>

#include <ctime>
#include <limits>
#include <memory>
#include <mutex>
#include <string>
#include <vector>

namespace ofsl::pal::hardware_keystore {
namespace {

#if defined(__linux__)
using namespace linux_detail;

struct LinuxPalKeyImpl final {
  std::mutex opMutex;
  PalKeyMetadata meta{};
  std::string storageDir;
  std::string metaPath;
  std::string blobPath;
  std::string blobFileName;
};
#endif

}  // namespace

ofsn_status_t probe_keystore_capabilities(PalKeystoreCapabilities* const out) noexcept {
  if (out == nullptr) return OFSN_ERR_NULL_PTR;
  *out = PalKeystoreCapabilities{};
#if defined(__linux__)
  const int fd = openLinuxTpmRw();
  const bool tpmRw = (fd >= 0);
  if (fd >= 0) close(fd);
  out->platformProviderAvailable = tpmRw;
  out->hardwareBacked = tpmRw;
  out->protectionLevel = tpmRw
      ? OFSN_HARDWARE_KEYSTORE_HARDWARE_KEY_PROTECTION_LEVEL_TPM_OR_TEE
      : OFSN_HARDWARE_KEYSTORE_HARDWARE_KEY_PROTECTION_LEVEL_SOFTWARE_ISOLATED;
  detail::copyText(out->storageClass, sizeof(out->storageClass), tpmRw ? "LINUX_TPM2_CHARDEV" : "LINUX_AEAD_PERSISTENT");
  detail::copyText(out->detail, sizeof(out->detail),
      tpmRw ? "Linux /dev/tpmrm0 TPM 2.0 persistent store active" : "Linux Botan AES-256-GCM persistent store active");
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
    const PalGenerateKeyRequest& req, PalKeyHandle* const out_handle, PalKeyMetadata* const out_meta) noexcept {
  if (out_handle == nullptr || out_meta == nullptr) return OFSN_ERR_NULL_PTR;
  out_handle->opaque = nullptr;
  *out_meta = PalKeyMetadata{};
#if defined(__linux__)
  ofsn_status_t status = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    std::string dir;
    if (!resolveLinuxStorageDir(dir)) { status = OFSN_HARDWARE_KEYSTORE_ERR_KEYSTORE_UNAVAILABLE; return; }
    std::string keyId, aliasTag16;
    detail::deriveStorageAndAliasIds(req.principalId, req.principalIdLen, req.alias, req.aliasLen, keyId, aliasTag16);
    const std::string entryPrefix = "a-" + aliasTag16 + "-" + keyId;
    const std::string base = dir + "/" + entryPrefix;
    const std::string metaPath = base + ".meta.json";

    std::vector<std::uint8_t> existingRaw;
    detail::PersistedMetaRecord oldPm{};
    const bool hasOld = readFileNoFollow(metaPath, existingRaw, 16'384U) && detail::parsePersistedMeta(existingRaw, oldPm);
    if (hasOld && !req.overwrite) {
      status = OFSN_HARDWARE_KEYSTORE_ERR_KEY_ALREADY_EXISTS;
      return;
    }

    const std::string genTag = generateLinuxGenTag();
    const std::string newTpmName = entryPrefix + ".g" + genTag + ".tpm2.bin";
    const std::string newAeadName = entryPrefix + ".g" + genTag + ".key.bin";
    const std::string newTpmPath = dir + "/" + newTpmName;
    const std::string newAeadPath = dir + "/" + newAeadName;
    std::string chosenBlobPath;
    std::string chosenBlobName;

    detail::PersistedMetaRecord pm{};
    detail::copyText(pm.meta.alias, sizeof(pm.meta.alias), std::string(req.alias, req.aliasLen).c_str());
    detail::copyText(pm.meta.principalId, sizeof(pm.meta.principalId), std::string(req.principalId, req.principalIdLen).c_str());
    pm.meta.algorithm = req.algorithm;
    pm.meta.createdAtUnixSec = current_unix_seconds();
    pm.meta.requireBiometric = req.requireBiometric;
    detail::copyText(pm.meta.storageKeyId, sizeof(pm.meta.storageKeyId), keyId.c_str());

    std::string spkiB64;
    bool persisted = false;
    if (req.algorithm == OFSN_HARDWARE_KEYSTORE_HARDWARE_KEY_ALGORITHM_ECDSA_P256) {
      std::vector<std::uint8_t> tpmBlob;
      if (tpmCreateUnrestrictedEcdsaKey(tpmBlob, spkiB64)
          && writeFileAtomicLinux(newTpmPath, tpmBlob.data(), tpmBlob.size())) {
        pm.meta.providerKind = static_cast<std::int32_t>(PalKeyProviderKind::LINUX_TPM2_CHARDEV);
        pm.meta.protectionLevel = OFSN_HARDWARE_KEYSTORE_HARDWARE_KEY_PROTECTION_LEVEL_TPM_OR_TEE;
        pm.meta.hardwareBacked = true;
        chosenBlobPath = newTpmPath;
        chosenBlobName = newTpmName;
        persisted = true;
      }
    }
    if (!persisted) {
      if (req.algorithm != OFSN_HARDWARE_KEYSTORE_HARDWARE_KEY_ALGORITHM_ECDSA_P256
          && req.algorithm != OFSN_HARDWARE_KEYSTORE_HARDWARE_KEY_ALGORITHM_ED25519) {
        status = OFSN_HARDWARE_KEYSTORE_ERR_UNSUPPORTED_ALGORITHM;
        return;
      }
      Botan::secure_vector<std::uint8_t> seed(32U);
      if (ofsn_random_fill(seed.data(), 32ULL) != OFSN_OK) { status = OFSN_HARDWARE_KEYSTORE_ERR_KEYSTORE_UNAVAILABLE; return; }
      Botan::ChaCha_RNG rng(seed);
      Botan::secure_scrub_memory(seed.data(), seed.size());
      Botan::secure_vector<std::uint8_t> pkcs8;
      if (req.algorithm == OFSN_HARDWARE_KEYSTORE_HARDWARE_KEY_ALGORITHM_ECDSA_P256) {
        Botan::ECDSA_PrivateKey priv(rng, Botan::EC_Group::from_name("secp256r1"));
        const auto spki = Botan::X509::BER_encode(*priv.public_key());
        spkiB64 = Botan::base64_encode(spki.data(), spki.size());
        pkcs8 = Botan::PKCS8::BER_encode(priv);
      } else {
        Botan::Ed25519_PrivateKey priv(rng);
        const auto spki = Botan::X509::BER_encode(*priv.public_key());
        spkiB64 = Botan::base64_encode(spki.data(), spki.size());
        pkcs8 = Botan::PKCS8::BER_encode(priv);
      }
      rng.clear();
      bool usedLs = false;
      const bool sealed = sealPkcs8WithAead(dir, keyId, newAeadPath, pkcs8.data(), pkcs8.size(), usedLs);
      Botan::secure_scrub_memory(pkcs8.data(), pkcs8.size());
      ofsl::runtime::l0::secure_zero(pkcs8.data(), pkcs8.size());
      if (!sealed) { status = OFSN_HARDWARE_KEYSTORE_ERR_KEYSTORE_UNAVAILABLE; return; }
      pm.meta.hardwareBacked = false;
      pm.meta.providerKind = static_cast<std::int32_t>(
          usedLs ? PalKeyProviderKind::LINUX_LIBSECRET_AEAD : PalKeyProviderKind::LINUX_MACHINE_AEAD);
      pm.meta.protectionLevel = usedLs
          ? OFSN_HARDWARE_KEYSTORE_HARDWARE_KEY_PROTECTION_LEVEL_OS_KEYSTORE
          : OFSN_HARDWARE_KEYSTORE_HARDWARE_KEY_PROTECTION_LEVEL_SOFTWARE_ISOLATED;
      chosenBlobPath = newAeadPath;
      chosenBlobName = newAeadName;
    }

    pm.providerKeyName = chosenBlobName;
    detail::copyText(pm.meta.publicKeySpkiBase64, sizeof(pm.meta.publicKeySpkiBase64), spkiB64.c_str());
    const std::string metaJson = detail::serializePersistedMeta(pm);
    if (!writeFileAtomicLinux(metaPath, reinterpret_cast<const std::uint8_t*>(metaJson.data()), metaJson.size())) {
      unlink(chosenBlobPath.c_str());
      status = OFSN_HARDWARE_KEYSTORE_ERR_KEYSTORE_UNAVAILABLE;
      return;
    }
    if (hasOld) {
      const std::string oldBlobPath = resolveLinuxBlobPath(dir, base, oldPm);
      if (oldBlobPath != chosenBlobPath) unlink(oldBlobPath.c_str());
    }
    auto* const impl = new LinuxPalKeyImpl();
    impl->meta = pm.meta;
    impl->storageDir = std::move(dir);
    impl->metaPath = metaPath;
    impl->blobPath = std::move(chosenBlobPath);
    impl->blobFileName = std::move(chosenBlobName);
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
#if defined(__linux__)
  ofsn_status_t status = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    std::string dir;
    if (!resolveLinuxStorageDir(dir)) { status = OFSN_HARDWARE_KEYSTORE_ERR_KEYSTORE_UNAVAILABLE; return; }
    std::string keyId, aliasTag16;
    detail::deriveStorageAndAliasIds(principal_id, principal_id_len, alias, alias_len, keyId, aliasTag16);
    const std::string base = dir + "/a-" + aliasTag16 + "-" + keyId;
    const std::string metaPath = base + ".meta.json";

    std::vector<std::uint8_t> raw;
    if (!readFileNoFollow(metaPath, raw, 16'384U)) {
      status = hasLinuxAliasConflict(dir, aliasTag16, alias, alias_len, principal_id, principal_id_len)
          ? OFSN_HARDWARE_KEYSTORE_ERR_PRINCIPAL_MISMATCH : OFSN_HARDWARE_KEYSTORE_ERR_KEY_NOT_FOUND;
      return;
    }
    detail::PersistedMetaRecord pm{};
    if (!detail::parsePersistedMeta(raw, pm)) { status = OFSN_HARDWARE_KEYSTORE_ERR_KEY_NOT_FOUND; return; }
    const std::string blobPath = resolveLinuxBlobPath(dir, base, pm);
    struct stat st{};
    if (lstat(blobPath.c_str(), &st) != 0 || !S_ISREG(st.st_mode)) { status = OFSN_HARDWARE_KEYSTORE_ERR_KEY_NOT_FOUND; return; }

    auto* const impl = new LinuxPalKeyImpl();
    impl->meta = pm.meta;
    impl->storageDir = std::move(dir);
    impl->metaPath = metaPath;
    impl->blobPath = blobPath;
    impl->blobFileName = pm.providerKeyName;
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
#if defined(__linux__)
  if (handle.opaque == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  auto* const impl = static_cast<LinuxPalKeyImpl*>(handle.opaque);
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
#if defined(__linux__)
  if (handle.opaque == nullptr) return OFSN_ERR_NOT_INITIALIZED;
  auto* const impl = static_cast<LinuxPalKeyImpl*>(handle.opaque);
  ofsn_status_t status = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    std::lock_guard<std::mutex> lock(impl->opMutex);
    std::vector<std::uint8_t> diskRaw;
    detail::PersistedMetaRecord diskPm{};
    if (readFileNoFollow(impl->metaPath, diskRaw, 16'384U) && detail::parsePersistedMeta(diskRaw, diskPm)
        && diskPm.meta.signCounter > impl->meta.signCounter) {
      impl->meta.signCounter = diskPm.meta.signCounter;
    }
    if (impl->meta.signCounter == (std::numeric_limits<std::uint64_t>::max)()) {
      status = OFSN_ERR_RESOURCE_EXHAUSTED;
      return;
    }
    if (impl->meta.providerKind == static_cast<std::int32_t>(PalKeyProviderKind::LINUX_TPM2_CHARDEV)) {
      std::vector<std::uint8_t> blob;
      if (!readFileNoFollow(impl->blobPath, blob, 16'384U)) { status = OFSN_HARDWARE_KEYSTORE_ERR_SIGN_FAILED; return; }
      std::uint8_t digest[32]{};
      ofsl::runtime::InternalSha256 sha;
      if (payload != nullptr && payload_len > 0U) sha.update(payload, payload_len);
      sha.final(digest);
      const bool ok = tpmSignWithSealedBlob(blob, digest, out_sig, out_sig_cap, out_sig_len);
      ofsl::runtime::l0::secure_zero(digest, sizeof(digest));
      if (!ok) { status = OFSN_HARDWARE_KEYSTORE_ERR_SIGN_FAILED; return; }
    } else {
      Botan::secure_vector<std::uint8_t> pkcs8;
      if (!unsealPkcs8WithAead(
              impl->storageDir, impl->meta.storageKeyId, impl->blobPath, impl->meta.providerKind, pkcs8)) {
        status = OFSN_HARDWARE_KEYSTORE_ERR_SIGN_FAILED;
        return;
      }
      bool ok = false;
      const ofsn_status_t signEx = ofsl::runtime::invokeWithExceptionStatus([&]() {
        Botan::secure_vector<std::uint8_t> seed(32U);
        if (ofsn_random_fill(seed.data(), 32ULL) != OFSN_OK) return;
        Botan::ChaCha_RNG rng(seed);
        Botan::secure_scrub_memory(seed.data(), seed.size());
        Botan::DataSource_Memory ds(pkcs8.data(), pkcs8.size());
        const std::unique_ptr<Botan::Private_Key> priv = Botan::PKCS8::load_key(ds);
        if (!priv) return;
        static constexpr std::uint8_t kEmpty = 0U;
        const std::uint8_t* const msgPtr = (payload != nullptr && payload_len > 0U) ? payload : &kEmpty;
        const auto sig = (impl->meta.algorithm == OFSN_HARDWARE_KEYSTORE_HARDWARE_KEY_ALGORITHM_ECDSA_P256)
            ? Botan::PK_Signer(*priv, rng, "SHA-256", Botan::Signature_Format::DerSequence).sign_message(msgPtr, payload_len, rng)
            : Botan::PK_Signer(*priv, rng, "Pure", Botan::Signature_Format::Standard).sign_message(msgPtr, payload_len, rng);
        rng.clear();
        if (sig.empty() || sig.size() > out_sig_cap) return;
        std::memcpy(out_sig, sig.data(), sig.size());
        *out_sig_len = sig.size();
        ok = true;
      });
      Botan::secure_scrub_memory(pkcs8.data(), pkcs8.size());
      ofsl::runtime::l0::secure_zero(pkcs8.data(), pkcs8.size());
      if (signEx != OFSN_OK || !ok) { status = OFSN_HARDWARE_KEYSTORE_ERR_SIGN_FAILED; return; }
    }

    detail::PersistedMetaRecord upd{impl->meta, impl->blobFileName};
    upd.meta.signCounter += 1U;
    const std::string json = detail::serializePersistedMeta(upd);
    if (!writeFileAtomicLinux(impl->metaPath, reinterpret_cast<const std::uint8_t*>(json.data()), json.size())) {
      ofsl::runtime::l0::secure_zero(out_sig, *out_sig_len);
      *out_sig_len = 0U;
      status = OFSN_HARDWARE_KEYSTORE_ERR_SIGN_FAILED;
      return;
    }
    impl->meta.signCounter = upd.meta.signCounter;
    *out_new_sign_counter = upd.meta.signCounter;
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
#if defined(__linux__)
  ofsn_status_t status = OFSN_OK;
  const ofsn_status_t exSt = ofsl::runtime::invokeWithExceptionStatus([&]() {
    std::string dir;
    if (!resolveLinuxStorageDir(dir)) { status = OFSN_HARDWARE_KEYSTORE_ERR_KEYSTORE_UNAVAILABLE; return; }
    std::string keyId, aliasTag16;
    detail::deriveStorageAndAliasIds(principal_id, principal_id_len, alias, alias_len, keyId, aliasTag16);
    const std::string base = dir + "/a-" + aliasTag16 + "-" + keyId;
    const std::string metaPath = base + ".meta.json";
    std::vector<std::uint8_t> raw;
    if (!readFileNoFollow(metaPath, raw, 16'384U)) {
      if (hasLinuxAliasConflict(dir, aliasTag16, alias, alias_len, principal_id, principal_id_len)) {
        status = OFSN_HARDWARE_KEYSTORE_ERR_PRINCIPAL_MISMATCH;
      }
      return;
    }
    detail::PersistedMetaRecord pm{};
    if (detail::parsePersistedMeta(raw, pm)) {
      const std::string blobPath = resolveLinuxBlobPath(dir, base, pm);
      unlink(blobPath.c_str());
    }
    unlink((base + ".tpm2.bin").c_str());
    unlink((base + ".key.bin").c_str());
    if (unlink(metaPath.c_str()) == 0 || errno == ENOENT) *out_deleted = true;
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
#if defined(__linux__)
  auto* const impl = static_cast<LinuxPalKeyImpl*>(handle->opaque);
  handle->opaque = nullptr;
  ofsl::runtime::l0::secure_zero(&impl->meta, sizeof(impl->meta));
  delete impl;
#else
  handle->opaque = nullptr;
#endif
}

}  // namespace ofsl::pal::hardware_keystore
