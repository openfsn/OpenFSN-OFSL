// @aiep ofsl-network-plan-0011-v2-13-oss-reuse-expansion#feature/plan0011net-server-lane
// 请求级拉取队列、预注册 profile 静态托管（含 MIME 与 Range 206/416）及 SSE 推送实现。
#include <algorithm>
#include <array>
#include <cctype>
#include <charconv>
#include <cstddef>
#include <deque>
#include <mutex>
#include <string>
#include <system_error>
#include <unordered_map>
#include <utility>

namespace ofsl::network_server {

struct PendingHttpRequest final {
  NetworkHTTPRequestFrameWire request;
  std::unique_ptr<NetworkSessionCore> session;
  network::pal::NetworkOperationDeadline deadline{};
  bool streaming = false;
  std::mutex writer;
};

struct StaticProfileRoot final {
  std::string profileId;
  std::string canonicalRoot;
};

struct ListenerQueueState final {
  std::mutex mutex;
  std::unordered_map<std::string, std::shared_ptr<PendingHttpRequest>> pending;
  std::deque<std::string> pendingOrder;
  ofsl::ofstd::ValueStorage<StaticResource> resources;
  ofsl::ofstd::ValueStorage<StaticProfileRoot> staticRoots;
};

namespace {

inline constexpr std::size_t kMaxPendingHttpRequests = 1024U;
inline constexpr std::size_t kMaxStaticResponseBytes = 16U * 1024U * 1024U;
inline constexpr std::size_t kMaxSseEventBytes = 1024U * 1024U;
inline constexpr std::uint32_t kDefaultRequestHoldTimeoutMs = 30000U;

using Json = CanonicalJsonValue;
using ofstd::canonicalJsonMember;
using ofstd::kCanonicalJsonStringDescriptor;
using network::pal::NetworkProviderError;

constexpr CanonicalJsonFieldDescriptor requestFields[]{
    {"requestId", &kCanonicalJsonStringDescriptor}, {"method", &kCanonicalJsonStringDescriptor},
    {"target", &kCanonicalJsonStringDescriptor}, {"headers", &kHeaders},
    {"rangeHeader", &kOptionalString}, {"remote", &kEndpoint}};
constexpr CanonicalJsonFieldDescriptor responseFields[]{
    {"requestId", &kCanonicalJsonStringDescriptor},
    {"status", &ofstd::kCanonicalJsonUInt32Descriptor},
    {"headers", &kOptionalHeaders}, {"body", &ofstd::kCanonicalJsonBytesDescriptor}};
constexpr CanonicalJsonFieldDescriptor staticFields[]{
    {"requestId", &kCanonicalJsonStringDescriptor},
    {"profileId", &kCanonicalJsonStringDescriptor},
    {"requestPath", &kCanonicalJsonStringDescriptor}, {"rangeHeader", &kOptionalString}};
constexpr CanonicalJsonFieldDescriptor eventFields[]{
    {"requestId", &kCanonicalJsonStringDescriptor}, {"event", &kOptionalString},
    {"id", &kOptionalString}, {"data", &kCanonicalJsonStringDescriptor},
    {"retryMs", &kOptionalU32}, {"end", &ofstd::kCanonicalJsonBoolDescriptor}};

template <std::size_t N>
constexpr CanonicalJsonTypeDescriptor structure(const CanonicalJsonFieldDescriptor (&fields)[N]) {
  return {CanonicalJsonTypeKind::structure, "ServerRequest", nullptr, nullptr, nullptr, fields, N};
}

[[nodiscard]] ListenerQueueState& ensureQueue(handle_registry::ListenerHandleEntry& listener) {
  std::lock_guard lock(listener.queueMutex);
  if (!listener.queue) {
    listener.queue = std::make_shared<ListenerQueueState>();
  }
  return *listener.queue;
}

[[nodiscard]] Json requestRange(const NetworkHTTPRequestFrameWire& request) {
  Json range;
  for (const auto& header : request.headers.entries) {
    auto key = header.name;
    for (auto& c : key) {
      if (c >= 'A' && c <= 'Z') c += 'a' - 'A';
    }
    if (key != "range") continue;
    if (range.kind != Json::Kind::null_value) return Json::string("invalid");
    range = Json::string(header.value);
  }
  return range;
}

void requireHttp(handle_registry::ListenerHandleEntry& listener, const ofsn_context_t* auth) {
  if (!listener.value) {
    throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server listener 已释放");
  }
  const auto proto = listener.value->info(auth).protocol;
  if (proto != NetworkServerProtocolWire::HTTP
      && proto != NetworkServerProtocolWire::HTTP2
      && proto != NetworkServerProtocolWire::HTTP3) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "需要 HTTP 监听器");
  }
}

void sweepExpiredLocked(ListenerQueueState& queue) {
  while (!queue.pendingOrder.empty()) {
    const auto& oldestId = queue.pendingOrder.front();
    const auto found = queue.pending.find(oldestId);
    if (found == queue.pending.end()) {
      queue.pendingOrder.pop_front();
      continue;
    }
    const auto& slot = found->second;
    if (slot && !slot->streaming && slot.use_count() == 1
        && network::pal::remainingNetworkOperationTimeoutMs(slot->deadline) == 0U) {
      queue.pending.erase(found);
      queue.pendingOrder.pop_front();
      continue;
    }
    break;
  }
  if (queue.pending.size() < kMaxPendingHttpRequests) return;
  for (auto it = queue.pending.begin(); it != queue.pending.end();) {
    const auto& slot = it->second;
    if (!slot || (!slot->streaming && slot.use_count() == 1
                  && network::pal::remainingNetworkOperationTimeoutMs(slot->deadline) == 0U)) {
      it = queue.pending.erase(it);
    } else {
      ++it;
    }
  }
}

void erasePendingLocked(ListenerQueueState& queue, std::string_view id) {
  const auto found = queue.pending.find(std::string(id));
  if (found != queue.pending.end()) queue.pending.erase(found);
}

// 队列锁只覆盖索引操作；同一请求的多次 SSE 写串行执行，禁止重放终帧，正常响应保留 Keep-Alive。
template <class Build>
void sendResponse(const ofsn_context_t* auth, handle_registry::ListenerHandleEntry& listener, const Json& value,
                  NetworkOperationOptionsWire options, Build build) {
  requireHttp(listener, auth);
  auto& queue = ensureQueue(listener);
  const auto& id = canonicalJsonMember(value, "requestId").stringValue;
  std::shared_ptr<PendingHttpRequest> item;
  {
    std::lock_guard lock(queue.mutex);
    const auto found = queue.pending.find(id);
    if (found != queue.pending.end()) item = found->second;
  }
  if (!item) throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "请求编号不属于此监听器");
  std::lock_guard writer(item->writer);
  if (!item->session || network::pal::remainingNetworkOperationTimeoutMs(item->deadline) == 0U) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "请求已结束或超时");
  }
  NetworkHTTPResponseFrameWire frame;
  frame.requestId = id;
  build(frame, item->request);
  if (item->streaming && !frame.eventStream) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "事件流不能改为普通响应");
  }
  const bool end = frame.end;
  const bool isEventStream = frame.eventStream;
  try {
    item->session->write(auth, std::move(frame), options);
  } catch (const NetworkProviderError& error) {
    if (item->streaming || error.status() == OFSN_ERR_RESOURCE_EXHAUSTED
        || error.status() == OFSN_ERR_NOT_INITIALIZED) {
      {
        std::lock_guard lock(queue.mutex);
        erasePendingLocked(queue, id);
      }
      item->session.reset();
    }
    throw;
  }
  if (!end) {
    std::lock_guard lock(queue.mutex);
    item->streaming = true;
    item->deadline = network::pal::makeNetworkOperationDeadline(kDefaultRequestHoldTimeoutMs);
    return;
  }
  {
    std::lock_guard lock(queue.mutex);
    erasePendingLocked(queue, id);
  }
  if (!isEventStream) {
    // 仅结束本次请求上下文，保持 HTTP/1.1 Keep-Alive 底层连接可复用于下一请求。
    item->session->releaseKeepAlive();
  }
  item->session.reset();
}

[[nodiscard]] bool decimalSize(std::string_view text, std::size_t& number) {
  if (text.empty()) return false;
  const auto result = std::from_chars(text.data(), text.data() + text.size(), number);
  return result.ec == std::errc{} && result.ptr == text.data() + text.size();
}

[[nodiscard]] bool singleRange(
    std::string_view range, std::size_t size, std::size_t& first, std::size_t& last) {
  if (size == 0U || !range.starts_with("bytes=")) return false;
  range.remove_prefix(6);
  const auto dash = range.find('-');
  if (dash == range.npos) return false;
  auto tail = range.substr(dash + 1U);
  last = size - 1U;
  if (dash == 0U) {
    std::size_t suffix{};
    if (!decimalSize(tail, suffix) || suffix == 0U) return false;
    first = size - std::min(size, suffix);
    return true;
  }
  if (!decimalSize(range.substr(0, dash), first) || first >= size) return false;
  if (!tail.empty() && !decimalSize(tail, last)) return false;
  last = std::min(size - 1U, last);
  return first <= last;
}

void validateStaticProfileKey(std::string_view profileId, std::string_view path) {
  if (profileId.empty() || profileId.size() > 128U || profileId == "." || profileId == ".."
      || profileId.find('/') != std::string_view::npos
      || profileId.find('\\') != std::string_view::npos
      || profileId.find('\0') != std::string_view::npos) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "静态资源 profileId 非法");
  }
  if (path.empty() || path.size() > 1024U || !path.starts_with('/')
      || path.find("..") != std::string_view::npos
      || path.find_first_of("\\%?#:\r\n") != std::string_view::npos
      || path.find('\0') != std::string_view::npos) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "静态资源逻辑路径非法");
  }
}

[[nodiscard]] std::string_view inferStaticContentType(std::string_view requestPath) {
  const auto slash = requestPath.rfind('/');
  const auto leaf = slash == std::string_view::npos ? requestPath : requestPath.substr(slash + 1U);
  const auto dot = leaf.rfind('.');
  if (dot == std::string_view::npos || dot + 1U >= leaf.size()) {
    return "application/octet-stream";
  }
  std::string ext(leaf.substr(dot + 1U));
  for (auto& ch : ext) {
    ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
  }
  if (ext == "html" || ext == "htm") return "text/html; charset=utf-8";
  if (ext == "css") return "text/css; charset=utf-8";
  if (ext == "js" || ext == "mjs") return "application/javascript; charset=utf-8";
  if (ext == "json") return "application/json; charset=utf-8";
  if (ext == "txt" || ext == "log" || ext == "md") return "text/plain; charset=utf-8";
  if (ext == "svg") return "image/svg+xml";
  if (ext == "png") return "image/png";
  if (ext == "jpg" || ext == "jpeg") return "image/jpeg";
  if (ext == "gif") return "image/gif";
  if (ext == "webp") return "image/webp";
  if (ext == "ico") return "image/x-icon";
  if (ext == "wasm") return "application/wasm";
  if (ext == "xml") return "application/xml; charset=utf-8";
  if (ext == "pdf") return "application/pdf";
  return "application/octet-stream";
}

}  // namespace

ofsn_status_t nextRequest(
    const ofsn_context_t* auth, ofsn_server_listener_t* listener,
    const std::uint8_t* options, std::uint64_t len, std::uint8_t* info, std::uint64_t infoCap,
    std::uint64_t* infoLen, std::uint8_t* payload, std::uint64_t payloadCap,
    std::uint64_t* payloadLen) noexcept {
  if (infoLen != nullptr) *infoLen = 0;
  if (payloadLen != nullptr) *payloadLen = 0;
  if (!listener || (!options && len) || !infoLen || !payloadLen) return OFSN_ERR_NULL_PTR;
  const auto status = translate([&] {
    const auto listenerEntry = handle_registry::borrowListenerHandle(listener);
    if (!listenerEntry || !listenerEntry->value) {
      throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server listener 已释放");
    }
    requireHttp(*listenerEntry, auth);
    auto& queue = ensureQueue(*listenerEntry);
    {
      std::lock_guard lock(queue.mutex);
      sweepExpiredLocked(queue);
      if (queue.pending.size() >= kMaxPendingHttpRequests) {
        throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "监听器请求队列已满");
      }
    }
    auto read = decodeRead(options, len);
    if (read.maxBytes == 0U) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "Server read maxBytes 非法");
    }
    const auto deadline = network::pal::makeNetworkOperationDeadline(read.timeoutMs);
    auto item = std::make_shared<PendingHttpRequest>();
    item->session = listenerEntry->value->accept(auth, {read.timeoutMs});
    read.timeoutMs = network::pal::remainingNetworkOperationTimeoutMs(deadline);
    auto frame = item->session->read(auth, read);
    auto* request = std::get_if<NetworkHTTPRequestFrameWire>(&frame);
    if (!request || !request->end) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "HTTP 请求不完整");
    }
    const auto encoded = ofstd::encodeCanonicalJsonValue(Json::object({
        {"headers", raiseHeaders(request->headers)},
        {"method", Json::string(request->method)},
        {"rangeHeader", requestRange(*request)},
        {"remote", raiseEndpoint(item->session->info(auth).peer)},
        {"requestId", Json::string(request->requestId)},
        {"target", Json::string(request->target)}}),
        structure(requestFields));
    const auto a = copy(
        {reinterpret_cast<const std::byte*>(encoded.data()), encoded.size()},
        info, infoCap, infoLen);
    const auto b = copy(request->data, payload, payloadCap, payloadLen);
    if (a || b) throw NetworkProviderError(a ? a : b, "请求输出空间不足");
    request->data = {};
    item->request = std::move(*request);
    item->deadline = network::pal::makeNetworkOperationDeadline(kDefaultRequestHoldTimeoutMs);
    std::lock_guard lock(queue.mutex);
    sweepExpiredLocked(queue);
    if (queue.pending.size() >= kMaxPendingHttpRequests) {
      throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "监听器请求队列已满");
    }
    const auto id = item->request.requestId;
    queue.pending.insert_or_assign(id, std::move(item));
    queue.pendingOrder.push_back(id);
  });
  if (status != OFSN_OK && status != OFSN_ERR_BUFFER_TOO_SMALL) {
    *infoLen = 0;
    *payloadLen = 0;
  }
  return status;
}

ofsn_status_t respond(
    const ofsn_context_t* auth, ofsn_server_listener_t* listener,
    const std::uint8_t* response, std::uint64_t len, const std::uint8_t* options,
    std::uint64_t optionsLen) noexcept {
  if (!listener || !response || (!options && optionsLen)) return OFSN_ERR_NULL_PTR;
  return translate([&] {
    const auto listenerEntry = handle_registry::borrowListenerHandle(listener);
    if (!listenerEntry || !listenerEntry->value) {
      throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server listener 已释放");
    }
    const auto value = ofstd::decodeCanonicalJsonValue(
        carrier(response, len), structure(responseFields));
    sendResponse(auth, *listenerEntry, value, decodeOperation(options, optionsLen),
                 [&](auto& frame, const auto&) {
                   frame.status = requiredUnsigned<std::uint16_t>(
                       canonicalJsonMember(value, "status"));
                   const auto& headers = canonicalJsonMember(value, "headers");
                   if (headers.kind != Json::Kind::null_value) frame.headers = lowerHeaders(headers);
                   const auto& bytes = canonicalJsonMember(value, "body").bytesValue;
                   frame.data.resize(bytes.size());
                   if (!bytes.empty()) std::memcpy(frame.data.data(), bytes.data(), bytes.size());
                 });
  });
}

ofsn_status_t registerStaticResource(
    ofsn_server_listener_t* listener, StaticResource resource) noexcept {
  if (!listener) return OFSN_ERR_NULL_PTR;
  return translate([&] {
    const auto listenerEntry = handle_registry::borrowListenerHandle(listener);
    if (!listenerEntry || !listenerEntry->value) {
      throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server listener 已释放");
    }
    validateStaticProfileKey(resource.key.name, resource.key.value);
    if (resource.bytes.size() > kMaxStaticResponseBytes) {
      throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "静态资源超过 16 MiB 预算");
    }
    auto& queue = ensureQueue(*listenerEntry);
    std::lock_guard lock(queue.mutex);
    for (const auto& entry : queue.resources) {
      if (entry.key.name == resource.key.name && entry.key.value == resource.key.value) {
        throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "重复注册静态资源");
      }
    }
    queue.resources.push_back(std::move(resource));
  });
}

ofsn_status_t registerStaticProfileRoot(
    ofsn_server_listener_t* listener, const char* profileId, const char* rootDirectory) noexcept {
  if (!listener || !profileId || !rootDirectory) return OFSN_ERR_NULL_PTR;
  return translate([&] {
    const auto listenerEntry = handle_registry::borrowListenerHandle(listener);
    if (!listenerEntry || !listenerEntry->value) {
      throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server listener 已释放");
    }
    const std::string_view profile(profileId);
    const std::string_view root(rootDirectory);
    bool validProfile = !profile.empty() && profile.size() <= 128U && profile != "." && profile != "..";
    for (const unsigned char ch : profile) {
      const bool okChar = (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z')
          || (ch >= '0' && ch <= '9') || ch == '.' || ch == '_' || ch == '-';
      if (!okChar) {
        validProfile = false;
        break;
      }
    }
    if (!validProfile) {
      throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "静态托管 profileId 非法");
    }
    auto canonicalRoot = network::pal::canonicalizeHostStaticProfileRoot(root);
    auto& queue = ensureQueue(*listenerEntry);
    std::lock_guard lock(queue.mutex);
    for (auto& entry : queue.staticRoots) {
      if (entry.profileId == profile) {
        entry.canonicalRoot = std::move(canonicalRoot);
        return;
      }
    }
    queue.staticRoots.push_back({std::string(profile), std::move(canonicalRoot)});
  });
}

ofsn_status_t serveStaticProfile(
    const ofsn_context_t* auth, ofsn_server_listener_t* listener,
    const std::uint8_t* request, std::uint64_t len) noexcept {
  if (!listener || !request) return OFSN_ERR_NULL_PTR;
  return translate([&] {
    const auto listenerEntry = handle_registry::borrowListenerHandle(listener);
    if (!listenerEntry || !listenerEntry->value) {
      throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server listener 已释放");
    }
    const auto value = ofstd::decodeCanonicalJsonValue(
        carrier(request, len), structure(staticFields));
    auto& queue = ensureQueue(*listenerEntry);
    sendResponse(auth, *listenerEntry, value, {}, [&](auto& frame, const auto& incoming) {
      const auto& profile = canonicalJsonMember(value, "profileId").stringValue;
      const auto& path = canonicalJsonMember(value, "requestPath").stringValue;
      const auto& range = canonicalJsonMember(value, "rangeHeader");
      validateStaticProfileKey(profile, path);
      const auto actual = requestRange(incoming);
      if ((incoming.method != "GET" && incoming.method != "HEAD")
          || path != incoming.target.substr(0, incoming.target.find('?'))
          || range.kind != actual.kind || range.stringValue != actual.stringValue) {
        throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "静态请求与已接收请求不匹配");
      }

      NetworkBytesWire memoryBytes;
      bool foundInMemory = false;
      std::string rootDir;
      {
        std::lock_guard lock(queue.mutex);
        for (const auto& entry : queue.resources) {
          if (profile == entry.key.name && path == entry.key.value) {
            memoryBytes = entry.bytes;
            foundInMemory = true;
            break;
          }
        }
        if (!foundInMemory) {
          for (const auto& rootEntry : queue.staticRoots) {
            if (rootEntry.profileId == profile) {
              rootDir = rootEntry.canonicalRoot;
              break;
            }
          }
        }
      }

      std::vector<std::byte> assetBytes;
      if (foundInMemory) {
        assetBytes = std::move(memoryBytes);
      } else if (!rootDir.empty()) {
        assetBytes = network::pal::readStaticProfileAssetFromRoot(
            rootDir, path, kMaxStaticResponseBytes).bytes;
      } else {
        assetBytes = network::pal::readHostStaticProfileAsset(
            profile, path, kMaxStaticResponseBytes).bytes;
      }

      if (assetBytes.size() > kMaxStaticResponseBytes) {
        throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "静态资源超过 16 MiB 预算");
      }

      const auto size = assetBytes.size();
      std::size_t first = 0;
      std::size_t count = size;
      frame.headers.entries.push_back({"Accept-Ranges", "bytes"});
      if (range.kind != Json::Kind::null_value) {
        std::size_t last{};
        if (!singleRange(range.stringValue, size, first, last)) {
          frame.status = 416;
          frame.headers.entries.push_back({"Content-Range", "bytes */" + std::to_string(size)});
          return;
        }
        frame.status = 206;
        frame.headers.entries.push_back({
            "Content-Range",
            "bytes " + std::to_string(first) + "-" + std::to_string(last)
                + "/" + std::to_string(size)});
        count = last - first + 1U;
      }
      if (count > kMaxStaticResponseBytes) {
        throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "静态响应超过 16 MiB 预算");
      }
      frame.headers.entries.push_back({"Content-Type", std::string(inferStaticContentType(path))});
      frame.data.assign(
          assetBytes.begin() + static_cast<std::ptrdiff_t>(first),
          assetBytes.begin() + static_cast<std::ptrdiff_t>(first + count));
    });
  });
}

ofsn_status_t sendSseEvent(
    const ofsn_context_t* auth, ofsn_server_listener_t* listener,
    const std::uint8_t* event, std::uint64_t len, const std::uint8_t* options,
    std::uint64_t optionsLen) noexcept {
  if (!listener || !event || (!options && optionsLen)) return OFSN_ERR_NULL_PTR;
  if (len > kMaxSseEventBytes) return OFSN_ERR_RESOURCE_EXHAUSTED;
  return translate([&] {
    const auto listenerEntry = handle_registry::borrowListenerHandle(listener);
    if (!listenerEntry || !listenerEntry->value) {
      throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "Server listener 已释放");
    }
    const auto value = ofstd::decodeCanonicalJsonValue(
        carrier(event, len), structure(eventFields));
    sendResponse(auth, *listenerEntry, value, decodeOperation(options, optionsLen),
                 [&](auto& frame, const auto&) {
                   frame.eventStream = true;
                   frame.end = canonicalJsonMember(value, "end").booleanValue;
                   std::string text;
                   for (auto key : {"event", "id"}) {
                     const auto& field = canonicalJsonMember(value, key);
                     if (field.kind == Json::Kind::null_value) continue;
                     if (field.stringValue.find_first_of("\r\n\0", 0, 3)
                         != field.stringValue.npos) {
                       throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "事件字段含非法字符");
                     }
                     text += key;
                     text += ": " + field.stringValue + "\n";
                   }
                   if (auto retry = optionalUnsigned<std::uint32_t>(
                           canonicalJsonMember(value, "retryMs"))) {
                     text += "retry: " + std::to_string(*retry) + "\n";
                   }
                   std::string_view data = canonicalJsonMember(value, "data").stringValue;
                   while (true) {
                     const auto pos = data.find_first_of("\r\n");
                     text += "data: ";
                     text += data.substr(0, pos);
                     text += '\n';
                     if (text.size() > kMaxSseEventBytes) {
                       throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "SSE 事件过大");
                     }
                     if (pos == data.npos) break;
                     data.remove_prefix(pos + ((data.substr(pos, 2) == "\r\n") ? 2U : 1U));
                   }
                   text += '\n';
                   if (text.size() > kMaxSseEventBytes) {
                     throw NetworkProviderError(OFSN_ERR_RESOURCE_EXHAUSTED, "SSE 事件过大");
                   }
                   frame.data.resize(text.size());
                   std::memcpy(frame.data.data(), text.data(), text.size());
                 });
  });
}

}  // namespace ofsl::network_server
