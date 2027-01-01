#include <OpenFSN/OFSL/UDP.hpp>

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
    std::cerr << "用法：ofsl_network_udp_example --ci-json\n";
    return 2;
  }
  try {
    const Context allowed{"[\"network.udp.bind\",\"network.udp.read\",\"network.udp.write\"]"};
    const auto context = openfsn::network_udp::OfslContext(allowed.handle);
    const openfsn::network_capability::IPEndpoint endpoint{
        {openfsn::network_capability::IPFamily::IPV4, "127.0.0.1", openfsn::nullopt}, 0};
    const openfsn::network_udp::UDPBindOptions bindOptions{
        30000, openfsn::nullopt, true, openfsn::nullopt};
    auto socketRes = openfsn::network_udp::UDP::bind(context, endpoint, bindOptions);
    if (!socketRes.ok()) {
      std::cerr << "UDP 示例执行失败：" << socketRes.name() << ": " << socketRes.message() << '\n';
      return 1;
    }
    auto& socket = socketRes.value();
    const auto infoRes = socket.info(context);
    socket.dispose();
    if (!infoRes.ok()) {
      std::cerr << "UDP 示例执行失败：" << infoRes.name() << ": " << infoRes.message() << '\n';
      return 1;
    }
    const auto& info = infoRes.value();
    const bool passed = info.state == openfsn::network_capability::NetworkResourceState::OPEN;
    std::cout << R"({"schemaVersion":"ofsl-network-example@1","unit":"network_udp","runtime":"native-cpp","caseId":"NET-UDP-BIND-001","status":)"
              << (passed ? R"("pass")" : R"("fail")") << R"(,"port":)" << info.local.port << "}\n";
    return passed ? 0 : 1;
  } catch (const std::exception& error) {
    std::cerr << "UDP 示例执行失败：" << error.what() << '\n';
    return 1;
  }
}
