#ifndef OPENFSN_OFSL_CPP_PAL_NETWORK_HTTP_POSIX_SUPPORT_HPP_
#define OPENFSN_OFSL_CPP_PAL_NETWORK_HTTP_POSIX_SUPPORT_HPP_

// @aiep ofsl-network-v2-3-http-plan#feature/network-http-providers
// POSIX HTTP 连接前置校验与 socket 所有权辅助，保持传输主文件职责可审查。
#include "network_http_provider.hpp"

#ifndef _WIN32

#include <cerrno>
#include <cstdint>
#include <stdexcept>
#include <string>
#include <unistd.h>

namespace ofsl::network::pal::http_posix {

inline constexpr int kInvalidSocket = -1;

[[noreturn]] inline void throwSocketError(int error, const char* operation) {
  switch (error) {
    case ETIMEDOUT:
      throw NetworkProviderError(OFSN_ERR_TIMEOUT, operation);
    case EAGAIN:
    case EINPROGRESS:
    case EALREADY:
      throw NetworkProviderError(OFSN_ERR_BUSY, operation);
    case ENOBUFS:
    case ENOMEM:
    case EMFILE:
    case ENFILE:
      throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, operation);
    case EINVAL:
    case EAFNOSUPPORT:
    case EADDRNOTAVAIL:
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, operation);
    case EACCES:
      throw NetworkProviderError(OFSN_ERR_PERMISSION_DENIED, operation);
    case EBADF:
    case ENOTSOCK:
    case EPIPE:
    case ECONNRESET:
    case ENOTCONN:
    case ESHUTDOWN:
      throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, operation);
    default:
      throw NetworkProviderError(OFSN_ERR_INTERNAL, operation);
  }
}

class SocketOwner final {
public:
  explicit SocketOwner(int socketValue) : socket_(socketValue) {}
  SocketOwner(const SocketOwner&) = delete;
  SocketOwner& operator=(const SocketOwner&) = delete;
  ~SocketOwner() noexcept {
    if (socket_ >= 0) close(socket_);
  }
  [[nodiscard]] int get() const noexcept { return socket_; }
  [[nodiscard]] int release() noexcept {
    const auto value = socket_;
    socket_ = kInvalidSocket;
    return value;
  }

private:
  int socket_ = kInvalidSocket;
};

struct ParsedHTTPUrl final {
  std::string host;
  std::uint16_t port = 80;
  std::string path;
  std::string hostHeader;
  bool secure = false;
};

[[nodiscard]] inline ParsedHTTPUrl parseUrl(const std::string& url) {
  const bool secure = url.starts_with("https://");
  if (!secure && !url.starts_with("http://")) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "HTTP URL 非法");
  }
  if (url.find('#') != std::string::npos) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "HTTP URL 非法");
  }
  const std::size_t authorityStart = secure ? 8U : 7U;
  const auto pathStart = url.find_first_of("/?", authorityStart);
  const auto authority = url.substr(authorityStart,
      pathStart == std::string::npos ? std::string::npos : pathStart - authorityStart);
  if (authority.empty() || authority.find('@') != std::string::npos) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "HTTP URL 非法");
  }
  ParsedHTTPUrl parsed;
  parsed.secure = secure;
  parsed.port = secure ? 443U : 80U;
  parsed.path = pathStart == std::string::npos ? "/" : url.substr(pathStart);
  if (!parsed.path.starts_with('/')) parsed.path.insert(parsed.path.begin(), '/');
  if (authority.front() == '[') {
    const auto end = authority.find(']');
    if (end == std::string::npos) throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "HTTP URL 非法");
    parsed.host = authority.substr(1, end - 1);
    const auto suffix = authority.substr(end + 1);
    if (!suffix.empty()) {
      if (!suffix.starts_with(':')) throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "HTTP URL 非法");
      try {
        const auto port = std::stoul(suffix.substr(1));
        if (port == 0U || port > 65535U) throw std::out_of_range("port");
        parsed.port = static_cast<std::uint16_t>(port);
      } catch (...) {
        throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "HTTP URL 非法");
      }
    }
    parsed.hostHeader = "[" + parsed.host + "]";
  } else {
    const auto colon = authority.rfind(':');
    parsed.host = colon == std::string::npos ? authority : authority.substr(0, colon);
    if (colon != std::string::npos) {
      try {
        const auto port = std::stoul(authority.substr(colon + 1));
        if (port == 0U || port > 65535U) throw std::out_of_range("port");
        parsed.port = static_cast<std::uint16_t>(port);
      } catch (...) {
        throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "HTTP URL 非法");
      }
    }
    parsed.hostHeader = parsed.host;
  }
  if (parsed.host.empty()) throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "HTTP URL 非法");
  if (parsed.port != (secure ? 443U : 80U)) parsed.hostHeader += ":" + std::to_string(parsed.port);
  return parsed;
}

}  // namespace ofsl::network::pal::http_posix

#endif
#endif  // OPENFSN_OFSL_CPP_PAL_NETWORK_HTTP_POSIX_SUPPORT_HPP_
