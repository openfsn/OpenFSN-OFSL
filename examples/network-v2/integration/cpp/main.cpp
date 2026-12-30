#include <OpenFSN/OFSL/DNS.hpp>
#include <OpenFSN/OFSL/HTTP.hpp>
#include <OpenFSN/OFSL/Network.hpp>
#include <OpenFSN/OFSL/Server.hpp>
#include <OpenFSN/OFSL/TCP.hpp>
#include <OpenFSN/OFSL/UDP.hpp>
#include <OpenFSN/OFSL/WebSocket.hpp>

#include <algorithm>
#include <array>
#include <iostream>
#include <string_view>

int main(int argc, char** argv) {
  if (argc != 2 || std::string_view(argv[1]) != "--ci-json") {
    std::cerr << "用法：ofsl_network_family_example --ci-json\n";
    return 2;
  }

  const std::array symbols{
      reinterpret_cast<const void*>(&ofsn_network_capability_info),
      reinterpret_cast<const void*>(&ofsn_dns_resolve),
      reinterpret_cast<const void*>(&ofsn_tcp_connect),
      reinterpret_cast<const void*>(&ofsn_udp_bind),
      reinterpret_cast<const void*>(&ofsn_http_execute),
      reinterpret_cast<const void*>(&ofsn_websocket_connect),
      reinterpret_cast<const void*>(&ofsn_server_listen),
  };
  const bool passed = std::ranges::all_of(symbols, [](const void* symbol) { return symbol != nullptr; });
  std::cout << R"({"schemaVersion":"ofsl-network-example@1","unit":"network_family","runtime":"native-cpp","caseId":"NET-FAMILY-LINK-001","status":)"
            << (passed ? R"("pass")" : R"("fail")") << R"(,"linkedTargets":4,"linkedUnits":7})" << '\n';
  return passed ? 0 : 1;
}
