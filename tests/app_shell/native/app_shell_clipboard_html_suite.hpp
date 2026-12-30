// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1b-app-content-bridge
// @openfsn/ofsl-app-shell 富剪贴板 HTML 前台焦点强门禁、探长零副作用、未知键拒止、Fuzz 幂等与 >=1000 次并发压测子套件。
#ifndef OPENFSN_OFSL_TESTS_APP_SHELL_CLIPBOARD_HTML_SUITE_HPP_
#define OPENFSN_OFSL_TESTS_APP_SHELL_CLIPBOARD_HTML_SUITE_HPP_

inline void testClipboardHtml(const std::string& repoRoot) {
  ScopedContext wrongCtx("[\"app.lifecycle.read\"]");
  ScopedContext rwCtx("[\"app_shell.clipboard.write\",\"app_shell.clipboard.read\"]");
  ScopedContext bgRwCtx(
      "[\"app_shell.clipboard.write\",\"app_shell.clipboard.read\",\"app_shell.clipboard.background_access\"]");
  std::string out;

  const char* evilHtml =
      "<p><strong>Hello</strong></p>"
      "<script/>alert(1)<script>steal()</script>"
      "<iframe src=\"javascript:alert(1)\"></iframe>"
      "<svg><desc><![CDATA[</desc><script>x()</script>]]></svg>"
      "<math><mtext><style><img src=x onerror=alert(1)></style></mtext></math>"
      "<a href=\"javascript:alert(1)\" onclick=\"bad()\" style=\"color:red\">bad</a>"
      "<a href=\"https://openfsn.org\">good</a>";
  const char* plainJson = "\"plain-fallback-ok\"";
  const char* noFocusOpts = "{\"maxBytes\":4194304,\"requireForegroundFocus\":false}";
  const char* strictFocusOpts = "{\"maxBytes\":4194304,\"requireForegroundFocus\":true}";
  const char* unknownOpts = "{\"maxBytes\":4096,\"unknownFlag\":true}";

  // Plan0049 权限越权负测。
  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_clipboard_html_write(
              wrongCtx.ptr, evilHtml, std::strlen(evilHtml),
              nullptr, 0ULL, reinterpret_cast<const std::uint8_t*>(noFocusOpts), std::strlen(noFocusOpts), b, c, l);
        }, &out) == OFSN_ERR_PERMISSION_DENIED, "clipboardWriteHtml 缺权限必须拒止");
  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_clipboard_html_read(
              wrongCtx.ptr, reinterpret_cast<const std::uint8_t*>(noFocusOpts), std::strlen(noFocusOpts), b, c, l);
        }, &out) == OFSN_ERR_PERMISSION_DENIED, "clipboardReadHtml 缺权限必须拒止");
  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_clipboard_formats_list(wrongCtx.ptr, b, c, l);
        }, &out) == OFSN_ERR_PERMISSION_DENIED, "clipboardListFormats 缺权限必须拒止");

  // N-2：配置 JSON 含未知键必须严格拒绝。
  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_clipboard_html_write(
              bgRwCtx.ptr, "<p>a</p>", 8ULL, nullptr, 0ULL,
              reinterpret_cast<const std::uint8_t*>(unknownOpts), std::strlen(unknownOpts), b, c, l);
        }, &out) == OFSN_ERR_INVALID_ARG, "clipboardWriteHtml 遇到未知 options 键必须返回 INVALID_ARG");
  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_clipboard_html_read(
              bgRwCtx.ptr, reinterpret_cast<const std::uint8_t*>(unknownOpts), std::strlen(unknownOpts), b, c, l);
        }, &out) == OFSN_ERR_INVALID_ARG, "clipboardReadHtml 遇到未知 options 键必须返回 INVALID_ARG");

  // 4 MiB 上限与非法 maxBytes 选项拒止。
  const char* badMaxOpts = "{\"maxBytes\":4194305,\"requireForegroundFocus\":false}";
  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_clipboard_html_write(
              rwCtx.ptr, "<p>a</p>", 8ULL, nullptr, 0ULL,
              reinterpret_cast<const std::uint8_t*>(badMaxOpts), std::strlen(badMaxOpts), b, c, l);
        }, &out) == OFSN_ERR_INVALID_ARG, "超过 4 MiB 的 options.maxBytes 必须拒绝");

  std::string over4MiB(4U * 1024U * 1024U + 1U, 'a');
  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_clipboard_html_write(
              rwCtx.ptr, over4MiB.data(), over4MiB.size(), nullptr, 0ULL,
              reinterpret_cast<const std::uint8_t*>(noFocusOpts), std::strlen(noFocusOpts), b, c, l);
        }, &out) == OFSN_APP_SHELL_ERR_PAYLOAD_TOO_LARGE, "超过 4 MiB 的 HTML 负载必须返回 PAYLOAD_TOO_LARGE");

  // M-1 前台焦点强门禁：普通上下文即便传入 requireForegroundFocus=false 也一律返回 FOCUS_REQUIRED (-45007)。
  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_clipboard_html_write(rwCtx.ptr, "<p>focus</p>", 12ULL, nullptr, 0ULL, nullptr, 0ULL, b, c, l);
        }, &out) == OFSN_APP_SHELL_ERR_FOCUS_REQUIRED, "普通上下文默认后台写 HTML 必须返回 FOCUS_REQUIRED");
  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_clipboard_html_read(rwCtx.ptr, nullptr, 0ULL, b, c, l);
        }, &out) == OFSN_APP_SHELL_ERR_FOCUS_REQUIRED, "普通上下文默认后台读 HTML 必须返回 FOCUS_REQUIRED");
  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_clipboard_html_write(
              rwCtx.ptr, "<p>bypass</p>", 13ULL, nullptr, 0ULL,
              reinterpret_cast<const std::uint8_t*>(noFocusOpts), std::strlen(noFocusOpts), b, c, l);
        }, &out) == OFSN_APP_SHELL_ERR_FOCUS_REQUIRED, "普通上下文传 requireForegroundFocus=false 写 HTML 必须仍被 FOCUS_REQUIRED 拦截");
  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_clipboard_html_read(
              rwCtx.ptr, reinterpret_cast<const std::uint8_t*>(noFocusOpts), std::strlen(noFocusOpts), b, c, l);
        }, &out) == OFSN_APP_SHELL_ERR_FOCUS_REQUIRED, "普通上下文传 requireForegroundFocus=false 读 HTML 必须仍被 FOCUS_REQUIRED 拦截");
  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_clipboard_html_write(
              bgRwCtx.ptr, "<p>strict</p>", 13ULL, nullptr, 0ULL,
              reinterpret_cast<const std::uint8_t*>(strictFocusOpts), std::strlen(strictFocusOpts), b, c, l);
        }, &out) == OFSN_APP_SHELL_ERR_FOCUS_REQUIRED, "后台特权上下文显式收紧 requireForegroundFocus=true 必须仍要求焦点");

  // 具备受信任后台特权上下文时，验证写 -> 探长零副作用 -> 格式枚举 -> 读 -> 二次清洗幂等闭环。
  const ofsn_status_t writeSt = callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
    return ofsn_clipboard_html_write(
        bgRwCtx.ptr, evilHtml, std::strlen(evilHtml),
        reinterpret_cast<const std::uint8_t*>(plainJson), std::strlen(plainJson),
        reinterpret_cast<const std::uint8_t*>(noFocusOpts), std::strlen(noFocusOpts), b, c, l);
  }, &out);
  if (writeSt == OFSN_OK) {
    check(out.find("\"sanitized\":true") != std::string::npos &&
          out.find("\"strippedNodes\":0") == std::string::npos,
          "写入恶意 HTML 必须发生净化并记录 strippedNodes > 0");
#if defined(_WIN32)
    check(out.find("\"wrotePlainTextFallback\":true") != std::string::npos,
          "Windows 写入纯文本回退必须如实返回 wrotePlainTextFallback=true");
#elif defined(__linux__)
    check(out.find("\"wrotePlainTextFallback\":false") != std::string::npos,
          "Linux 未实际写入纯文本回退时必须诚实返回 wrotePlainTextFallback=false");
#endif

    // M-2：clipboardWriteHtml 探长（nullptr/0 与过小缓冲）必须返 BUFFER_TOO_SMALL 且绝不篡改剪贴板！
    const char* sentinelHtml = "<p>PROBE_MUST_NOT_TOUCH_CLIPBOARD</p>";
    std::uint64_t clipProbeLen = 0ULL;
    const ofsn_status_t clipProbeSt = ofsn_clipboard_html_write(
        bgRwCtx.ptr, sentinelHtml, std::strlen(sentinelHtml), nullptr, 0ULL,
        reinterpret_cast<const std::uint8_t*>(noFocusOpts), std::strlen(noFocusOpts),
        nullptr, 0ULL, &clipProbeLen);
    check(clipProbeSt == OFSN_ERR_BUFFER_TOO_SMALL && clipProbeLen > 16ULL,
          "clipboardWriteHtml nullptr/0 探长必须返回 BUFFER_TOO_SMALL 并填充所需长度");
    std::uint8_t smallClipBuf[4]{};
    std::uint64_t clipSmallLen = 0ULL;
    check(ofsn_clipboard_html_write(
              bgRwCtx.ptr, sentinelHtml, std::strlen(sentinelHtml), nullptr, 0ULL,
              reinterpret_cast<const std::uint8_t*>(noFocusOpts), std::strlen(noFocusOpts),
              smallClipBuf, sizeof(smallClipBuf), &clipSmallLen) == OFSN_ERR_BUFFER_TOO_SMALL &&
          clipSmallLen == clipProbeLen,
          "clipboardWriteHtml 过小缓冲必须返回 BUFFER_TOO_SMALL 且零副作用");

    std::string fmtOut;
    check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
            return ofsn_clipboard_formats_list(bgRwCtx.ptr, b, c, l);
          }, &fmtOut) == OFSN_OK &&
          fmtOut.find("\"hasHtml\":true") != std::string::npos &&
          fmtOut.find("\"hasText\":true") != std::string::npos,
          "clipboardListFormats 必须检测到 HTML 与 TEXT");

    std::string readOut1;
    check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
            return ofsn_clipboard_html_read(
                bgRwCtx.ptr, reinterpret_cast<const std::uint8_t*>(noFocusOpts), std::strlen(noFocusOpts), b, c, l);
          }, &readOut1) == OFSN_OK, "clipboardReadHtml 必须成功");
    check(readOut1.find("PROBE_MUST_NOT_TOUCH_CLIPBOARD") == std::string::npos,
          "clipboardWriteHtml 探长阶段绝不得写入系统剪贴板");
    check(readOut1.find("<script") == std::string::npos &&
          readOut1.find("<iframe") == std::string::npos &&
          readOut1.find("<svg") == std::string::npos &&
          readOut1.find("<math") == std::string::npos &&
          readOut1.find("onclick") == std::string::npos &&
          readOut1.find("javascript:") == std::string::npos &&
          readOut1.find("style=") == std::string::npos &&
          readOut1.find("Hello") != std::string::npos &&
          readOut1.find("plain-fallback-ok") != std::string::npos,
          "读回 HTML 必须彻底清除全部危险载荷并保留合法内容与纯文本回退");
    check(readOut1.find("\"strippedNodes\":0") != std::string::npos,
          "已净化 HTML 写后即读二次清洗必须幂等（strippedNodes == 0）");
  } else {
    // 无头 Linux 环境诚实接受 HEADLESS_SESSION / CLIPBOARD_UNAVAILABLE。
    check(writeSt == OFSN_APP_SHELL_ERR_HEADLESS_SESSION ||
          writeSt == OFSN_APP_SHELL_ERR_CLIPBOARD_UNAVAILABLE,
          "无头或无剪贴板后端时须诚实返回受控错误码");
  }

  // 全量 clipboard_html Fuzz 语料通过共享 Layer 0 html_sanitizer 二次清洗严格幂等测试。
  const char* htmlFuzzFiles[] = {
      "valid_rich_clipboard.html", "self_closing_script.html", "mxss_svg_math_style.html",
      "entity_obfuscated_js_uri.html", "event_handlers_and_iframe.html", "depth_65_nested_divs.html",
      "data_uri_and_object_embed.html", "form_base_meta_injection.html", "unclosed_tag_confusion.html",
  };
  ofsl::html_sanitizer::SanitizeConfig cfg{};
  cfg.max_output_bytes = 4U * 1024U * 1024U;
  for (const char* f : htmlFuzzFiles) {
    const std::string raw = readFileUtf8(repoRoot + "/tests/fuzz/clipboard_html/corpus/" + f);
    std::string pass1;
    ofsl::html_sanitizer::SanitizeStats st1{};
    const auto sink = [](const char* d, std::size_t n, void* u) noexcept -> bool {
      static_cast<std::string*>(u)->assign(d, n);
      return true;
    };
    const ofsn_status_t r1 = ofsl::html_sanitizer::sanitize_html_sink(
        raw.data(), raw.size(), cfg, sink, &pass1, &st1);
    if (std::strcmp(f, "depth_65_nested_divs.html") == 0) {
      check(r1 != OFSN_OK || (st1.violation_flags & ofsl::html_sanitizer::kViolationDepthExceeded) != 0U,
            "65 层嵌套 HTML 必须触发深度预算防护");
      continue;
    }
    check(r1 == OFSN_OK, "clipboard_html Fuzz 语料一次净化必须成功");
    check(pass1.find("<script") == std::string::npos &&
          pass1.find("<iframe") == std::string::npos &&
          pass1.find("<svg") == std::string::npos &&
          pass1.find("<math") == std::string::npos &&
          pass1.find("javascript:") == std::string::npos &&
          pass1.find("onclick") == std::string::npos &&
          pass1.find("onerror") == std::string::npos,
          "净化后严禁残留任何脚本、危险标签或事件处理器");

    std::string pass2;
    ofsl::html_sanitizer::SanitizeStats st2{};
    const ofsn_status_t r2 = ofsl::html_sanitizer::sanitize_html_sink(
        pass1.data(), pass1.size(), cfg, sink, &pass2, &st2);
    check(r2 == OFSN_OK && pass1 == pass2 && st2.removed_tag_count == 0U && st2.removed_attribute_count == 0U,
          "二次清洗必须严格幂等且无新增剥离");
  }
}

inline void testConcurrencyStress() {
  ScopedContext ctx(
      "[\"app.lifecycle.read\",\"app.connectivity.read\",\"app.permissions.query\",\"app.deeplink.read\"]");
  setEnvVar("HTTPS_PROXY", "http://worker:SecPass!@proxy.stress.example:8080");
  setEnvVar("NO_PROXY", "10.0.0.0/8");

  constexpr int kThreads = 8;
  constexpr int kItersPerThread = 160;  // 8 * 160 = 1280 >= 1000 并发调用。
  std::atomic<int> errCount{0};
  std::vector<std::thread> workers;
  workers.reserve(kThreads);

  for (int t = 0; t < kThreads; ++t) {
    workers.emplace_back([&, t]() {
      std::string buf;
      const char* url = "https://openfsn.org/stress";
      const char* dl = "https://u:p@openfsn.org/item";
      for (int i = 0; i < kItersPerThread; ++i) {
        if (callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
              return ofsn_app_lifecycle_state_get(ctx.ptr, b, c, l);
            }, &buf) != OFSN_OK) {
          errCount.fetch_add(1, std::memory_order_relaxed);
        }
        if (callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
              return ofsn_app_proxy_resolve(ctx.ptr, url, std::strlen(url), b, c, l);
            }, &buf) != OFSN_OK || buf.find("SecPass!") != std::string::npos) {
          errCount.fetch_add(1, std::memory_order_relaxed);
        }
        if (callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
              return ofsn_app_permission_status_query(ctx.ptr, "clipboard.read", 14ULL, b, c, l);
            }, &buf) != OFSN_OK) {
          errCount.fetch_add(1, std::memory_order_relaxed);
        }
        if (callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
              return ofsn_app_deeplink_uri_validate(dl, std::strlen(dl), nullptr, 0ULL, b, c, l);
            }, &buf) != OFSN_OK || buf.find("\"redactedUri\":\"https://openfsn.org/item\"") == std::string::npos) {
          errCount.fetch_add(1, std::memory_order_relaxed);
        }
        if ((i + t) % 4 == 0) {
          std::string clean;
          ofsl::html_sanitizer::SanitizeStats st{};
          ofsl::html_sanitizer::SanitizeConfig cfg{};
          const char* sample = "<p>ok</p><script>x()</script>";
          const auto sink = [](const char* d, std::size_t n, void* u) noexcept -> bool {
            static_cast<std::string*>(u)->assign(d, n);
            return true;
          };
          if (ofsl::html_sanitizer::sanitize_html_sink(sample, std::strlen(sample), cfg, sink, &clean, &st) != OFSN_OK ||
              clean.find("<script") != std::string::npos) {
            errCount.fetch_add(1, std::memory_order_relaxed);
          }
        }
      }
    });
  }
  for (auto& w : workers) w.join();
  setEnvVar("HTTPS_PROXY", "");
  setEnvVar("NO_PROXY", "");
  check(errCount.load() == 0, ">=1000 次多线程并发调用必须零错误、零 UAF、零凭据泄露");
}

#endif  // OPENFSN_OFSL_TESTS_APP_SHELL_CLIPBOARD_HTML_SUITE_HPP_
