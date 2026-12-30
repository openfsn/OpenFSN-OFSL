#if defined(_WIN32)
#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <process.h>
#else
#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>
#endif

#include "network_tcp_core.h"
#include "ofsn_context.h"
#include "ofsn_context_internal.hpp"
#include "security_wave2_fixture.hpp"

#include <array>
#include <atomic>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <iostream>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>

namespace tcp = ofsl::network_tcp;
namespace pal = ofsl::network::pal;

#if defined(_WIN32)
using Socket = SOCKET;
using SocketAddressLength = int;
constexpr Socket invalidSocket = INVALID_SOCKET;
#else
using Socket = int;
using SocketAddressLength = socklen_t;
constexpr Socket invalidSocket = -1;
#endif

void closeSocket(Socket socketValue) {
#if defined(_WIN32)
  closesocket(socketValue);
#else
  ::close(socketValue);
#endif
}

void shutdownSend(Socket socketValue) {
#if defined(_WIN32)
  shutdown(socketValue, SD_SEND);
#else
  shutdown(socketValue, SHUT_WR);
#endif
}

template <typename Function>
void expectStatus(Function&& function, ofsn_status_t expected, const char* label) {
  try {
    function();
  } catch (const pal::NetworkProviderError& error) {
    if (error.status() == expected) return;
    throw std::runtime_error(std::string(label) + " 状态错误");
  }
  throw std::runtime_error(std::string(label) + " 未拒绝");
}

ofsn_context_t* context(const char* json) {
  ofsn_context_t* value = nullptr;
  if (ofsn_context_create_from_json(reinterpret_cast<const std::uint8_t*>(json), std::strlen(json), &value) != OFSN_OK) {
    throw std::runtime_error("context 创建失败");
  }
  return value;
}

int main() {
  try {
#if defined(_WIN32)
    WSADATA data{};
    if (WSAStartup(MAKEWORD(2, 2), &data) != 0) throw std::runtime_error("测试 Winsock 初始化失败");
#endif
    Socket listener = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (listener == invalidSocket) throw std::runtime_error("listener 创建失败");
    sockaddr_in address{};
    address.sin_family = AF_INET;
    address.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    address.sin_port = 0;
    if (bind(listener, reinterpret_cast<const sockaddr*>(&address), sizeof(address)) != 0 || listen(listener, 4) != 0) {
      throw std::runtime_error("listener bind/listen 失败");
    }
    SocketAddressLength addressLength = sizeof(address);
    if (getsockname(listener, reinterpret_cast<sockaddr*>(&address), &addressLength) != 0) throw std::runtime_error("listener endpoint 失败");
    const auto port = ntohs(address.sin_port);
    std::atomic<bool> accepted{false};
    std::thread server([&] {
      Socket client = accept(listener, nullptr, nullptr);
      if (client == invalidSocket) return;
      accepted = true;
      std::array<char, 4> request{};
      int received = 0;
      while (received < 4) {
        const int count = recv(client, request.data() + received, 4 - received, 0);
        if (count <= 0) break;
        received += count;
      }
      std::this_thread::sleep_for(std::chrono::milliseconds(100));
      if (received == 4 && std::string(request.data(), 4) == "ping") send(client, "pong", 4, 0);
      shutdownSend(client);
      closeSocket(client);
      Socket idleClient = accept(listener, nullptr, nullptr);
      if (idleClient != invalidSocket) {
        std::this_thread::sleep_for(std::chrono::milliseconds(500));
        closeSocket(idleClient);
      }
    });

    auto* denied = context("[]");
    auto* connectContext = context("[\"network.tcp.connect\"]");
    auto* readContext = context("[\"network.tcp.read\"]");
    auto* writeContext = context("[\"network.tcp.write\"]");
    tcp::TCPCore core;
    tcp::IPEndpointWire endpoint{{tcp::IPFamilyWire::IPv4, "127.0.0.1", std::nullopt}, port};
    expectStatus([&] { (void)core.connect(denied, endpoint, {}); }, OFSN_ERR_PERMISSION_DENIED, "connect permission");
    auto browser = tcp::TCPConnectOptions{};
    browser.provider = pal::NetworkProviderMode::Browser;
    expectStatus([&] { (void)core.connect(connectContext, endpoint, browser); }, OFSN_ERR_NOT_SUPPORTED, "explicit browser");
    auto zeroTimeout = tcp::TCPConnectOptions{};
    zeroTimeout.timeoutMs = 0;
    zeroTimeout.rejectPrivateIp = false;
    expectStatus([&] { (void)core.connect(connectContext, endpoint, zeroTimeout); }, OFSN_ERR_TIMEOUT, "connect timeout=0");
    auto loopbackOpts = tcp::TCPConnectOptions{};
    loopbackOpts.rejectPrivateIp = false;
    auto socketCore = core.connect(connectContext, endpoint, loopbackOpts);
    expectStatus([&] { socketCore->configure(connectContext, {true, 1000U}); },
                 OFSN_ERR_PERMISSION_DENIED, "连接权限不含配置权限");
    auto* tuning = context("[\"network.tcp.configure\"]");
    expectStatus([&] { socketCore->configure(tuning, {std::nullopt, std::nullopt}); },
                 OFSN_ERR_INVALID_ARG, "空 configure 选项必须拒绝");
    socketCore->configure(tuning, {true, 1000U});
    socketCore->configure(tuning, {false, 0U});
    ofsn_context_destroy(tuning);
    if (!accepted.load()) std::this_thread::sleep_for(std::chrono::milliseconds(10));
    const std::vector<std::byte> deniedPayload{std::byte{1}};
    expectStatus([&] { (void)socketCore->write(denied, deniedPayload, {}); }, OFSN_ERR_PERMISSION_DENIED, "write permission");
    expectStatus([&] { (void)socketCore->read(denied, 1, {}); }, OFSN_ERR_PERMISSION_DENIED, "read permission");
    const std::vector<std::byte> ping{std::byte{'p'}, std::byte{'i'}, std::byte{'n'}, std::byte{'g'}};
    if (socketCore->write(writeContext, ping, {}) != 4) throw std::runtime_error("partial write 未返回实际字节数");
    auto timeout = tcp::NetworkOperationOptionsWire{};
    timeout.timeoutMs = 10;
    expectStatus([&] { (void)socketCore->read(readContext, 2, timeout); }, OFSN_ERR_TIMEOUT, "read timeout");

    std::vector<std::byte> pong;
    while (pong.size() < 4) {
      auto chunk = socketCore->read(readContext, 2, {});
      pong.insert(pong.end(), chunk.begin(), chunk.end());
    }
    if (std::string(reinterpret_cast<const char*>(pong.data()), pong.size()) != "pong") throw std::runtime_error("loopback payload 错误");
    std::uint64_t required = 0;
    if (tcp::copyNetworkBytes(pong, nullptr, 0, &required) != OFSN_ERR_BUFFER_TOO_SMALL || required != 4) throw std::runtime_error("B2S probe 错误");
    std::array<std::uint8_t, 3> shortBuffer{};
    if (tcp::copyNetworkBytes(pong, shortBuffer.data(), shortBuffer.size(), &required) != OFSN_ERR_BUFFER_TOO_SMALL || required != 4) throw std::runtime_error("B2S short buffer 错误");
    std::array<std::uint8_t, 4> fullBuffer{};
    if (tcp::copyNetworkBytes(pong, fullBuffer.data(), fullBuffer.size(), &required) != OFSN_OK || std::memcmp(fullBuffer.data(), "pong", 4) != 0) throw std::runtime_error("B2S copy 错误");
    const auto info = socketCore->info(readContext);
    if (info.peer.port != port || info.provider.mode != pal::NetworkProviderMode::Native || info.state != tcp::NetworkResourceStateWire::Open) throw std::runtime_error("socket info 错误");
    const auto eof = socketCore->read(readContext, 2, {});
    if (!eof.empty()) throw std::runtime_error("EOF 必须是空 bytes");

    pal::TCPOperationControl cancelled;
    cancelled.cancel();
    expectStatus([&] { (void)socketCore->read(readContext, 1, {}, &cancelled); }, OFSN_ERR_BUSY, "cancelled read");
    socketCore->dispose();
    socketCore->dispose();
    expectStatus([&] { (void)socketCore->info(readContext); }, OFSN_ERR_NOT_INITIALIZED, "disposed info");

    auto pendingSocket = core.connect(connectContext, endpoint, loopbackOpts);
    std::atomic<ofsn_status_t> disposedRead{OFSN_OK};
    std::thread pendingRead([&] {
      try {
        auto longWait = tcp::NetworkOperationOptionsWire{};
        longWait.timeoutMs = 5000;
        (void)pendingSocket->read(readContext, 1, longWait);
      } catch (const pal::NetworkProviderError& error) {
        disposedRead.store(error.status());
      }
    });
    std::this_thread::sleep_for(std::chrono::milliseconds(50));
    pendingSocket->dispose();
    pendingSocket->dispose();
    pendingRead.join();
    if (disposedRead.load() != OFSN_ERR_NOT_INITIALIZED) {
      throw std::runtime_error("并发 dispose 未中断 pending read");
    }

    // 校验 C ABI configure 与预注册逻辑本地 Pipe/UDS profile 隔离与回环通信。
    {
      auto* fullContext = context(
          "[\"network.tcp.connect\",\"network.tcp.read\",\"network.tcp.write\",\"network.tcp.configure\"]");
      ofsn_tcp_socket_t* cApiSocket = nullptr;
      const std::string epJson = "{\"address\":{\"family\":1,\"scopeId\":null,\"value\":\"127.0.0.1\"},\"port\":"
          + std::to_string(port) + "}";
      const std::string optJson = "{\"keepAliveMs\":null,\"noDelay\":true,\"provider\":null,\"rejectPrivateIp\":false,\"timeoutMs\":1000}";
      if (tcp::connect(fullContext, reinterpret_cast<const std::uint8_t*>(epJson.data()), epJson.size(),
              reinterpret_cast<const std::uint8_t*>(optJson.data()), optJson.size(), &cApiSocket) == OFSN_OK
          && cApiSocket != nullptr) {
        const std::string emptyTune = "{\"keepAliveMs\":null,\"noDelay\":null}";
        if (tcp::configure(fullContext, cApiSocket,
                reinterpret_cast<const std::uint8_t*>(emptyTune.data()), emptyTune.size()) != OFSN_ERR_INVALID_ARG) {
          throw std::runtime_error("C ABI 空 configure 未拒绝");
        }
        const std::string validTune = "{\"keepAliveMs\":500,\"noDelay\":true}";
        if (tcp::configure(fullContext, cApiSocket,
                reinterpret_cast<const std::uint8_t*>(validTune.data()), validTune.size()) != OFSN_OK) {
          throw std::runtime_error("C ABI 合法 configure 失败");
        }
        (void)tcp::dispose(cApiSocket);
      }

#if defined(_WIN32)
      const std::string pipePath = R"(\\.\pipe\ofsl_tcp_local_profile_)" + std::to_string(_getpid());
      HANDLE pipeServer = CreateNamedPipeA(
          pipePath.c_str(), PIPE_ACCESS_DUPLEX, PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT,
          1, 4096, 4096, 0, nullptr);
      if (pipeServer == INVALID_HANDLE_VALUE) throw std::runtime_error("Windows 命名管道创建失败");
      std::thread localServer([pipeServer] {
        if (ConnectNamedPipe(pipeServer, nullptr) != 0 || GetLastError() == ERROR_PIPE_CONNECTED) {
          std::array<char, 4> req{};
          DWORD readBytes = 0;
          DWORD total = 0;
          while (total < 4 && ReadFile(pipeServer, req.data() + total, 4 - total, &readBytes, nullptr) && readBytes > 0) {
            total += readBytes;
          }
          if (total == 4 && std::memcmp(req.data(), "ping", 4) == 0) {
            DWORD writtenBytes = 0;
            WriteFile(pipeServer, "pong", 4, &writtenBytes, nullptr);
            FlushFileBuffers(pipeServer);
          }
          DisconnectNamedPipe(pipeServer);
        }
        CloseHandle(pipeServer);
      });
#else
      const std::string pipePath = "/tmp/ofsl_tcp_local_profile_" + std::to_string(getpid()) + ".sock";
      ::unlink(pipePath.c_str());
      int unixListener = ::socket(AF_UNIX, SOCK_STREAM, 0);
      if (unixListener < 0) throw std::runtime_error("AF_UNIX socket 创建失败");
      sockaddr_un unixAddr{};
      unixAddr.sun_family = AF_UNIX;
      if (pipePath.size() >= sizeof(unixAddr.sun_path)) throw std::runtime_error("UDS 路径过长");
      std::memcpy(unixAddr.sun_path, pipePath.data(), pipePath.size() + 1U);
      if (::bind(unixListener, reinterpret_cast<const sockaddr*>(&unixAddr), sizeof(unixAddr)) != 0
          || ::listen(unixListener, 1) != 0) {
        ::close(unixListener);
        ::unlink(pipePath.c_str());
        throw std::runtime_error("AF_UNIX bind/listen 失败");
      }
      std::thread localServer([unixListener, pipePath] {
        int client = ::accept(unixListener, nullptr, nullptr);
        if (client >= 0) {
          std::array<char, 4> req{};
          std::size_t total = 0;
          while (total < 4) {
            const ssize_t n = ::recv(client, req.data() + total, 4 - total, 0);
            if (n <= 0) break;
            total += static_cast<std::size_t>(n);
          }
          if (total == 4 && std::memcmp(req.data(), "ping", 4) == 0) {
            (void)::send(client, "pong", 4, 0);
          }
          ::close(client);
        }
        ::close(unixListener);
        ::unlink(pipePath.c_str());
      });
#endif

      const ofsl::runtime::ContextLease ownerLease(fullContext);
      expectStatus([&] { pal::registerLocalTCPProfile(ownerLease, "../bad", pipePath); },
                   OFSN_ERR_INVALID_ARG, "非法 profileId");
      expectStatus([&] { pal::registerLocalTCPProfile(ownerLease, "bad_path", "relative/pipe"); },
                   OFSN_ERR_INVALID_ARG, "非命名管道/绝对路径端点");
      pal::registerLocalTCPProfile(ownerLease, "echo_pipe", pipePath);
      expectStatus([&] { pal::registerLocalTCPProfile(ownerLease, "echo_pipe", pipePath); },
                   OFSN_ERR_INVALID_ARG, "重复注册 profileId");

      const std::string unregisteredJson = "{\"profileId\":\"unknown_pipe\",\"timeoutMs\":1000}";
      ofsn_tcp_socket_t* localSocket = nullptr;
      if (tcp::connectLocalProfile(fullContext,
              reinterpret_cast<const std::uint8_t*>(unregisteredJson.data()), unregisteredJson.size(),
              &localSocket) != OFSN_ERR_PERMISSION_DENIED || localSocket != nullptr) {
        throw std::runtime_error("未注册 local profile 必须拒绝");
      }
      const std::string validProfileJson = "{\"profileId\":\"echo_pipe\",\"timeoutMs\":1000}";
      if (tcp::connectLocalProfile(connectContext,
              reinterpret_cast<const std::uint8_t*>(validProfileJson.data()), validProfileJson.size(),
              &localSocket) != OFSN_ERR_PERMISSION_DENIED || localSocket != nullptr) {
        throw std::runtime_error("跨上下文不得访问他人注册的 local profile");
      }
      if (tcp::connectLocalProfile(fullContext,
              reinterpret_cast<const std::uint8_t*>(validProfileJson.data()), validProfileJson.size(),
              &localSocket) != OFSN_OK || localSocket == nullptr) {
        throw std::runtime_error("合法 local profile 连接失败");
      }
      std::uint64_t infoLen = 0;
      std::array<std::uint8_t, 64> infoBuf{};
      if (tcp::info(fullContext, localSocket, infoBuf.data(), infoBuf.size(), &infoLen) != OFSN_ERR_NOT_SUPPORTED) {
        throw std::runtime_error("本地管道不应暴露 IP info");
      }
      const std::string validTune = "{\"keepAliveMs\":null,\"noDelay\":true}";
      if (tcp::configure(fullContext, localSocket,
              reinterpret_cast<const std::uint8_t*>(validTune.data()), validTune.size()) != OFSN_ERR_NOT_SUPPORTED) {
        throw std::runtime_error("本地管道不应支持 TCP configure");
      }
      std::uint64_t writtenBytes = 0;
      if (tcp::write(fullContext, localSocket, reinterpret_cast<const std::uint8_t*>("ping"), 4,
              nullptr, 0, &writtenBytes) != OFSN_OK || writtenBytes != 4) {
        throw std::runtime_error("本地管道写入失败");
      }
      std::array<std::uint8_t, 16> pipeReply{};
      std::uint64_t readLen = 0;
      if (tcp::read(fullContext, localSocket, 16, nullptr, 0, pipeReply.data(), pipeReply.size(), &readLen) != OFSN_OK
          || readLen != 4 || std::memcmp(pipeReply.data(), "pong", 4) != 0) {
        throw std::runtime_error("本地管道读取响应失败");
      }
      (void)tcp::dispose(localSocket);
      localServer.join();
      ofsn_context_destroy(fullContext);
    }

    server.join();
    tcp::test::verifyTcpWave2Security(core, connectContext, port);
    closeSocket(listener);
    ofsn_context_destroy(denied);
    ofsn_context_destroy(connectContext);
    ofsn_context_destroy(readContext);
    ofsn_context_destroy(writeContext);
#if defined(_WIN32)
    WSACleanup();
#endif
    std::cout << "NETWORK_TCP_NATIVE_HARNESS_GREEN\n";
    return 0;
  } catch (const std::exception& error) {
    std::cerr << error.what() << '\n';
    return 2;
  }
}
