// @aiep ofsl-network-v2-3-http-plan#feature/network-http-package
#include "http_exchange_core.h"
#include "network_http_core.h"
#include "../../pal/network/network_native_runtime.hpp"
#include "../../runtime/ofsn_l0_security.hpp"
#include "../../runtime/ofsn_security_limits.h"

#include "../../c_api/ofsn_network_http.h"
#include "../ofstd/ofstd_canonical_json.h"

#include <cstring>
#include <algorithm>
#include <limits>
#include <memory>
#include <mutex>
#include <new>
#include <optional>
#include <span>
#include <stdexcept>
#include <string_view>
#include <utility>

namespace ofsl::network_http {
namespace {
#include "network_http_c_api_validation.inc"

using HttpExchangeTable =
    runtime::l0::GenerationalHandleTable<std::shared_ptr<HTTPExchangeCore>, 16U>;
using HttpCookieJarTable = runtime::l0::GenerationalHandleTable<
    std::shared_ptr<network::pal::NetworkHTTPCookieJarProvider>, 16U>;

std::mutex& httpHandleMutex() noexcept {
  static std::mutex m;
  return m;
}

HttpExchangeTable& httpExchangeTable() noexcept {
  static HttpExchangeTable table(
      runtime::l0::resolveHandleLimit(runtime::l0::HandleLimitProfile::OsIoDefault),
      HttpExchangeTable::maxPlatformPointerGeneration());
  return table;
}

HttpCookieJarTable& httpCookieJarTable() noexcept {
  static HttpCookieJarTable table(
      runtime::l0::resolveHandleLimit(runtime::l0::HandleLimitProfile::OsIoDefault),
      HttpCookieJarTable::maxPlatformPointerGeneration());
  return table;
}

[[nodiscard]] ofsn_http_exchange_t* allocateHttpExchangeHandle(
    std::shared_ptr<HTTPExchangeCore> value) {
  std::lock_guard lock(httpHandleMutex());
  const std::uint64_t id = httpExchangeTable().allocate(std::move(value));
  if (id == 0U) {
    throw network::pal::NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "HTTP exchange 句柄超过实例限额");
  }
  return reinterpret_cast<ofsn_http_exchange_t*>(static_cast<std::uintptr_t>(id));
}

[[nodiscard]] std::shared_ptr<HTTPExchangeCore> borrowHttpExchangeHandle(
    ofsn_http_exchange_t* handle) noexcept {
  const auto id = static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(handle));
  if (id == 0U) return {};
  std::lock_guard lock(httpHandleMutex());
  auto* slot = httpExchangeTable().borrow(id);
  return slot != nullptr ? *slot : std::shared_ptr<HTTPExchangeCore>{};
}

[[nodiscard]] bool releaseHttpExchangeHandle(
    ofsn_http_exchange_t* handle,
    std::shared_ptr<HTTPExchangeCore>* outValue) noexcept {
  const auto id = static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(handle));
  if (id == 0U) return false;
  std::lock_guard lock(httpHandleMutex());
  return httpExchangeTable().release(id, outValue);
}

[[nodiscard]] ofsn_http_cookie_jar_t* allocateCookieJarHandle(
    std::shared_ptr<network::pal::NetworkHTTPCookieJarProvider> value) {
  std::lock_guard lock(httpHandleMutex());
  const std::uint64_t id = httpCookieJarTable().allocate(std::move(value));
  if (id == 0U) {
    throw network::pal::NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "HTTP Cookie Jar 句柄超过实例限额");
  }
  return reinterpret_cast<ofsn_http_cookie_jar_t*>(static_cast<std::uintptr_t>(id));
}

[[nodiscard]] std::shared_ptr<network::pal::NetworkHTTPCookieJarProvider> borrowCookieJarHandle(
    ofsn_http_cookie_jar_t* handle) noexcept {
  const auto id = static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(handle));
  if (id == 0U) return {};
  std::lock_guard lock(httpHandleMutex());
  auto* slot = httpCookieJarTable().borrow(id);
  return slot != nullptr ? *slot : std::shared_ptr<network::pal::NetworkHTTPCookieJarProvider>{};
}

[[nodiscard]] bool releaseCookieJarHandle(
    ofsn_http_cookie_jar_t* handle,
    std::shared_ptr<network::pal::NetworkHTTPCookieJarProvider>* outValue) noexcept {
  const auto id = static_cast<std::uint64_t>(reinterpret_cast<std::uintptr_t>(handle));
  if (id == 0U) return false;
  std::lock_guard lock(httpHandleMutex());
  return httpCookieJarTable().release(id, outValue);
}

}  // namespace

ofsn_status_t open(
    const ofsn_context_t* auth,
    const std::uint8_t* request,
    std::uint64_t requestLength,
    const std::uint8_t* options,
    std::uint64_t optionsLength,
    ofsn_http_exchange_t** outHandle) noexcept {
  if (outHandle == nullptr) return OFSN_ERR_NULL_PTR;
  *outHandle = nullptr;
  if ((request == nullptr && requestLength != 0)
      || (options == nullptr && optionsLength != 0)) {
    return OFSN_ERR_NULL_PTR;
  }
  if (requestLength == 0) return OFSN_ERR_INVALID_ARG;
  try {
    const auto requestValue = ofsl::ofstd::decodeCanonicalJsonValue(
        bytesOf(request, requestLength), kRequestDescriptor);
    auto exchange = HTTPCore{}.open(
        auth, lowerRequest(requestValue), decodeOptions(options, optionsLength));
    *outHandle = allocateHttpExchangeHandle(std::shared_ptr<HTTPExchangeCore>(std::move(exchange)));
    return OFSN_OK;
  } catch (const std::invalid_argument&) {
    return OFSN_ERR_INVALID_ARG;
  } catch (const network::pal::NetworkProviderError& error) {
    return error.status();
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t execute(
    const ofsn_context_t* auth,
    const std::uint8_t* request,
    std::uint64_t requestLength,
    const std::uint8_t* requestBody,
    std::uint64_t requestBodyLength,
    const std::uint8_t* options,
    std::uint64_t optionsLength,
    std::uint8_t* outInfo,
    std::uint64_t outInfoCapacity,
    std::uint64_t* outInfoLength,
    std::uint8_t* outBody,
    std::uint64_t outBodyCapacity,
    std::uint64_t* outBodyLength) noexcept {
  if (outInfoLength == nullptr || outBodyLength == nullptr) return OFSN_ERR_NULL_PTR;
  *outInfoLength = 0;
  *outBodyLength = 0;
  if (request == nullptr && requestLength != 0) return OFSN_ERR_NULL_PTR;
  if (requestBody == nullptr && requestBodyLength != 0) return OFSN_ERR_NULL_PTR;
  if (options == nullptr && optionsLength != 0) return OFSN_ERR_NULL_PTR;
  if (requestLength == 0) return OFSN_ERR_INVALID_ARG;
  if (requestBodyLength > kMaxV213PayloadBytes || requestBodyLength > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  return translateAnchor([&] {
    const auto requestValue = ofsl::ofstd::decodeCanonicalJsonValue(
        bytesOf(request, requestLength), kExecuteRequestDescriptor);
    const auto lowered = lowerExecuteRequest(requestValue);
    validateExecuteBody(lowered, requestBodyLength);
    auto executeOptions = decodeExecuteOptions(options, optionsLength);
    const auto maximumResponse = executeOptions.maxResponseBytes.value_or(kMaxV213PayloadBytes);
    if (maximumResponse == 0 || maximumResponse > kMaxV213PayloadBytes) {
      throw std::invalid_argument("HTTP execute maxResponseBytes 超出受管范围");
    }
    const bool isMultipart = attachMultipartPartsIfNeeded(lowered, executeOptions, requestBody, requestBodyLength);
    auto exchange = HTTPCore{}.openForExecute(auth, lowered.request, executeOptions);
    const auto* body = reinterpret_cast<const std::byte*>(requestBody);
    static_cast<void>(exchange->writeForExecute(isMultipart ? std::span<const std::byte>{} : std::span<const std::byte>(body, static_cast<std::size_t>(requestBodyLength)), true));
    const auto encodedInfo = encodeExecuteInfo(exchange->infoForExecute());
    std::vector<std::byte> responseBody;
    responseBody.reserve(static_cast<std::size_t>(std::min<std::uint64_t>(maximumResponse, 1048576)));
    bool end = false;
    while (!end) {
      auto chunk = exchange->readForExecute(1048576);
      if (chunk.data.size() > maximumResponse - responseBody.size()) {
        throw network::pal::NetworkProviderError(
            OFSN_ERR_RESOURCE_EXHAUSTED, "HTTP execute response 超过 maxResponseBytes");
      }
      responseBody.insert(responseBody.end(), chunk.data.begin(), chunk.data.end());
      end = chunk.end;
    }
    const auto infoStatus = copyBytes(
        std::span<const std::byte>(
            reinterpret_cast<const std::byte*>(encodedInfo.data()), encodedInfo.size()),
        outInfo, outInfoCapacity, outInfoLength);
    if (infoStatus != OFSN_OK) {
      throw network::pal::NetworkProviderError(infoStatus, "HTTP execute head 输出缓冲不足");
    }
    const auto bodyStatus = copyBytes(responseBody, outBody, outBodyCapacity, outBodyLength);
    if (bodyStatus != OFSN_OK) {
      throw network::pal::NetworkProviderError(bodyStatus, "HTTP execute body 输出缓冲不足");
    }
  });
}

ofsn_status_t write(
    const ofsn_context_t* auth,
    ofsn_http_exchange_t* exchange,
    const std::uint8_t* chunk,
    std::uint64_t chunkLength,
    std::int32_t end,
    const std::uint8_t* options,
    std::uint64_t optionsLength,
    std::uint64_t* outValue) noexcept {
  if (exchange == nullptr || outValue == nullptr) return OFSN_ERR_NULL_PTR;
  *outValue = 0;
  if ((chunk == nullptr && chunkLength != 0)
      || (options == nullptr && optionsLength != 0)) {
    return OFSN_ERR_NULL_PTR;
  }
  if (chunkLength > kMaxOperationBytes
      || chunkLength > static_cast<std::uint64_t>(std::numeric_limits<std::size_t>::max())) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  if (end != 0 && end != 1) return OFSN_ERR_INVALID_ARG;
  return translateAnchor([&] {
    const auto core = borrowHttpExchangeHandle(exchange);
    if (!core) throw network::pal::NetworkProviderError(
        OFSN_ERR_NOT_INITIALIZED, "HTTP exchange handle 已释放");
    const auto* bytes = reinterpret_cast<const std::byte*>(chunk);
    *outValue = core->write(
        auth,
        std::span<const std::byte>(bytes, static_cast<std::size_t>(chunkLength)),
        end != 0,
        decodeOperationOptions(options, optionsLength));
  });
}

ofsn_status_t read(
    const ofsn_context_t* auth,
    ofsn_http_exchange_t* exchange,
    std::uint32_t maxBytes,
    const std::uint8_t* options,
    std::uint64_t optionsLength,
    std::uint8_t* outInfo,
    std::uint64_t outInfoCapacity,
    std::uint64_t* outInfoLength,
    std::uint8_t* outPayload,
    std::uint64_t outPayloadCapacity,
    std::uint64_t* outPayloadLength) noexcept {
  if (exchange == nullptr || outInfoLength == nullptr || outPayloadLength == nullptr) {
    return OFSN_ERR_NULL_PTR;
  }
  *outInfoLength = 0;
  *outPayloadLength = 0;
  if (options == nullptr && optionsLength != 0) return OFSN_ERR_NULL_PTR;
  if (maxBytes > kMaxOperationBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return translateAnchor([&] {
    const auto core = borrowHttpExchangeHandle(exchange);
    if (!core) throw network::pal::NetworkProviderError(
        OFSN_ERR_NOT_INITIALIZED, "HTTP exchange handle 已释放");
    const auto value = core->read(
        auth, maxBytes, decodeOperationOptions(options, optionsLength));
    const auto encodedInfo = ofsl::ofstd::encodeCanonicalJsonValue(
        CanonicalJsonValue::object({{"end", CanonicalJsonValue::boolean(value.end)}}),
        kChunkMetadataDescriptor);
    const auto infoStatus = copyBytes(
        std::span<const std::byte>(
            reinterpret_cast<const std::byte*>(encodedInfo.data()), encodedInfo.size()),
        outInfo, outInfoCapacity, outInfoLength);
    if (infoStatus != OFSN_OK) throw network::pal::NetworkProviderError(
        infoStatus, "HTTP read metadata 输出缓冲不足");
    const auto payloadStatus = copyBytes(
        value.data, outPayload, outPayloadCapacity, outPayloadLength);
    if (payloadStatus != OFSN_OK) throw network::pal::NetworkProviderError(
        payloadStatus, "HTTP read payload 输出缓冲不足");
  });
}

ofsn_status_t info(
    const ofsn_context_t* auth,
    ofsn_http_exchange_t* exchange,
    std::uint8_t* outBuffer,
    std::uint64_t outCapacity,
    std::uint64_t* outLength) noexcept {
  if (exchange == nullptr || outLength == nullptr) return OFSN_ERR_NULL_PTR;
  *outLength = 0;
  return translateAnchor([&] {
    const auto core = borrowHttpExchangeHandle(exchange);
    if (!core) throw network::pal::NetworkProviderError(
        OFSN_ERR_NOT_INITIALIZED, "HTTP exchange handle 已释放");
    const auto encoded = encodeInfo(core->info(auth));
    *outLength = static_cast<std::uint64_t>(encoded.size());
    if (outBuffer == nullptr && outCapacity == 0) return;
    if (outBuffer == nullptr) throw network::pal::NetworkProviderError(
        OFSN_ERR_NULL_PTR, "HTTP info 输出缓冲为空");
    if (outCapacity < *outLength) throw network::pal::NetworkProviderError(
        OFSN_ERR_BUFFER_TOO_SMALL, "HTTP info 输出缓冲不足");
    if (!encoded.empty()) std::memcpy(outBuffer, encoded.data(), encoded.size());
  });
}

ofsn_status_t cancel(
    const ofsn_context_t* auth,
    ofsn_http_exchange_t* exchange) noexcept {
  if (exchange == nullptr) return OFSN_ERR_NULL_PTR;
  return translateAnchor([&] {
    const auto core = borrowHttpExchangeHandle(exchange);
    if (!core) throw network::pal::NetworkProviderError(
        OFSN_ERR_NOT_INITIALIZED, "HTTP exchange handle 已释放");
    core->cancel(auth);
  });
}

ofsn_status_t dispose(ofsn_http_exchange_t* exchange) noexcept {
  if (exchange == nullptr) return OFSN_ERR_NULL_PTR;
  std::shared_ptr<HTTPExchangeCore> released;
  if (!releaseHttpExchangeHandle(exchange, &released)) {
    return OFSN_ERR_NOT_INITIALIZED;
  }
  if (released) released->dispose();
  return OFSN_OK;
}

#include "network_http_phase3_execute_anchors.inc"
#include "network_http_phase3_operation_anchors.inc"

}  // namespace ofsl::network_http
