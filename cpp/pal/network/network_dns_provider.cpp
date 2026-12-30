// @aiep ofsl-network-v2-2-core-transport-plan#feature/network-dns-unit
// v2.13.0 DNS 扩展遵循 Plan 0011 约束（同文件保持单一 docId 绑定）。
// WinDNS 的 DnsQuery_W 输出参数使用受 UNICODE 控制的 PDNS_RECORD。
#if defined(_WIN32) && !defined(UNICODE)
#define UNICODE
#endif
#if defined(_WIN32) && !defined(WIN32_LEAN_AND_MEAN)
#define WIN32_LEAN_AND_MEAN
#endif
#if defined(_WIN32) && !defined(NOMINMAX)
#define NOMINMAX
#endif
#include "network_dns_provider.hpp"
#include "../../runtime/ofsn_utf8.h"

#if defined(OFSL_NETWORK_NATIVE_PROVIDER_MIGRATION)
#include "network_native_runtime.hpp"
#include <uv.h>
#else
#include "network_address_resolver.hpp"

#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <ws2tcpip.h>
#else
#include <arpa/inet.h>
#include <netdb.h>
#include <sys/socket.h>
#endif
#endif

#include <algorithm>
#include <array>
#include <atomic>
#include <cstddef>
#include <condition_variable>
#include <chrono>
#include <cstring>
#include <limits>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <utility>
#include <vector>
#if defined(_WIN32)
#include <windows.h>
#include <windns.h>
#elif defined(__linux__)
#include <arpa/nameser.h>
#include <netdb.h>
#include <resolv.h>
#endif

namespace ofsl::network::pal {
namespace {

[[noreturn]] void throwStandardWebUnsupported() {
  throw NetworkProviderError(OFSN_ERR_NOT_SUPPORTED, "Standard Web 不支持 raw DNS");
}

#if !defined(OFSL_NETWORK_NATIVE_PROVIDER_MIGRATION)
#ifdef _WIN32
class WinsockRuntime final {
public:
  WinsockRuntime() {
    WSADATA data{};
    if (WSAStartup(MAKEWORD(2, 2), &data) != 0) {
      throw NetworkProviderError(OFSN_ERR_INTERNAL, "Native DNS 初始化失败");
    }
  }

  ~WinsockRuntime() noexcept {
    WSACleanup();
  }
};

void ensureSocketRuntime() {
  static WinsockRuntime runtime;
  (void)runtime;
}
#else
void ensureSocketRuntime() {}
#endif
#endif

[[nodiscard]] int addressFamily(DNSProviderFamily family) {
  switch (family) {
    case DNSProviderFamily::Any: return AF_UNSPEC;
    case DNSProviderFamily::IPv4: return AF_INET;
    case DNSProviderFamily::IPv6: return AF_INET6;
  }
  throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "DNS family 非法");
}

[[noreturn]] void throwResolveError(int status) {
#if defined(OFSL_NETWORK_NATIVE_PROVIDER_MIGRATION)
  if (status == UV_EAI_AGAIN || status == UV_ETIMEDOUT) {
    throw NetworkProviderError(OFSN_ERR_TIMEOUT, "libuv DNS 暂时不可用");
  }
  if (status == UV_EAI_FAMILY) {
    throw NetworkProviderError(OFSN_ERR_NOT_SUPPORTED, "libuv DNS 不支持请求的地址族");
  }
  if (status == UV_EAI_NONAME || status == UV_ENOENT) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "DNS 名称无法解析");
  }
  throw NetworkProviderError(OFSN_ERR_INTERNAL, "libuv DNS 解析失败");
#else
  if (status == EAI_AGAIN) {
    throw NetworkProviderError(OFSN_ERR_TIMEOUT, "Native DNS 暂时不可用");
  }
  if (status == EAI_FAMILY) {
    throw NetworkProviderError(OFSN_ERR_NOT_SUPPORTED, "Native DNS 不支持请求的地址族");
  }
  if (status == EAI_NONAME) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "DNS 名称无法解析");
  }
  throw NetworkProviderError(OFSN_ERR_INTERNAL, "Native DNS 解析失败");
#endif
}

#if defined(OFSL_NETWORK_NATIVE_PROVIDER_MIGRATION)
struct LibuvResolveState final {
  uv_getaddrinfo_t request{};
  addrinfo hints{};
  std::mutex mutex;
  std::condition_variable changed;
  std::string hostname;
  std::vector<DNSProviderAddress> addresses;
  std::size_t maximumResults = 0;
  int status = UV_ECANCELED;
  bool completed = false;
};

void onLibuvResolve(uv_getaddrinfo_t* request, int status, addrinfo* result) {
  auto& state = *static_cast<LibuvResolveState*>(request->data);
  std::lock_guard lock(state.mutex);
  state.status = status;
  if (status == 0 && result != nullptr) {
    for (auto* current = result; current != nullptr && state.addresses.size() < state.maximumResults;
         current = current->ai_next) {
      std::array<char, INET6_ADDRSTRLEN> text{};
      if (current->ai_family == AF_INET && current->ai_addr != nullptr) {
        const auto* address = reinterpret_cast<const sockaddr_in*>(current->ai_addr);
        if (uv_ip4_name(address, text.data(), text.size()) == 0) {
          state.addresses.push_back({DNSProviderFamily::IPv4, text.data(), std::nullopt});
        }
      } else if (current->ai_family == AF_INET6 && current->ai_addr != nullptr) {
        const auto* address = reinterpret_cast<const sockaddr_in6*>(current->ai_addr);
        if (uv_ip6_name(address, text.data(), text.size()) == 0) {
          const auto scope = address->sin6_scope_id == 0
              ? std::nullopt
              : std::optional<std::uint32_t>(address->sin6_scope_id);
          state.addresses.push_back({DNSProviderFamily::IPv6, text.data(), scope});
        }
      }
    }
  }
  if (result != nullptr) uv_freeaddrinfo(result);
  state.completed = true;
  state.changed.notify_all();
}
#else
[[nodiscard]] DNSProviderAddress addressFromSockaddr(const sockaddr* address) {
  std::array<char, INET6_ADDRSTRLEN> text{};
  if (address->sa_family == AF_INET) {
    const auto* ipv4 = reinterpret_cast<const sockaddr_in*>(address);
    if (inet_ntop(AF_INET, &ipv4->sin_addr, text.data(), text.size()) == nullptr) {
      throw NetworkProviderError(OFSN_ERR_INTERNAL, "IPv4 地址格式化失败");
    }
    return {DNSProviderFamily::IPv4, text.data(), std::nullopt};
  }
  if (address->sa_family == AF_INET6) {
    const auto* ipv6 = reinterpret_cast<const sockaddr_in6*>(address);
    if (inet_ntop(AF_INET6, &ipv6->sin6_addr, text.data(), text.size()) == nullptr) {
      throw NetworkProviderError(OFSN_ERR_INTERNAL, "IPv6 地址格式化失败");
    }
    const auto scope = ipv6->sin6_scope_id == 0
        ? std::nullopt
        : std::optional<std::uint32_t>(ipv6->sin6_scope_id);
    return {DNSProviderFamily::IPv6, text.data(), scope};
  }
  throw NetworkProviderError(OFSN_ERR_NOT_SUPPORTED, "Native DNS 返回未知地址族");
}
#endif

}  // namespace

NetworkDNSProvider::NetworkDNSProvider(std::unique_ptr<NetworkUnitProvider> provider)
    : provider_(std::move(provider)) {
  if (!provider_) {
    throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "DNS Provider 不能为空");
  }
}

NetworkDNSProvider::~NetworkDNSProvider() noexcept {
  dispose();
}

void NetworkDNSProvider::assertActive() const {
  if (disposed_ || !provider_) {
    throw NetworkProviderError(OFSN_ERR_NOT_INITIALIZED, "DNS Provider 已释放");
  }
}

std::vector<DNSProviderAddress> NetworkDNSProvider::resolve(const DNSProviderQuery& query) {
#if defined(__EMSCRIPTEN__)
  (void)query;
  throwStandardWebUnsupported();
#endif
  assertActive();
  if (query.hostname.empty() || query.maxResults == 0) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "DNS 查询参数非法");
  }
  if (query.timeoutMs == 0U) {
    throw NetworkProviderError(OFSN_ERR_TIMEOUT, "DNS timeoutMs=0 不等待");
  }

  #if defined(OFSL_NETWORK_NATIVE_PROVIDER_MIGRATION)
  LibuvResolveState state;
  auto lease = networkNativeRuntime().acquire();
  const auto queryLimit = static_cast<std::size_t>(query.maxResults);
  state.maximumResults = std::min<std::size_t>(queryLimit * 8U, 1024U);
  state.addresses.reserve(std::min<std::size_t>(queryLimit, 16U));
  state.hostname = query.hostname;
  state.request.data = &state;
  state.hints.ai_family = addressFamily(query.family);
  state.hints.ai_socktype = SOCK_STREAM;
  state.hints.ai_protocol = IPPROTO_TCP;
  const auto resolveStatus = lease.invoke([&state](uv_loop_t& loop) {
    return uv_getaddrinfo(&loop, &state.request, onLibuvResolve,
                          state.hostname.c_str(), nullptr, &state.hints);
  });
  if (resolveStatus != 0) throwResolveError(resolveStatus);
  {
    std::unique_lock lock(state.mutex);
    const auto deadline = std::chrono::steady_clock::now()
        + std::chrono::milliseconds(query.timeoutMs);
    if (!state.changed.wait_until(lock, deadline, [&state] { return state.completed; })) {
      lock.unlock();
      lease.invokeCleanup([&state](uv_loop_t&) {
        (void)uv_cancel(reinterpret_cast<uv_req_t*>(&state.request));
      });
      lock.lock();
      state.changed.wait(lock, [&state] { return state.completed; });
      throw NetworkProviderError(OFSN_ERR_TIMEOUT, "libuv DNS 查询超时");
    }
  }
  std::lock_guard lock(state.mutex);
  if (state.status != 0) throwResolveError(state.status);
  return state.addresses;
  #else
  ensureSocketRuntime();
  const auto resolved = resolveNetworkAddresses(
      query.hostname, std::nullopt, addressFamily(query.family), SOCK_STREAM, IPPROTO_TCP,
      makeNetworkOperationDeadline(query.timeoutMs));
  if (resolved.status != 0) throwResolveError(resolved.status);

  const auto queryLimit = static_cast<std::size_t>(query.maxResults);
  const auto rawLimit = std::min<std::size_t>(queryLimit * 8U, 1024U);
  std::vector<DNSProviderAddress> addresses;
  addresses.reserve(std::min<std::size_t>(queryLimit, 16U));
  for (const auto& current : resolved.addresses) {
    if (addresses.size() >= rawLimit) break;
    if (current.family != AF_INET && current.family != AF_INET6) continue;
    addresses.push_back(addressFromSockaddr(
        reinterpret_cast<const sockaddr*>(&current.address)));
  }
  return addresses;
  #endif
}

namespace {

constexpr std::size_t kMaxInFlightRecordQueries = 32U;
std::atomic<std::size_t> gInFlightRecordQueries{0U};

struct RecordQuerySlotGuard final {
  bool acquired = false;
  RecordQuerySlotGuard() noexcept {
    std::size_t current = gInFlightRecordQueries.load(std::memory_order_acquire);
    while (current < kMaxInFlightRecordQueries) {
      if (gInFlightRecordQueries.compare_exchange_weak(
              current, current + 1U, std::memory_order_acq_rel)) {
        acquired = true;
        return;
      }
    }
  }
  ~RecordQuerySlotGuard() noexcept {
    if (acquired) {
      gInFlightRecordQueries.fetch_sub(1U, std::memory_order_acq_rel);
    }
  }
  RecordQuerySlotGuard(const RecordQuerySlotGuard&) = delete;
  RecordQuerySlotGuard& operator=(const RecordQuerySlotGuard&) = delete;
};

struct RecordQueryTask final {
  std::mutex mutex;
  std::condition_variable changed;
  bool completed = false;
  std::vector<DNSRecord> records;
  ofsn_status_t errorStatus = OFSN_OK;
  std::string errorMessage;
};

void ensureValidRecordUtf8(std::string_view text) {
  if (!runtime::is_valid_utf8(reinterpret_cast<const std::uint8_t*>(text.data()), text.size())) {
    throw NetworkProviderError(OFSN_ERR_INTERNAL, "DNS 记录包含非 UTF-8 文本");
  }
}

#if defined(_WIN32)
[[nodiscard]] std::wstring toWideHostname(std::string_view hostname) {
  if (hostname.empty()) return {};
  const int required = MultiByteToWideChar(
      CP_UTF8, MB_ERR_INVALID_CHARS, hostname.data(), static_cast<int>(hostname.size()), nullptr, 0);
  if (required <= 0) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "DNS 主机名 UTF-8 转换失败");
  }
  std::wstring wide(static_cast<std::size_t>(required), L'\0');
  if (MultiByteToWideChar(
          CP_UTF8, MB_ERR_INVALID_CHARS, hostname.data(), static_cast<int>(hostname.size()),
          wide.data(), required) != required) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "DNS 主机名 UTF-8 转换失败");
  }
  return wide;
}

[[nodiscard]] std::string recordText(const wchar_t* value) {
  if (value == nullptr) throw NetworkProviderError(OFSN_ERR_INTERNAL, "DNS 记录缺少文本");
  const int size = WideCharToMultiByte(
      CP_UTF8, WC_ERR_INVALID_CHARS, value, -1, nullptr, 0, nullptr, nullptr);
  if (size <= 0) throw NetworkProviderError(OFSN_ERR_INTERNAL, "DNS 文本编码无效");
  std::string result(static_cast<std::size_t>(size), '\0');
  if (WideCharToMultiByte(
          CP_UTF8, WC_ERR_INVALID_CHARS, value, -1, result.data(), size, nullptr, nullptr) != size) {
    throw NetworkProviderError(OFSN_ERR_INTERNAL, "DNS 文本转换失败");
  }
  result.pop_back();
  ensureValidRecordUtf8(result);
  return result;
}
#elif defined(__linux__)
void checkRecord(bool ok) {
  if (!ok) throw NetworkProviderError(OFSN_ERR_INTERNAL, "DNS 应答记录无效");
}

struct ResStateGuard final {
  struct __res_state state{};
  bool initialized = false;
  ~ResStateGuard() noexcept {
    if (initialized) res_nclose(&state);
  }
};
#endif

[[nodiscard]] std::vector<DNSRecord> executeRecordQuery(const DNSProviderQuery& query, std::int32_t type) {
  std::vector<DNSRecord> records;
#if defined(_WIN32)
  const WORD kind = type == 1 ? DNS_TYPE_CNAME : (type == 2 ? DNS_TYPE_TEXT : DNS_TYPE_SRV);
  const std::wstring wideHostname = toWideHostname(query.hostname);
  PDNS_RECORDW head = nullptr;
  const DNS_STATUS status = DnsQuery_W(
      wideHostname.c_str(), kind, DNS_QUERY_STANDARD, nullptr, &head, nullptr);
  const auto release = [](PDNS_RECORDW ptr) noexcept {
    if (ptr != nullptr) DnsFree(ptr, DnsFreeRecordList);
  };
  std::unique_ptr<DNS_RECORDW, decltype(release)> guard(head, release);
  if (status == ERROR_TIMEOUT || status == ERROR_SEM_TIMEOUT) {
    throw NetworkProviderError(OFSN_ERR_TIMEOUT, "DNS 记录查询超时");
  }
  if (status == DNS_INFO_NO_RECORDS) {
    return records;
  }
  if (status == DNS_ERROR_RCODE_NAME_ERROR) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "DNS 名称无法解析");
  }
  if (status != ERROR_SUCCESS) {
    throw NetworkProviderError(OFSN_ERR_INTERNAL, "宿主 DNS 记录查询失败");
  }
  for (auto* p = head; p != nullptr && records.size() < query.maxResults; p = p->pNext) {
    if (p->wType != kind || p->Flags.S.Section != DnsSectionAnswer) continue;
    auto& record = records.emplace_back();
    record.name = recordText(p->pName);
    record.ttl = p->dwTtl;
    if (type == 1) {
      record.target = recordText(p->Data.CNAME.pNameHost);
    } else if (type == 2) {
      if (p->Data.TXT.dwStringCount > 0 && p->Data.TXT.pStringArray == nullptr) {
        throw NetworkProviderError(OFSN_ERR_INTERNAL, "DNS TXT 记录数组为空");
      }
      for (DWORD i = 0; i < p->Data.TXT.dwStringCount; ++i) {
        record.texts.push_back(recordText(p->Data.TXT.pStringArray[i]));
      }
    } else if (type == 3) {
      record.target = recordText(p->Data.SRV.pNameTarget);
      record.priority = p->Data.SRV.wPriority;
      record.weight = p->Data.SRV.wWeight;
      record.port = p->Data.SRV.wPort;
    }
  }
#elif defined(__linux__)
  const int kind = type == 1 ? ns_t_cname : (type == 2 ? ns_t_txt : ns_t_srv);
  ResStateGuard resolver;
  if (res_ninit(&resolver.state) != 0) {
    throw NetworkProviderError(OFSN_ERR_INTERNAL, "Linux DNS resolver 初始化失败");
  }
  resolver.initialized = true;
  const int timeoutSeconds = std::clamp<int>(
      static_cast<int>((static_cast<std::uint64_t>(query.timeoutMs) + 999ULL) / 1000ULL), 1, 5);
  resolver.state.retrans = timeoutSeconds;
  resolver.state.retry = 1;

  std::vector<unsigned char> buffer(4096U);
  int size = res_nquery(
      &resolver.state, query.hostname.c_str(), ns_c_in, kind,
      buffer.data(), static_cast<int>(buffer.size()));
  if (size > static_cast<int>(buffer.size())) {
    checkRecord(size <= NS_MAXMSG);
    buffer.resize(static_cast<std::size_t>(size));
    size = res_nquery(
        &resolver.state, query.hostname.c_str(), ns_c_in, kind,
        buffer.data(), static_cast<int>(buffer.size()));
  }
  if (size < 0) {
    const int err = resolver.state.res_h_errno;
    if (err == NO_DATA) return records;
    if (err == TRY_AGAIN) throw NetworkProviderError(OFSN_ERR_TIMEOUT, "DNS 记录查询暂时不可用");
    if (err == HOST_NOT_FOUND) throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "DNS 名称无法解析");
    throw NetworkProviderError(OFSN_ERR_INTERNAL, "Linux DNS 记录查询失败");
  }

  ns_msg message{};
  checkRecord(size > 0 && static_cast<std::size_t>(size) <= buffer.size()
      && ns_initparse(buffer.data(), size, &message) == 0 && !ns_msg_getflag(message, ns_f_tc));
  const int answerCount = ns_msg_count(message, ns_s_an);
  for (int i = 0; i < answerCount && records.size() < query.maxResults; ++i) {
    ns_rr rr{};
    checkRecord(ns_parserr(&message, ns_s_an, i, &rr) == 0);
    if (ns_rr_type(rr) != kind || ns_rr_class(rr) != ns_c_in) continue;
    auto& record = records.emplace_back();
    const char* rrName = ns_rr_name(rr);
    checkRecord(rrName != nullptr);
    record.name = rrName;
    ensureValidRecordUtf8(record.name);
    record.ttl = ns_rr_ttl(rr);
    const unsigned char* data = ns_rr_rdata(rr);
    const unsigned char* end = data + ns_rr_rdlen(rr);
    if (type == 2) {
      while (data < end) {
        const auto length = static_cast<std::size_t>(*data++);
        checkRecord(static_cast<std::size_t>(end - data) >= length);
        checkRecord(runtime::is_valid_utf8(data, length));
        record.texts.emplace_back(reinterpret_cast<const char*>(data), length);
        data += length;
      }
    } else {
      if (type == 3) {
        checkRecord(end - data >= 7);
        record.priority = ns_get16(data);
        record.weight = ns_get16(data + 2);
        record.port = ns_get16(data + 4);
        data += 6;
      }
      std::array<char, NS_MAXDNAME> target{};
      const int expanded = dn_expand(
          buffer.data(), buffer.data() + size, data,
          target.data(), static_cast<int>(target.size()));
      checkRecord(expanded > 0 && data + expanded == end);
      record.target = target[0] != '\0' ? target.data() : ".";
      ensureValidRecordUtf8(record.target);
    }
  }
#else
  (void)query;
  (void)type;
  throw NetworkProviderError(OFSN_ERR_NOT_SUPPORTED, "宿主不支持记录查询");
#endif
  return records;
}

}  // namespace

std::vector<DNSRecord> NetworkDNSProvider::resolveRecords(const DNSProviderQuery& query, std::int32_t type) {
#if defined(__EMSCRIPTEN__)
  (void)query;
  (void)type;
  throwStandardWebUnsupported();
#endif
  assertActive();
  if (type < 1 || type > 3 || query.hostname.empty() || query.maxResults == 0U) {
    throw NetworkProviderError(OFSN_ERR_INVALID_ARG, "DNS 记录查询参数无效");
  }
  if (query.timeoutMs == 0U) {
    throw NetworkProviderError(OFSN_ERR_TIMEOUT, "DNS timeoutMs=0 不等待");
  }

  auto slot = std::make_shared<RecordQuerySlotGuard>();
  if (!slot->acquired) {
    throw NetworkProviderError(OFSN_ERR_INTERNAL, "DNS 记录查询并发数达到上限");
  }

  auto task = std::make_shared<RecordQueryTask>();
  const auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(query.timeoutMs);
  std::thread worker([task, slot = std::move(slot), query, type]() noexcept {
    try {
      auto result = executeRecordQuery(query, type);
      std::lock_guard lock(task->mutex);
      task->records = std::move(result);
      task->completed = true;
    } catch (const NetworkProviderError& error) {
      std::lock_guard lock(task->mutex);
      task->errorStatus = error.status();
      task->errorMessage = error.what();
      task->completed = true;
    } catch (...) {
      std::lock_guard lock(task->mutex);
      task->errorStatus = OFSN_ERR_INTERNAL;
      task->errorMessage = "DNS 记录查询异常";
      task->completed = true;
    }
    task->changed.notify_all();
  });
  worker.detach();

  std::unique_lock lock(task->mutex);
  if (!task->changed.wait_until(lock, deadline, [&task] { return task->completed; })) {
    throw NetworkProviderError(OFSN_ERR_TIMEOUT, "DNS 记录查询超时");
  }
  if (task->errorStatus != OFSN_OK) {
    throw NetworkProviderError(task->errorStatus, task->errorMessage.c_str());
  }
  return std::move(task->records);
}

NetworkProviderIdentity NetworkDNSProvider::identity() const {
  assertActive();
  return provider_->identity();
}

void NetworkDNSProvider::dispose() noexcept {
  if (disposed_) return;
  disposed_ = true;
  if (provider_) provider_->dispose();
}

std::unique_ptr<NetworkDNSProvider> createNativeDNSProvider(
    const ofsl::runtime::ContextLease& context,
    NetworkProviderMode requested) {
  const NetworkProviderAuthorization authorization{
      {"network.dns.resolve"}, {}, NetworkPlacement::Local};
  const NetworkProviderResolver resolver({{NetworkProviderMode::Native, true}});
  const auto decision = resolver.resolve(
      NetworkUnitId::DNS, NetworkPlatform::Native, requested, authorization);
  const NetworkProviderFactory factory;
  return std::make_unique<NetworkDNSProvider>(
      factory.create(NetworkUnitId::DNS, context, decision));
}

}  // namespace ofsl::network::pal
