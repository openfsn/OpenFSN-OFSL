#include "ofsn_context.h"
#include "ofsn_network_http.h"
#include "ofsn_network_server.h"

#include <atomic>
#include <chrono>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <iostream>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>

#if defined(_WIN32)
#define NOMINMAX
#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
using Socket = SOCKET;
constexpr Socket kInvalidSocket = INVALID_SOCKET;
#else
#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <unistd.h>
using Socket = int;
constexpr Socket kInvalidSocket = -1;
#endif

void closeSocket(Socket socketValue) noexcept {
  if (socketValue == kInvalidSocket) return;
#if defined(_WIN32)
  closesocket(socketValue);
#else
  close(socketValue);
#endif
}

class SocketRuntime final {
public:
  SocketRuntime() {
#if defined(_WIN32)
    WSADATA data{};
    if (WSAStartup(MAKEWORD(2, 2), &data) != 0) throw std::runtime_error("Winsock 初始化失败");
#endif
  }
  ~SocketRuntime() noexcept {
#if defined(_WIN32)
    WSACleanup();
#endif
  }
};

// FIX-06/H3 下每个单元 DLL 持有独立 context 句柄表；Windows 多 DLL 夹具需按目标单元解析创建/销毁符号。
struct UnitContextApi final {
  decltype(&ofsn_context_create_from_json) create = &ofsn_context_create_from_json;
  decltype(&ofsn_context_destroy) destroy = &ofsn_context_destroy;
};

UnitContextApi resolveUnitContextApi(const wchar_t* dllName) {
  UnitContextApi api{};
#if defined(_WIN32)
  HMODULE mod = GetModuleHandleW(dllName);
  if (mod != nullptr) {
    auto* c = reinterpret_cast<decltype(&ofsn_context_create_from_json)>(
        GetProcAddress(mod, "ofsn_context_create_from_json"));
    auto* d = reinterpret_cast<decltype(&ofsn_context_destroy)>(
        GetProcAddress(mod, "ofsn_context_destroy"));
    if (c != nullptr && d != nullptr) {
      api.create = c;
      api.destroy = d;
    }
  }
#else
  (void)dllName;
#endif
  return api;
}

ofsn_context_t* makeUnitContext(const UnitContextApi& api, const char* permissions) {
  ofsn_context_t* context = nullptr;
  const auto jsonLength = static_cast<std::uint64_t>(std::strlen(permissions));
  if (api.create(
          reinterpret_cast<const std::uint8_t*>(permissions), jsonLength, &context) != OFSN_OK) {
    throw std::runtime_error("context 创建失败");
  }
  return context;
}

ofsn_context_t* makeContext(const char* permissions) {
  return makeUnitContext(resolveUnitContextApi(L"ofsl_network_http.dll"), permissions);
}

void destroyHttpContext(ofsn_context_t* context) noexcept {
  resolveUnitContextApi(L"ofsl_network_http.dll").destroy(context);
}

ofsn_context_t* makeServerContext(const char* permissions) {
  return makeUnitContext(resolveUnitContextApi(L"ofsl_network_server.dll"), permissions);
}

void destroyServerContext(ofsn_context_t* context) noexcept {
  resolveUnitContextApi(L"ofsl_network_server.dll").destroy(context);
}

void expectDenied(ofsn_status_t status, ofsn_status_t expected, const char* label) {
  if (status != expected) {
    throw std::runtime_error(std::string(label) + " status=" + std::to_string(status));
  }
}

template <typename Operation>
void expectDeniedNoOperation(ofsn_status_t status, ofsn_status_t expected, Operation* operation, const char* label) {
  expectDenied(status, expected, label);
  if (operation != nullptr) throw std::runtime_error(std::string(label) + " 分配了被拒绝 operation");
}

void expectDeniedNoOutput(ofsn_status_t status, ofsn_status_t expected, std::uint64_t outputLength, const char* label) {
  expectDenied(status, expected, label);
  if (outputLength != 0) throw std::runtime_error(std::string(label) + " 写入了被拒绝输出");
}

Socket makeLoopbackListener(std::uint16_t* port) {
  Socket listener = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
  if (listener == kInvalidSocket) throw std::runtime_error("HTTP fixture socket 失败");
  sockaddr_in address{};
  address.sin_family = AF_INET;
  address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  address.sin_port = htons(0);
  if (bind(listener, reinterpret_cast<const sockaddr*>(&address), sizeof(address)) != 0
      || listen(listener, 1) != 0) {
    closeSocket(listener);
    throw std::runtime_error("HTTP fixture bind 失败");
  }
  sockaddr_in bound{};
#if defined(_WIN32)
  int length = sizeof(bound);
#else
  socklen_t length = sizeof(bound);
#endif
  if (getsockname(listener, reinterpret_cast<sockaddr*>(&bound), &length) != 0) {
    closeSocket(listener);
    throw std::runtime_error("HTTP fixture 端口读取失败");
  }
  *port = ntohs(bound.sin_port);
  return listener;
}

Socket connectLoopback(std::uint16_t port) {
  Socket client = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
  if (client == kInvalidSocket) throw std::runtime_error("Server fixture client socket 失败");
  sockaddr_in address{};
  address.sin_family = AF_INET;
  address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  address.sin_port = htons(port);
  for (int attempt = 0; attempt != 100; ++attempt) {
    if (connect(client, reinterpret_cast<const sockaddr*>(&address), sizeof(address)) == 0) {
      return client;
    }
    std::this_thread::sleep_for(std::chrono::milliseconds(10));
  }
  closeSocket(client);
  throw std::runtime_error("Server fixture connect 超时");
}

std::uint16_t readPort(const std::string& info) {
  const auto marker = info.find("\"port\":");
  if (marker == std::string::npos) throw std::runtime_error("listener info 缺少 port");
  const auto first = marker + 7;
  return static_cast<std::uint16_t>(std::stoul(info.substr(first)));
}

std::string serverListenOptions() {
  return "{\"endpoint\":{\"address\":{\"family\":1,\"scopeId\":null,\"value\":\"127.0.0.1\"},\"port\":0},\"limits\":{\"acceptTimeoutMs\":null,\"idleTimeoutMs\":null,\"maxFrameBytes\":null,\"maxSessions\":null},\"placement\":1,\"protocol\":1,\"provider\":1,\"tls\":null}";
}

void runHttpWrongContext() {
  std::uint16_t port = 0;
  const Socket listener = makeLoopbackListener(&port);
  std::thread server([listener] {
    const Socket client = accept(listener, nullptr, nullptr);
    if (client == kInvalidSocket) return;
    char buffer[4096]{};
#if defined(_WIN32)
    (void)recv(client, buffer, static_cast<int>(sizeof(buffer)), 0);
    const char response[] = "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok";
    (void)send(client, response, static_cast<int>(sizeof(response) - 1), 0);
#else
    (void)recv(client, buffer, sizeof(buffer), 0);
    const char response[] = "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok";
    (void)send(client, response, sizeof(response) - 1, 0);
#endif
    closeSocket(client);
  });

  auto* allowed = makeContext("[\"network.http.open\"]");
  auto* wrong = makeContext("[\"network.http.open\"]");
  const auto request = std::string("{\"headers\":{\"entries\":[]},\"method\":\"GET\",\"url\":\"http://127.0.0.1:")
      + std::to_string(port) + "/auth\"}";
  // FIX-01 默认拒绝私网/环回 IP，环回授权夹具需显式放行回环。
  const std::string openOptions =
      "{\"cookies\":null,\"decompress\":null,\"maxChunkBytes\":null,\"maxRedirects\":null,"
      "\"provider\":null,\"proxy\":null,\"range\":null,\"redirect\":null,"
      "\"rejectPrivateIp\":false,\"timeoutMs\":null,\"trustRef\":null,\"version\":null}";
  ofsn_http_open_operation_t* openOperation = nullptr;
  const auto openStatus = ofsn_http_open(
      allowed, reinterpret_cast<const std::uint8_t*>(request.data()), request.size(),
      reinterpret_cast<const std::uint8_t*>(openOptions.data()), openOptions.size(),
      &openOperation);
  if (openStatus != OFSN_OK || openOperation == nullptr) {
    closeSocket(listener);
    server.join();
    destroyHttpContext(wrong);
    destroyHttpContext(allowed);
    throw std::runtime_error("HTTP public open failed status=" + std::to_string(openStatus));
  }
  ofsn_http_exchange_t* exchange = nullptr;
  ofsn_network_http_operation_state_t openState = OFSN_NETWORK_HTTP_OPERATION_PENDING;
  ofsn_status_t pollStatus = OFSN_OK;
  for (;;) {
    pollStatus = ofsn_http_open_operation_poll(openOperation, &openState);
    if (pollStatus != OFSN_OK || openState != OFSN_NETWORK_HTTP_OPERATION_PENDING) break;
    std::this_thread::sleep_for(std::chrono::milliseconds(1));
  }
  const auto takeStatus = ofsn_http_open_operation_take_exchange(openOperation, &exchange);
  if (pollStatus != OFSN_OK || takeStatus != OFSN_OK || exchange == nullptr) {
    (void)ofsn_http_open_operation_destroy(openOperation);
    closeSocket(listener);
    server.join();
    destroyHttpContext(wrong);
    destroyHttpContext(allowed);
    throw std::runtime_error("HTTP resource take failed poll=" + std::to_string(pollStatus)
        + " state=" + std::to_string(openState) + " take=" + std::to_string(takeStatus));
  }
  ofsn_http_exchange_write_operation_t* writeOperation = nullptr;
  const auto deniedStatus = ofsn_http_exchange_write(
      wrong, exchange, nullptr, 0, 1, nullptr, 0, &writeOperation);
  expectDenied(deniedStatus, OFSN_ERR_PERMISSION_DENIED, "HTTP wrong-context write");
  if (writeOperation != nullptr) throw std::runtime_error("denied HTTP write allocated operation");
  if (ofsn_http_exchange_destroy(exchange) != OFSN_OK) throw std::runtime_error("HTTP dispose failed");
  if (ofsn_http_open_operation_destroy(openOperation) != OFSN_OK) throw std::runtime_error("HTTP operation cleanup failed");
  closeSocket(listener);
  server.join();
  destroyHttpContext(wrong);
  destroyHttpContext(allowed);
}

void runServerWrongContext() {
  auto* allowed = makeServerContext("[\"network.server.listen\",\"network.server.accept\",\"network.server.read\",\"network.server.write\",\"network.server.close\"]");
  auto* wrong = makeServerContext("[\"network.server.listen\"]");
  const std::string listenOptions = serverListenOptions();
  ofsn_server_listen_operation_t* listenOperation = nullptr;
  const auto listenStatus = ofsn_server_listen(
      allowed, reinterpret_cast<const std::uint8_t*>(listenOptions.data()), listenOptions.size(),
      &listenOperation);
  if (listenStatus != OFSN_OK || listenOperation == nullptr) {
    destroyServerContext(wrong);
    destroyServerContext(allowed);
    throw std::runtime_error("Server public listen failed status=" + std::to_string(listenStatus));
  }
  ofsn_server_listener_t* listener = nullptr;
  ofsn_network_server_operation_state_t listenState = OFSN_NETWORK_SERVER_OPERATION_PENDING;
  ofsn_status_t listenPoll = OFSN_OK;
  for (;;) {
    listenPoll = ofsn_server_listen_operation_poll(listenOperation, &listenState);
    if (listenPoll != OFSN_OK || listenState != OFSN_NETWORK_SERVER_OPERATION_PENDING) break;
    std::this_thread::sleep_for(std::chrono::milliseconds(1));
  }
  const auto listenTake = ofsn_server_listen_operation_take_listener(listenOperation, &listener);
  if (listenPoll != OFSN_OK || listenTake != OFSN_OK || listener == nullptr) {
    (void)ofsn_server_listen_operation_destroy(listenOperation);
    destroyServerContext(wrong);
    destroyServerContext(allowed);
    throw std::runtime_error("Server listener take failed poll=" + std::to_string(listenPoll)
        + " state=" + std::to_string(listenState) + " take=" + std::to_string(listenTake));
  }
  std::uint64_t infoLength = 0;
  if (ofsn_server_listener_info(allowed, listener, nullptr, 0, &infoLength) != OFSN_ERR_BUFFER_TOO_SMALL || infoLength == 0) {
    throw std::runtime_error("Server listener info size failed");
  }
  std::vector<std::uint8_t> info(infoLength);
  if (ofsn_server_listener_info(allowed, listener, info.data(), info.size(), &infoLength) != OFSN_OK) {
    throw std::runtime_error("Server listener info failed");
  }
  const auto port = readPort(std::string(reinterpret_cast<const char*>(info.data()), infoLength));
  std::uint64_t deniedLength = 0;
  const auto deniedInfo = ofsn_server_listener_info(wrong, listener, nullptr, 0, &deniedLength);
  expectDeniedNoOutput(deniedInfo, OFSN_ERR_PERMISSION_DENIED, deniedLength, "Server wrong-context listener info");

  const std::string acceptOptions = "{\"provider\":2,\"timeoutMs\":5000}";
  ofsn_server_listener_accept_operation_t* deniedAcceptOperation = nullptr;
  const auto deniedAcceptStatus = ofsn_server_listener_accept(
      wrong, listener, reinterpret_cast<const std::uint8_t*>(acceptOptions.data()), acceptOptions.size(),
      &deniedAcceptOperation);
  expectDeniedNoOperation(deniedAcceptStatus, OFSN_ERR_PERMISSION_DENIED, deniedAcceptOperation,
                          "Server wrong-context accept");

  std::thread client([port] {
    const Socket socketValue = connectLoopback(port);
    std::this_thread::sleep_for(std::chrono::milliseconds(100));
    closeSocket(socketValue);
  });
  ofsn_server_listener_accept_operation_t* acceptOperation = nullptr;
  const auto acceptStatus = ofsn_server_listener_accept(
      allowed, listener, reinterpret_cast<const std::uint8_t*>(acceptOptions.data()), acceptOptions.size(),
      &acceptOperation);
  if (acceptStatus != OFSN_OK || acceptOperation == nullptr) throw std::runtime_error("Server accept failed");
  ofsn_network_server_operation_state_t acceptState = OFSN_NETWORK_SERVER_OPERATION_PENDING;
  for (;;) {
    const auto acceptPoll = ofsn_server_listener_accept_operation_poll(acceptOperation, &acceptState);
    if (acceptPoll != OFSN_OK || acceptState != OFSN_NETWORK_SERVER_OPERATION_PENDING) break;
    std::this_thread::sleep_for(std::chrono::milliseconds(1));
  }
  ofsn_server_session_t* session = nullptr;
  if (ofsn_server_listener_accept_operation_take_session(acceptOperation, &session) != OFSN_OK || session == nullptr) {
    throw std::runtime_error("Server session take failed");
  }
  auto* sessionWrong = makeServerContext("[\"network.server.listen\",\"network.server.accept\"]");
  std::uint64_t deniedSessionInfoLength = 0;
  const auto deniedSessionInfo = ofsn_server_session_info(
      sessionWrong, session, nullptr, 0, &deniedSessionInfoLength);
  expectDeniedNoOutput(deniedSessionInfo, OFSN_ERR_PERMISSION_DENIED, deniedSessionInfoLength,
                       "Server wrong-context session info");
  const std::string readOptions = "{\"maxBytes\":16,\"timeoutMs\":1000}";
  ofsn_server_session_read_operation_t* deniedReadOperation = nullptr;
  const auto deniedReadStatus = ofsn_server_session_read(
      sessionWrong, session, reinterpret_cast<const std::uint8_t*>(readOptions.data()), readOptions.size(),
      &deniedReadOperation);
  expectDeniedNoOperation(deniedReadStatus, OFSN_ERR_PERMISSION_DENIED, deniedReadOperation,
                          "Server wrong-context read");
  const std::string frameInfo = "{\"end\":true,\"kind\":\"tcp\"}";
  const std::uint8_t deniedPayload[] = {'d'};
  ofsn_server_session_write_operation_t* deniedWriteOperation = nullptr;
  const auto deniedWriteStatus = ofsn_server_session_write(
      sessionWrong, session, reinterpret_cast<const std::uint8_t*>(frameInfo.data()), frameInfo.size(),
      deniedPayload, sizeof(deniedPayload), nullptr, 0, &deniedWriteOperation);
  expectDeniedNoOperation(deniedWriteStatus, OFSN_ERR_PERMISSION_DENIED, deniedWriteOperation,
                          "Server wrong-context write");
  ofsn_server_session_close_operation_t* closeOperation = nullptr;
  const auto closeStatus = ofsn_server_session_close(
      sessionWrong, session, nullptr, 0, nullptr, 0, &closeOperation);
  expectDeniedNoOperation(closeStatus, OFSN_ERR_PERMISSION_DENIED, closeOperation, "Server wrong-context close");
  if (ofsn_server_session_destroy(session) != OFSN_OK) throw std::runtime_error("Server session cleanup failed");
  if (ofsn_server_listener_destroy(listener) != OFSN_OK) throw std::runtime_error("Server listener cleanup failed");
  if (ofsn_server_listener_accept_operation_destroy(acceptOperation) != OFSN_OK) throw std::runtime_error("Server accept cleanup failed");
  if (ofsn_server_listen_operation_destroy(listenOperation) != OFSN_OK) throw std::runtime_error("Server listen cleanup failed");
  client.join();
  destroyServerContext(sessionWrong);
  destroyServerContext(wrong);
  destroyServerContext(allowed);
}

int main() {
  try {
    SocketRuntime runtime;
    auto* denied = makeContext("[]");
    const std::string request = "{\"method\":\"GET\",\"url\":\"http://127.0.0.1:1/denied\"}";
    ofsn_http_open_operation_t* deniedOperation = nullptr;
    const auto deniedStatus = ofsn_http_open(
        denied, reinterpret_cast<const std::uint8_t*>(request.data()), request.size(), nullptr, 0,
        &deniedOperation);
    expectDenied(deniedStatus, OFSN_ERR_PERMISSION_DENIED, "HTTP public open denied");
    if (deniedOperation != nullptr) throw std::runtime_error("denied HTTP open allocated operation");
    destroyHttpContext(denied);
    auto* serverDenied = makeServerContext("[]");
    const auto serverOptions = serverListenOptions();
    ofsn_server_listen_operation_t* deniedListenOperation = nullptr;
    const auto deniedListenStatus = ofsn_server_listen(
        serverDenied, reinterpret_cast<const std::uint8_t*>(serverOptions.data()), serverOptions.size(),
        &deniedListenOperation);
    expectDeniedNoOperation(deniedListenStatus, OFSN_ERR_PERMISSION_DENIED, deniedListenOperation,
                            "Server public listen denied");
    destroyServerContext(serverDenied);
    runHttpWrongContext();
    runServerWrongContext();
    std::cout << "NETWORK_AUTHORIZATION_SERVER_C_ABI_GREEN\n";
    std::cout << "NETWORK_AUTHORIZATION_HTTP_C_ABI_GREEN\n";
    return 0;
  } catch (const std::exception& error) {
    std::cerr << "NETWORK_AUTHORIZATION_C_ABI_RED " << error.what() << "\n";
    return 1;
  }
}
