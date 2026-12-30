// @aiep ofsl-network-v2-3-http-plan#feature/network-http-providers
#include "http_exchange_core.h"
#include "../../runtime/ofsn_cancel_id_registry.hpp"
#include <algorithm>
#include <cctype>
#include <stdexcept>
#include <string_view>
#include <utility>

namespace ofsl::network_http {
namespace {

[[nodiscard]] bool isHeaderNameCharacter(unsigned char value) {
  if (std::isalnum(value) != 0) return true;
  constexpr std::string_view punctuation = "!#$%&'*+-.^_`|~";
  return punctuation.find(static_cast<char>(value)) != std::string_view::npos;
}

[[nodiscard]] NetworkHeaderWire normalizeResponseHeader(
    network::pal::HTTPProviderHeader header) {
  if (header.name.empty() || !std::all_of(header.name.begin(), header.name.end(), [](char value) {
        return isHeaderNameCharacter(static_cast<unsigned char>(value));
      })) {
    throw network::pal::NetworkProviderError(OFSN_ERR_INTERNAL, "HTTP response header name 非法");
  }
  for (const char value : header.value) {
    const auto byte = static_cast<unsigned char>(value);
    if (value == '\r' || value == '\n' || value == '\0'
        || (byte < 0x20U && value != '\t') || byte == 0x7fU) {
      throw network::pal::NetworkProviderError(OFSN_ERR_INTERNAL, "HTTP response header value 非法");
    }
  }
  std::transform(header.name.begin(), header.name.end(), header.name.begin(), [](char value) {
    return static_cast<char>(std::tolower(static_cast<unsigned char>(value)));
  });
  return {std::move(header.name), std::move(header.value)};
}

[[nodiscard]] HTTPVersion responseVersion(std::string_view version) {
  if (version == "http1_1") return HTTPVersion::HTTP1_1;
  if (version == "http2") return HTTPVersion::HTTP2;
  throw network::pal::NetworkProviderError(OFSN_ERR_INTERNAL, version == "http3" ? "当前公开 HTTPVersion 契约暂不支持 HTTP/3 响应版本映射" : "HTTP response version 非法");
}

[[nodiscard]] std::vector<HTTPCookie> normalizeSetCookies(
    const std::vector<network::pal::HTTPProviderCookie>& source) {
  std::vector<HTTPCookie> cookies;
  cookies.reserve(source.size());
  for (const auto& cookie : source) {
    cookies.push_back({cookie.name, cookie.value, cookie.domain, cookie.path,
                       cookie.expiresEpochMs, cookie.secure, cookie.httpOnly, cookie.sameSite});
  }
  return cookies;
}

}  // namespace

HTTPExchangeCore::HTTPExchangeCore(
    std::unique_ptr<network::pal::NetworkHTTPExchangeProvider> provider,
    HTTPOpenOptions options)
    : provider_(std::move(provider)), options_(options) {
  if (!provider_) {
    throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "HTTP exchange Provider 不能为空");
  }
}

HTTPExchangeCore::~HTTPExchangeCore() noexcept { dispose(); }

void HTTPExchangeCore::assertUsable() const {
  const auto state = state_.load();
  if (state == HTTPExchangeState::Cancelled || state == HTTPExchangeState::Disposed || !provider_ || isCancelTriggered()) {
    throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "HTTP exchange 不可用");
  }
}

void HTTPExchangeCore::validateProvider(network::pal::NetworkProviderMode requested) const {
  if (requested == network::pal::NetworkProviderMode::Auto) return;
  if (provider_->identity().mode != requested) {
    throw network::pal::NetworkProviderError(OFSN_ERR_NOT_SUPPORTED, "HTTP resource Provider 不匹配");
  }
}

std::uint64_t HTTPExchangeCore::write(
    const ofsn_context_t*,
    std::span<const std::byte> chunk,
    bool end,
    NetworkOperationOptionsWire options) {
  assertUsable();
  validateProvider(options.provider);
  if (state_.load() != HTTPExchangeState::RequestOpen) {
    throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "HTTP request body 已结束");
  }
  if (options.timeoutMs == 0 || isWriteOverBufferBudget(chunk.size())) {
    throw network::pal::NetworkProviderError(options.timeoutMs == 0 ? OFSN_ERR_TIMEOUT : OFSN_ERR_BUSY, options.timeoutMs == 0 ? "HTTP write timeoutMs=0 不等待" : "HTTP write 超出 maxBufferedBytes 背压水位");
  }
  const auto written = provider_->write(chunk, end, options.timeoutMs);
  if (end) {
    auto expected = HTTPExchangeState::RequestOpen;
    if (!state_.compare_exchange_strong(expected, HTTPExchangeState::ResponseReady)) {
      throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "HTTP exchange 已结束");
    }
  }
  return written;
}

HTTPChunk HTTPExchangeCore::read(
    const ofsn_context_t*,
    std::uint32_t maxBytes,
    NetworkOperationOptionsWire options) {
  assertUsable();
  validateProvider(options.provider);
  const auto state = state_.load();
  if (state != HTTPExchangeState::ResponseReady && state != HTTPExchangeState::Reading) {
    throw network::pal::NetworkProviderError(
        state == HTTPExchangeState::Completed ? OFSN_ERR_NOT_INITIALIZED : OFSN_ERR_BUSY,
        "HTTP response body 当前不可读");
  }
  if (maxBytes == 0) throw std::invalid_argument("HTTP read maxBytes 必须非零");
  if (options.timeoutMs == 0) {
    throw network::pal::NetworkProviderError(OFSN_ERR_TIMEOUT, "HTTP read timeoutMs=0 不等待");
  }
  const auto bounded = options_.maxChunkBytes.value_or(1048576);
  auto chunk = provider_->read(std::min(maxBytes, bounded), options.timeoutMs);
  auto expected = state;
  const auto next = chunk.end ? HTTPExchangeState::Completed : HTTPExchangeState::Reading;
  if (!state_.compare_exchange_strong(expected, next)) {
    throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "HTTP exchange 已结束");
  }
  return {std::move(chunk.data), chunk.end};
}

HTTPResponseHead HTTPExchangeCore::info(const ofsn_context_t*) const {
  assertUsable();
  const auto state = state_.load();
  if (state == HTTPExchangeState::RequestOpen) {
    throw network::pal::NetworkProviderError(OFSN_ERR_BUSY, "HTTP response head 尚未就绪");
  }
  const auto value = provider_->info();
  if (value.status < 100 || value.status > 999) {
    throw network::pal::NetworkProviderError(OFSN_ERR_INTERNAL, "HTTP response status 非法");
  }
  NetworkHeadersWire headers;
  headers.entries.reserve(value.headers.size());
  for (const auto& header : value.headers) headers.entries.push_back(normalizeResponseHeader(header));
  return {value.status, responseVersion(value.version), std::move(headers),
          normalizeSetCookies(value.setCookies), value.provider};
}

std::uint64_t HTTPExchangeCore::writeForExecute(
    std::span<const std::byte> chunk,
    bool end) {
  assertUsable();
  validateProvider(network::pal::NetworkProviderMode::Auto);
  if (state_.load() != HTTPExchangeState::RequestOpen) {
    throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "HTTP execute request body 已结束");
  }
  if (options_.timeoutMs.value_or(30000U) == 0U) {
    throw network::pal::NetworkProviderError(OFSN_ERR_TIMEOUT, "HTTP execute timeoutMs=0 不等待");
  }
  const auto written = provider_->write(chunk, end);
  if (end) {
    auto expected = HTTPExchangeState::RequestOpen;
    if (!state_.compare_exchange_strong(expected, HTTPExchangeState::ResponseReady)) {
      throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "HTTP execute exchange 已结束");
    }
  }
  return written;
}

HTTPChunk HTTPExchangeCore::readForExecute(std::uint32_t maxBytes) {
  assertUsable();
  const auto state = state_.load();
  if (state != HTTPExchangeState::ResponseReady && state != HTTPExchangeState::Reading) {
    throw network::pal::NetworkProviderError(
        state == HTTPExchangeState::Completed ? OFSN_ERR_NOT_INITIALIZED : OFSN_ERR_BUSY,
        "HTTP execute response body 当前不可读");
  }
  if (maxBytes == 0U) throw std::invalid_argument("HTTP execute read maxBytes 必须非零");
  const auto bounded = options_.maxChunkBytes.value_or(1048576U);
  auto chunk = provider_->read(std::min(maxBytes, bounded));
  auto expected = state;
  const auto next = chunk.end ? HTTPExchangeState::Completed : HTTPExchangeState::Reading;
  if (!state_.compare_exchange_strong(expected, next)) {
    throw network::pal::NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "HTTP execute exchange 已结束");
  }
  return {std::move(chunk.data), chunk.end};
}

HTTPResponseHead HTTPExchangeCore::infoForExecute() const {
  assertUsable();
  const auto state = state_.load();
  if (state == HTTPExchangeState::RequestOpen) {
    throw network::pal::NetworkProviderError(OFSN_ERR_BUSY, "HTTP execute response head 尚未就绪");
  }
  const auto value = provider_->info();
  if (value.status < 100U || value.status > 999U) {
    throw network::pal::NetworkProviderError(OFSN_ERR_INTERNAL, "HTTP execute response status 非法");
  }
  NetworkHeadersWire headers;
  headers.entries.reserve(value.headers.size());
  for (const auto& header : value.headers) headers.entries.push_back(normalizeResponseHeader(header));
  return {value.status, responseVersion(value.version), std::move(headers),
          normalizeSetCookies(value.setCookies), value.provider};
}

HTTPProgress HTTPExchangeCore::progress(const ofsn_context_t*) const {
  assertUsable();
  const auto value = provider_->progress();
  return {value.uploadedBytes, value.uploadTotalBytes,
          value.downloadedBytes, value.downloadTotalBytes, value.done};
}

void HTTPExchangeCore::cancel(const ofsn_context_t*) noexcept {
  const auto previous = state_.exchange(HTTPExchangeState::Cancelled);
  if (previous == HTTPExchangeState::Cancelled || previous == HTTPExchangeState::Disposed) return;
  if (provider_) provider_->cancel();
}

void HTTPExchangeCore::dispose() noexcept {
  const auto previous = state_.exchange(HTTPExchangeState::Disposed);
  if (previous == HTTPExchangeState::Disposed) return;
  if (provider_) provider_->dispose();
}

bool HTTPExchangeCore::isCancelTriggered() const noexcept {
  if (!options_.cancelId.has_value() || *options_.cancelId == 0ULL) return false;
  const auto extQuery = (*options_.cancelId != ofsl::runtime::kCancelIdTriggeredSentinel)
      ? ofsl::runtime::resolveExternalCancelIdQueryFn()
      : nullptr;
  if (!ofsl::runtime::isCancelIdTriggered(*options_.cancelId, extQuery)) return false;
  const_cast<HTTPExchangeCore*>(this)->cancel(nullptr);
  return true;
}

bool HTTPExchangeCore::isWriteOverBufferBudget(const std::size_t chunkSize) const noexcept {
  constexpr std::uint64_t kDefaultHttpBufferedBytes = 4ULL * 1024ULL * 1024ULL;
  const std::uint64_t budget = options_.maxBufferedBytes.value_or(kDefaultHttpBufferedBytes);
  return static_cast<std::uint64_t>(chunkSize) > budget;
}

}  // namespace ofsl::network_http
