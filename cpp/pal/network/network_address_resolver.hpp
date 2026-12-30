#ifndef OPENFSN_OFSL_CPP_PAL_NETWORK_ADDRESS_RESOLVER_HPP_
#define OPENFSN_OFSL_CPP_PAL_NETWORK_ADDRESS_RESOLVER_HPP_

// 有界解析池隔离宿主 getaddrinfo 阻塞，并让调用线程遵守统一 absolute deadline。

#include "network_operation_deadline.hpp"
#include "network_provider.hpp"

#ifdef _WIN32
#include <winsock2.h>
#include <ws2tcpip.h>
#else
#include <netdb.h>
#include <sys/socket.h>
#endif

#include <array>
#include <atomic>
#include <condition_variable>
#include <cstring>
#include <deque>
#include <exception>
#include <future>
#include <limits>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <thread>
#include <utility>
#include <vector>

namespace ofsl::network::pal {

struct NetworkResolvedAddress final {
  int family = AF_UNSPEC;
  int socketType = 0;
  int protocol = 0;
  sockaddr_storage address{};
  int length = 0;
};

struct NetworkAddressResolution final {
  int status = 0;
  std::vector<NetworkResolvedAddress> addresses;
};

namespace detail {

struct NetworkAddressResolveTask final {
  std::string hostname;
  std::optional<std::string> service;
  int family = AF_UNSPEC;
  int socketType = 0;
  int protocol = 0;
  std::atomic<bool> cancelled{false};
  std::promise<NetworkAddressResolution> result;
};

class NetworkAddressResolverPool final {
public:
  NetworkAddressResolverPool() {
    for (std::size_t index = 0; index < workers_.size(); ++index) {
      workers_[index] = std::thread([this] { run(); });
      workers_[index].detach();
    }
  }

  [[nodiscard]] NetworkAddressResolution resolve(
      std::string hostname,
      std::optional<std::string> service,
      int family,
      int socketType,
      int protocol,
      NetworkOperationDeadline deadline) {
    if (remainingNetworkOperationTimeoutMs(deadline) == 0U) {
      throw NetworkProviderError(OFSN_ERR_TIMEOUT, "Network address resolution 超时");
    }
    auto task = std::make_shared<NetworkAddressResolveTask>();
    task->hostname = std::move(hostname);
    task->service = std::move(service);
    task->family = family;
    task->socketType = socketType;
    task->protocol = protocol;
    auto future = task->result.get_future();
    {
      std::lock_guard lock(mutex_);
      if (queue_.size() >= kMaximumQueuedTasks) {
        throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "Network address resolver 队列已满");
      }
      queue_.push_back(task);
    }
    ready_.notify_one();
    const auto remaining = remainingNetworkOperationTimeoutMs(deadline);
    if (future.wait_for(std::chrono::milliseconds(remaining)) != std::future_status::ready) {
      task->cancelled.store(true);
      throw NetworkProviderError(OFSN_ERR_TIMEOUT, "Network address resolution 超时");
    }
    return future.get();
  }

private:
  static constexpr std::size_t kWorkerCount = 4U;
  static constexpr std::size_t kMaximumQueuedTasks = 64U;

  void run() noexcept {
    for (;;) {
      std::shared_ptr<NetworkAddressResolveTask> task;
      {
        std::unique_lock lock(mutex_);
        ready_.wait(lock, [this] { return !queue_.empty(); });
        task = std::move(queue_.front());
        queue_.pop_front();
      }
      if (task->cancelled.load()) continue;
      try {
        task->result.set_value(resolveNow(*task));
      } catch (...) {
        if (!task->cancelled.load()) task->result.set_exception(std::current_exception());
      }
    }
  }

  [[nodiscard]] static NetworkAddressResolution resolveNow(
      const NetworkAddressResolveTask& task) {
    addrinfo hints{};
    hints.ai_family = task.family;
    hints.ai_socktype = task.socketType;
    hints.ai_protocol = task.protocol;
    addrinfo* raw = nullptr;
    const int status = getaddrinfo(
        task.hostname.c_str(), task.service ? task.service->c_str() : nullptr, &hints, &raw);
    const std::unique_ptr<addrinfo, decltype(&freeaddrinfo)> addresses(raw, freeaddrinfo);
    NetworkAddressResolution result;
    result.status = status;
    if (status != 0) return result;
    for (auto* current = addresses.get(); current != nullptr; current = current->ai_next) {
      if (current->ai_addr == nullptr || current->ai_addrlen > sizeof(sockaddr_storage)
          || current->ai_addrlen > static_cast<decltype(current->ai_addrlen)>(
              (std::numeric_limits<int>::max)())) {
        continue;
      }
      NetworkResolvedAddress address;
      address.family = current->ai_family;
      address.socketType = current->ai_socktype;
      address.protocol = current->ai_protocol;
      address.length = static_cast<int>(current->ai_addrlen);
      std::memcpy(&address.address, current->ai_addr, current->ai_addrlen);
      result.addresses.push_back(address);
    }
    return result;
  }

  std::array<std::thread, kWorkerCount> workers_;
  std::mutex mutex_;
  std::condition_variable ready_;
  std::deque<std::shared_ptr<NetworkAddressResolveTask>> queue_;
};

[[nodiscard]] inline NetworkAddressResolverPool& networkAddressResolverPool() {
  static auto* pool = new NetworkAddressResolverPool();
  return *pool;
}

}  // namespace detail

[[nodiscard]] inline NetworkAddressResolution resolveNetworkAddresses(
    std::string hostname,
    std::optional<std::string> service,
    int family,
    int socketType,
    int protocol,
    NetworkOperationDeadline deadline) {
  return detail::networkAddressResolverPool().resolve(
      std::move(hostname), std::move(service), family, socketType, protocol, deadline);
}

}  // namespace ofsl::network::pal

#endif  // OPENFSN_OFSL_CPP_PAL_NETWORK_ADDRESS_RESOLVER_HPP_
