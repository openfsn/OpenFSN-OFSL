#include "Config.hpp"

#include <cstdint>
#include <cstdio>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace {

struct Checks final {
  int count = 0;
  int failures = 0;

  void expect(bool condition) {
    ++count;
    if (!condition) ++failures;
  }

  template <typename Function>
  void expectStatus(Function&& function, ofsn_status_t expected) {
    ++count;
    try {
      function();
    } catch (const openfsn::config::OFSLError& error) {
      if (error.code != expected) ++failures;
      return;
    } catch (...) {
      ++failures;
      return;
    }
    ++failures;
  }
};

std::vector<std::uint8_t> bytes(std::string_view text) {
  return {text.begin(), text.end()};
}

openfsn::config::ConfigSource source(std::string name, std::string_view json) {
  return {std::move(name), bytes(json)};
}

}  // namespace

int main() {
  using namespace openfsn::config;
  Checks checks;
  try {
    auto config = Config::create();
    checks.expect(!config.find("").found);

    ConfigSourcesRequest request;
    request.sources.push_back(source(
        "primary",
        "{\"enabled\":false,\"number\":0,\"nullable\":null,"
        "\"label\":\"primary\",\"items\":[1,2],"
        "\"object\":{\"child\":true},\"pointer/a\":{\"~key\":9},"
        "\"empty\":\"\",\"quoted\":\"\\\"double\\\"\","
        "\"backslash\":\"folder\\\\file\","
        "\"control\":\"line\\n\\t\\u0001end\","
        "\"nonAscii\":\"配置 café 🧭\"}"));
    request.sources.push_back(source(
        "base", "{\"enabled\":true,\"number\":42,\"nullable\":\"fallback\",\"label\":\"base\"}"));
    config.replace(std::move(request));

    const auto enabled = config.find("enabled");
    checks.expect(enabled.found && enabled.source == "primary"
        && enabled.value.kind == openfsn::JsonValue::Kind::boolean && !enabled.value.booleanValue);
    const auto root = config.find("");
    checks.expect(root.found && root.value.kind == openfsn::JsonValue::Kind::object);
    const auto object = config.find("object");
    checks.expect(object.found && object.value.kind == openfsn::JsonValue::Kind::object
        && object.value.members.size() == 1U);
    const auto items = config.find("items");
    checks.expect(items.found && items.value.kind == openfsn::JsonValue::Kind::array
        && items.value.elements.size() == 2U);
    const auto pointer = config.findPointer("/pointer~1a/~0key");
    checks.expect(pointer.found && pointer.source == "primary"
        && pointer.value.kind == openfsn::JsonValue::Kind::number
        && pointer.value.numberValue == 9.0);
    const auto inherited = config.find("absent");
    checks.expect(!inherited.found && inherited.source.empty());
    checks.expect(config.getString("label") == "primary");
    checks.expect(config.getString("empty").empty());
    checks.expect(config.getString("quoted") == "\"double\"");
    checks.expect(config.getString("backslash") == "folder\\file");
    checks.expect(config.getString("control") == std::string("line\n\t") + char(1) + "end");
    checks.expect(config.getString("nonAscii") == "配置 café 🧭");
    checks.expect(!config.getBoolean("enabled"));
    checks.expect(config.getNumber("number") == 0.0);
    checks.expect(config.get("nullable").kind == openfsn::JsonValue::Kind::null_value);
    checks.expect(config.getPointer("/pointer~1a/~0key").numberValue == 9.0);

    checks.expectStatus([&] { static_cast<void>(config.get("missing")); },
                        OFSN_CONFIG_ERR_KEY_NOT_FOUND);
    checks.expectStatus([&] { static_cast<void>(config.getString("number")); },
                        OFSN_CONFIG_ERR_TYPE_MISMATCH);

    ConfigSourcesRequest invalid;
    invalid.sources.push_back(source("bad", "[]"));
    checks.expectStatus([&] { config.replace(std::move(invalid)); }, OFSN_ERR_INVALID_ARG);
    checks.expect(config.getString("label") == "primary");

    config.dispose();
    checks.expectStatus([&] { static_cast<void>(config.has("label")); }, OFSN_ERR_NOT_INITIALIZED);
  } catch (...) {
    ++checks.failures;
  }
  std::printf("CONFIG_TYPED_SDK checks=%d failures=%d\n", checks.count, checks.failures);
  return checks.failures == 0 ? 0 : 1;
}
