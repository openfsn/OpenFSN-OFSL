// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1b-app-content-bridge
// @openfsn/ofsl-app-shell 五单元核心功能、SEC-05/SEC-35/SEC-09/SEC-29 安全红线、Plan0049 越权负测与 >=1000 次并发压测套件。

#include "ofsn_app_connectivity.h"
#include "ofsn_app_deeplink.h"
#include "ofsn_app_lifecycle.h"
#include "ofsn_app_permissions.h"
#include "ofsn_app_shell.h"
#include "ofsn_context.h"
#include "ofsn_status.h"
#include "html_sanitizer.hpp"

#include <atomic>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <sstream>
#include <string>
#include <thread>
#include <vector>

#if defined(_WIN32)
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#endif

namespace {

int gFailures = 0;

void check(bool cond, const char* msg) {
  if (!cond) {
    std::fprintf(stderr, "[FAIL] %s\n", msg);
    ++gFailures;
  }
}

void setEnvVar(const char* name, const char* value) {
#if defined(_WIN32)
  _putenv_s(name, value != nullptr ? value : "");
#else
  if (value == nullptr || value[0] == '\0') {
    ::unsetenv(name);
  } else {
    ::setenv(name, value, 1);
  }
#endif
}

struct ScopedContext final {
  ofsn_context_t* ptr = nullptr;
  explicit ScopedContext(const char* permsJson) {
    const auto st = ofsn_context_create_from_json(
        reinterpret_cast<const std::uint8_t*>(permsJson),
        static_cast<std::uint64_t>(std::strlen(permsJson)),
        &ptr);
    check(st == OFSN_OK && ptr != nullptr, "创建 ofsn_context 必须成功");
  }
  ~ScopedContext() {
    if (ptr != nullptr) ofsn_context_destroy(ptr);
  }
};

template <typename Fn>
ofsn_status_t callJsonApi(Fn fn, std::string* out) {
  out->clear();
  std::uint64_t need = 0ULL;
  ofsn_status_t st = fn(nullptr, 0ULL, &need);
  if (st != OFSN_OK && st != OFSN_ERR_BUFFER_TOO_SMALL) return st;
  // 动态字段（如 uptimeMs 位数进位或前台状态切换）可能使两次调用间长度微增，按 C ABI 标准最多扩容重试 4 次。
  for (int attempt = 0; attempt < 4; ++attempt) {
    std::string buf(static_cast<std::size_t>(need), '\0');
    std::uint64_t got = 0ULL;
    st = fn(buf.empty() ? nullptr : reinterpret_cast<std::uint8_t*>(buf.data()),
            static_cast<std::uint64_t>(buf.size()), &got);
    if (st == OFSN_OK) {
      buf.resize(static_cast<std::size_t>(got));
      *out = std::move(buf);
      return OFSN_OK;
    }
    if (st == OFSN_ERR_BUFFER_TOO_SMALL && got > need) {
      need = got;
      continue;
    }
    return st;
  }
  return st;
}

std::string readFileUtf8(const std::string& path) {
  std::ifstream ifs(path, std::ios::binary);
  std::ostringstream oss;
  oss << ifs.rdbuf();
  return oss.str();
}

void testAppLifecycle() {
  ScopedContext emptyCtx("[]");
  ScopedContext wrongCtx("[\"app.connectivity.read\"]");
  ScopedContext validCtx("[\"app.lifecycle.read\"]");
  std::string out;

  // Plan0049 权限越权与空 context 负测。
  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_app_lifecycle_state_get(nullptr, b, c, l);
        }, &out) == OFSN_ERR_PERMISSION_DENIED, "app_lifecycle nullptr context 必须拒止");
  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_app_lifecycle_state_get(emptyCtx.ptr, b, c, l);
        }, &out) == OFSN_ERR_PERMISSION_DENIED, "app_lifecycle 空权限必须拒止");
  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_app_memory_pressure_get(wrongCtx.ptr, b, c, l);
        }, &out) == OFSN_ERR_PERMISSION_DENIED, "app_lifecycle 跨模块权限必须拒止");
  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_app_launch_info_get(wrongCtx.ptr, b, c, l);
        }, &out) == OFSN_ERR_PERMISSION_DENIED, "app_lifecycle launchInfo 跨模块权限必须拒止");

  // 正常生命周期状态、内存压力与脱敏启动信息查询。
  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_app_lifecycle_state_get(validCtx.ptr, b, c, l);
        }, &out) == OFSN_OK, "app_lifecycle getState 必须成功");
  check(out.find("\"phase\":") != std::string::npos &&
        out.find("\"transitionEpoch\":") != std::string::npos &&
        out.find("\"uptimeMs\":") != std::string::npos, "app_lifecycle state JSON 字段完整");

  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_app_memory_pressure_get(validCtx.ptr, b, c, l);
        }, &out) == OFSN_OK, "app_lifecycle getMemoryPressure 必须成功");
  check(out.find("\"level\":") != std::string::npos &&
        out.find("\"systemAvailableBytes\":") != std::string::npos, "app_lifecycle memoryPressure JSON 字段完整");

  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_app_launch_info_get(validCtx.ptr, b, c, l);
        }, &out) == OFSN_OK, "app_lifecycle getLaunchInfo 必须成功");
  check(out.find("\"sanitizedEntryName\":\"") != std::string::npos &&
        out.find('\\') == std::string::npos &&
        out.find(":/") == std::string::npos, "app_lifecycle launchInfo 严禁泄露绝对路径或 argv");
}

void testAppConnectivity() {
  ScopedContext wrongCtx("[\"app.lifecycle.read\"]");
  ScopedContext validCtx("[\"app.connectivity.read\"]");
  std::string out;

  // Plan0049 越权负测。
  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_app_network_status_get(wrongCtx.ptr, b, c, l);
        }, &out) == OFSN_ERR_PERMISSION_DENIED, "app_connectivity getNetworkStatus 越权必须拒止");
  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          const char* u = "https://openfsn.org";
          return ofsn_app_proxy_resolve(wrongCtx.ptr, u, std::strlen(u), b, c, l);
        }, &out) == OFSN_ERR_PERMISSION_DENIED, "app_connectivity resolveProxy 越权必须拒止");

  // 清除干扰代理环境变量，准备精确验证。
  setEnvVar("HTTPS_PROXY", "");
  setEnvVar("https_proxy", "");
  setEnvVar("HTTP_PROXY", "");
  setEnvVar("http_proxy", "");
  setEnvVar("ALL_PROXY", "");
  setEnvVar("all_proxy", "");
  setEnvVar("NO_PROXY", "");
  setEnvVar("no_proxy", "");

  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_app_network_status_get(validCtx.ptr, b, c, l);
        }, &out) == OFSN_OK, "app_connectivity getNetworkStatus 必须成功");
  check(out.find("\"state\":") != std::string::npos &&
        out.find("\"transportKind\":") != std::string::npos, "networkStatus JSON 字段完整");

  // 非法 targetUrl 拒止测试。
  const char* badTargets[] = {
      "",
      "ftp://example.com/a",
      "file:///etc/passwd",
      "javascript:alert(1)",
      "https://openfsn.org/a\r\nX:1",
      "https://openfsn.org/a%0d%0aX:1",
      "https://openfsn.org/a%00b",
      "https://:8080/nohost",
  };
  for (const char* bad : badTargets) {
    const ofsn_status_t st = callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
      return ofsn_app_proxy_resolve(validCtx.ptr, bad, std::strlen(bad), b, c, l);
    }, &out);
    check(st == OFSN_APP_CONNECTIVITY_ERR_INVALID_TARGET_URL, "非法 targetUrl 必须返回 INVALID_TARGET_URL");
  }

  // SEC-05 / SEC-35：标准 user:pass@ 代理凭据强制剥离。
  const char* targetHttps = "https://api.openfsn.org/v1";
  setEnvVar("HTTPS_PROXY", "http://alice:TopSecret99@proxy.corp.example:8443");
  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_app_proxy_resolve(validCtx.ptr, targetHttps, std::strlen(targetHttps), b, c, l);
        }, &out) == OFSN_OK, "含凭据 HTTPS_PROXY 决议必须成功");
  check(out.find("\"credentialsStripped\":true") != std::string::npos, "必须标记 credentialsStripped=true");
  check(out.find("\"host\":\"proxy.corp.example\"") != std::string::npos, "必须提取脱敏 host");
  check(out.find("\"port\":8443") != std::string::npos, "必须提取正确 port");
  check(out.find("alice") == std::string::npos && out.find("TopSecret99") == std::string::npos &&
        out.find('@') == std::string::npos, "输出 JSON 严禁泄露任何用户名密码或 @");

  // SEC-05 / SEC-35：双 @ 与百分号编码凭据对抗（允许无尾部或单纯根路径 "/"）。
  setEnvVar("HTTPS_PROXY", "https://u%40corp:p@ss%3A1@secure-proxy.example:9443/");
  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_app_proxy_resolve(validCtx.ptr, targetHttps, std::strlen(targetHttps), b, c, l);
        }, &out) == OFSN_OK, "含双 @ 与百分号编码凭据代理必须彻底剥离");
  check(out.find("\"credentialsStripped\":true") != std::string::npos &&
        out.find("\"host\":\"secure-proxy.example\"") != std::string::npos &&
        out.find("\"mode\":3") != std::string::npos &&
        out.find("corp") == std::string::npos && out.find("p@ss") == std::string::npos &&
        out.find("ss%3A1") == std::string::npos && out.find('@') == std::string::npos,
        "双 @ 凭据剥离后严禁残留凭据片段");

  // B-5 畸形、尾部含 @/?/#/非根路径与危险代理 URI 必须 fail-closed 硬拒且零凭据泄露。
  const char* badProxies[] = {
      "http://user:pass@",
      "http://proxy%40evil.example:8080",
      "javascript://evil.example:80",
      "http://proxy.example:99999",
      "http://secretuser:9999?x@proxy.corp:8080",
      "http://secretuser/pass@proxy.corp:8080",
      "https://u:p@proxy.corp:8080/ignored",
      "http://proxy.corp:8080?k=1",
      "http://proxy.corp:8080#frag",
  };
  for (const char* bp : badProxies) {
    setEnvVar("HTTPS_PROXY", bp);
    out.clear();
    const ofsn_status_t st = callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
      return ofsn_app_proxy_resolve(validCtx.ptr, targetHttps, std::strlen(targetHttps), b, c, l);
    }, &out);
    check(st == OFSN_APP_CONNECTIVITY_ERR_PROXY_RESOLUTION_FAILED, "畸形或危险代理 URI 必须拒绝");
    check(out.find("secretuser") == std::string::npos && out.find("9999") == std::string::npos,
          "被拒绝代理严禁泄露凭据至输出缓冲");
  }

  // m-5：NO_PROXY IPv6 方括号 [::1] 与带端口 [2001:db8::1]:8443 绕过匹配。
  setEnvVar("HTTPS_PROXY", "http://alice:pw@proxy.corp.example:8080");
  setEnvVar("NO_PROXY", "[::1],[2001:db8::1]:8443");
  const char* ipv6LoopbackTarget = "https://[::1]/health";
  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_app_proxy_resolve(validCtx.ptr, ipv6LoopbackTarget, std::strlen(ipv6LoopbackTarget), b, c, l);
        }, &out) == OFSN_OK && out.find("\"bypassMatched\":true") != std::string::npos &&
        out.find("\"mode\":1") != std::string::npos, "NO_PROXY=[::1] 必须正确匹配 IPv6 回环目标");
  const char* ipv6PortMatch = "https://[2001:DB8::1]:8443/api";
  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_app_proxy_resolve(validCtx.ptr, ipv6PortMatch, std::strlen(ipv6PortMatch), b, c, l);
        }, &out) == OFSN_OK && out.find("\"bypassMatched\":true") != std::string::npos,
        "NO_PROXY=[2001:db8::1]:8443 必须按端口精确绕过");
  const char* ipv6PortMiss = "https://[2001:db8::1]:9443/api";
  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_app_proxy_resolve(validCtx.ptr, ipv6PortMiss, std::strlen(ipv6PortMiss), b, c, l);
        }, &out) == OFSN_OK && out.find("\"bypassMatched\":false") != std::string::npos,
        "NO_PROXY=[2001:db8::1]:8443 端口不匹配不得绕过");

  // NO_PROXY 后缀与 IPv4 CIDR 绕过测试。
  setEnvVar("HTTPS_PROXY", "socks5://bob:pw@socks.corp.example:1080");
  setEnvVar("NO_PROXY", ".internal.example,10.0.0.0/8,<local>");
  const char* cidrTarget = "https://10.24.8.5/health";
  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_app_proxy_resolve(validCtx.ptr, cidrTarget, std::strlen(cidrTarget), b, c, l);
        }, &out) == OFSN_OK, "NO_PROXY CIDR 匹配必须返回 DIRECT");
  check(out.find("\"bypassMatched\":true") != std::string::npos &&
        out.find("\"mode\":1") != std::string::npos, "CIDR 绕过必须为 mode=DIRECT 且 bypassMatched=true");

  const char* suffixTarget = "https://db.internal.example/metrics";
  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_app_proxy_resolve(validCtx.ptr, suffixTarget, std::strlen(suffixTarget), b, c, l);
        }, &out) == OFSN_OK, "NO_PROXY 后缀匹配必须返回 DIRECT");
  check(out.find("\"bypassMatched\":true") != std::string::npos, "后缀绕过必须生效");

  const char* nonMatchTarget = "https://evil-internal.example/";
  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_app_proxy_resolve(validCtx.ptr, nonMatchTarget, std::strlen(nonMatchTarget), b, c, l);
        }, &out) == OFSN_OK, "伪造后缀不得误绕过");
  check(out.find("\"bypassMatched\":false") != std::string::npos &&
        out.find("\"mode\":4") != std::string::npos &&
        out.find("\"credentialsStripped\":true") != std::string::npos &&
        out.find("bob") == std::string::npos, "未绕过应走 SOCKS5 且剥离凭据");

  // 清理测试环境变量。
  setEnvVar("HTTPS_PROXY", "");
  setEnvVar("NO_PROXY", "");
}

void testAppPermissions() {
  ScopedContext wrongCtx("[\"app.lifecycle.read\"]");
  ScopedContext validCtx("[\"app.permissions.query\"]");
  std::string out;

  // Plan0049 越权负测。
  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_app_permission_status_query(wrongCtx.ptr, "camera", 6ULL, b, c, l);
        }, &out) == OFSN_ERR_PERMISSION_DENIED, "app_permissions queryStatus 越权必须拒止");
  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_app_supported_permissions_list(wrongCtx.ptr, b, c, l);
        }, &out) == OFSN_ERR_PERMISSION_DENIED, "app_permissions list 越权必须拒止");

  // 全部 10 项白名单权限纯只读查询（绝不弹窗）。
  const char* validNames[] = {
      "clipboard.read", "clipboard.write", "notifications", "camera", "microphone",
      "location", "storage", "biometrics", "bluetooth", "usb",
  };
  for (const char* name : validNames) {
    const ofsn_status_t st = callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
      return ofsn_app_permission_status_query(validCtx.ptr, name, std::strlen(name), b, c, l);
    }, &out);
    check(st == OFSN_OK, "白名单权限纯只读查询必须成功");
    check(out.find("\"status\":") != std::string::npos &&
          out.find("\"canRequestInHostUi\":") != std::string::npos &&
          out.find("\"requiresOsSettings\":") != std::string::npos, "权限结果字段必须完整");
  }

  // 非法/未知/控制符权限名拒止。
  const char* invalidNames[] = {"", "unknown.perm", "CAMERA", "camera\n", "camera;rm", "clipboard.admin"};
  for (const char* bad : invalidNames) {
    const ofsn_status_t st = callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
      return ofsn_app_permission_status_query(validCtx.ptr, bad, std::strlen(bad), b, c, l);
    }, &out);
    check(st == OFSN_APP_PERMISSIONS_ERR_INVALID_PERMISSION_NAME, "非法权限名必须返回 INVALID_PERMISSION_NAME");
  }

  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_app_supported_permissions_list(validCtx.ptr, b, c, l);
        }, &out) == OFSN_OK, "listSupportedPermissions 必须成功");
  check(out.find("\"items\":[") != std::string::npos &&
        out.find("\"clipboard.read\"") != std::string::npos &&
        out.find("\"usb\"") != std::string::npos, "权限清单必须包含受控白名单项");
}

void testAppDeeplink(const std::string& repoRoot) {
  ScopedContext wrongCtx("[\"app.lifecycle.read\"]");
  ScopedContext openCtx("[\"app.deeplink.open\",\"app.deeplink.read\"]");
  std::string out;

  // 默认策略合法 https 与凭据剥离。
  const char* credUri = "https://bob:MySecretPass@openfsn.org/cb?k=1";
  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_app_deeplink_uri_validate(credUri, std::strlen(credUri), nullptr, 0ULL, b, c, l);
        }, &out) == OFSN_OK, "validateUri 合法 https 必须成功");
  check(out.find("\"valid\":true") != std::string::npos &&
        out.find("\"redactedUri\":\"https://openfsn.org/cb?k=1\"") != std::string::npos &&
        out.find("bob") == std::string::npos && out.find("MySecretPass") == std::string::npos,
        "validateUri 必须彻底剥离 user:pass@");

  // 全部 19 项强制黑名单：即使调用方在 policy.allowedSchemes 误配也一律硬拒！
  const char* forbiddenSchemes[] = {
      "javascript", "vbscript", "data", "file", "blob", "about", "ms-msdt",
      "ms-officecmd", "search-ms", "shell", "cmd", "powershell", "ms-cxh",
      "jscript", "livescript", "mocha", "jar", "view-source", "filesystem",
  };
  for (const char* sch : forbiddenSchemes) {
    const std::string uri = std::string(sch) + "://evil/payload";
    const std::string badPolicy = std::string("{\"allowedSchemes\":[\"") + sch + "\",\"https\"]}";
    check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
            return ofsn_app_deeplink_uri_validate(
                uri.data(), uri.size(),
                reinterpret_cast<const std::uint8_t*>(badPolicy.data()), badPolicy.size(), b, c, l);
          }, &out) == OFSN_OK, "validateUri 黑名单检验不应崩溃");
    check(out.find("\"valid\":false") != std::string::npos &&
          out.find("FORBIDDEN_SCHEME") != std::string::npos, "19 项黑名单即使在 policy 中误配也必须硬拒绝");

    // openExternal 遇到黑名单必须直接返回 SCHEME_DENIED 且绝不触达宿主。
    const ofsn_status_t openSt = callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
      return ofsn_app_deeplink_uri_open(
          openCtx.ptr, uri.data(), uri.size(),
          reinterpret_cast<const std::uint8_t*>(badPolicy.data()), badPolicy.size(), b, c, l);
    }, &out);
    check(openSt == OFSN_APP_DEEPLINK_ERR_SCHEME_DENIED, "openExternal 遇到黑名单必须返回 SCHEME_DENIED");
  }

  // 自定义白名单与 host 约束（Canonical JSON 键字典序）。
  const char* customPolicy = "{\"allowedHosts\":[\"workspace\"],\"allowedSchemes\":[\"myapp\"]}";
  const char* okCustom = "MYAPP://Workspace/open?id=7";
  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_app_deeplink_uri_validate(
              okCustom, std::strlen(okCustom),
              reinterpret_cast<const std::uint8_t*>(customPolicy), std::strlen(customPolicy), b, c, l);
        }, &out) == OFSN_OK && out.find("\"valid\":true") != std::string::npos &&
        out.find("\"scheme\":\"myapp\"") != std::string::npos, "自定义白名单策略匹配必须成功");

  const char* badHostCustom = "myapp://evil.host/open";
  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_app_deeplink_uri_validate(
              badHostCustom, std::strlen(badHostCustom),
              reinterpret_cast<const std::uint8_t*>(customPolicy), std::strlen(customPolicy), b, c, l);
        }, &out) == OFSN_OK && out.find("\"valid\":false") != std::string::npos &&
        out.find("HOST_NOT_ALLOWED") != std::string::npos, "不匹配 allowedHosts 必须拒绝");

  // 混淆 scheme、控制符、%0d%0a、64 KiB 超限验证。
  const char* obfuscated = "java%73cript:alert(1)";
  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_app_deeplink_uri_validate(obfuscated, std::strlen(obfuscated), nullptr, 0ULL, b, c, l);
        }, &out) == OFSN_OK && out.find("\"valid\":false") != std::string::npos, "百分号混淆 scheme 必须拒绝");

  const std::string crlfUri = "https://openfsn.org/a\r\nb";
  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_app_deeplink_uri_validate(crlfUri.data(), crlfUri.size(), nullptr, 0ULL, b, c, l);
        }, &out) == OFSN_OK && out.find("\"valid\":false") != std::string::npos, "裸 CRLF 控制符必须拒绝");

  const std::string nulUri("https://openfsn.org/a\0b", 23U);
  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_app_deeplink_uri_validate(nulUri.data(), nulUri.size(), nullptr, 0ULL, b, c, l);
        }, &out) == OFSN_OK && out.find("\"valid\":false") != std::string::npos, "内嵌 NUL 控制符必须拒绝");

  const std::string oversizeUri = "https://openfsn.org/" + std::string(65536U, 'a');
  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_app_deeplink_uri_validate(oversizeUri.data(), oversizeUri.size(), nullptr, 0ULL, b, c, l);
        }, &out) == OFSN_APP_DEEPLINK_ERR_URI_TOO_LONG, "超过 64 KiB 必须返回 URI_TOO_LONG");

  // N-2：配置 JSON 含未知键必须严格拒绝。
  const char* unknownPolicy = "{\"allowedSchemes\":[\"https\"],\"unknownKey\":true}";
  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_app_deeplink_uri_validate(
              credUri, std::strlen(credUri),
              reinterpret_cast<const std::uint8_t*>(unknownPolicy), std::strlen(unknownPolicy), b, c, l);
        }, &out) == OFSN_ERR_INVALID_ARG, "validateUri 遇到未知 policy 键必须返回 INVALID_ARG");
  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_app_deeplink_uri_open(
              openCtx.ptr, credUri, std::strlen(credUri),
              reinterpret_cast<const std::uint8_t*>(unknownPolicy), std::strlen(unknownPolicy), b, c, l);
        }, &out) == OFSN_ERR_INVALID_ARG, "openExternal 遇到未知 policy 键必须返回 INVALID_ARG");

  // M-2：openExternal 尺寸探长（nullptr/0 与过小缓冲）必须返 BUFFER_TOO_SMALL 且零副作用（绝不唤起外部程序）。
  std::uint64_t probeLen = 0ULL;
  const ofsn_status_t probeNullSt = ofsn_app_deeplink_uri_open(
      openCtx.ptr, credUri, std::strlen(credUri), nullptr, 0ULL, nullptr, 0ULL, &probeLen);
  check(probeNullSt == OFSN_ERR_BUFFER_TOO_SMALL && probeLen > 16ULL,
        "openExternal nullptr/0 探长必须返回 BUFFER_TOO_SMALL 并给出精确所需长度且零副作用");
  std::uint8_t tinyBuf[4]{};
  std::uint64_t probeTinyLen = 0ULL;
  const ofsn_status_t probeTinySt = ofsn_app_deeplink_uri_open(
      openCtx.ptr, credUri, std::strlen(credUri), nullptr, 0ULL, tinyBuf, sizeof(tinyBuf), &probeTinyLen);
  check(probeTinySt == OFSN_ERR_BUFFER_TOO_SMALL && probeTinyLen == probeLen,
        "openExternal 过小缓冲探长必须返回 BUFFER_TOO_SMALL 且零副作用");

  // Plan0049 越权负测与初始深链读取。
  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_app_deeplink_uri_open(wrongCtx.ptr, credUri, std::strlen(credUri), nullptr, 0ULL, b, c, l);
        }, &out) == OFSN_ERR_PERMISSION_DENIED, "openExternal 缺权限必须拒止");
  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_app_initial_deeplink_get(wrongCtx.ptr, b, c, l);
        }, &out) == OFSN_ERR_PERMISSION_DENIED, "getInitialLink 缺权限必须拒止");
  check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
          return ofsn_app_initial_deeplink_get(openCtx.ptr, b, c, l);
        }, &out) == OFSN_OK && out.find("\"present\":false") != std::string::npos, "getInitialLink 默认安全返回空");

  // 遍历 deeplink Fuzz 语料，验证全量 0 崩溃。
  const char* fuzzFiles[] = {
      "valid_https_link.txt", "valid_custom_myapp.txt", "forbidden_javascript.txt",
      "forbidden_ms_msdt.txt", "forbidden_file_local.txt", "forbidden_data_html.txt",
      "credentials_userinfo.txt", "encoded_crlf_injection.txt",
      "percent_obfuscated_scheme.txt", "mixed_case_ctrl_chars.txt",
  };
  const char* fuzzPolicy = "{\"allowedSchemes\":[\"https\",\"myapp\"]}";
  for (const char* f : fuzzFiles) {
    std::string content = readFileUtf8(repoRoot + "/tests/fuzz/deeplink/corpus/" + f);
    while (!content.empty() && content.back() == '\n') content.pop_back();
    check(callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
            return ofsn_app_deeplink_uri_validate(
                content.data(), content.size(),
                reinterpret_cast<const std::uint8_t*>(fuzzPolicy), std::strlen(fuzzPolicy), b, c, l);
          }, &out) == OFSN_OK, "deeplink Fuzz 语料校验必须稳定返回");
  }
}

#include "app_shell_clipboard_html_suite.hpp"

}  // namespace

int main(int argc, char** argv) {
  // 供子进程启动深链实测模式使用：只查询当前进程的真实初始深链并输出 Canonical JSON。
  if (argc >= 2 && argv[1] != nullptr && std::strcmp(argv[1], "--print-initial-link") == 0) {
    ScopedContext readCtx("[\"app.deeplink.read\"]");
    std::string out;
    const ofsn_status_t st = callJsonApi([&](std::uint8_t* b, std::uint64_t c, std::uint64_t* l) {
      return ofsn_app_initial_deeplink_get(readCtx.ptr, b, c, l);
    }, &out);
    if (st != OFSN_OK || gFailures != 0) {
      std::fprintf(stderr, "INITIAL_LINK_QUERY_FAILED status=%d failures=%d\n", static_cast<int>(st), gFailures);
      return 2;
    }
    std::printf("%s\n", out.c_str());
    return 0;
  }

  const std::string repoRoot = (argc >= 2 && argv[1] != nullptr) ? argv[1] : ".";
  testAppLifecycle();
  testAppConnectivity();
  testAppPermissions();
  testAppDeeplink(repoRoot);
  testClipboardHtml(repoRoot);
  testConcurrencyStress();
  if (gFailures != 0) {
    std::fprintf(stderr, "APP_SHELL_CAPABILITIES_SUITE_FAILED failures=%d\n", gFailures);
    return 1;
  }
  std::printf("APP_SHELL_CAPABILITIES_NATIVE_SUITE_OK\n");
  return 0;
}
