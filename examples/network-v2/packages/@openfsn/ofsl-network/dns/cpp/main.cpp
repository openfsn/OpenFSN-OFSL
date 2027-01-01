#include <OpenFSN/OFSL/DNS.hpp>

#include <cstdint>
#include <iostream>
#include <stdexcept>
#include <string>
#include <string_view>

namespace {

struct Context final {
  ofsn_context_t* handle = nullptr;

  explicit Context(std::string_view permissions) {
    const auto status = ofsn_context_create_from_json(
        reinterpret_cast<const std::uint8_t*>(permissions.data()), permissions.size(), &handle);
    if (status != OFSN_OK || handle == nullptr) {
      ofsn_context_destroy(handle);
      throw std::runtime_error("无法创建 Network context");
    }
  }

  ~Context() { ofsn_context_destroy(handle); }
  Context(const Context&) = delete;
  Context& operator=(const Context&) = delete;
};

}  // namespace

int main(int argc, char** argv) {
  if (argc != 2 || std::string_view(argv[1]) != "--ci-json") {
    std::cerr << "用法：ofsl_network_dns_example --ci-json\n";
    return 2;
  }
  try {
    const Context allowed{"[\"network.dns.resolve\"]"};
    const auto addressesRes = openfsn::network_dns::DNS::resolve(
        openfsn::network_dns::OfslContext(allowed.handle), "localhost", openfsn::nullopt);
    if (!addressesRes.ok()) {
      std::cerr << "DNS 示例执行失败：" << addressesRes.name() << ": " << addressesRes.message() << '\n';
      return 1;
    }
    const auto& addresses = addressesRes.value();
    const bool passed = !addresses.empty();
    std::cout << R"({"schemaVersion":"ofsl-network-example@1","unit":"network_dns","runtime":"native-cpp","caseId":"NET-DNS-RESOLVE-001","status":)"
              << (passed ? R"("pass")" : R"("fail")")
              << R"(,"addressCount":)" << addresses.size() << "}\n";
    return passed ? 0 : 1;
  } catch (const std::exception& error) {
    std::cerr << "DNS 示例执行失败：" << error.what() << '\n';
    return 1;
  }
}
