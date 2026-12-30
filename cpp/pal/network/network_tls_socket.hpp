// @aiep ofsl-network-plan-0012-v2-17-awslc-llhttp-quic#feature/network-v217-unified-pal
#ifndef OPENFSN_OFSL_CPP_PAL_NETWORK_TLS_SOCKET_HPP_
#define OPENFSN_OFSL_CPP_PAL_NETWORK_TLS_SOCKET_HPP_

// AWS-LC TLS socket 统一证书校验、mTLS、双 Pin、SNI/ALPN 与取消检查。

#include "network_provider.hpp"

#include <cstddef>
#include <cstdint>
#include <memory>
#include <optional>
#include <span>
#include <string>
#include <string_view>
#include <vector>

namespace ofsl::network::pal {

using NetworkTLSOperationCheck = void (*)(void*);

#if !defined(__EMSCRIPTEN__)

struct NetworkTLSRawTransport final {
  void* context = nullptr;
  std::size_t (*readSome)(
      void* context,
      std::span<std::byte> output,
      std::uint32_t timeoutMs,
      NetworkTLSOperationCheck operationCheck,
      void* operationContext) = nullptr;
  void (*writeAll)(
      void* context,
      std::span<const std::byte> input,
      std::uint32_t timeoutMs,
      NetworkTLSOperationCheck operationCheck,
      void* operationContext) = nullptr;
};

struct NetworkTLSClientOptions final {
  std::string peerHost;
  std::string sniHostname;
  std::vector<std::uint8_t> trustBytes;
  std::vector<std::uint8_t> clientCertBytes;
  std::vector<std::uint8_t> clientKeyBytes;
  std::optional<std::string> pinnedCertSha256Hex;
  std::optional<std::string> pinnedSpkiSha256Base64;
  std::vector<std::string> alpnProtocols;
};

class NetworkTLSSocket final {
public:
  struct Impl;

  static std::unique_ptr<NetworkTLSSocket> connect(
      NetworkTLSRawTransport transport,
      const NetworkTLSClientOptions& options,
      std::uint32_t timeoutMs,
      NetworkTLSOperationCheck operationCheck = nullptr,
      void* operationContext = nullptr);

  NetworkTLSSocket(const NetworkTLSSocket&) = delete;
  NetworkTLSSocket& operator=(const NetworkTLSSocket&) = delete;
  ~NetworkTLSSocket() noexcept;

  [[nodiscard]] std::size_t read(
      std::span<std::byte> output,
      std::uint32_t timeoutMs,
      NetworkTLSOperationCheck operationCheck = nullptr,
      void* operationContext = nullptr);
  void writeAll(
      std::span<const std::byte> input,
      std::uint32_t timeoutMs,
      NetworkTLSOperationCheck operationCheck = nullptr,
      void* operationContext = nullptr);
  void closeNotify() noexcept;
  [[nodiscard]] const std::string& negotiatedAlpn() const noexcept;

private:
  explicit NetworkTLSSocket(std::unique_ptr<Impl> impl);

  std::unique_ptr<Impl> impl_;
};

#else

class NetworkTLSSocket final {
public:
  static std::unique_ptr<NetworkTLSSocket> connect(
      int socketValue,
      std::string_view host,
      std::uint32_t timeoutMs,
      NetworkTLSOperationCheck operationCheck = nullptr,
      void* operationContext = nullptr);

  NetworkTLSSocket(const NetworkTLSSocket&) = delete;
  NetworkTLSSocket& operator=(const NetworkTLSSocket&) = delete;
  ~NetworkTLSSocket() noexcept;

  [[nodiscard]] std::size_t read(
      std::span<std::byte> output,
      std::uint32_t timeoutMs,
      NetworkTLSOperationCheck operationCheck = nullptr,
      void* operationContext = nullptr);
  void writeAll(
      std::span<const std::byte> input,
      std::uint32_t timeoutMs,
      NetworkTLSOperationCheck operationCheck = nullptr,
      void* operationContext = nullptr);
  void closeNotify() noexcept;

private:
  struct Impl;
  explicit NetworkTLSSocket(std::unique_ptr<Impl> impl);

  std::unique_ptr<Impl> impl_;
};

#endif

}  // namespace ofsl::network::pal

#endif  // OPENFSN_OFSL_CPP_PAL_NETWORK_TLS_SOCKET_HPP_
