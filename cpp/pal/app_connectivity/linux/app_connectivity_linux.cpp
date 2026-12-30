// @aiep ofsl-plan-0016-v224-app-platform-capabilities#feature/v224-wave1a-app-state-permissions
// Linux 平台网络连通性（/sys/class/net 扫描）与环境变量脱敏代理决议 PAL 实现（零未授权 STL、零异常）。
#include "../app_connectivity_pal.hpp"
#include "../app_connectivity_proxy_sanitize.hpp"

#include <cerrno>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>

#if defined(__linux__)
#include <dirent.h>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>
#endif

namespace ofsl::pal::app_connectivity {
namespace {

#if defined(__linux__)

bool readShortFile(const char* path, char* out, std::size_t cap) noexcept {
  if (path == nullptr || out == nullptr || cap < 2U) return false;
  out[0] = '\0';
  const int fd = ::open(path, O_RDONLY | O_NONBLOCK | O_NOFOLLOW | O_CLOEXEC);
  if (fd < 0) return false;
  struct stat st{};
  if (::fstat(fd, &st) != 0 || !S_ISREG(st.st_mode)) {
    ::close(fd);
    return false;
  }
  std::size_t total = 0U;
  while (total + 1U < cap) {
    const ssize_t r = ::read(fd, out + total, (cap - 1U) - total);
    if (r > 0) {
      total += static_cast<std::size_t>(r);
    } else if (r == 0) {
      break;
    } else if (errno == EINTR) {
      continue;
    } else {
      ::close(fd);
      out[0] = '\0';
      return false;
    }
  }
  ::close(fd);
  out[total] = '\0';
  while (total > 0U && (out[total - 1U] == '\n' || out[total - 1U] == '\r' ||
                        out[total - 1U] == ' ' || out[total - 1U] == '\t')) {
    out[--total] = '\0';
  }
  return total > 0U;
}

bool dirExists(const char* path) noexcept {
  struct stat st{};
  return ::stat(path, &st) == 0 && S_ISDIR(st.st_mode);
}

#endif

}  // namespace

ofsn_status_t query_network_status_json(
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) {
    return OFSN_ERR_NULL_PTR;
  }
#if defined(__linux__)
  std::int32_t state = OFSN_APP_CONNECTIVITY_NETWORK_CONNECTIVITY_STATE_OFFLINE;
  std::int32_t transport = OFSN_APP_CONNECTIVITY_NETWORK_TRANSPORT_KIND_UNKNOWN;
  bool isMetered = false;
  bool hasLoopback = false;

  DIR* dir = ::opendir("/sys/class/net");
  if (dir != nullptr) {
    while (struct dirent* ent = ::readdir(dir)) {
      const char* name = ent->d_name;
      if (name[0] == '.') continue;
      char pathBuf[320]{};
      char content[64]{};

      std::snprintf(pathBuf, sizeof(pathBuf), "/sys/class/net/%s/operstate", name);
      if (!readShortFile(pathBuf, content, sizeof(content))) continue;
      const bool isUp = std::strncmp(content, "up", 2U) == 0;
      const bool isUnknown = std::strncmp(content, "unknown", 7U) == 0;

      std::snprintf(pathBuf, sizeof(pathBuf), "/sys/class/net/%s/type", name);
      char typeBuf[32]{};
      const bool hasType = readShortFile(pathBuf, typeBuf, sizeof(typeBuf));
      const bool isLoopback = (hasType && std::strncmp(typeBuf, "772", 3U) == 0) ||
                              std::strcmp(name, "lo") == 0;

      if (isLoopback) {
        if (isUp || isUnknown) hasLoopback = true;
        continue;
      }
      if (!isUp) continue;

      std::snprintf(pathBuf, sizeof(pathBuf), "/sys/class/net/%s/wireless", name);
      if (dirExists(pathBuf)) {
        state = OFSN_APP_CONNECTIVITY_NETWORK_CONNECTIVITY_STATE_ONLINE;
        if (transport != OFSN_APP_CONNECTIVITY_NETWORK_TRANSPORT_KIND_ETHERNET) {
          transport = OFSN_APP_CONNECTIVITY_NETWORK_TRANSPORT_KIND_WIFI;
        }
      } else if (std::strncmp(name, "wwan", 4U) == 0 || std::strncmp(name, "rmnet", 5U) == 0) {
        state = OFSN_APP_CONNECTIVITY_NETWORK_CONNECTIVITY_STATE_METERED;
        if (transport == OFSN_APP_CONNECTIVITY_NETWORK_TRANSPORT_KIND_UNKNOWN) {
          transport = OFSN_APP_CONNECTIVITY_NETWORK_TRANSPORT_KIND_CELLULAR;
        }
        isMetered = true;
      } else {
        state = OFSN_APP_CONNECTIVITY_NETWORK_CONNECTIVITY_STATE_ONLINE;
        transport = OFSN_APP_CONNECTIVITY_NETWORK_TRANSPORT_KIND_ETHERNET;
      }
    }
    ::closedir(dir);
  }
  if (state == OFSN_APP_CONNECTIVITY_NETWORK_CONNECTIVITY_STATE_OFFLINE && hasLoopback) {
    transport = OFSN_APP_CONNECTIVITY_NETWORK_TRANSPORT_KIND_LOOPBACK;
  }

  const bool hasProxy = has_any_env_proxy();
  char json[192]{};
  const int n = std::snprintf(
      json,
      sizeof(json),
      "{\"hasProxy\":%s,\"isMetered\":%s,\"state\":%d,\"transportKind\":%d}",
      hasProxy ? "true" : "false",
      isMetered ? "true" : "false",
      static_cast<int>(state),
      static_cast<int>(transport));
  if (n <= 0 || static_cast<std::size_t>(n) >= sizeof(json)) {
    return OFSN_APP_CONNECTIVITY_ERR_CONNECTIVITY_UNAVAILABLE;
  }
  return detail::copyJsonOut(json, static_cast<std::size_t>(n), out_buf, out_cap, out_len);
#else
  *out_len = 0ULL;
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

ofsn_status_t resolve_proxy_json(
    const char* target_url,
    std::uint64_t target_url_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept {
  if (out_len == nullptr || (out_buf == nullptr && out_cap != 0ULL)) {
    return OFSN_ERR_NULL_PTR;
  }
#if defined(__linux__)
  ParsedTargetUrl target{};
  const ofsn_status_t urlSt = validate_and_parse_target_url(target_url, target_url_len, &target);
  if (urlSt != OFSN_OK) {
    *out_len = 0ULL;
    return urlSt;
  }
  const char* rawProxy = select_env_proxy_for_target(target.isSecure);
  const char* noProxyUpper = read_env_non_empty("NO_PROXY");
  const char* noProxyLower = read_env_non_empty("no_proxy");
  return resolve_sanitized_proxy_json_from_raw(
      target, rawProxy, noProxyUpper, noProxyLower, out_buf, out_cap, out_len);
#else
  static_cast<void>(target_url);
  static_cast<void>(target_url_len);
  *out_len = 0ULL;
  return OFSN_ERR_NOT_SUPPORTED;
#endif
}

}  // namespace ofsl::pal::app_connectivity
