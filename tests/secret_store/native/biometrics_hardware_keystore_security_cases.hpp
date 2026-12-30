// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1c-biometrics-keystore
// hardware_keystore 与 device_biometrics 安全隔离、managed_r1、生物会话核验、P14 权限矩阵与并发压测用例头。
#ifndef OFSL_TESTS_BIOMETRICS_HARDWARE_KEYSTORE_SECURITY_CASES_HPP
#define OFSL_TESTS_BIOMETRICS_HARDWARE_KEYSTORE_SECURITY_CASES_HPP

#include "biometrics_hardware_keystore_helpers.hpp"

#include "biometric_session_bridge.hpp"
#include "device_biometrics_core.h"
#include "hardware_keystore_core.h"
#include "ofsn_authority_state.hpp"

#include <atomic>
#include <chrono>
#include <cstdio>
#include <memory>
#include <string>
#include <thread>
#include <vector>

namespace ofsl_test::hwks {

struct TestContexts final {
  ofsn_context_t* aliceFull = nullptr;
  ofsn_context_t* aliceManageOnly = nullptr;
  ofsn_context_t* aliceSignOnly = nullptr;
  ofsn_context_t* bobFull = nullptr;
  ofsn_context_t* cleanup = nullptr;
  ofsn_context_t* unboundFull = nullptr;
  ofsn_context_t* empty = nullptr;
};

// ── 3 & 3.5 主体隔离、overwrite=true 原子替换与 managed_r1 路由回归 ──
inline bool runIsolationAndManagedCases(
    const TestContexts& ctx,
    const std::string& payload,
    const std::string& ecSpki) {
  {
    const std::string alias = "auth/p256-main";
    const std::string alice = "principal-alice";
    const std::string bob = "principal-bob";
    ofsn_hardware_key_t* tmpH = nullptr;
    ofsn_status_t st = OFSN_OK;

    if (!expect(!genKey(ctx.unboundFull, mkGenOpt(1, "unbound-key", alice), &tmpH, &st)
                && st == OFSN_ERR_PERMISSION_DENIED && tmpH == nullptr,
                "B-1: 未绑定主体的上下文 generateKey 必返 PERMISSION_DENIED")) return false;
    if (!expect(ofsn_hardware_key_open(ctx.unboundFull, alias.data(), alias.size(), alice.data(), alice.size(), &tmpH)
                == OFSN_ERR_PERMISSION_DENIED && tmpH == nullptr,
                "B-1: 未绑定主体的上下文 openKey 必返 PERMISSION_DENIED")) return false;
    std::int32_t unboundRm = -1;
    if (!expect(ofsn_hardware_key_remove(ctx.unboundFull, alias.data(), alias.size(), alice.data(), alice.size(), &unboundRm)
                == OFSN_ERR_PERMISSION_DENIED && unboundRm == 0,
                "B-1: 未绑定主体的上下文 deleteKey 必返 PERMISSION_DENIED")) return false;

    ofsn_hardware_key_t* hijack = nullptr;
    st = ofsn_hardware_key_open(ctx.bobFull, alias.data(), alias.size(), bob.data(), bob.size(), &hijack);
    if (!expect(st == OFSN_HARDWARE_KEYSTORE_ERR_PRINCIPAL_MISMATCH && hijack == nullptr,
                "Bob 用自身主体打开 Alice 同名 alias 必返 PRINCIPAL_MISMATCH")) return false;
    std::int32_t removed = -1;
    st = ofsn_hardware_key_remove(ctx.bobFull, alias.data(), alias.size(), bob.data(), bob.size(), &removed);
    if (!expect(st == OFSN_HARDWARE_KEYSTORE_ERR_PRINCIPAL_MISMATCH && removed == 0,
                "Bob 用自身主体删除 Alice 同名 alias 必返 PRINCIPAL_MISMATCH")) return false;

    const std::string aliceOpt = mkGenOpt(1, "bound-key", alice);
    ofsn_hardware_key_t* boundH = nullptr;
    if (!expect(!genKey(ctx.bobFull, aliceOpt, &boundH, &st) && st == OFSN_ERR_PERMISSION_DENIED && boundH == nullptr,
                "B-1: Bob 企图自报 principal-alice 生成密钥必返 PERMISSION_DENIED")) return false;
    if (!expect(genKey(ctx.aliceFull, aliceOpt, &boundH, &st) && boundH != nullptr, "Alice 生成自身密钥应成功")) return false;

    std::string outJson;
    if (!expect(!callGetPublicKey(ctx.unboundFull, boundH, st, outJson) && st == OFSN_ERR_PERMISSION_DENIED,
                "B-1: 未绑定主体上下文不得读取 Alice 句柄公钥")) return false;
    if (!expect(!callSign(ctx.unboundFull, boundH, payload, nullptr, st, outJson) && st == OFSN_ERR_PERMISSION_DENIED,
                "B-1: 未绑定主体上下文不得使用 Alice 句柄签名")) return false;
    if (!expect(!callGetPublicKey(ctx.bobFull, boundH, st, outJson) && st == OFSN_ERR_PERMISSION_DENIED,
                "B-1: Bob 绑定上下文不得读取 Alice 句柄公钥")) return false;
    if (!expect(!callSign(ctx.bobFull, boundH, payload, nullptr, st, outJson) && st == OFSN_ERR_PERMISSION_DENIED,
                "B-1: Bob 绑定上下文不得使用 Alice 句柄签名")) return false;

    // m-1 / M-3 回归：overwrite=true 原子代际替换后旧句柄失效且新句柄与重新 openKey 均正常签名。
    ofsn_hardware_key_t* replacedH = nullptr;
    if (!expect(genKey(ctx.aliceFull, mkGenOpt(1, "bound-key", alice, true), &replacedH, &st)
                && replacedH != nullptr && replacedH != boundH, "m-1: overwrite=true 替换密钥应成功")) return false;
    if (!expect(!callSign(ctx.aliceFull, boundH, payload, nullptr, st, outJson) && st == OFSN_ERR_NOT_INITIALIZED,
                "m-1: overwrite=true 后旧句柄必须立即失效")) return false;
    if (!expect(callSign(ctx.aliceFull, replacedH, payload, nullptr, st, outJson), "m-1: overwrite=true 后新句柄签名应成功")) return false;
    (void)ofsn_hardware_key_close(boundH);
    (void)ofsn_hardware_key_close(replacedH);

    ofsn_hardware_key_t* bobH = nullptr;
    if (!expect(genKey(ctx.bobFull, mkGenOpt(1, alias, bob), &bobH, &st) && bobH != nullptr, "Bob 独立生成同名 alias 应成功")) return false;
    std::string bobPubJson;
    if (!expect(callGetPublicKey(ctx.bobFull, bobH, st, bobPubJson), "Bob getPublicKey")) return false;
    const std::string bobSpki = extractJsonStringField(bobPubJson, "publicKeySpkiBase64");
    if (!expect(!bobSpki.empty() && bobSpki != ecSpki, "Bob 与 Alice 同名 alias 必须拥有不同密钥对")) return false;
    (void)ofsn_hardware_key_close(bobH);
  }

  // ── 3.5 B-1 managed_r1 路由实机回归 ──
  {
    auto authority = std::make_shared<ofsl::runtime::AuthorityState>();
    authority->instance = 77U; authority->alive = true; authority->closing = false;
    authority->managed = std::make_shared<ofsl::runtime::policy::ManagedState>();
    authority->managed->trustedTime = true;
    const auto nowWallMs = static_cast<std::uint64_t>(
        std::chrono::duration_cast<std::chrono::milliseconds>(
            std::chrono::system_clock::now().time_since_epoch()).count());
    const auto nowElMs = ofsl::runtime::policy::elapsedMs();

    auto owner = std::make_shared<ofsl::runtime::OwnerState>();
    owner->authority = authority; owner->instance = authority->instance; owner->incarnation = 1U;
    owner->alive = true; owner->closing = false;
    auto principal = std::make_shared<ofsl::runtime::policy::Principal>();
    principal->issuer = "https://idp.openfsn.test"; principal->audience = "openfsn-ofsl";
    principal->applicationId = "app-ks-test"; principal->subjectId = "principal-managed-alice";
    principal->sessionId = "sess-managed-1"; principal->nullTenant = true;
    principal->authenticatedAtMs = nowWallMs > 60000U ? nowWallMs - 60000U : 0U;
    principal->validUntilMs = nowWallMs + 3600000U;
    owner->principal = principal;

    auto grant = std::make_shared<ofsl::runtime::GrantState>();
    grant->owner = owner; grant->instance = owner->instance; grant->incarnation = owner->incarnation;
    grant->generation = 1U; grant->alive = true; grant->expiry = nowWallMs + 3600000U;
    grant->scopes = {"secret.keystore.manage", "secret.keystore.sign", "secret.biometrics.authenticate"};
    auto sources = std::make_shared<ofsl::runtime::policy::GrantSources>();
    sources->monotonicDeadlineMs = nowElMs + 3600000U;
    grant->sources = sources;

    auto binding = std::make_shared<ofsl::runtime::VerifiedContextBinding>();
    binding->owner = owner; binding->grant = grant; binding->generation = 1U; binding->alive = true;

    ofsn_context_t* managedCtx = nullptr;
    if (!expect(ofsl::runtime::createVerifiedContext(binding, &managedCtx) == OFSN_OK && managedCtx != nullptr,
                "managed_r1: 创建 VerifiedContext 失败")) return false;
    binding->proxy = managedCtx;

    const std::string forgedOpt = mkGenOpt(1, "managed/key", "principal-managed-bob");
    ofsn_hardware_key_t* mh = nullptr;
    if (!expect(ofsl::hardware_keystore::generateKey(
            managedCtx, reinterpret_cast<const std::uint8_t*>(forgedOpt.data()), forgedOpt.size(), &mh)
                == OFSN_ERR_PERMISSION_DENIED && mh == nullptr,
                "B-1 managed_r1: 自报他人 principalId 调 generateKey 必返 PERMISSION_DENIED")) return false;

    const std::string okOpt = mkGenOpt(1, "managed/key", "principal-managed-alice");
    if (!expect(ofsl::hardware_keystore::generateKey(
            managedCtx, reinterpret_cast<const std::uint8_t*>(okOpt.data()), okOpt.size(), &mh)
                == OFSN_OK && mh != nullptr, "B-1 managed_r1: 匹配主体 generateKey 应成功")) return false;

    std::uint64_t need = 0U, got = 0U;
    if (!expect(ofsl::hardware_keystore::sign(
            managedCtx, mh, reinterpret_cast<const std::uint8_t*>(payload.data()), payload.size(),
            nullptr, 0U, nullptr, 0U, &need) == OFSN_OK && need > 0U, "B-1 managed_r1: sign 探长应成功")) return false;
    std::string sigBuf(static_cast<std::size_t>(need), '\0');
    if (!expect(ofsl::hardware_keystore::sign(
            managedCtx, mh, reinterpret_cast<const std::uint8_t*>(payload.data()), payload.size(),
            nullptr, 0U, reinterpret_cast<std::uint8_t*>(sigBuf.data()), need, &got) == OFSN_OK && got > 0U,
                "B-1 managed_r1: sign 应成功")) return false;

    const std::string chHex = "a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90";
    const std::string bioWrong = mkBioReq(chHex, "principal-managed-bob");
    std::uint64_t bioLen = 0U;
    if (!expect(ofsl::device_biometrics::authenticateAndSign(
            managedCtx, reinterpret_cast<const std::uint8_t*>(bioWrong.data()), bioWrong.size(),
            nullptr, 0U, &bioLen) == OFSN_ERR_PERMISSION_DENIED,
                "B-1 managed_r1: device_biometrics 主体不匹配必返 PERMISSION_DENIED")) return false;
    const std::string bioRight = mkBioReq(chHex, "principal-managed-alice");
    if (!expect(ofsl::device_biometrics::authenticateAndSign(
            managedCtx, reinterpret_cast<const std::uint8_t*>(bioRight.data()), bioRight.size(),
            nullptr, 0U, &bioLen) == OFSN_ERR_BUFFER_TOO_SMALL && bioLen == 1024U,
                "B-1/M-2 managed_r1: device_biometrics 匹配主体探长必返 BUFFER_TOO_SMALL 且不调 PAL")) return false;

    std::int32_t rmManaged = 0;
    const std::string mkAlias = "managed/key";
    const std::string mkPid = "principal-managed-alice";
    (void)ofsl::hardware_keystore::deleteKey(
        managedCtx, mkAlias.data(), mkAlias.size(), mkPid.data(), mkPid.size(), &rmManaged);

    (void)ofsn_hardware_key_close(mh);
    mh = nullptr;
    if (!expect(ofsl::hardware_keystore::generateKey(
            managedCtx, reinterpret_cast<const std::uint8_t*>(okOpt.data()), okOpt.size(), &mh)
                == OFSN_OK && mh != nullptr, "B-1 managed_r1: 二次生成应成功")) return false;

    binding->alive = false;
    ofsl::runtime::deactivateVerifiedContext(managedCtx);
    if (!expect(ofsl::hardware_keystore::sign(
            managedCtx, mh, reinterpret_cast<const std::uint8_t*>(payload.data()), payload.size(),
            nullptr, 0U, nullptr, 0U, &need) == OFSN_ERR_PERMISSION_DENIED,
                "B-1 managed_r1: 撤销后 sign 必返 PERMISSION_DENIED")) return false;
    (void)ofsn_hardware_key_close(mh);
    ofsl::runtime::releaseVerifiedContext(managedCtx);

    ofsn_context_t* cleanupManaged = makeContext(
        "[\"secret.keystore.manage\",\"secret.principal.principal-managed-alice\"]");
    if (cleanupManaged != nullptr) {
      removeKeyBestEffort(cleanupManaged, mkAlias, mkPid);
      (void)ofsn_context_destroy(cleanupManaged);
    }
  }
  return true;
}

// ── 4–9 删后句柄失效、生物会话核验、参数边界、device_biometrics、P14 与 ownerCleanup ──
inline bool runBiometricAndPermissionCases(
    const TestContexts& ctx,
    const std::string& payload,
    const std::string& ecSpki,
    const std::string& ecSig1) {
  // 4. deleteKey 后既有活跃句柄再 sign / getPublicKey 立即失效
  {
    const std::string delAlias = "ephemeral/delete-test";
    const std::string pid = "principal-alice";
    ofsn_hardware_key_t* h1 = nullptr;
    ofsn_hardware_key_t* h2 = nullptr;
    if (!expect(genKey(ctx.aliceFull, mkGenOpt(2, delAlias, pid), &h1), "generateKey delete-test")) return false;
    if (!expect(ofsn_hardware_key_open(ctx.aliceFull, delAlias.data(), delAlias.size(), pid.data(), pid.size(), &h2) == OFSN_OK,
            "openKey delete-test")) return false;

    std::int32_t removed = 0;
    ofsn_status_t st = ofsn_hardware_key_remove(ctx.aliceFull, delAlias.data(), delAlias.size(), pid.data(), pid.size(), &removed);
    if (!expect(st == OFSN_OK && removed == 1, "deleteKey 应返回 true")) return false;

    std::string outJson;
    if (!expect(!callSign(ctx.aliceFull, h1, payload, nullptr, st, outJson) && st == OFSN_ERR_NOT_INITIALIZED,
                "deleteKey 后活跃句柄 h1 sign 必须立即失效")) return false;
    if (!expect(!callSign(ctx.aliceFull, h2, payload, nullptr, st, outJson) && st == OFSN_ERR_NOT_INITIALIZED,
                "deleteKey 后活跃句柄 h2 sign 必须立即失效")) return false;
    if (!expect(!callGetPublicKey(ctx.aliceFull, h1, st, outJson) && st == OFSN_ERR_NOT_INITIALIZED,
                "deleteKey 后活跃句柄 getPublicKey 必须立即失效")) return false;
    if (!expect(ofsn_hardware_key_close(h1) == OFSN_OK && ofsn_hardware_key_close(h2) == OFSN_OK,
                "已失效句柄 closeKey 应幂等成功")) return false;
  }

  // 5. requireBiometric=true 真实生物识别会话核验
  {
    ofsn_hardware_key_t* bioKey = nullptr;
    ofsn_status_t st = OFSN_OK;
    if (!expect(genKey(ctx.aliceFull, mkGenOpt(1, "bio/protected-key", "principal-alice", false, true), &bioKey, &st)
                && bioKey != nullptr, "generateKey requireBiometric=true 应成功")) return false;
    std::string outJson;
    if (!expect(!callSign(ctx.aliceFull, bioKey, payload, nullptr, st, outJson)
                && st == OFSN_HARDWARE_KEYSTORE_ERR_BIOMETRIC_REQUIRED,
                "requireBiometric=true 无 options 直签必返 BIOMETRIC_REQUIRED")) return false;
    const std::string forgedSignOpts = "{\"allowDevicePinFallback\":true,\"reason\":\"bypass\",\"sessionContext\":\"sess-1\"}";
    if (!expect(!callSign(ctx.aliceFull, bioKey, payload, &forgedSignOpts, st, outJson)
                && st == OFSN_HARDWARE_KEYSTORE_ERR_BIOMETRIC_REQUIRED,
                "requireBiometric=true 伪造普通 options 直签仍必返 BIOMETRIC_REQUIRED")) return false;

    const std::int64_t nowSec = ofsl::biometric_session::currentUnixSeconds();
    const std::uint8_t digest[32] = {
        0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88, 0x99, 0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff, 0x01,
        0x10, 0x20, 0x30, 0x40, 0x50, 0x60, 0x70, 0x80, 0x90, 0xa0, 0xb0, 0xc0, 0xd0, 0xe0, 0xf0, 0x02,
    };
    static_cast<void>(ofsl::biometric_session::recordVerifiedSession(
        "principal-bob", 13U, "bio/protected-key", 17U, "sess-bob-valid", 14U, digest, 3, nowSec, 60));
    const std::string bobSessOpts = "{\"allowDevicePinFallback\":false,\"reason\":\"sign\",\"sessionContext\":\"sess-bob-valid\"}";
    if (!expect(!callSign(ctx.aliceFull, bioKey, payload, &bobSessOpts, st, outJson)
                && st == OFSN_HARDWARE_KEYSTORE_ERR_BIOMETRIC_REQUIRED,
                "requireBiometric=true 跨主体会话必返 BIOMETRIC_REQUIRED")) return false;

    static_cast<void>(ofsl::biometric_session::recordVerifiedSession(
        "principal-alice", 15U, "bio/protected-key", 17U, "sess-expired", 12U, digest, 3, nowSec - 600, 60));
    const std::string expSessOpts = "{\"allowDevicePinFallback\":false,\"reason\":\"sign\",\"sessionContext\":\"sess-expired\"}";
    if (!expect(!callSign(ctx.aliceFull, bioKey, payload, &expSessOpts, st, outJson)
                && st == OFSN_HARDWARE_KEYSTORE_ERR_BIOMETRIC_REQUIRED,
                "requireBiometric=true 已过期会话必返 BIOMETRIC_REQUIRED")) return false;

    static_cast<void>(ofsl::biometric_session::recordVerifiedSession(
        "principal-alice", 15U, "bio/protected-key", 17U, "sess-alice-strong", 17U, digest, 3, nowSec, 120));
    const std::string validSessOpts = "{\"allowDevicePinFallback\":false,\"reason\":\"sign\",\"sessionContext\":\"sess-alice-strong\"}";
    if (!expect(callSign(ctx.aliceFull, bioKey, payload, &validSessOpts, st, outJson)
                && outJson.find("\"signCounter\":\"1\"") != std::string::npos,
                "requireBiometric=true 有效未过期生物会话必须放行并签名成功")) return false;
    const std::string tokenOpts =
        "{\"allowDevicePinFallback\":false,\"reason\":\"sign\",\"sessionContext\":\"ofsl-bio-v1:112233445566778899aabbccddeeff01102030405060708090a0b0c0d0e0f002\"}";
    if (!expect(callSign(ctx.aliceFull, bioKey, payload, &tokenOpts, st, outJson)
                && outJson.find("\"signCounter\":\"2\"") != std::string::npos,
                "requireBiometric=true 有效生物绑定摘要凭证必须放行并递增 signCounter")) return false;

    ofsl::biometric_session::clearAllSessions();
    (void)ofsn_hardware_key_close(bioKey);
  }

  // 6. 别名白名单、重复生成与载荷上限负测
  {
    ofsn_hardware_key_t* badH = nullptr;
    ofsn_status_t st = OFSN_OK;
    if (!expect(!genKey(ctx.aliceFull, mkGenOpt(1, "../escape", "principal-alice"), &badH, &st)
                && st == OFSN_HARDWARE_KEYSTORE_ERR_INVALID_ALIAS, "含 .. 别名必返 INVALID_ALIAS")) return false;
    if (!expect(!genKey(ctx.aliceFull, mkGenOpt(1, "auth/p256-main", "principal-alice"), &badH, &st)
                && st == OFSN_HARDWARE_KEYSTORE_ERR_KEY_ALREADY_EXISTS, "重复生成且 overwrite=false 必返 KEY_ALREADY_EXISTS")) return false;
    std::string oversized(1024U * 1024U + 1U, 'A');
    std::string verJson;
    if (!expect(!callVerify(ecSpki, 1, oversized, ecSig1, st, verJson)
                && st == OFSN_HARDWARE_KEYSTORE_ERR_PAYLOAD_TOO_LARGE, "超 1 MiB 载荷 verify 必返 PAYLOAD_TOO_LARGE")) return false;
  }

  // 7. device_biometrics 能力探测、主体隔离、探长零 PAL 与 SEC-29 挑战强熵
  {
    ofsn_status_t st = OFSN_OK;
    std::string capsJson;
    if (!expect(callBiometricCaps(ctx.aliceFull, st, capsJson), "device_biometrics.getCapabilities 失败")) return false;
    std::printf("[BIO_CAPS] %s\n", capsJson.c_str());
    const bool bioEnrolled = capsJson.find("\"enrolled\":true") != std::string::npos;
    const bool bioAvailable = capsJson.find("\"available\":true") != std::string::npos;
    const bool bioStrong = capsJson.find("\"authLevel\":3") != std::string::npos;
    if (!expect(!bioStrong || (bioAvailable && bioEnrolled),
                "未录入或不可用时严禁上报 BIOMETRIC_STRONG (3)")) return false;

    std::string outJson;
    const std::string validHex = "a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90";
    const std::string reqValidChallenge = mkBioReq(validHex, "p1");
    if (!expect(callBiometricSign(ctx.unboundFull, reqValidChallenge, outJson) == OFSN_ERR_PERMISSION_DENIED,
                "B-1: 未绑定主体调 device_biometrics.authenticateAndSign 必返 PERMISSION_DENIED")) return false;
    if (!expect(callBiometricSign(ctx.bobFull, reqValidChallenge, outJson) == OFSN_ERR_PERMISSION_DENIED,
                "B-1: 跨主体自报 p1 调 device_biometrics.authenticateAndSign 必返 PERMISSION_DENIED")) return false;

    if (!expect(callBiometricSign(ctx.aliceFull, mkBioReq("", "p1", false), outJson) == OFSN_DEVICE_BIOMETRICS_ERR_INVALID_CHALLENGE,
                "缺 challengeHex 必返 INVALID_CHALLENGE")) return false;
    if (!expect(callBiometricSign(ctx.aliceFull, mkBioReq("0102030405060708090a0b0c0d0e0f", "p1"), outJson)
                == OFSN_DEVICE_BIOMETRICS_ERR_INVALID_CHALLENGE, "短于 16B challengeHex 必返 INVALID_CHALLENGE")) return false;
    if (!expect(callBiometricSign(ctx.aliceFull, mkBioReq(std::string(64U, '0'), "p1"), outJson)
                == OFSN_DEVICE_BIOMETRICS_ERR_INVALID_CHALLENGE, "全零 challengeHex 必返 INVALID_CHALLENGE")) return false;

    std::uint64_t probeNeed = 0U;
    st = ofsn_device_biometrics_assertion_sign(
        ctx.aliceFull,
        reinterpret_cast<const std::uint8_t*>(reqValidChallenge.data()), reqValidChallenge.size(),
        nullptr, 0U, &probeNeed);
    if (!expect(st == OFSN_ERR_BUFFER_TOO_SMALL && probeNeed == 1024U,
                "M-2: 探长阶段必返 BUFFER_TOO_SMALL(out_len=1024) 且绝不触发 PAL")) return false;

    st = callBiometricSign(ctx.aliceFull, reqValidChallenge, outJson);
    if (!expect(st == OFSN_DEVICE_BIOMETRICS_ERR_BIOMETRICS_UNAVAILABLE
                || st == OFSN_DEVICE_BIOMETRICS_ERR_HEADLESS_SESSION,
                "自动化非交互环境中 authenticateAndSign 必安全拒止且不弹窗卡死")) return false;
  }

  // 8. P14 权限矩阵越权负测
  {
    const std::string genOpts = mkGenOpt(1, "perm-check", "principal-alice");
    ofsn_hardware_key_t* h = nullptr;
    ofsn_status_t st = OFSN_OK;
    if (!expect(!genKey(nullptr, genOpts, &h, &st) && st == OFSN_ERR_PERMISSION_DENIED, "nullptr generateKey 必返 PERMISSION_DENIED")) return false;
    if (!expect(!genKey(ctx.aliceSignOnly, genOpts, &h, &st) && st == OFSN_ERR_PERMISSION_DENIED, "缺 manage 调 generateKey 必返 PERMISSION_DENIED")) return false;

    const std::string a = "auth/p256-main", p = "principal-alice";
    if (!expect(ofsn_hardware_key_open(ctx.aliceManageOnly, a.data(), a.size(), p.data(), p.size(), &h)
                == OFSN_ERR_PERMISSION_DENIED, "缺 sign 调 openKey 必返 PERMISSION_DENIED")) return false;
    std::int32_t rm = 0;
    if (!expect(ofsn_hardware_key_remove(ctx.aliceSignOnly, a.data(), a.size(), p.data(), p.size(), &rm)
                == OFSN_ERR_PERMISSION_DENIED, "缺 manage 调 deleteKey 必返 PERMISSION_DENIED")) return false;

    std::string outJson;
    if (!expect(!callBiometricCaps(ctx.aliceManageOnly, st, outJson) && st == OFSN_ERR_PERMISSION_DENIED,
                "缺 authenticate 调 getCapabilities 必返 PERMISSION_DENIED")) return false;
    if (!expect(callBiometricSign(ctx.empty, mkBioReq("a1b2c3d4e5f60718293a4b5c6d7e8f90", "p1"), outJson)
                == OFSN_ERR_PERMISSION_DENIED, "缺 authenticate 调 authenticateAndSign 必返 PERMISSION_DENIED")) return false;
  }

  // 9. ownerCleanup 幂等清理进程句柄但绝不删除持久化密钥
  {
    const std::string cAlias = "cleanup-check";
    const std::string cPid = "principal-cleanup";
    ofsn_hardware_key_t* ch = nullptr;
    ofsn_status_t st = OFSN_OK;
    std::string outJson;
    if (!expect(genKey(ctx.cleanup, mkGenOpt(1, cAlias, cPid), &ch), "ownerCleanup 前 generateKey")) return false;
    if (!expect(callSign(ctx.cleanup, ch, payload, nullptr, st, outJson)
                && outJson.find("\"signCounter\":\"1\"") != std::string::npos, "ownerCleanup 前 sign #1")) return false;
    if (!expect(ofsn_hardware_keystore_owner_cleanup() == OFSN_OK, "ownerCleanup #1 应返回 OFSN_OK")) return false;
    if (!expect(ofsn_hardware_keystore_owner_cleanup() == OFSN_OK, "ownerCleanup #2 应幂等返回 OFSN_OK")) return false;
    if (!expect(!callSign(ctx.cleanup, ch, payload, nullptr, st, outJson) && st == OFSN_ERR_NOT_INITIALIZED,
                "ownerCleanup 后残留句柄必须立即失效")) return false;

    ofsn_hardware_key_t* reopened = nullptr;
    if (!expect(ofsn_hardware_key_open(ctx.cleanup, cAlias.data(), cAlias.size(), cPid.data(), cPid.size(), &reopened)
                == OFSN_OK && reopened != nullptr, "ownerCleanup 后 openKey 必须成功恢复持久化密钥")) return false;
    if (!expect(callSign(ctx.cleanup, reopened, payload, nullptr, st, outJson)
                && outJson.find("\"signCounter\":\"2\"") != std::string::npos,
                "ownerCleanup 后恢复签名 signCounter 必须单调递增为 2")) return false;
    (void)ofsn_hardware_key_close(reopened);
    std::int32_t rmCleanup = 0;
    if (!expect(ofsn_hardware_key_remove(ctx.cleanup, cAlias.data(), cAlias.size(), cPid.data(), cPid.size(), &rmCleanup)
                == OFSN_OK && rmCleanup == 1, "deleteKey cleanup-check 应成功删除")) return false;
  }
  return true;
}

// ── 10. >= 1,600 次多线程高并发真实硬件 TPM/CNG + DPAPI 签名/验签/删键压测 ──
inline bool runConcurrencyStressCase() {
  constexpr int kThreads = 8;
  constexpr int kEcKeyRoundsPerThread = 2;
  constexpr int kEcSignsPerKey = 10;
  constexpr int kEdLifecyclePerThread = 180;
  constexpr int kExpectedOps = kThreads * (kEcKeyRoundsPerThread * kEcSignsPerKey + kEdLifecyclePerThread);
  std::atomic<int> failures{0};
  std::atomic<int> completedOps{0};

  std::vector<std::thread> workers;
  workers.reserve(kThreads);
  for (int tid = 0; tid < kThreads; ++tid) {
    workers.emplace_back([&, tid]() {
      const std::string pid = "stress-principal-" + std::to_string(tid);
      ofsn_context_t* tCtx = makeContext("[\"secret.keystore.manage\",\"secret.keystore.sign\",\"secret.principal." + pid + "\"]");
      if (tCtx == nullptr) { failures.fetch_add(kExpectedOps / kThreads); return; }

      for (int round = 0; round < kEcKeyRoundsPerThread; ++round) {
        const std::string alias = "stress/t" + std::to_string(tid) + "/ec" + std::to_string(round);
        ofsn_hardware_key_t* h = nullptr;
        if (!genKey(tCtx, mkGenOpt(1, alias, pid, true), &h) || h == nullptr) {
          failures.fetch_add(kEcSignsPerKey);
          continue;
        }
        ofsn_status_t st = OFSN_OK;
        std::string pubJson;
        const bool okPub = callGetPublicKey(tCtx, h, st, pubJson);
        const std::string spki = extractJsonStringField(pubJson, "publicKeySpkiBase64");
        for (int s = 0; s < kEcSignsPerKey; ++s) {
          std::string signJson, verJson;
          const std::string msg = "stress-ec-" + std::to_string(tid) + "-" + std::to_string(round) + "-" + std::to_string(s);
          const bool okSign = okPub && callSign(tCtx, h, msg, nullptr, st, signJson);
          const std::string sigHex = extractJsonStringField(signJson, "signatureHex");
          const bool okVer = okSign && callVerify(spki, 1, msg, sigHex, st, verJson)
              && verJson.find("\"valid\":true") != std::string::npos;
          if (!okVer) failures.fetch_add(1);
          else completedOps.fetch_add(1);
        }
        std::int32_t removed = 0;
        std::string postDelJson;
        const bool okDel = ofsn_hardware_key_remove(tCtx, alias.data(), alias.size(), pid.data(), pid.size(), &removed) == OFSN_OK && removed == 1;
        const bool okPostDelReject = !callSign(tCtx, h, "after-del", nullptr, st, postDelJson) && st == OFSN_ERR_NOT_INITIALIZED;
        const bool okClose = ofsn_hardware_key_close(h) == OFSN_OK;
        if (!okDel || !okPostDelReject || !okClose) failures.fetch_add(1);
      }

      for (int iter = 0; iter < kEdLifecyclePerThread; ++iter) {
        const std::string alias = "stress/t" + std::to_string(tid) + "/ed" + std::to_string(iter);
        ofsn_hardware_key_t* h = nullptr;
        if (!genKey(tCtx, mkGenOpt(2, alias, pid, true), &h) || h == nullptr) { failures.fetch_add(1); continue; }
        ofsn_status_t st = OFSN_OK;
        std::string pubJson, signJson, verJson, postDelJson;
        const std::string msg = "stress-ed-" + std::to_string(tid) + "-" + std::to_string(iter);
        const bool okPub = callGetPublicKey(tCtx, h, st, pubJson);
        const std::string spki = extractJsonStringField(pubJson, "publicKeySpkiBase64");
        const bool okSign = callSign(tCtx, h, msg, nullptr, st, signJson);
        const std::string sigHex = extractJsonStringField(signJson, "signatureHex");
        const bool okVer = okPub && okSign && callVerify(spki, 2, msg, sigHex, st, verJson)
            && verJson.find("\"valid\":true") != std::string::npos;
        std::int32_t removed = 0;
        const bool okDel = ofsn_hardware_key_remove(tCtx, alias.data(), alias.size(), pid.data(), pid.size(), &removed) == OFSN_OK && removed == 1;
        const bool okPostDelReject = !callSign(tCtx, h, msg, nullptr, st, postDelJson) && st == OFSN_ERR_NOT_INITIALIZED;
        const bool okClose = ofsn_hardware_key_close(h) == OFSN_OK;
        if (!okVer || !okDel || !okPostDelReject || !okClose) failures.fetch_add(1);
        else completedOps.fetch_add(1);
      }
      (void)ofsn_context_destroy(tCtx);
    });
  }
  for (auto& w : workers) w.join();

  if (!expect(failures.load() == 0 && completedOps.load() == kExpectedOps,
              "1600 次并发生成/签名/验签/删键/关闭压测出现失败")) return false;
  if (!expect(ofsn_hardware_keystore_owner_cleanup() == OFSN_OK, "压测结束后 ownerCleanup")) return false;
  std::printf("BIOMETRICS_AND_HARDWARE_KEYSTORE_CLOSURE_OK total_concurrent=%d\n", completedOps.load());
  return true;
}

}  // namespace ofsl_test::hwks

#endif  // OFSL_TESTS_BIOMETRICS_HARDWARE_KEYSTORE_SECURITY_CASES_HPP
