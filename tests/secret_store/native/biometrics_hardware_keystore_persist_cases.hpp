// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1c-biometrics-keystore
// hardware_keystore 跨进程持久化两阶段实机验收用例（阶段 1 建键签名退出，阶段 2 恢复验真并彻底清理）。
#ifndef OFSL_TESTS_BIOMETRICS_HARDWARE_KEYSTORE_PERSIST_CASES_HPP
#define OFSL_TESTS_BIOMETRICS_HARDWARE_KEYSTORE_PERSIST_CASES_HPP

#include "biometrics_hardware_keystore_helpers.hpp"

#include <cstdio>
#include <fstream>
#include <sstream>
#include <string>

namespace ofsl_test::hwks {

// 跨进程持久化验收阶段 1：生成 ECDSA_P256 & ED25519、签名 (signCounter=1)、ownerCleanup() 后退出进程。
inline int runPersistPhase1(const std::string& outJsonPath) {
  ofsn_context_t* aliceCtx = makeContext(
      "[\"secret.keystore.manage\",\"secret.keystore.sign\",\"secret.principal.principal-persist-alice\"]");
  if (!aliceCtx) return 1;

  const std::string payload1 = "ofsl-cross-process-persist-payload-phase1";
  const std::string ecAlias = "persist/ecdsa-p256";
  const std::string edAlias = "persist/ed25519";
  const std::string pid = "principal-persist-alice";

  ofsn_hardware_key_t* ecH = nullptr;
  ofsn_hardware_key_t* edH = nullptr;
  ofsn_status_t st = OFSN_OK;
  if (!expect(genKey(aliceCtx, mkGenOpt(1, ecAlias, pid, true), &ecH, &st) && ecH != nullptr,
              "phase1 generateKey ECDSA_P256 失败")) return 1;
  if (!expect(genKey(aliceCtx, mkGenOpt(2, edAlias, pid, true), &edH, &st) && edH != nullptr,
              "phase1 generateKey ED25519 失败")) return 1;

  std::string ecPub, edPub, ecSign1, edSign1;
  if (!expect(callGetPublicKey(aliceCtx, ecH, st, ecPub), "phase1 ECDSA getPublicKey")) return 1;
  if (!expect(callGetPublicKey(aliceCtx, edH, st, edPub), "phase1 ED25519 getPublicKey")) return 1;
  if (!expect(callSign(aliceCtx, ecH, payload1, nullptr, st, ecSign1), "phase1 ECDSA sign #1")) return 1;
  if (!expect(callSign(aliceCtx, edH, payload1, nullptr, st, edSign1), "phase1 ED25519 sign #1")) return 1;
  if (!expectContains(ecSign1, "\"signCounter\":\"1\"", "phase1 ECDSA signCounter=1")) return 1;
  if (!expectContains(edSign1, "\"signCounter\":\"1\"", "phase1 ED25519 signCounter=1")) return 1;

  const int ecLevel = extractJsonIntField(ecPub, "protectionLevel");
  const int edLevel = extractJsonIntField(edPub, "protectionLevel");
#if defined(_WIN32)
  if (!expect(ecLevel == 2 || ecLevel == 3, "phase1 Windows ECDSA protectionLevel 必须为 OS_KEYSTORE(2) 或 TPM_OR_TEE(3)")) return 1;
  if (!expect(edLevel == 2, "phase1 Windows ED25519 protectionLevel 必须为 OS_KEYSTORE(2)")) return 1;
#endif

  // 关键回归：closeKey + ownerCleanup 仅清理进程内状态，绝不销毁持久化密钥。
  if (!expect(ofsn_hardware_key_close(ecH) == OFSN_OK, "phase1 close ecH")) return 1;
  if (!expect(ofsn_hardware_key_close(edH) == OFSN_OK, "phase1 close edH")) return 1;
  if (!expect(ofsn_hardware_keystore_owner_cleanup() == OFSN_OK, "phase1 ownerCleanup")) return 1;

  const std::string ecSpki = extractJsonStringField(ecPub, "publicKeySpkiBase64");
  const std::string edSpki = extractJsonStringField(edPub, "publicKeySpkiBase64");
  const std::string ecSigHex = extractJsonStringField(ecSign1, "signatureHex");
  const std::string edSigHex = extractJsonStringField(edSign1, "signatureHex");

  std::ofstream ofs(outJsonPath, std::ios::binary | std::ios::trunc);
  ofs << "{\"payload1\":\"" << payload1
      << "\",\"ecSpki\":\"" << ecSpki
      << "\",\"ecProtectionLevel\":" << ecLevel
      << ",\"ecSig1\":\"" << ecSigHex
      << "\",\"edSpki\":\"" << edSpki
      << "\",\"edProtectionLevel\":" << edLevel
      << ",\"edSig1\":\"" << edSigHex << "\"}\n";
  (void)ofsn_context_destroy(aliceCtx);
  std::printf("PERSIST_PHASE1_OK ecLevel=%d edLevel=%d\n", ecLevel, edLevel);
  return 0;
}

// 跨进程持久化验收阶段 2：在全新进程中 openKey 恢复、校验公钥与保护等级、再签 (signCounter=2)、
// 校验跨主体 PRINCIPAL_MISMATCH 隔离，并 deleteKey 彻底销毁持久化密钥。
inline int runPersistPhase2(const std::string& phase1JsonPath, const std::string& phase2OutPath) {
  std::ifstream ifs(phase1JsonPath, std::ios::binary);
  std::ostringstream ss;
  ss << ifs.rdbuf();
  const std::string p1 = ss.str();
  const std::string payload1 = extractJsonStringField(p1, "payload1");
  const std::string p1EcSpki = extractJsonStringField(p1, "ecSpki");
  const std::string p1EdSpki = extractJsonStringField(p1, "edSpki");
  const std::string p1EcSig1 = extractJsonStringField(p1, "ecSig1");
  const std::string p1EdSig1 = extractJsonStringField(p1, "edSig1");
  const int p1EcLevel = extractJsonIntField(p1, "ecProtectionLevel");
  const int p1EdLevel = extractJsonIntField(p1, "edProtectionLevel");

  ofsn_context_t* aliceCtx = makeContext(
      "[\"secret.keystore.manage\",\"secret.keystore.sign\",\"secret.principal.principal-persist-alice\"]");
  ofsn_context_t* bobCtx = makeContext(
      "[\"secret.keystore.manage\",\"secret.keystore.sign\",\"secret.principal.principal-persist-bob\"]");
  if (!aliceCtx || !bobCtx) return 1;

  const std::string payload2 = "ofsl-cross-process-persist-payload-phase2";
  const std::string ecAlias = "persist/ecdsa-p256";
  const std::string edAlias = "persist/ed25519";
  const std::string alicePid = "principal-persist-alice";
  const std::string bobPid = "principal-persist-bob";

  // 1. 跨进程跨主体隔离验证：Bob 尝试打开或删除 Alice 的持久化密钥必返 PRINCIPAL_MISMATCH。
  ofsn_hardware_key_t* bobHijack = nullptr;
  if (!expect(ofsn_hardware_key_open(bobCtx, ecAlias.data(), ecAlias.size(), bobPid.data(), bobPid.size(), &bobHijack)
              == OFSN_HARDWARE_KEYSTORE_ERR_PRINCIPAL_MISMATCH && bobHijack == nullptr,
              "phase2 Bob 跨进程打开 Alice ECDSA 持久化键必返 PRINCIPAL_MISMATCH")) return 1;
  std::int32_t bobRm = -1;
  if (!expect(ofsn_hardware_key_remove(bobCtx, edAlias.data(), edAlias.size(), bobPid.data(), bobPid.size(), &bobRm)
              == OFSN_HARDWARE_KEYSTORE_ERR_PRINCIPAL_MISMATCH && bobRm == 0,
              "phase2 Bob 跨进程删除 Alice ED25519 持久化键必返 PRINCIPAL_MISMATCH")) return 1;

  // 2. Alice 在全新进程中 openKey 恢复两把持久化密钥。
  ofsn_hardware_key_t* ecH = nullptr;
  ofsn_hardware_key_t* edH = nullptr;
  ofsn_status_t st = OFSN_OK;
  if (!expect(ofsn_hardware_key_open(aliceCtx, ecAlias.data(), ecAlias.size(), alicePid.data(), alicePid.size(), &ecH)
              == OFSN_OK && ecH != nullptr, "phase2 openKey ECDSA_P256 跨进程恢复失败")) return 1;
  if (!expect(ofsn_hardware_key_open(aliceCtx, edAlias.data(), edAlias.size(), alicePid.data(), alicePid.size(), &edH)
              == OFSN_OK && edH != nullptr, "phase2 openKey ED25519 跨进程恢复失败")) return 1;

  std::string ecPub2, edPub2;
  if (!expect(callGetPublicKey(aliceCtx, ecH, st, ecPub2), "phase2 ECDSA getPublicKey")) return 1;
  if (!expect(callGetPublicKey(aliceCtx, edH, st, edPub2), "phase2 ED25519 getPublicKey")) return 1;
  const std::string p2EcSpki = extractJsonStringField(ecPub2, "publicKeySpkiBase64");
  const std::string p2EdSpki = extractJsonStringField(edPub2, "publicKeySpkiBase64");
  const int p2EcLevel = extractJsonIntField(ecPub2, "protectionLevel");
  const int p2EdLevel = extractJsonIntField(edPub2, "protectionLevel");
  if (!expect(p2EcSpki == p1EcSpki && p2EcLevel == p1EcLevel, "phase2 ECDSA 公钥与保护等级跨进程必须完全一致")) return 1;
  if (!expect(p2EdSpki == p1EdSpki && p2EdLevel == p1EdLevel, "phase2 ED25519 公钥与保护等级跨进程必须完全一致")) return 1;

  // 3. 再次签名，验证 signCounter 单调递增至 2（绝不归零）且跨进程签名离线可验真。
  std::string ecSign2, edSign2, verJson;
  if (!expect(callSign(aliceCtx, ecH, payload2, nullptr, st, ecSign2), "phase2 ECDSA sign #2")) return 1;
  if (!expect(callSign(aliceCtx, edH, payload2, nullptr, st, edSign2), "phase2 ED25519 sign #2")) return 1;
  if (!expectContains(ecSign2, "\"signCounter\":\"2\"", "phase2 ECDSA signCounter 必须为 2")) return 1;
  if (!expectContains(edSign2, "\"signCounter\":\"2\"", "phase2 ED25519 signCounter 必须为 2")) return 1;

  const std::string p2EcSig2 = extractJsonStringField(ecSign2, "signatureHex");
  const std::string p2EdSig2 = extractJsonStringField(edSign2, "signatureHex");

  if (!expect(callVerify(p2EcSpki, 1, payload1, p1EcSig1, st, verJson) && verJson.find("\"valid\":true") != std::string::npos,
              "phase2 验真 phase1 ECDSA 签名")) return 1;
  if (!expect(callVerify(p2EcSpki, 1, payload2, p2EcSig2, st, verJson) && verJson.find("\"valid\":true") != std::string::npos,
              "phase2 验真 phase2 ECDSA 签名")) return 1;
  if (!expect(callVerify(p2EdSpki, 2, payload1, p1EdSig1, st, verJson) && verJson.find("\"valid\":true") != std::string::npos,
              "phase2 验真 phase1 ED25519 签名")) return 1;
  if (!expect(callVerify(p2EdSpki, 2, payload2, p2EdSig2, st, verJson) && verJson.find("\"valid\":true") != std::string::npos,
              "phase2 验真 phase2 ED25519 签名")) return 1;

  // 4. 永久 deleteKey 清除 CNG 密钥与磁盘文件，随后 openKey 必返 KEY_NOT_FOUND。
  std::int32_t rmEc = 0, rmEd = 0;
  if (!expect(ofsn_hardware_key_remove(aliceCtx, ecAlias.data(), ecAlias.size(), alicePid.data(), alicePid.size(), &rmEc)
              == OFSN_OK && rmEc == 1, "phase2 deleteKey ECDSA 应返回 true")) return 1;
  if (!expect(ofsn_hardware_key_remove(aliceCtx, edAlias.data(), edAlias.size(), alicePid.data(), alicePid.size(), &rmEd)
              == OFSN_OK && rmEd == 1, "phase2 deleteKey ED25519 应返回 true")) return 1;

  ofsn_hardware_key_t* reopened = nullptr;
  if (!expect(ofsn_hardware_key_open(aliceCtx, ecAlias.data(), ecAlias.size(), alicePid.data(), alicePid.size(), &reopened)
              == OFSN_HARDWARE_KEYSTORE_ERR_KEY_NOT_FOUND && reopened == nullptr,
              "phase2 deleteKey 后再 openKey ECDSA 必返 KEY_NOT_FOUND")) return 1;
  if (!expect(ofsn_hardware_key_open(aliceCtx, edAlias.data(), edAlias.size(), alicePid.data(), alicePid.size(), &reopened)
              == OFSN_HARDWARE_KEYSTORE_ERR_KEY_NOT_FOUND && reopened == nullptr,
              "phase2 deleteKey 后再 openKey ED25519 必返 KEY_NOT_FOUND")) return 1;

  (void)ofsn_hardware_key_close(ecH);
  (void)ofsn_hardware_key_close(edH);
  (void)ofsn_hardware_keystore_owner_cleanup();

  std::ofstream ofs(phase2OutPath, std::ios::binary | std::ios::trunc);
  ofs << "{\"payload1\":\"" << payload1
      << "\",\"payload2\":\"" << payload2
      << "\",\"ecSpki\":\"" << p2EcSpki
      << "\",\"ecProtectionLevel\":" << p2EcLevel
      << ",\"ecSig1\":\"" << p1EcSig1
      << "\",\"ecSig2\":\"" << p2EcSig2
      << "\",\"edSpki\":\"" << p2EdSpki
      << "\",\"edProtectionLevel\":" << p2EdLevel
      << ",\"edSig1\":\"" << p1EdSig1
      << "\",\"edSig2\":\"" << p2EdSig2 << "\"}\n";

  (void)ofsn_context_destroy(aliceCtx);
  (void)ofsn_context_destroy(bobCtx);
  std::printf("PERSIST_PHASE2_OK ecLevel=%d edLevel=%d\n", p2EcLevel, p2EdLevel);
  return 0;
}

}  // namespace ofsl_test::hwks

#endif  // OFSL_TESTS_BIOMETRICS_HARDWARE_KEYSTORE_PERSIST_CASES_HPP
