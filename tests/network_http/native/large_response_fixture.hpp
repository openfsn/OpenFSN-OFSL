#pragma once

#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <string>
#include <thread>

class LargeResponseFixture final {
public:
  static constexpr std::size_t kBodyBytes = 4U * 1024U * 1024U;

  LargeResponseFixture() : listener_(), server_([this] { serve(); }) {}

  LargeResponseFixture(const LargeResponseFixture&) = delete;
  LargeResponseFixture& operator=(const LargeResponseFixture&) = delete;

  ~LargeResponseFixture() noexcept { stop(); }

  [[nodiscard]] std::uint16_t port() const noexcept { return listener_.port(); }
  [[nodiscard]] std::size_t bytesSent() const noexcept { return bytesSent_.load(); }

  void stop() noexcept {
    listener_.stop();
    const auto client = clientHandle_.load();
    if (client != kInvalidSocket) shutdownSocket(client);
    if (server_.joinable()) server_.join();
  }

private:
  static bool sendAll(SocketHandle socketValue, const char* data, std::size_t size) noexcept {
    std::size_t offset = 0;
    while (offset < size) {
      const int count = sendBytes(socketValue, data + offset, size - offset);
      if (count <= 0) return false;
      offset += static_cast<std::size_t>(count);
    }
    return true;
  }

  void serve() noexcept {
    SocketOwner client(accept(listener_.get(), nullptr, nullptr));
    if (client.get() == kInvalidSocket) return;
    clientHandle_.store(client.get());
    if (receiveRequest(client.get()).find("\r\n\r\n") == std::string::npos) return;
    const auto headers = "HTTP/1.1 200 OK\r\nContent-Length: "
        + std::to_string(kBodyBytes) + "\r\nConnection: close\r\n\r\n";
    if (!sendAll(client.get(), headers.data(), headers.size())) return;
    std::array<char, 16U * 1024U> payload{};
    payload.fill('r');
    for (std::size_t offset = 0; offset < kBodyBytes;) {
      const auto count = (std::min)(payload.size(), kBodyBytes - offset);
      if (!sendAll(client.get(), payload.data(), count)) return;
      offset += count;
      bytesSent_.store(offset);
    }
    shutdownSocket(client.get());
  }

  LoopbackListener listener_;
  std::atomic<SocketHandle> clientHandle_{kInvalidSocket};
  std::atomic<std::size_t> bytesSent_{0};
  std::jthread server_;
};
