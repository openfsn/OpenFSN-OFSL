#include <OpenFSN/OFSL/TCP.hpp>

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
    std::cerr << "用法：ofsl_network_tcp_example --ci-json\n";
    return 2;
  }
  try {
    const Context allowed{"[\"network.tcp.connect\",\"network.tcp.read\",\"network.tcp.write\"]"};
    const auto context = openfsn::network_tcp::OfslContext(allowed.handle);
    const openfsn::network_capability::IPEndpoint endpoint{
        {openfsn::network_capability::IPFamily::IPV4, "127.0.0.1", std::nullopt}, 39001};
    const openfsn::network_tcp::TCPConnectOptions connectOptions{
        30000, std::nullopt, true, std::nullopt};
    const openfsn::network_capability::NetworkOperationOptions operationOptions{30000, std::nullopt};
    auto socket = openfsn::network_tcp::TCP::connect(
        context, endpoint, connectOptions);
    const auto info = socket.info(context);
    const std::string payload = "ofsl-tcp-echo";
    const auto written = socket.write(
        context, std::vector<std::uint8_t>(payload.begin(), payload.end()), operationOptions);
    const auto reply = socket.read(context, 4096, operationOptions);
    socket.dispose();
    const bool passed = info.state == openfsn::network_capability::NetworkResourceState::OPEN
        && written > 0 && !reply.empty();
    std::cout << R"({"schemaVersion":"ofsl-network-example@1","unit":"network_tcp","runtime":"native-cpp","caseId":"NET-TCP-CONNECT-001","status":)"
              << (passed ? R"("pass")" : R"("fail")") << R"(,"bytes":)" << reply.size() << "}\n";
    return passed ? 0 : 1;
  } catch (const std::exception& error) {
    std::cerr << "TCP 示例执行失败：" << error.what() << '\n';
    return 1;
  }
}
