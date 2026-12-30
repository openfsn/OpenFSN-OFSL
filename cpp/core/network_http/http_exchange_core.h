// @aiep ofsl-network-v2-3-http-plan#feature/network-http-providers
#ifndef OPENFSN_OFSL_CPP_CORE_NETWORK_HTTP_HTTP_EXCHANGE_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_NETWORK_HTTP_HTTP_EXCHANGE_CORE_H_

#include "network_http_core.h"

#include <atomic>
#include <memory>
#include <span>

namespace ofsl::network_http {

enum class HTTPExchangeState {
  RequestOpen,
  ResponseReady,
  Reading,
  Completed,
  Cancelled,
  Disposed,
};

class HTTPExchangeCore final {
public:
  HTTPExchangeCore(std::unique_ptr<network::pal::NetworkHTTPExchangeProvider> provider,
                   HTTPOpenOptions options);
  HTTPExchangeCore(const HTTPExchangeCore&) = delete;
  HTTPExchangeCore& operator=(const HTTPExchangeCore&) = delete;
  ~HTTPExchangeCore() noexcept;

  [[nodiscard]] std::uint64_t write(
      const ofsn_context_t* context,
      std::span<const std::byte> chunk,
      bool end,
      NetworkOperationOptionsWire options = {});
  [[nodiscard]] HTTPChunk read(
      const ofsn_context_t* context,
      std::uint32_t maxBytes,
      NetworkOperationOptionsWire options = {});
  [[nodiscard]] HTTPResponseHead info(const ofsn_context_t* context) const;
  // execute 已在 operation 边界完成单一权限检查，仍复用同一 Provider 状态机。
  [[nodiscard]] std::uint64_t writeForExecute(std::span<const std::byte> chunk, bool end);
  [[nodiscard]] HTTPChunk readForExecute(std::uint32_t maxBytes);
  [[nodiscard]] HTTPResponseHead infoForExecute() const;
  [[nodiscard]] HTTPProgress progress(const ofsn_context_t* context) const;
  void cancel(const ofsn_context_t* context) noexcept;
  void dispose() noexcept;

private:
  void assertUsable() const;
  void validateProvider(network::pal::NetworkProviderMode requested) const;
  [[nodiscard]] bool isWriteOverBufferBudget(std::size_t chunkSize) const noexcept;
  [[nodiscard]] bool isCancelTriggered() const noexcept;

  std::unique_ptr<network::pal::NetworkHTTPExchangeProvider> provider_;
  HTTPOpenOptions options_;
  std::atomic<HTTPExchangeState> state_{HTTPExchangeState::RequestOpen};
};

}  // namespace ofsl::network_http

#endif  // OPENFSN_OFSL_CPP_CORE_NETWORK_HTTP_HTTP_EXCHANGE_CORE_H_
