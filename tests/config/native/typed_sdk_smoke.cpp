#include "Config.hpp"

#include <cstdint>
#include <cstdio>
#include <string_view>
#include <utility>

namespace {

struct Checks final {
  int count = 0;
  int failures = 0;

  void expect(bool condition) {
    ++count;
    if (!condition) ++failures;
  }

  template <typename Res>
  void expectStatus(const Res& result, ofsn_status_t expected) {
    ++count;
    if (result.ok() || result.code() != expected) ++failures;
  }
};

openfsn::Bytes toBytes(std::string_view text) {
  return openfsn::Bytes::fromCopy(reinterpret_cast<const uint8_t*>(text.data()), text.size());
}

openfsn::config::ConfigSource makeSource(const char* name, std::string_view json) {
  return {openfsn::String(name), toBytes(json)};
}

}  // namespace

int main() {
  using namespace openfsn::config;
  Checks checks;
  auto configRes = Config::create();
  checks.expect(configRes.ok());
  if (!configRes.ok()) {
    std::printf("CONFIG_TYPED_SDK checks=%d failures=%d\n", checks.count, checks.failures);
    return 1;
  }
  auto config = std::move(configRes.value());
  auto initFind = config.find("");
  checks.expect(initFind.ok() && !initFind.value().found);

  ConfigSourcesRequest request;
  checks.expect(request.sources.push(makeSource(
      "primary",
      "{\"enabled\":false,\"number\":0,\"nullable\":null,"
      "\"label\":\"primary\",\"items\":[1,2],"
      "\"object\":{\"child\":true},\"pointer/a\":{\"~key\":9},"
      "\"empty\":\"\",\"quoted\":\"\\\"double\\\"\","
      "\"backslash\":\"folder\\\\file\","
      "\"control\":\"line\\n\\t\\u0001end\","
      "\"nonAscii\":\"配置 café 🧭\"}")));
  checks.expect(request.sources.push(makeSource(
      "base", "{\"enabled\":true,\"number\":42,\"nullable\":\"fallback\",\"label\":\"base\"}")));
  checks.expect(config.replace(request).ok());

  const auto enabledRes = config.find("enabled");
  checks.expect(enabledRes.ok() && enabledRes.value().found && enabledRes.value().source == "primary"
      && enabledRes.value().value.kind == openfsn::JsonValue::Kind::boolean && !enabledRes.value().value.booleanValue);
  const auto rootRes = config.find("");
  checks.expect(rootRes.ok() && rootRes.value().found && rootRes.value().value.kind == openfsn::JsonValue::Kind::object);
  const auto objectRes = config.find("object");
  checks.expect(objectRes.ok() && objectRes.value().found
      && objectRes.value().value.kind == openfsn::JsonValue::Kind::object
      && objectRes.value().value.members.size() == 1U);
  const auto itemsRes = config.find("items");
  checks.expect(itemsRes.ok() && itemsRes.value().found
      && itemsRes.value().value.kind == openfsn::JsonValue::Kind::array
      && itemsRes.value().value.elements.size() == 2U);
  const auto pointerRes = config.findPointer("/pointer~1a/~0key");
  checks.expect(pointerRes.ok() && pointerRes.value().found && pointerRes.value().source == "primary"
      && pointerRes.value().value.kind == openfsn::JsonValue::Kind::number
      && pointerRes.value().value.numberValue == 9.0);
  const auto inheritedRes = config.find("absent");
  checks.expect(inheritedRes.ok() && !inheritedRes.value().found && inheritedRes.value().source.empty());

  const auto labelRes = config.getString("label");
  checks.expect(labelRes.ok() && labelRes.value() == "primary");
  const auto emptyRes = config.getString("empty");
  checks.expect(emptyRes.ok() && emptyRes.value().empty());
  const auto quotedRes = config.getString("quoted");
  checks.expect(quotedRes.ok() && quotedRes.value() == "\"double\"");
  const auto backslashRes = config.getString("backslash");
  checks.expect(backslashRes.ok() && backslashRes.value() == "folder\\file");
  const auto controlRes = config.getString("control");
  constexpr char expectedControl[] = {'l', 'i', 'n', 'e', '\n', '\t', '\x01', 'e', 'n', 'd'};
  checks.expect(controlRes.ok()
      && controlRes.value() == openfsn::StringView(expectedControl, sizeof(expectedControl)));
  const auto nonAsciiRes = config.getString("nonAscii");
  checks.expect(nonAsciiRes.ok() && nonAsciiRes.value() == "配置 café 🧭");
  const auto boolRes = config.getBoolean("enabled");
  checks.expect(boolRes.ok() && !boolRes.value());
  const auto numRes = config.getNumber("number");
  checks.expect(numRes.ok() && numRes.value() == 0.0);
  const auto nullRes = config.get("nullable");
  checks.expect(nullRes.ok() && nullRes.value().kind == openfsn::JsonValue::Kind::null_value);
  const auto ptrGetRes = config.getPointer("/pointer~1a/~0key");
  checks.expect(ptrGetRes.ok() && ptrGetRes.value().numberValue == 9.0);

  checks.expectStatus(config.get("missing"), OFSN_CONFIG_ERR_KEY_NOT_FOUND);
  checks.expectStatus(config.getString("number"), OFSN_CONFIG_ERR_TYPE_MISMATCH);

  ConfigSourcesRequest invalid;
  checks.expect(invalid.sources.push(makeSource("bad", "[]")));
  checks.expectStatus(config.replace(invalid), OFSN_ERR_INVALID_ARG);
  const auto afterInvalidRes = config.getString("label");
  checks.expect(afterInvalidRes.ok() && afterInvalidRes.value() == "primary");

  config.dispose();
  checks.expectStatus(config.has("label"), OFSN_ERR_NOT_INITIALIZED);
  std::printf("CONFIG_TYPED_SDK checks=%d failures=%d\n", checks.count, checks.failures);
  return checks.failures == 0 ? 0 : 1;
}
