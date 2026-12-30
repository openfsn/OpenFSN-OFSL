// @aiep ofsl-platform-plan-0004-v2-15-app-capabilities#feature/plan0004-security-tests
// 载荷上限、公开 C ABI 受管链路与 P2-2 / P2-1 边界回归片段（由 platform_app_capabilities_security_test.cpp 在匿名命名空间内包含）。

void testPayloadHardLimits() {
  LegacyContextGuard clipCtx("[\"app_shell.clipboard.write\"]"), notifCtx("[\"app_shell.notification.send\"]");
  const std::string bigText(4u * 1024u * 1024u + 1u, 'a');
  const std::vector<std::uint8_t> bigBytes(4u * 1024u * 1024u + 1u, 0x5Au);
  expectStatus(ofsn_clipboard_text_set(clipCtx.get(), bigText.data(), bigText.size()), OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE, "Clip text >4MiB");
  expectStatus(ofsn_clipboard_bytes_set(clipCtx.get(), bigBytes.data(), bigBytes.size()), OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE, "Clip bytes >4MiB");
  ofsn_clipboard_text_set_operation_t* tOp = nullptr;
  expectStatus(ofsn_clipboard_text_set_operation_start(clipCtx.get(), 0, 0, 0, 0, bigText.data(), bigText.size(), &tOp), OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE, "Clip textAsync");
  check(tOp == nullptr, "tOp null");
  ofsn_clipboard_bytes_set_operation_t* bOp = nullptr;
  expectStatus(ofsn_clipboard_bytes_set_operation_start(clipCtx.get(), 0, 0, 0, 0, bigBytes.data(), bigBytes.size(), &bOp), OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE, "Clip bytesAsync");
  check(bOp == nullptr, "bOp null");

  const std::string bigTitle(257u, 't'), bigBody(4097u, 'b');
  std::uint8_t nOut[64]{}; std::uint64_t nLen = 0;
  auto post = [&](const char* t, std::size_t tl, const char* b, std::size_t bl, ofsn_status_t exp, const char* lbl) {
    expectStatus(ofsn_notification_post(notifCtx.get(), t, tl, b, bl, u8("null"), 4, nOut, sizeof(nOut), &nLen), exp, lbl);
  };
  post(bigTitle.data(), bigTitle.size(), "ok", 2, OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE, "Notif title >256B");
  post("ok", 2, bigBody.data(), bigBody.size(), OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE, "Notif body >4KiB");
  post("", 0, "ok", 2, OFSN_ERR_INVALID_ARG, "Notif 空 title");
  post("bad\ntitle", 9, "ok", 2, OFSN_ERR_INVALID_ARG, "Notif 控制字符");

  PlatformFixture f;
  const std::string g1 = groupJson(kGroup1, "[\"app_shell.shell.open\",\"secret_store.secret.write\"]");
  expectStatus(f.publish(1, 1, g1, bindingJson(kBind1, "subject-a", kGroup1, "secret-root", "secret://ofsl", "subtree") + ','
      + bindingJson(kBind2, "subject-a", kGroup1, "shell-root", "shell://ofsl/https", "exact")), OFSN_OK, "边界策略");
  Token gSec{}, gShl{};
  expectStatus(f.issue(f.ownerA, &gSec, "secret://ofsl", "[\"secret_store.secret.write\"]", OFSN_GRANT_SCOPE_SUBTREE), OFSN_OK, "Sec grant");
  expectStatus(f.issue(f.ownerA, &gShl, "shell://ofsl/https", "[\"app_shell.shell.open\"]"), OFSN_OK, "Shl grant");
  VerifiedContextGuard cSec(f.ownerA, f.bindContext(f.ownerA, gSec)), cShl(f.ownerA, f.bindContext(f.ownerA, gShl));

  const std::string longKey(257u, 's'); const std::vector<std::uint8_t> bigSec(16385u, 0x33u); const std::uint8_t sm[3] = {1, 2, 3};
  expectStatus(ofsn_secret_entry_set(cSec.get(), longKey.data(), longKey.size(), "acct", 4, sm, sizeof(sm)), OFSN_SECRET_STORE_ERR_PAYLOAD_TOO_LARGE, "svc >256B");
  expectStatus(ofsn_secret_entry_set(cSec.get(), "svc", 3, longKey.data(), longKey.size(), sm, sizeof(sm)), OFSN_SECRET_STORE_ERR_PAYLOAD_TOO_LARGE, "acct >256B");
  expectStatus(ofsn_secret_entry_set(cSec.get(), "svc", 3, "acct", 4, bigSec.data(), bigSec.size()), OFSN_SECRET_STORE_ERR_PAYLOAD_TOO_LARGE, "sec >16KiB");
  expectStatus(ofsn_secret_entry_set(cSec.get(), "bad..svc", 8, "acct", 4, sm, sizeof(sm)), OFSN_ERR_INVALID_ARG, "svc ..");
  const std::string bigUri = "https://example.com/" + std::string(4080, 'u');
  expectStatus(ofsn_shell_uri_open(cShl.get(), bigUri.data(), bigUri.size()), OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE, "Shell >4KiB");
}

// 覆盖 P0-1/P0-2：通过公开 C ABI 装配仅含 platform 非文件根（无 nativePath）的受管 authority 并闭环验证 env 读取与撤销。
void testPublicCAbiManagedPlatformEndToEnd() {
  const std::string compatId = readEnvText("OFSL_PLATFORM_CATALOG_COMPAT_ID");
  check(compatId.size() == 64, "compatId 合法");
  const char* prov =
#if defined(_WIN32)
      "windows-native-file-v1";
#else
      "linux-native-file-v1";
#endif
  const std::string cfg = std::string("{\"schemaVersion\":\"1\",\"targetId\":\"platform-capi-sec\",\"limits\":{\"managedBytesPerRuntime\":\"16777216\"},\"providerId\":\"")
      + prov + "\",\"roots\":[{\"rootId\":\"env-root\",\"resourceDomain\":\"platform\",\"uriRoot\":\"env://ofsl\"},"
      "{\"rootId\":\"secret-root\",\"resourceDomain\":\"platform\",\"uriRoot\":\"secret://ofsl\"},"
      "{\"rootId\":\"shell-root\",\"resourceDomain\":\"platform\",\"uriRoot\":\"shell://ofsl\"}],\"initialization\":{\"mode\":\"new_volatile_epoch\"}}";
  Token auth{}, owner{}, grant{}; std::uint64_t len = 0, gen = 0, revGen = 0;
  expectStatus(ofsn_trusted_application_authority_create_v1(u8(cfg.data()), cfg.size(), auth.data(), auth.size(), &len), OFSN_OK, "纯 platform 根 authority");
  struct AuthGuard final { Token& t; ~AuthGuard() { (void)ofsn_host_authority_shutdown_v1(t.data(), t.size()); } } guard{auth};

  std::array<std::uint8_t, 4096> out{};
  expectStatus(ofsn_policy_query_v1(auth.data(), auth.size(), out.data(), out.size(), &len), OFSN_OK, "query authority");
  const auto meta = parse(out.data(), len, 4096, 16, 65536, true);
  const std::string pub = makePublication("platform-capi-sec", meta.at("policyEpoch").string(), meta.at("managerEpoch").string(),
      compatId, 1, 1, groupJson(kGroup1, kScopesEnv), bindingJson(kBind1, "subject-capi", kGroup1, "env-root", "env://ofsl", "subtree"));
  expectStatus(ofsn_policy_publish_v1(auth.data(), auth.size(), u8(pub.data()), pub.size(), out.data(), out.size(), &len), OFSN_OK, "C ABI publish");

  const std::string oIn = "{\"schemaVersion\":\"1\",\"principal\":" + principalJson(true, "subject-capi") + ",\"resourceDomain\":\"platform\",\"maximumContexts\":\"4\"}";
  expectStatus(ofsn_resource_owner_create_managed_v1(auth.data(), auth.size(), u8(oIn.data()), oIn.size(), owner.data(), owner.size(), &len), OFSN_OK, "C ABI owner");
  expectStatus(ofsn_grant_issue_v1(auth.data(), auth.size(), owner.data(), owner.size(), "env://ofsl", 10, OFSN_GRANT_SCOPE_SUBTREE,
      u8(kScopesEnv), std::strlen(kScopesEnv), wallMs() + 300000, grant.data(), grant.size(), &len, &gen), OFSN_OK, "C ABI grant");

  ofsn_context_t* rawCtx = nullptr;
  expectStatus(ofsn_verified_context_bind_v1(auth.data(), auth.size(), owner.data(), owner.size(), grant.data(), grant.size(), gen, &rawCtx), OFSN_OK, "C ABI bind");
  VerifiedContextGuard mCtx(owner, rawCtx);

  LegacyContextGuard legEnv(kScopesEnv);
  (void)readCAbiEnvVar(legEnv.get(), "OFSL_APP_SEC_TEST", "null", OFSN_ERR_PERMISSION_DENIED);
  (void)readCAbiEnvVar(legEnv.get(), "PATH", "null", OFSN_ERR_PERMISSION_DENIED);

  const std::string envJson = readCAbiEnvVar(mCtx.get(), "OFSL_APP_SEC_TEST", "null", OFSN_OK);
  check(envJson.find("\"exists\":true") != std::string::npos && envJson.find("\"name\":\"OFSL_APP_SEC_TEST\"") != std::string::npos
            && envJson.find("\"value\":\"v215-sec-capi-ok\"") != std::string::npos, "C ABI managed_r1 白名单读取匹配");
  (void)readCAbiEnvVar(mCtx.get(), "PATH", "null", OFSN_ERR_PERMISSION_DENIED);

  expectStatus(ofsn_grant_revoke_v1(auth.data(), auth.size(), grant.data(), grant.size(), gen, &revGen), OFSN_OK, "C ABI revoke");
  (void)readCAbiEnvVar(mCtx.get(), "OFSL_APP_SEC_TEST", "null", OFSN_ERR_PERMISSION_DENIED);
}

// 覆盖 P2-2：禁止裸根 URI 与含冒号/单点的凭据键绕过。
void testP22Regressions() {
  PlatformFixture f;
  const std::string g1 = groupJson(kGroup1, "[\"app_shell.shell.open\",\"platform.environment.variable.read\",\"secret_store.secret.read\",\"secret_store.secret.write\"]");
  expectStatus(f.publish(1, 1, g1, bindingJson(kBind1, "subject-a", kGroup1, "env-root", "env://ofsl", "subtree") + ','
      + bindingJson(kBind2, "subject-a", kGroup1, "secret-root", "secret://ofsl", "subtree") + ','
      + bindingJson(kBind3, "subject-a", kGroup1, "shell-root", "shell://ofsl", "subtree")), OFSN_OK, "P2-2 策略");

  Token gEnv{}, gSec{}, gShl{};
  expectStatus(f.issue(f.ownerA, &gEnv, "env://ofsl", kScopesEnv, OFSN_GRANT_SCOPE_SUBTREE), OFSN_OK, "env 裸根 grant");
  expectStatus(f.issue(f.ownerA, &gSec, "secret://ofsl", kScopesSec, OFSN_GRANT_SCOPE_SUBTREE), OFSN_OK, "sec 裸根 grant");
  expectStatus(f.issue(f.ownerA, &gShl, "shell://ofsl", "[\"app_shell.shell.open\"]", OFSN_GRANT_SCOPE_SUBTREE), OFSN_OK, "shl 裸根 grant");
  VerifiedContextGuard cEnv(f.ownerA, f.bindContext(f.ownerA, gEnv)), cSec(f.ownerA, f.bindContext(f.ownerA, gSec)), cShl(f.ownerA, f.bindContext(f.ownerA, gShl));

  verifyOp(cEnv.get(), kActEnv, "env://ofsl", OFSN_ERR_PERMISSION_DENIED, "裸根 env://ofsl -9");
  verifyOp(cSec.get(), kActSecW, "secret://ofsl", OFSN_ERR_PERMISSION_DENIED, "裸根 secret://ofsl write -9");
  verifyOp(cSec.get(), kActSecR, "secret://ofsl", OFSN_ERR_PERMISSION_DENIED, "裸根 secret://ofsl read -9");
  verifyOp(cShl.get(), kActShell, "shell://ofsl", OFSN_ERR_PERMISSION_DENIED, "裸根 shell://ofsl -9");

  const std::uint8_t secVal[2] = {1, 2};
  for (const auto& pair : {std::pair{"bad:svc", "acct"}, std::pair{"svc", "bad:acct"}, std::pair{".", "acct"}, std::pair{"svc", "."}}) {
    expectStatus(ofsn_secret_entry_set(cSec.get(), pair.first, std::strlen(pair.first), pair.second, std::strlen(pair.second), secVal, sizeof(secVal)),
        OFSN_ERR_INVALID_ARG, "SecretStore 冒号/单点 -2");
  }
  for (const char* badRoot : {"env://root", "secret://root", "shell://root"}) {
    check(!isPlatformManagedRootUri(badRoot, std::strlen(badRoot)), "拒绝 ://root 根");
  }
  verifyOp(cEnv.get(), kActEnv, "env://root/OFSL_APP_DEMO", OFSN_ERR_PERMISSION_DENIED, "拒绝 env://root");
  verifyOp(cSec.get(), kActSecR, "secret://root/svc/acct", OFSN_ERR_PERMISSION_DENIED, "拒绝 secret://root");
  verifyOp(cShl.get(), kActShell, "shell://root/https", OFSN_ERR_PERMISSION_DENIED, "拒绝 shell://root");

  // P2-1：精确校验受管 URI 分段数量，拒绝畸形多段或缺失叶子段的 URI。
  verifyOp(cEnv.get(), kActEnv, "env://ofsl/extra/OFSL_APP_DEMO", OFSN_ERR_PERMISSION_DENIED, "畸形多段 env URI -9");
  verifyOp(cSec.get(), kActSecR, "secret://ofsl/svc", OFSN_ERR_PERMISSION_DENIED, "两段 secret read URI -9");
  verifyOp(cSec.get(), kActSecW, "secret://ofsl/svc", OFSN_ERR_PERMISSION_DENIED, "两段 secret write URI -9");
  verifyOp(cSec.get(), kActSecR, "secret://ofsl/svc/acct/extra", OFSN_ERR_PERMISSION_DENIED, "四段 secret read URI -9");
  verifyOp(cSec.get(), kActSecW, "secret://ofsl/svc/acct/extra", OFSN_ERR_PERMISSION_DENIED, "四段 secret write URI -9");
  verifyOp(cShl.get(), kActShell, "shell://ofsl/extra/https", OFSN_ERR_PERMISSION_DENIED, "畸形多段 shell URI -9");

  Token gBad{};
  expectStatus(f.issue(f.ownerA, &gBad, "env://ofsl/extra/OFSL_APP_DEMO", kScopesEnv), OFSN_ERR_PERMISSION_DENIED, "畸形多段 env grant -9");
  expectStatus(f.issue(f.ownerA, &gBad, "secret://ofsl/svc", kScopesSec), OFSN_ERR_PERMISSION_DENIED, "两段 secret grant -9");
  expectStatus(f.issue(f.ownerA, &gBad, "secret://ofsl/svc/acct/extra", kScopesSec), OFSN_ERR_PERMISSION_DENIED, "四段 secret grant -9");
  expectStatus(f.issue(f.ownerA, &gBad, "shell://ofsl/extra/https", "[\"app_shell.shell.open\"]"), OFSN_ERR_PERMISSION_DENIED, "畸形多段 shell grant -9");
}
