#pragma once

#include <algorithm>
#include <array>
#include <atomic>
#include <charconv>
#include <chrono>
#include <cctype>
#include <cstddef>
#include <cstdint>
#include <string>
#include <thread>

class SlowUploadFixture final {
public:
  static constexpr std::size_t kBodyBytes = 4U * 1024U * 1024U;

  explicit SlowUploadFixture(std::chrono::milliseconds initialDelay)
      : listener_(), initialDelay_(initialDelay), server_([this] { serve(); }) {}

  ~SlowUploadFixture() noexcept { stop(); }

  [[nodiscard]] std::uint16_t port() const noexcept { return listener_.port(); }
  [[nodiscard]] int acceptedConnections() const noexcept { return acceptedConnections_.load(); }
  [[nodiscard]] std::size_t receivedBytes() const noexcept { return receivedBytes_.load(); }
  [[nodiscard]] bool headersComplete() const noexcept { return headersComplete_.load(); }
  [[nodiscard]] std::size_t declaredContentLength() const noexcept {
    return declaredContentLength_.load();
  }
  [[nodiscard]] std::size_t bodyReadCalls() const noexcept { return bodyReadCalls_.load(); }
  [[nodiscard]] std::size_t bodyReadBytes() const noexcept { return bodyReadBytes_.load(); }
  [[nodiscard]] bool responseSent() const noexcept { return responseSent_.load(); }

  void stop() noexcept {
    listener_.stop();
    const auto client = clientHandle_.load();
    if (client != kInvalidSocket) shutdownSocket(client);
    if (server_.joinable()) server_.join();
    clientHandle_.store(kInvalidSocket);
  }

private:
  void serve() noexcept {
    SocketOwner client(accept(listener_.get(), nullptr, nullptr));
    if (client.get() == kInvalidSocket) return;
    clientHandle_.store(client.get());
    ++acceptedConnections_;
    std::array<char, 8192> buffer{};
    std::string request;
    std::size_t headerEnd = std::string::npos;
    while ((headerEnd = request.find("\r\n\r\n")) == std::string::npos) {
      const int count = receiveBytes(client.get(), buffer.data(), buffer.size());
      if (count <= 0) return;
      request.append(buffer.data(), static_cast<std::size_t>(count));
      if (request.size() > 65536U) return;
    }
    std::size_t received = request.size() - headerEnd - 4U;
    for (std::size_t lineBegin = 0U; lineBegin < headerEnd;) {
      const auto lineEnd = request.find("\r\n", lineBegin);
      const auto colon = request.find(':', lineBegin);
      if (colon != std::string::npos && colon < lineEnd) {
        const auto name = request.substr(lineBegin, colon - lineBegin);
        const auto isContentLength = name.size() == 14U
            && std::equal(name.begin(), name.end(), "Content-Length",
                          [](char left, char right) {
                            return std::tolower(static_cast<unsigned char>(left))
                                == std::tolower(static_cast<unsigned char>(right));
                          });
        if (isContentLength) {
          const auto value = request.substr(colon + 1U, lineEnd - colon - 1U);
          const auto first = value.find_first_not_of(" \t");
          const auto last = value.find_last_not_of(" \t");
          if (first != std::string::npos) {
            const auto trimmed = value.substr(first, last - first + 1U);
            std::size_t parsed = 0U;
            const auto* begin = trimmed.data();
            const auto* end = begin + trimmed.size();
            if (std::from_chars(begin, end, parsed).ec == std::errc{}) {
              declaredContentLength_.store(parsed);
            }
          }
        }
      }
      if (lineEnd == std::string::npos) break;
      lineBegin = lineEnd + 2U;
    }
    headersComplete_.store(true);
    receivedBytes_.store(received);
    std::this_thread::sleep_for(initialDelay_);
    constexpr std::size_t slowReadQuantum = 64U * 1024U;
    constexpr auto slowReadBudget = std::chrono::seconds(1);
    const auto pacingDeadline = std::chrono::steady_clock::now() + slowReadBudget;
    std::size_t nextPacingByte = slowReadQuantum;
    while (received < kBodyBytes) {
      const int count = receiveBytes(client.get(), buffer.data(), buffer.size());
      if (count <= 0) return;
      bodyReadCalls_.fetch_add(1U);
      received += static_cast<std::size_t>(count);
      bodyReadBytes_.store(received);
      receivedBytes_.store(received);
      if (received >= nextPacingByte) {
        nextPacingByte += slowReadQuantum;
        if (std::chrono::steady_clock::now() < pacingDeadline) {
          std::this_thread::sleep_for(std::chrono::milliseconds(1));
        }
      }
    }
    if (received != kBodyBytes) return;
    static constexpr char response[] =
        "HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok";
    (void)sendBytes(client.get(), response, sizeof(response) - 1U);
    responseSent_.store(true);
  }

  LoopbackListener listener_;
  std::chrono::milliseconds initialDelay_;
  std::atomic<SocketHandle> clientHandle_{kInvalidSocket};
  std::atomic<int> acceptedConnections_{0};
  std::atomic<std::size_t> receivedBytes_{0};
  std::atomic<bool> headersComplete_{false};
  std::atomic<std::size_t> declaredContentLength_{0};
  std::atomic<std::size_t> bodyReadCalls_{0};
  std::atomic<std::size_t> bodyReadBytes_{0};
  std::atomic<bool> responseSent_{false};
  std::jthread server_;
};
