// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1c-biometrics-keystore
// hardware_keystore 与 device_biometrics 实机全链路密码学验收、跨进程持久化验收、权限矩阵与并发压测主入口。
#include "biometrics_hardware_keystore_helpers.hpp"
#include "biometrics_hardware_keystore_persist_cases.hpp"
#include "biometrics_hardware_keystore_security_cases.hpp"

#include <cstdio>
#include <cstring>
#include <fstream>
#include <string>

int main(int argc, char** argv) {
  using namespace ofsl_test::hwks;

  if (argc >= 3 && std::strcmp(argv[1], "--persist-phase1") == 0) {
    return runPersistPhase1(argv[2]);
  }
  if (argc >= 4 && std::strcmp(argv[1], "--persist-phase2") == 0) {
    return runPersistPhase2(argv[2], argv[3]);
  }

  const std::string exportPath = (argc >= 2) ? argv[1] : "";

  TestContexts ctx{};
  ctx.aliceFull = makeContext(
      "[\"secret.keystore.manage\",\"secret.keystore.sign\",\"secret.biometrics.authenticate\",\"secret.principal.principal-alice\",\"secret.principal.p1\"]");
  ctx.aliceManageOnly = makeContext("[\"secret.keystore.manage\",\"secret.principal.principal-alice\"]");
  ctx.aliceSignOnly = makeContext("[\"secret.keystore.sign\",\"secret.principal.principal-alice\"]");
  ctx.bobFull = makeContext(
      "[\"secret.keystore.manage\",\"secret.keystore.sign\",\"secret.biometrics.authenticate\",\"secret.principal.principal-bob\"]");
  ctx.cleanup = makeContext("[\"secret.keystore.manage\",\"secret.keystore.sign\",\"secret.principal.principal-cleanup\"]");
  ctx.unboundFull = makeContext("[\"secret.keystore.manage\",\"secret.keystore.sign\",\"secret.biometrics.authenticate\"]");
  ctx.empty = makeContext("[]");
  if (!ctx.aliceFull || !ctx.aliceManageOnly || !ctx.aliceSignOnly || !ctx.bobFull
      || !ctx.cleanup || !ctx.unboundFull || !ctx.empty) {
    return 1;
  }

  // ── 1 & 2. ECDSA P-256 与 Ed25519 双算法生成/打开/公钥/签名/离线验签与篡改拒止闭环 ──
  const std::string payload = "ofsl-v224-hardware-keystore-authentic-message-payload";
  std::string ecSpki, ecSig1, edSpki, edSig1;
  int ecLevel = 0, edLevel = 0;

  {
    const std::string genEcOpts = mkGenOpt(1, "auth/p256-main", "principal-alice");
    ofsn_hardware_key_t* ecHandle = nullptr;
    ofsn_status_t st = OFSN_OK;
    if (!expect(genKey(ctx.aliceFull, genEcOpts, &ecHandle, &st) && ecHandle != nullptr, "generateKey ECDSA_P256 失败")) return 1;

    std::string pubJson;
    if (!expect(callGetPublicKey(ctx.aliceSignOnly, ecHandle, st, pubJson), "getPublicKey ECDSA 失败")) return 1;
    if (!expectContains(pubJson, "\"algorithm\":1", "ECDSA pub algorithm")) return 1;
    if (!expectContains(pubJson, "\"exportable\":false", "ECDSA exportable=false")) return 1;
    if (!expectContains(pubJson, "\"requireBiometric\":false", "ECDSA requireBiometric=false")) return 1;
    ecLevel = extractJsonIntField(pubJson, "protectionLevel");
#if defined(_WIN32)
    if (!expect(ecLevel == 2 || ecLevel == 3, "Windows ECDSA protectionLevel 必须为 OS_KEYSTORE(2) 或 TPM_OR_TEE(3)")) return 1;
#else
    if (!expect(ecLevel >= 1 && ecLevel <= 3, "Linux ECDSA protectionLevel 范围有效")) return 1;
#endif
    ecSpki = extractJsonStringField(pubJson, "publicKeySpkiBase64");
    if (!expect(!ecSpki.empty(), "ECDSA publicKeySpkiBase64 为空")) return 1;

    ofsn_hardware_key_t* ecOpen = nullptr;
    const std::string alias = "auth/p256-main";
    const std::string pid = "principal-alice";
    st = ofsn_hardware_key_open(ctx.aliceSignOnly, alias.data(), alias.size(), pid.data(), pid.size(), &ecOpen);
    if (!expect(st == OFSN_OK && ecOpen != nullptr && ecOpen != ecHandle, "openKey ECDSA 失败")) return 1;

    std::string signJson1, signJson2;
    if (!expect(callSign(ctx.aliceSignOnly, ecHandle, payload, nullptr, st, signJson1), "ECDSA sign #1 失败")) return 1;
    if (!expectContains(signJson1, "\"signCounter\":\"1\"", "ECDSA signCounter #1")) return 1;
    ecSig1 = extractJsonStringField(signJson1, "signatureHex");

    const std::string nullOpt = "null";
    if (!expect(callSign(ctx.aliceSignOnly, ecOpen, payload, &nullOpt, st, signJson2), "ECDSA sign #2 失败")) return 1;
    if (!expectContains(signJson2, "\"signCounter\":\"2\"", "ECDSA signCounter #2")) return 1;

    std::string verJson;
    if (!expect(callVerify(ecSpki, 1, payload, ecSig1, st, verJson), "ECDSA verify 调用失败")) return 1;
    if (!expectContains(verJson, "\"valid\":true", "ECDSA verify 应为 true")) return 1;
    if (!expectContains(verJson, "\"reason\":null", "ECDSA verify reason 应为 null")) return 1;

    std::string tamperedPayload = payload;
    tamperedPayload[0] ^= 0x01;
    if (!expect(callVerify(ecSpki, 1, tamperedPayload, ecSig1, st, verJson), "ECDSA tampered payload call")) return 1;
    if (!expectContains(verJson, "\"valid\":false", "ECDSA 篡改载荷验签必败")) return 1;

    const std::string tamperedSig = flipLastHexNibble(ecSig1);
    if (!expect(callVerify(ecSpki, 1, payload, tamperedSig, st, verJson), "ECDSA tampered sig call")) return 1;
    if (!expectContains(verJson, "\"valid\":false", "ECDSA 篡改签名验签必败")) return 1;

    if (!expect(callVerify(ecSpki, 1, payload, "zz-not-hex", st, verJson), "ECDSA invalid hex call")) return 1;
    if (!expectContains(verJson, "\"valid\":false", "ECDSA 非法 hex 验签必败")) return 1;

    if (!expect(ofsn_hardware_key_close(ecOpen) == OFSN_OK, "closeKey ecOpen")) return 1;
    if (!expect(ofsn_hardware_key_close(ecOpen) == OFSN_OK, "closeKey 幂等二次关闭")) return 1;
    if (!expect(ofsn_hardware_key_close(ecHandle) == OFSN_OK, "closeKey ecHandle")) return 1;
  }

  {
    const std::string genEdOpts =
        "{\"algorithm\":2,\"alias\":\"auth/ed25519-main\",\"overwrite\":null,\"principalId\":\"principal-alice\",\"requireBiometric\":false}";
    ofsn_hardware_key_t* edHandle = nullptr;
    ofsn_status_t st = OFSN_OK;
    if (!expect(genKey(ctx.aliceFull, genEdOpts, &edHandle, &st) && edHandle != nullptr, "generateKey ED25519 失败")) return 1;

    std::string pubJson;
    if (!expect(callGetPublicKey(ctx.aliceSignOnly, edHandle, st, pubJson), "getPublicKey ED25519 失败")) return 1;
    if (!expectContains(pubJson, "\"algorithm\":2", "ED25519 pub algorithm")) return 1;
    edLevel = extractJsonIntField(pubJson, "protectionLevel");
#if defined(_WIN32)
    if (!expect(edLevel == 2, "Windows ED25519 protectionLevel 必须为 OS_KEYSTORE(2)")) return 1;
#endif
    edSpki = extractJsonStringField(pubJson, "publicKeySpkiBase64");
    if (!expect(!edSpki.empty() && edSpki != ecSpki, "ED25519 SPKI 公钥无效")) return 1;

    std::string signJson;
    if (!expect(callSign(ctx.aliceSignOnly, edHandle, payload, nullptr, st, signJson), "ED25519 sign 失败")) return 1;
    if (!expectContains(signJson, "\"algorithm\":2", "ED25519 sign algorithm")) return 1;
    if (!expectContains(signJson, "\"signCounter\":\"1\"", "ED25519 signCounter")) return 1;
    edSig1 = extractJsonStringField(signJson, "signatureHex");
    if (!expect(edSig1.size() == 128U, "ED25519 签名应为 64 字节 (128 hex)")) return 1;

    std::string verJson;
    if (!expect(callVerify(edSpki, 2, payload, edSig1, st, verJson), "ED25519 verify 调用失败")) return 1;
    if (!expectContains(verJson, "\"valid\":true", "ED25519 verify 应为 true")) return 1;
    if (!expect(callVerify(ecSpki, 2, payload, edSig1, st, verJson), "错配公钥 ED25519 call")) return 1;
    if (!expectContains(verJson, "\"valid\":false", "错配公钥验签必败")) return 1;
    if (!expect(callVerify(edSpki, 1, payload, ecSig1, st, verJson), "错配算法 ECDSA call")) return 1;
    if (!expectContains(verJson, "\"valid\":false", "错配算法验签必败")) return 1;

    std::string tamperedEdPayload = payload;
    tamperedEdPayload.back() ^= 0x80;
    if (!expect(callVerify(edSpki, 2, tamperedEdPayload, edSig1, st, verJson), "ED25519 tampered payload")) return 1;
    if (!expectContains(verJson, "\"valid\":false", "ED25519 篡改载荷验签必败")) return 1;

    if (!expect(ofsn_hardware_key_close(edHandle) == OFSN_OK, "closeKey edHandle")) return 1;
  }

  std::printf("[HWKS_PROBES] ecProtectionLevel=%d edProtectionLevel=%d\n", ecLevel, edLevel);

  if (!exportPath.empty()) {
    std::ofstream ofs(exportPath, std::ios::binary | std::ios::trunc);
    ofs << "{\"payload\":\"" << payload << "\",\"ecSpki\":\"" << ecSpki << "\",\"ecSigHex\":\"" << ecSig1
        << "\",\"edSpki\":\"" << edSpki << "\",\"edSigHex\":\"" << edSig1
        << "\",\"ecProtectionLevel\":" << ecLevel << ",\"edProtectionLevel\":" << edLevel << "}\n";
  }

  if (!runIsolationAndManagedCases(ctx, payload, ecSpki)) return 1;
  if (!runBiometricAndPermissionCases(ctx, payload, ecSpki, ecSig1)) return 1;

  // 清理前序功能用例创建的持久化密钥（确保零 CNG/磁盘垃圾残留）。
  removeKeyBestEffort(ctx.aliceFull, "auth/p256-main", "principal-alice");
  removeKeyBestEffort(ctx.aliceFull, "auth/ed25519-main", "principal-alice");
  removeKeyBestEffort(ctx.aliceFull, "bound-key", "principal-alice");
  removeKeyBestEffort(ctx.aliceFull, "bio/protected-key", "principal-alice");
  removeKeyBestEffort(ctx.bobFull, "auth/p256-main", "principal-bob");

  if (!runConcurrencyStressCase()) return 1;

  (void)ofsn_context_destroy(ctx.aliceFull);
  (void)ofsn_context_destroy(ctx.aliceManageOnly);
  (void)ofsn_context_destroy(ctx.aliceSignOnly);
  (void)ofsn_context_destroy(ctx.bobFull);
  (void)ofsn_context_destroy(ctx.cleanup);
  (void)ofsn_context_destroy(ctx.unboundFull);
  (void)ofsn_context_destroy(ctx.empty);
  return 0;
}
