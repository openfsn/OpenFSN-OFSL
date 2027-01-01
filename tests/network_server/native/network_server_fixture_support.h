#pragma once

#if defined(_WIN32)
#define NOMINMAX
#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <ws2tcpip.h>
#else
#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <unistd.h>
#endif

#include "network_server_core.h"
#include "network_http_provider.hpp"
#include "network_websocket_provider.hpp"
#include "ofsn_context.h"
#include "Server.hpp"

#include <array>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <exception>
#include <fstream>
#include <iterator>
#include <optional>
#include <stdexcept>
#include <string>
#include <string_view>
#include <thread>
#include <utility>
#include <vector>

namespace {

namespace server = ofsl::network_server;
namespace pal = ofsl::network::pal;

#if defined(_WIN32)
using Socket = SOCKET;
constexpr Socket invalidSocket = INVALID_SOCKET;
#else
using Socket = int;
constexpr Socket invalidSocket = -1;
#endif

class TestThread final {
public:
  template <typename Function>
  explicit TestThread(Function&& function)
      : thread_([this, task = std::forward<Function>(function)]() mutable {
          try {
            task();
          } catch (...) {
            failure_ = std::current_exception();
          }
        }) {}

  TestThread(const TestThread&) = delete;
  TestThread& operator=(const TestThread&) = delete;

  ~TestThread() noexcept {
    if (thread_.joinable()) thread_.join();
  }

  void join() {
    if (thread_.joinable()) thread_.join();
    if (failure_) std::rethrow_exception(failure_);
  }

private:
  std::exception_ptr failure_;
  std::thread thread_;
};

void closeSocket(Socket socketValue) {
#if defined(_WIN32)
  closesocket(socketValue);
#else
  ::close(socketValue);
#endif
}

template <typename Function>
void expectStatus(Function&& function, ofsn_status_t expected, const char* label) {
  try {
    function();
  } catch (const pal::NetworkProviderError& error) {
    if (error.status() == expected) return;
    throw std::runtime_error(std::string(label) + " 返回了错误状态 "
                             + std::to_string(error.status()));
  }
  throw std::runtime_error(std::string(label) + " 未拒绝");
}

ofsn_context_t* makeContext(const std::string& permissions) {
  ofsn_context_t* context = nullptr;
  if (ofsn_context_create_from_json(reinterpret_cast<const std::uint8_t*>(permissions.data()),
                                    permissions.size(), &context) != OFSN_OK) {
    throw std::runtime_error("context 创建失败");
  }
  return context;
}

struct TestTLSMaterialResolver final {
  std::vector<std::uint8_t> certificate;
  std::vector<std::uint8_t> expiredCertificate;
  std::vector<std::uint8_t> privateKey;
  std::vector<std::uint8_t> mismatchedPrivateKey;
  std::vector<std::uint8_t> trustBundle;
  const std::vector<std::uint8_t> invalidMaterial{
      static_cast<std::uint8_t>('n'), static_cast<std::uint8_t>('o'),
      static_cast<std::uint8_t>('t'), static_cast<std::uint8_t>('-'),
      static_cast<std::uint8_t>('p'), static_cast<std::uint8_t>('e'),
      static_cast<std::uint8_t>('m')};
  std::atomic<std::uint32_t> resolveCount{0};
  std::atomic<std::uint32_t> successfulResolveCount{0};
  std::atomic<std::uint32_t> releaseCount{0};
};

std::vector<std::uint8_t> readTestTLSMaterial(const char* path) {
  std::ifstream input(path, std::ios::binary);
  if (!input) throw std::runtime_error("TLS fixture 打开失败");
  return {std::istreambuf_iterator<char>(input), std::istreambuf_iterator<char>()};
}

ofsn_status_t resolveTestTLSMaterial(
    void* userData,
    const char* reference,
    std::uint64_t referenceLength,
    std::uint32_t purpose,
    std::uint64_t maximumBytes,
    const std::uint8_t** outBytes,
    std::uint64_t* outLength,
    void** outToken) {
  auto& resolver = *static_cast<TestTLSMaterialResolver*>(userData);
  ++resolver.resolveCount;
  const std::string_view secretRef(reference, static_cast<std::size_t>(referenceLength));
  const std::vector<std::uint8_t>* material = nullptr;
  if (secretRef == "fixture-cert"
      && purpose == OFSN_TLS_MATERIAL_PURPOSE_CERTIFICATE) {
    material = &resolver.certificate;
  } else if (secretRef == "fixture-expired-cert"
             && purpose == OFSN_TLS_MATERIAL_PURPOSE_CERTIFICATE) {
    material = &resolver.expiredCertificate;
  } else if (secretRef == "fixture-key"
             && purpose == OFSN_TLS_MATERIAL_PURPOSE_PRIVATE_KEY) {
    material = &resolver.privateKey;
  } else if (secretRef == "fixture-mismatched-key"
             && purpose == OFSN_TLS_MATERIAL_PURPOSE_PRIVATE_KEY) {
    material = &resolver.mismatchedPrivateKey;
  } else if (secretRef == "fixture-trust"
             && purpose == OFSN_TLS_MATERIAL_PURPOSE_TRUST_BUNDLE) {
    material = &resolver.trustBundle;
  } else if (secretRef == "fixture-invalid") {
    material = &resolver.invalidMaterial;
  } else {
    return OFSN_ERR_PERMISSION_DENIED;
  }
  if (material->empty() || material->size() > maximumBytes) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  *outBytes = material->data();
  *outLength = material->size();
  *outToken = new std::uint8_t{0};
  ++resolver.successfulResolveCount;
  return OFSN_OK;
}

void releaseTestTLSMaterial(void* userData, void* token) {
  auto& resolver = *static_cast<TestTLSMaterialResolver*>(userData);
  ++resolver.releaseCount;
  delete static_cast<std::uint8_t*>(token);
}

Socket connectLoopback(std::uint16_t port) {
  const Socket socketValue = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
  if (socketValue == invalidSocket) throw std::runtime_error("client socket 失败");
  sockaddr_in endpoint{};
  endpoint.sin_family = AF_INET;
  endpoint.sin_port = htons(port);
  endpoint.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  if (connect(socketValue, reinterpret_cast<const sockaddr*>(&endpoint), sizeof(endpoint)) != 0) {
    closeSocket(socketValue);
    throw std::runtime_error("client connect 失败");
  }
  return socketValue;
}

void sendText(Socket socketValue, const std::string& text) {
#if defined(MSG_NOSIGNAL)
  constexpr int kSendFlags = MSG_NOSIGNAL;
#else
  constexpr int kSendFlags = 0;
#endif
  std::size_t offset = 0;
  while (offset < text.size()) {
    const int count = send(socketValue, text.data() + offset,
                           static_cast<int>(text.size() - offset), kSendFlags);
    if (count <= 0) throw std::runtime_error("client send 失败");
    offset += static_cast<std::size_t>(count);
  }
}

std::string receiveSome(Socket socketValue) {
  std::array<char, 4096> buffer{};
  const int count = recv(socketValue, buffer.data(), static_cast<int>(buffer.size()), 0);
  if (count <= 0) throw std::runtime_error("client recv 失败");
  return std::string(buffer.data(), static_cast<std::size_t>(count));
}

std::optional<std::string> receiveSomeOrEOF(
    Socket socketValue, std::chrono::milliseconds timeout) {
  fd_set readable{};
  FD_ZERO(&readable);
  FD_SET(socketValue, &readable);
  timeval poll{};
  poll.tv_sec = static_cast<long>(timeout.count() / 1000);
  poll.tv_usec = static_cast<long>((timeout.count() % 1000) * 1000);
#if defined(_WIN32)
  const auto ready = select(0, &readable, nullptr, nullptr, &poll);
#else
  const auto ready = select(socketValue + 1, &readable, nullptr, nullptr, &poll);
#endif
  if (ready < 0) throw std::runtime_error("client select 失败");
  if (ready == 0 || !FD_ISSET(socketValue, &readable)) return std::nullopt;
  std::array<char, 4096> buffer{};
  const auto count = recv(socketValue, buffer.data(), static_cast<int>(buffer.size()), 0);
  if (count == 0) return std::string{};
  if (count < 0) throw std::runtime_error("client recv 失败");
  return std::string(buffer.data(), static_cast<std::size_t>(count));
}

std::string receiveHTTPHeaders(Socket socketValue) {
  std::string response;
  constexpr std::string_view boundary{"\r\n\r\n"};
  while (response.find(boundary) == std::string::npos) {
    response += receiveSome(socketValue);
  }
  return response;
}

std::string receiveHTTPResponse(Socket socketValue) {
  std::string response = receiveHTTPHeaders(socketValue);
  constexpr std::string_view boundary{"\r\n\r\n"};
  const auto headerEnd = response.find(boundary);
  const auto contentLengthOffset = response.find("Content-Length: ");
  if (contentLengthOffset == std::string::npos || contentLengthOffset >= headerEnd) {
    throw std::runtime_error("HTTP response 缺少 Content-Length");
  }
  const auto valueStart = contentLengthOffset + std::string_view{"Content-Length: "}.size();
  const auto valueEnd = response.find("\r\n", valueStart);
  if (valueEnd == std::string::npos || valueEnd > headerEnd) {
    throw std::runtime_error("HTTP response Content-Length 非法");
  }
  const auto bodySize = static_cast<std::size_t>(std::stoull(response.substr(valueStart, valueEnd - valueStart)));
  const auto responseSize = headerEnd + boundary.size() + bodySize;
  while (response.size() < responseSize) response += receiveSome(socketValue);
  return response;
}

void expectServerCors(std::string_view response, std::string_view origin) {
  const auto allowOrigin = std::string("Access-Control-Allow-Origin: ") + std::string(origin);
  if (response.find(allowOrigin) == std::string::npos
      || response.find("Vary: Origin") == std::string::npos
      || response.find("Access-Control-Allow-Methods: GET, POST, OPTIONS") == std::string::npos
      || response.find("Access-Control-Allow-Headers: Content-Type, X-OFSL-Chat-Client") == std::string::npos) {
    throw std::runtime_error("Native Server 生成错误响应缺少受管 CORS 头");
  }
}

std::optional<std::string> receiveHTTPResponseOrEOF(
    Socket socketValue, std::chrono::milliseconds timeout) {
  const auto deadline = std::chrono::steady_clock::now() + timeout;
  const auto receiveChunk = [&]() -> std::optional<std::string> {
    const auto now = std::chrono::steady_clock::now();
    if (now >= deadline) throw std::runtime_error("HTTP response 等待超时");
    const auto remaining = std::chrono::duration_cast<std::chrono::microseconds>(deadline - now);
    fd_set readable{};
    FD_ZERO(&readable);
    FD_SET(socketValue, &readable);
    timeval poll{};
    poll.tv_sec = static_cast<long>(remaining.count() / 1000000);
    poll.tv_usec = static_cast<long>(remaining.count() % 1000000);
#if defined(_WIN32)
    const auto ready = select(0, &readable, nullptr, nullptr, &poll);
#else
    const auto ready = select(socketValue + 1, &readable, nullptr, nullptr, &poll);
#endif
    if (ready <= 0 || !FD_ISSET(socketValue, &readable)) {
      throw std::runtime_error("HTTP response 等待超时");
    }
    std::array<char, 4096> buffer{};
    const auto count = recv(socketValue, buffer.data(), static_cast<int>(buffer.size()), 0);
    if (count == 0) return std::nullopt;
    if (count < 0) throw std::runtime_error("HTTP response recv 失败");
    return std::string(buffer.data(), static_cast<std::size_t>(count));
  };
  std::string response;
  constexpr std::string_view boundary{"\r\n\r\n"};
  while (response.find(boundary) == std::string::npos) {
    const auto chunk = receiveChunk();
    if (!chunk.has_value()) return std::nullopt;
    response += *chunk;
  }
  const auto headerEnd = response.find(boundary);
  const auto contentLengthOffset = response.find("Content-Length: ");
  if (contentLengthOffset == std::string::npos || contentLengthOffset >= headerEnd) {
    throw std::runtime_error("HTTP response 缺少 Content-Length");
  }
  const auto valueStart = contentLengthOffset + std::string_view{"Content-Length: "}.size();
  const auto valueEnd = response.find("\r\n", valueStart);
  if (valueEnd == std::string::npos || valueEnd > headerEnd) {
    throw std::runtime_error("HTTP response Content-Length 非法");
  }
  const auto bodySize = static_cast<std::size_t>(std::stoull(response.substr(valueStart, valueEnd - valueStart)));
  const auto responseSize = headerEnd + boundary.size() + bodySize;
  while (response.size() < responseSize) {
    const auto chunk = receiveChunk();
    if (!chunk.has_value()) throw std::runtime_error("HTTP response body 提前 EOF");
    response += *chunk;
  }
  return response;
}

std::string receiveExact(Socket socketValue, std::size_t size) {
  std::string output(size, '\0');
  std::size_t offset = 0;
  while (offset < size) {
    const int count = recv(socketValue, output.data() + offset,
                           static_cast<int>(size - offset), 0);
    if (count <= 0) throw std::runtime_error("client frame recv 失败");
    offset += static_cast<std::size_t>(count);
  }
  return output;
}

struct ServerFrame final {
  std::uint8_t opcode;
  std::string payload;
};

ServerFrame receiveServerFrame(Socket socketValue) {
  const auto head = receiveExact(socketValue, 2U);
  const auto first = static_cast<std::uint8_t>(head[0]);
  const auto second = static_cast<std::uint8_t>(head[1]);
  if ((first & 0x80U) == 0U || (second & 0x80U) != 0U) {
    throw std::runtime_error("WebSocket server frame 非法; first=" + std::to_string(first)
                             + " second=" + std::to_string(second));
  }
  std::uint64_t length = second & 0x7fU;
  if (length == 126U) {
    const auto wide = receiveExact(socketValue, 2U);
    length = (static_cast<std::uint64_t>(static_cast<std::uint8_t>(wide[0])) << 8U)
        | static_cast<std::uint8_t>(wide[1]);
  } else if (length == 127U) {
    const auto wide = receiveExact(socketValue, 8U);
    length = 0;
    for (const auto value : wide) {
      length = (length << 8U) | static_cast<std::uint8_t>(value);
    }
  }
  if (length > 4096U) throw std::runtime_error("WebSocket server frame 过大");
  return {static_cast<std::uint8_t>(first & 0x0fU), receiveExact(socketValue, static_cast<std::size_t>(length))};
}

std::vector<std::byte> maskedFrame(std::uint8_t opcode, std::string_view text) {
  if (text.size() > 125U) throw std::runtime_error("fixture frame 过大");
  const std::array<std::uint8_t, 4> mask{1, 2, 3, 4};
  std::vector<std::byte> frame{
      static_cast<std::byte>(0x80U | opcode),
      static_cast<std::byte>(0x80U | static_cast<std::uint8_t>(text.size()))};
  for (const auto value : mask) frame.push_back(static_cast<std::byte>(value));
  for (std::size_t index = 0; index < text.size(); ++index) {
    frame.push_back(static_cast<std::byte>(static_cast<std::uint8_t>(text[index]) ^ mask[index % 4U]));
  }
  return frame;
}

void sendBytes(Socket socketValue, const std::vector<std::byte>& bytes) {
#if defined(MSG_NOSIGNAL)
  constexpr int kSendFlags = MSG_NOSIGNAL;
#else
  constexpr int kSendFlags = 0;
#endif
  const int count = send(socketValue, reinterpret_cast<const char*>(bytes.data()),
                         static_cast<int>(bytes.size()), kSendFlags);
  if (count != static_cast<int>(bytes.size())) throw std::runtime_error("client frame send 失败");
}

server::NetworkListenOptions listenOptions(server::NetworkServerProtocolWire protocol) {
  server::NetworkListenOptions options{};
  options.protocol = protocol;
  options.endpoint = {{server::IPFamilyWire::IPv4, "127.0.0.1", std::nullopt}, 0};
  options.placement = server::NetworkServerPlacementWire::Auto;
  return options;
}

template <typename T>
T requireServerSdkOk(openfsn::Result<T>&& res, const char* label) {
  if (!res.ok()) {
    throw std::runtime_error(std::string(label) + " 失败 status="
                             + std::to_string(res.code()) + " (" + res.name() + ")");
  }
  if constexpr (!std::is_void_v<T>) return std::move(res.value());
}

void requireServerSdkOk(const openfsn::Status& status, const char* label) {
  if (!status.ok()) {
    throw std::runtime_error(std::string(label) + " 失败 status="
                             + std::to_string(status.code()) + " (" + status.name() + ")");
  }
}

openfsn::network_server::NetworkListener requireServerListenOk(
    openfsn::network_server::NetworkServerListenResult&& res, const char* label) {
  if (!res.ok()) {
    throw std::runtime_error(std::string(label) + " listen 失败 status="
                             + std::to_string(res.code()) + " (" + res.name() + ")");
  }
  return std::move(res.value());
}

void verifyPublicListenRouteDiagnostics() {
  namespace sdk = openfsn::network_server;
  auto* denied = makeContext("[]");
  auto* allowed = makeContext("[\"network.server.listen\"]");
  struct ContextGuard final {
    ofsn_context_t* denied;
    ofsn_context_t* allowed;
    ~ContextGuard() { ofsn_context_destroy(denied); ofsn_context_destroy(allowed); }
  } guard{denied, allowed};
  sdk::NetworkListenOptions options{};
  options.protocol = sdk::NetworkServerProtocol::TCP;
  options.endpoint = {{openfsn::network_capability::IPFamily::IPV4,
                       "127.0.0.1", openfsn::nullopt}, 0};
  const auto expectFailure = [&](ofsn_context_t* context, ofsn_status_t expected,
                                 openfsn::Optional<sdk::NetworkServerPlacement> requested) {
    const auto res = sdk::Server::listen(sdk::OfslContext(context), options);
    if (res.ok()) {
      throw std::runtime_error("公开 listen 失败向量未拒绝");
    }
    if (res.error().code != expected
        || std::string_view(res.error().module) != "network_server"
        || std::string_view(res.name()) != ofsn_status_name_get(expected)
        || std::string_view(res.message()) != ofsn_status_message_get(expected)) {
      throw std::runtime_error("公开 listen 改变原错误身份");
    }
    if (!res.route.has_value() || !(res.route->requestedPlacement == requested)
        || res.route->actualPlacement.has_value()
        || res.route->provider.has_value()
        || res.route->endpoint.has_value()) {
      throw std::runtime_error("公开 listen 失败 route 必须保留请求且实际路由未知");
    }
  };
  expectFailure(denied, OFSN_ERR_PERMISSION_DENIED, sdk::NetworkServerPlacement::AUTO);
  options.placement = sdk::NetworkServerPlacement::GATEWAY;
  expectFailure(denied, OFSN_ERR_PERMISSION_DENIED, sdk::NetworkServerPlacement::GATEWAY);
  expectFailure(allowed, OFSN_ERR_NOT_SUPPORTED, sdk::NetworkServerPlacement::GATEWAY);
  options.placement = sdk::NetworkServerPlacement::LOCAL;
  options.provider = openfsn::network_capability::NetworkProviderMode::NATIVE;
  options.endpoint.address.scopeId = 1U;
  expectFailure(allowed, OFSN_ERR_INVALID_ARG, sdk::NetworkServerPlacement::LOCAL);
  options.endpoint.address.scopeId = openfsn::nullopt;
  options.placement = static_cast<sdk::NetworkServerPlacement>(99);
  expectFailure(allowed, OFSN_ERR_INVALID_ARG, openfsn::nullopt);
}

}  // namespace
