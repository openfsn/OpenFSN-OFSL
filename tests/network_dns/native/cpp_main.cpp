#include "network_dns_core.h"
#include "ofsn_network_dns.h"
#include "ofsn_context.h"

#include <algorithm>
#include <cstdint>
#include <iostream>
#include <stdexcept>
#include <string>
#include <vector>

namespace dns = ofsl::network_dns;
namespace pal = ofsl::network::pal;

template <typename Function>
void expectInvalid(Function&& function, const char* label) {
  try {
    function();
  } catch (const std::invalid_argument&) {
    return;
  }
  throw std::runtime_error(std::string(label) + " 未拒绝");
}

template <typename Function>
void expectProviderStatus(Function&& function, ofsn_status_t expected, const char* label) {
  try {
    function();
  } catch (const pal::NetworkProviderError& error) {
    if (error.status() == expected) return;
    throw std::runtime_error(std::string(label) + " 返回了错误的状态");
  }
  throw std::runtime_error(std::string(label) + " 未拒绝");
}

ofsn_context_t* makeContext(const std::string& permissions) {
  ofsn_context_t* context = nullptr;
  if (ofsn_context_create_from_json(
          reinterpret_cast<const std::uint8_t*>(permissions.data()),
          permissions.size(), &context) != OFSN_OK) {
    throw std::runtime_error("context 创建失败");
  }
  return context;
}

int main() {
  try {
    dns::DNSCore core;
    dns::DNSResolveOptions options{};
    if (options.timeoutMs != 30000 || options.maxResults != 16
        || options.family != dns::DNSAddressFamily::Any
        || options.provider != pal::NetworkProviderMode::Auto) {
      throw std::runtime_error("DNS 默认值漂移");
    }

    expectInvalid([&] { (void)core.normalizeHostname(""); }, "空 hostname");
    expectInvalid([&] { (void)core.normalizeHostname("bad host"); }, "含空白 hostname");
    expectInvalid([&] { (void)core.normalizeHostname(std::string(254, 'a')); }, "超长 hostname");
    expectInvalid([&] {
      auto invalid = options;
      invalid.maxResults = 0;
      (void)core.normalizeOptions(invalid);
    }, "maxResults=0");
    expectInvalid([&] {
      auto invalid = options;
      invalid.family = static_cast<dns::DNSAddressFamily>(99);
      (void)core.normalizeOptions(invalid);
    }, "未知 family");

    auto* deniedContext = makeContext("[]");
    // 所有负例必须在调用宿主解析器前结束，不能发出外网查询。
    auto records = [](const ofsn_context_t* context, const char* name, std::int32_t type, const char* query) {
      std::uint64_t written = 99;
      const auto status = dns::resolveRecords(
          context, name, std::char_traits<char>::length(name), type,
          reinterpret_cast<const std::uint8_t*>(query), std::char_traits<char>::length(query),
          nullptr, 0, &written);
      if (written != 0) throw std::runtime_error("失败的记录查询不应产生输出");
      return status;
    };
    if (records(deniedContext, "_service._tcp.localhost", 3, "{}") != OFSN_ERR_PERMISSION_DENIED) {
      throw std::runtime_error("SRV 查询必须验证 DNS 权限");
    }
    expectProviderStatus(
        [&] { (void)core.resolve(deniedContext, "localhost", options); },
        OFSN_ERR_PERMISSION_DENIED, "DNS permission");
    ofsn_context_destroy(deniedContext);

    auto* allowedContext = makeContext("[\"network.dns.resolve\"]");
    if (core.normalizeHostname("_Service._TCP.LocalHost", true) != "_service._tcp.localhost") {
      throw std::runtime_error("DNS 记录主机名规范化失败");
    }
    expectInvalid([&] { (void)core.normalizeHostname("_service._tcp.localhost", false); },
        "普通主机解析应拒绝下划线前缀");
    if (records(allowedContext, "localhost", 0, "{}") != OFSN_ERR_INVALID_ARG
        || records(allowedContext, "localhost", 4, "{}") != OFSN_ERR_INVALID_ARG
        || records(allowedContext, "bad..name", 1, "{}") != OFSN_ERR_INVALID_ARG
        || records(allowedContext, "localhost", 2, "{\"family\":1}") != OFSN_ERR_INVALID_ARG
        || records(allowedContext, "localhost", 2, "{\"maxResults\":0}") != OFSN_ERR_INVALID_ARG
        || records(allowedContext, "_service._tcp.localhost", 3, "{\"timeoutMs\":0}") != OFSN_ERR_TIMEOUT
        || records(allowedContext, "_service._tcp.localhost", 3, "{\"provider\":3}") != OFSN_ERR_NOT_SUPPORTED) {
      throw std::runtime_error("DNS 记录类型、域名、选项或零等待合同不符");
    }

    // 校验 Canonical JSON 编码键序（name < port < priority < recordType < target < texts < ttl < weight）与 UTF-8 阻断。
    {
      pal::DNSRecord srv{};
      srv.name = "_service._tcp.localhost";
      srv.ttl = 60;
      srv.target = "target.localhost";
      srv.priority = 10;
      srv.weight = 5;
      srv.port = 8443;
      ofsl::ofstd::TextStorage encoded;
      if (!dns::detail::encodeRecordsCanonical(&srv, 1, 3, encoded)) {
        throw std::runtime_error("SRV Canonical JSON 编码失败");
      }
      const ofsl::ofstd::ByteStorage bytes(encoded.begin(), encoded.end());
      if (ofsl::ofstd::validateCanonicalJson(bytes, 64U, 65536ULL) != ofsl::ofstd::CanonicalJsonRoot::array) {
        throw std::runtime_error("SRV 输出未通过 Canonical JSON 校验");
      }
      const std::string expected =
          "[{\"name\":\"_service._tcp.localhost\",\"port\":8443,\"priority\":10,"
          "\"recordType\":3,\"target\":\"target.localhost\",\"texts\":null,\"ttl\":60,\"weight\":5}]";
      if (encoded != expected) {
        throw std::runtime_error("SRV Canonical JSON 字段键序或编码不匹配: " + encoded);
      }

      pal::DNSRecord txt{};
      txt.name = "txt.localhost";
      txt.ttl = 30;
      txt.texts = {"v=1", "k=ed25519"};
      if (!dns::detail::encodeRecordsCanonical(&txt, 1, 2, encoded)) {
        throw std::runtime_error("TXT Canonical JSON 编码失败");
      }
      const std::string expectedTxt =
          "[{\"name\":\"txt.localhost\",\"port\":null,\"priority\":null,"
          "\"recordType\":2,\"target\":null,\"texts\":[\"v=1\",\"k=ed25519\"],\"ttl\":30,\"weight\":null}]";
      if (encoded != expectedTxt) {
        throw std::runtime_error("TXT Canonical JSON 编码不匹配: " + encoded);
      }

      pal::DNSRecord invalidUtf8{};
      invalidUtf8.name = "bad.localhost";
      invalidUtf8.target = std::string("\xff\xfe", 2);
      if (dns::detail::encodeRecordsCanonical(&invalidUtf8, 1, 1, encoded)) {
        throw std::runtime_error("非法 UTF-8 DNS 记录未 fail-closed");
      }
    }
    auto zeroTimeout = options;
    zeroTimeout.timeoutMs = 0;
    expectProviderStatus(
        [&] { (void)core.resolve(allowedContext, "localhost", zeroTimeout); },
        OFSN_ERR_TIMEOUT, "DNS timeout=0");

    auto browserOnly = options;
    browserOnly.provider = pal::NetworkProviderMode::Browser;
    expectProviderStatus(
        [&] { (void)core.resolve(allowedContext, "localhost", browserOnly); },
        OFSN_ERR_NOT_SUPPORTED, "Native 上明确 browser 不回落");

    auto ipv4Only = options;
    ipv4Only.family = dns::DNSAddressFamily::IPv4;
    ipv4Only.maxResults = 1;
    const auto literal = core.resolve(allowedContext, "127.0.0.1", ipv4Only);
    if (literal.size() != 1 || literal[0].family != dns::IPFamilyWire::IPv4
        || literal[0].value != "127.0.0.1") {
      throw std::runtime_error("IPv4 literal 解析错误");
    }

    const auto first = core.resolve(allowedContext, "localhost", options);
    const auto second = core.resolve(allowedContext, "localhost", options);
    if (first.empty() || first != second) throw std::runtime_error("localhost 结果不稳定");
    if (!std::is_sorted(first.begin(), first.end())) throw std::runtime_error("DNS 结果未排序");
    if (std::adjacent_find(first.begin(), first.end()) != first.end()) {
      throw std::runtime_error("DNS 结果未去重");
    }
    if (first.size() > options.maxResults) throw std::runtime_error("DNS 结果未受 maxResults 限制");

    auto provider = pal::createNativeDNSProvider(
        allowedContext, pal::NetworkProviderMode::Native);
    expectProviderStatus(
        [&] { (void)provider->resolve({"localhost", pal::DNSProviderFamily::Any, 16, 0}); },
        OFSN_ERR_TIMEOUT, "DNS Provider timeout=0");
    provider->dispose();
    provider->dispose();
    expectProviderStatus(
        [&] { (void)provider->resolve({"localhost", pal::DNSProviderFamily::Any, 16}); },
        OFSN_ERR_NOT_INITIALIZED, "disposed DNS Provider");

    ofsn_context_destroy(allowedContext);
    std::cout << "NETWORK_DNS_NATIVE_HARNESS_GREEN\n";
    return 0;
  } catch (const std::exception& error) {
    std::cerr << error.what() << '\n';
    return 2;
  }
}
