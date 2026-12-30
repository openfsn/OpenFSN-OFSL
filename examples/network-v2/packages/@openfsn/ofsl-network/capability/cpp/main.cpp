#include <OpenFSN/OFSL/Network.hpp>

#include <cstdint>
#include <cstring>
#include <exception>
#include <iostream>
#include <sstream>
#include <string_view>

namespace {

void printCaseList() {
  std::cout << R"({"schemaVersion":"ofsl-network-example@1","package":"@openfsn/ofsl-network","unit":"network_capability","version":"2.6.0","runtime":"native-cpp","provider":{"requested":"native","resolved":null},"cases":[],"passed":0,"failed":0,"status":"listed"})" << '\n';
}

std::string jsonString(std::string_view value) {
  std::string escaped;
  escaped.reserve(value.size() + 2);
  escaped.push_back('"');
  for (const char character : value) {
    if (character == '\\' || character == '"') escaped.push_back('\\');
    escaped.push_back(character);
  }
  escaped.push_back('"');
  return escaped;
}

struct ObservedError {
  std::int32_t code = 0;
  std::string name;
  bool present = false;
};

std::string errorJson(const ObservedError& error) {
  if (!error.present) return "null";
  std::ostringstream output;
  output << "{\"code\":" << error.code << ",\"name\":" << jsonString(error.name) << "}";
  return output.str();
}

}  // namespace

int main(int argc, char** argv) {
  if (argc == 2 && std::string_view(argv[1]) == "--list-json") {
    printCaseList();
    return 0;
  }
  if (argc != 2 || std::string_view(argv[1]) != "--ci-json") {
    std::cerr << "用法：ofsl_network_capability_example --ci-json\n";
    return 2;
  }

  try {
    constexpr char allowedPermissions[] = "[\"network.capability.read\"]";
    constexpr char deniedPermissions[] = "[]";
    ofsn_context_t* allowedRaw = nullptr;
    ofsn_context_t* deniedRaw = nullptr;
    const auto allowedStatus = ofsn_context_create_from_json(
        reinterpret_cast<const std::uint8_t*>(allowedPermissions),
        sizeof(allowedPermissions) - 1,
        &allowedRaw);
    const auto deniedContextStatus = ofsn_context_create_from_json(
        reinterpret_cast<const std::uint8_t*>(deniedPermissions),
        sizeof(deniedPermissions) - 1,
        &deniedRaw);
    if (allowedStatus != OFSN_OK || deniedContextStatus != OFSN_OK || allowedRaw == nullptr || deniedRaw == nullptr) {
      ofsn_context_destroy(allowedRaw);
      ofsn_context_destroy(deniedRaw);
      throw std::runtime_error("无法创建 Network capability context");
    }

    std::size_t snapshotCount = 0;
    ObservedError deniedError;
    try {
      const auto snapshots = openfsn::network_capability::Network::info(
          openfsn::network_capability::OfslContext(allowedRaw));
      snapshotCount = snapshots.size();
    } catch (const std::exception&) {
      snapshotCount = 0;
    }
    try {
      (void)openfsn::network_capability::Network::info(
          openfsn::network_capability::OfslContext(deniedRaw));
    } catch (const openfsn::network_capability::OFSLError& error) {
      deniedError.code = error.code;
      deniedError.name = error.name;
      deniedError.present = true;
    } catch (const std::exception&) {
      deniedError = {};
    }
    ofsn_context_destroy(allowedRaw);
    ofsn_context_destroy(deniedRaw);

    const bool infoPassed = snapshotCount > 0;
    const bool permissionPassed = deniedError.present && deniedError.code == -9
        && deniedError.name == "OFSN_ERR_PERMISSION_DENIED";
    const int passed = (infoPassed ? 1 : 0) + (permissionPassed ? 1 : 0);
    const int failed = 2 - passed;
    std::cout << R"({"schemaVersion":"ofsl-network-example@1","package":"@openfsn/ofsl-network","unit":"network_capability","version":"2.6.0","runtime":"native-cpp","provider":{"requested":"native","resolved":)"
              << (infoPassed ? "\"native\"" : "null")
              << R"(},"cases":[{"id":"NET-CAP-INFO-001","status":)"
              << (infoPassed ? "\"pass\"" : "\"fail\"")
              << R"(,"outcome":"success","evidence":{"snapshotCount":)" << snapshotCount
              << R"(,"unitFound":)" << (infoPassed ? "true" : "false")
              << R"(}},{"id":"NET-CAP-PERMISSION-DENIED-001","status":)"
              << (permissionPassed ? "\"pass\"" : "\"fail\"")
              << R"(,"outcome":"error","errorCode":)" << errorJson(deniedError)
              << R"(}],"passed":)" << passed
              << R"(,"failed":)" << failed
              << R"(,"status":)" << (failed == 0 ? "\"pass\"" : "\"fail\"") << "}\n";
    return failed == 0 ? 0 : 1;
  } catch (const std::exception& error) {
    std::cerr << "Network 示例执行失败：" << error.what() << '\n';
    return 1;
  }
}
