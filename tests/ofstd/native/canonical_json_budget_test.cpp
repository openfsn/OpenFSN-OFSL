#include "ofstd_canonical_json.h"
#include "ofsn_alloc.h"
#include "cpp/core/json/collections_json.hpp"

#include <cstdlib>
#include <cstdint>
#include <exception>
#include <iostream>
#include <new>
#include <stdexcept>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

extern "C" void* ofsn_alloc(std::uint64_t size) {
  return std::malloc(static_cast<std::size_t>(size));
}

extern "C" void ofsn_free(void* pointer) {
  std::free(pointer);
}

namespace allocation_probe {
bool enabled = false;
std::uint64_t allocations = 0;
}

void* operator new(std::size_t size) {
  void* pointer = std::malloc(size == 0 ? 1 : size);
  if (pointer == nullptr) throw std::bad_alloc();
  if (allocation_probe::enabled) ++allocation_probe::allocations;
  return pointer;
}

void* operator new[](std::size_t size) {
  void* pointer = std::malloc(size == 0 ? 1 : size);
  if (pointer == nullptr) throw std::bad_alloc();
  if (allocation_probe::enabled) ++allocation_probe::allocations;
  return pointer;
}

void operator delete(void* pointer) noexcept { std::free(pointer); }
void operator delete(void* pointer, std::size_t) noexcept { std::free(pointer); }
void operator delete[](void* pointer) noexcept { std::free(pointer); }
void operator delete[](void* pointer, std::size_t) noexcept { std::free(pointer); }

namespace {

using ofsl::ofstd::ByteStorage;
using ofsl::ofstd::CanonicalJsonRoot;
using ofsl::ofstd::CanonicalJsonTypeDescriptor;
using ofsl::ofstd::CanonicalJsonTypeKind;
using ofsl::ofstd::JsonBudget;

struct TestState final {
  std::uint64_t checks = 0;
  std::uint64_t failures = 0;

  void expect(bool condition, const char* message) {
    ++checks;
    if (condition) return;
    ++failures;
    std::cerr << "FAIL " << message << '\n';
  }

  template <typename Callback>
  void expectRejected(Callback&& callback, const char* message) {
    ++checks;
    try {
      callback();
    } catch (const std::exception&) {
      return;
    }
    ++failures;
    std::cerr << "FAIL " << message << '\n';
  }
};

ByteStorage bytes(std::string_view value) {
  return ByteStorage(value.begin(), value.end());
}

std::string nullArray(std::size_t count) {
  std::string result = "[";
  for (std::size_t index = 0; index < count; ++index) {
    if (index != 0) result.push_back(',');
    result += "null";
  }
  result.push_back(']');
  return result;
}

std::string boundedStringArray(std::size_t firstLength) {
  std::string result = "[";
  for (std::size_t index = 0; index < 8; ++index) {
    if (index != 0) result.push_back(',');
    result.push_back('"');
    result.append(index == 0 ? firstLength : (index < 7 ? 8189 : 8188), 'x');
    result.push_back('"');
  }
  result.push_back(']');
  return result;
}

void testCanonicalCompatibility(TestState& state) {
  const JsonBudget budget{65536, 8192, 4, 64};
  const auto canonical = bytes("{\"a\":null,\"é\":\"值\"}");
  state.expect(ofsl::ofstd::validateCanonicalJson(canonical, budget) == CanonicalJsonRoot::object,
               "canonical object/null/UTF-8 应在预算校验下保持有效");
  state.expectRejected(
      [&] { static_cast<void>(ofsl::ofstd::validateCanonicalJson(bytes("{\"é\":\"值\",\"a\":null}"), budget)); },
      "canonical object key 顺序不得被预算入口放宽");
  state.expectRejected(
      [&] { static_cast<void>(ofsl::ofstd::validateCanonicalJson(ByteStorage{0x22, 0xc0, 0x22}, budget)); },
      "非法 UTF-8 不得被预算入口放宽");
}

void testCollectionsJsonInternalParse(TestState& state) {
  using ofsl::collections::json_detail::JsonErrorKind;
  using ofsl::collections::json_detail::parseRfc8259JsonView;
  using ofsl::collections::json_detail::validateRfc8259JsonView;
  using ofsl::collections::json_detail::formatRfc8259JsonView;

  const auto input = bytes(R"({"a":[true,1],"z":null})");
  const auto parsed = parseRfc8259JsonView(input.data(), input.size(), 8, 5, 128);
  state.expect(parsed.error == JsonErrorKind::none && parsed.nodes == 5
                   && parsed.guard.value.members.size() == 2
                   && parsed.guard.value.members[0].first == "a"
                   && parsed.guard.value.members[0].second.elements.size() == 2,
               "Collections 解析应返回同一次解析所得的拥有型 JSON 值与实际节点数");

  const auto exactBudget = parseRfc8259JsonView(input.data(), input.size(), 8, 5, 128);
  state.expect(exactBudget.error == JsonErrorKind::none && exactBudget.nodes == 5,
               "JSON 节点数恰好达到预算时应成功");
  const auto exhaustedBudget = parseRfc8259JsonView(input.data(), input.size(), 8, 4, 128);
  state.expect(exhaustedBudget.error == JsonErrorKind::limit && exhaustedBudget.nodes == 4,
               "JSON 节点数超过剩余预算时应返回 limit 和已消费节点数");
  const auto noRemainingNodes = parseRfc8259JsonView(input.data(), input.size(), 8, 0, 128);
  state.expect(noRemainingNodes.error == JsonErrorKind::limit && noRemainingNodes.nodes == 0,
               "零剩余节点预算必须表达耗尽并拒绝首个节点");
  const auto byteLimited = parseRfc8259JsonView(
      input.data(), input.size(), 8, 5, static_cast<std::uint64_t>(input.size() - 1));
  state.expect(byteLimited.error == JsonErrorKind::limit && byteLimited.nodes == 0,
               "输入字节超预算时应在解析分配前返回 limit");

  state.expect(validateRfc8259JsonView(input.data(), input.size(), 8, 5, 128),
               "公开 JSON.validate 入口应经同一解析器接受有效 JSON");
  state.expect(!validateRfc8259JsonView(input.data(), input.size(), 8, 4, 128),
               "公开 JSON.validate 入口应保留节点预算拒绝语义");
  state.expectRejected(
      [&] { static_cast<void>(validateRfc8259JsonView(input.data(), input.size(), 8, 0, 128)); },
      "公开 JSON.validate 的零 maxNodes 参数仍应视为非法预算");

  const auto canonical = formatRfc8259JsonView<std::string>(
      input.data(), input.size(), 0, 8, 5, 128);
  state.expect(canonical == R"({"a":[true,1],"z":null})",
               "公开 JSON.canonicalize 应保持规范 JSON 字节");
  const auto pretty = formatRfc8259JsonView<std::string>(
      input.data(), input.size(), 2, 8, 5, 128);
  state.expect(pretty == "{\n  \"a\": [\n    true,\n    1\n  ],\n  \"z\": null\n}",
               "公开 JSON.format 应保持确定性缩进输出");
  state.expectRejected(
      [&] { static_cast<void>(formatRfc8259JsonView<std::string>(input.data(), input.size(), 0, 8, 4, 128)); },
      "公开 JSON.canonicalize 应保留资源预算错误");

  const auto duplicateKeys = bytes(R"({"a":null,"a":true})");
  const auto duplicate = parseRfc8259JsonView(
      duplicateKeys.data(), duplicateKeys.size(), 8, 8, 128);
  state.expect(duplicate.error == JsonErrorKind::syntax
                   && !validateRfc8259JsonView(
                       duplicateKeys.data(), duplicateKeys.size(), 8, 8, 128),
               "Collections 普通 JSON 应保留重复键语法错误类别");

  const ofsl::ofstd::ByteStorage invalidUtf8{0x22, 0xff, 0x22};
  const auto invalid = parseRfc8259JsonView(invalidUtf8.data(), invalidUtf8.size(), 8, 8, 128);
  state.expect(invalid.error == JsonErrorKind::syntax
                   && !validateRfc8259JsonView(invalidUtf8.data(), invalidUtf8.size(), 8, 8, 128),
               "Collections 普通 JSON 应保留非法 UTF-8 拒绝语义");
  const auto exhaustedBeforeInvalidUtf8 =
      parseRfc8259JsonView(invalidUtf8.data(), invalidUtf8.size(), 8, 0, 128);
  state.expect(exhaustedBeforeInvalidUtf8.error == JsonErrorKind::limit
                   && exhaustedBeforeInvalidUtf8.nodes == 0,
               "零剩余节点预算应先于 UTF-8 语法错误返回 limit");
  bool invalidUtf8FormatRejectedAsSyntax = false;
  try {
    static_cast<void>(formatRfc8259JsonView<std::string>(
        invalidUtf8.data(), invalidUtf8.size(), 0, 8, 8, 128));
  } catch (const std::invalid_argument&) {
    invalidUtf8FormatRejectedAsSyntax = true;
  }
  state.expect(invalidUtf8FormatRejectedAsSyntax,
               "公开 JSON 格式化入口应保留非法 UTF-8 的 INVALID_ARG 类别");

  const auto nulEscape = bytes(R"("\u0000")");
  const auto nul = parseRfc8259JsonView(nulEscape.data(), nulEscape.size(), 8, 8, 128);
  state.expect(nul.error == JsonErrorKind::syntax,
               "Collections 普通 JSON 应保留 NUL 字符拒绝语义");
  const auto unsafeInteger = bytes("9007199254740992");
  const auto unsafe = parseRfc8259JsonView(
      unsafeInteger.data(), unsafeInteger.size(), 8, 8, 128);
  state.expect(unsafe.error == JsonErrorKind::syntax,
               "Collections 普通 JSON 应保留安全整数范围拒绝语义");
  const auto unsafeExponent = bytes("1e20");
  const auto unsafeExponentResult = parseRfc8259JsonView(
      unsafeExponent.data(), unsafeExponent.size(), 8, 8, 128);
  state.expect(unsafeExponentResult.error == JsonErrorKind::syntax,
               "Collections 普通 JSON 应保留超安全整数指数形式拒绝语义");
  state.expect(!validateRfc8259JsonView(
                   unsafeInteger.data(), unsafeInteger.size(), 8, 8, 128)
                   && !validateRfc8259JsonView(
                       unsafeExponent.data(), unsafeExponent.size(), 8, 8, 128),
               "共享 JSON.validate 路径应继续拒绝不安全整数与指数形式");

  std::string deepText;
  for (std::size_t depth = 0; depth < 256; ++depth) deepText.push_back('[');
  deepText.push_back('1');
  for (std::size_t depth = 0; depth < 256; ++depth) deepText.push_back(']');
  const auto deepInput = bytes(deepText);
  const auto deepValue = parseRfc8259JsonView(
      deepInput.data(), deepInput.size(), 256, 257, 65536);
  state.expect(deepValue.error == JsonErrorKind::none && deepValue.nodes == 257,
               "256 层解析应返回准确节点数并由迭代 guard 安全销毁");
  const auto tooDeep = parseRfc8259JsonView(
      deepInput.data(), deepInput.size(), 255, 257, 65536);
  state.expect(tooDeep.error == JsonErrorKind::limit
                   && !validateRfc8259JsonView(
                       deepInput.data(), deepInput.size(), 255, 257, 65536),
               "Collections 普通 JSON 应保留深度预算拒绝语义");
}

void testTotalBytes(TestState& state) {
  const JsonBudget budget{65536, 8192, 4, 64};
  const auto exact = boundedStringArray(8189);
  state.expect(exact.size() == 65536, "总 JSON 边界 fixture 必须精确为 65536 bytes");
  state.expect(ofsl::ofstd::validateCanonicalJson(bytes(exact), budget) == CanonicalJsonRoot::array,
               "总 JSON 65536 bytes 应接受");
  state.expectRejected(
      [&] { static_cast<void>(ofsl::ofstd::validateCanonicalJson(bytes(boundedStringArray(8190)), budget)); },
      "总 JSON 65537 bytes 应拒绝");
}

void testSingleStringBytes(TestState& state) {
  const JsonBudget budget{65536, 8192, 4, 64};
  const auto accepted = bytes(std::string{"\""} + std::string(8192, 'x') + "\"");
  state.expect(ofsl::ofstd::validateCanonicalJson(accepted, budget) == CanonicalJsonRoot::scalar,
               "单字符串 8192 UTF-8 bytes 应接受");
  state.expectRejected(
      [&] { static_cast<void>(ofsl::ofstd::validateCanonicalJson(bytes(std::string{"\""} + std::string(8193, 'x') + "\""), budget)); },
      "单字符串 8193 UTF-8 bytes 应拒绝");
  const JsonBudget utf8Budget{65536, 2, 4, 64};
  state.expect(ofsl::ofstd::validateCanonicalJson(bytes("\"é\""), utf8Budget) == CanonicalJsonRoot::scalar,
               "单字符串预算应按 UTF-8 bytes 计数");
  state.expectRejected(
      [&] { static_cast<void>(ofsl::ofstd::validateCanonicalJson(bytes("\"éx\""), utf8Budget)); },
      "UTF-8 bytes 超过单字符串预算应拒绝");
}

void testDepthAndNodes(TestState& state) {
  const JsonBudget budget{65536, 8192, 4, 64};
  state.expect(ofsl::ofstd::validateCanonicalJson(bytes("[[[[1]]]]"), budget) == CanonicalJsonRoot::array,
               "根节点深度 0 时标量深度 4 应接受");
  state.expectRejected(
      [&] { static_cast<void>(ofsl::ofstd::validateCanonicalJson(bytes("[[[[[1]]]]]"), budget)); },
      "根节点深度 0 时标量深度 5 应拒绝");
  state.expect(
      ofsl::ofstd::validateCanonicalJson(
          bytes(R"({"meta":{"issues":[{"field":"runtimeName"}]}})"), budget)
          == CanonicalJsonRoot::object,
      "root→meta→issues[]→FieldIssue→field scalar 深度 4 应接受");
  state.expectRejected(
      [&] {
        static_cast<void>(ofsl::ofstd::validateCanonicalJson(
            bytes(R"({"meta":{"issues":[{"field":{"nested":null}}]}})"), budget));
      },
      "FieldIssue 内再嵌套一层后深度 5 应拒绝");
  state.expect(ofsl::ofstd::validateCanonicalJson(bytes(nullArray(63)), budget) == CanonicalJsonRoot::array,
               "节点数 64 应接受");
  state.expectRejected(
      [&] { static_cast<void>(ofsl::ofstd::validateCanonicalJson(bytes(nullArray(64)), budget)); },
      "节点数 65 应拒绝");
}

void testTypedEncodeDecode(TestState& state) {
  static const ofsl::ofstd::CanonicalJsonFieldDescriptor fields[] = {
      {"a", &ofsl::ofstd::kCanonicalJsonNullDescriptor},
      {"é", &ofsl::ofstd::kCanonicalJsonStringDescriptor},
  };
  static const CanonicalJsonTypeDescriptor objectDescriptor{
      CanonicalJsonTypeKind::structure, "BudgetFixture", nullptr, nullptr, nullptr, fields, 2};
  const JsonBudget budget{65536, 8192, 4, 64};
  const auto decoded = ofsl::ofstd::decodeCanonicalJsonValue(
      bytes("{\"a\":null,\"é\":\"值\"}"), objectDescriptor, budget);
  state.expect(ofsl::ofstd::canonicalJsonMember(decoded, "a").kind
                   == ofsl::ofstd::CanonicalJsonValue::Kind::null_value,
               "typed decode 应保留 null");
  state.expect(ofsl::ofstd::canonicalJsonMember(decoded, "é").stringValue == "值",
               "typed decode 应保留 UTF-8 string");

  static const CanonicalJsonTypeDescriptor stringArrayDescriptor{
      CanonicalJsonTypeKind::array, "BudgetStrings", &ofsl::ofstd::kCanonicalJsonStringDescriptor};
  std::vector<ofsl::ofstd::CanonicalJsonValue> values;
  values.reserve(8);
  for (std::size_t index = 0; index < 8; ++index) {
    values.push_back(ofsl::ofstd::CanonicalJsonValue::string(
        std::string(index == 0 ? 8189 : (index < 7 ? 8189 : 8188), 'x')));
  }
  const auto encoded = ofsl::ofstd::encodeCanonicalJsonValue(
      ofsl::ofstd::CanonicalJsonValue::array(std::move(values)), stringArrayDescriptor, budget);
  state.expect(encoded.size() == 65536, "typed encode 应执行总 JSON bytes 预算");
}

void testEncodeBudgetPreflight(TestState& state) {
  const auto assertNoMaterialization = [&state](const auto& callback, const char* rejectionMessage, const char* allocationMessage) {
    const auto before = allocation_probe::allocations;
    allocation_probe::enabled = true;
    bool rejected = false;
    try {
      callback();
    } catch (const std::exception&) {
      rejected = true;
    }
    allocation_probe::enabled = false;
    state.expect(rejected, rejectionMessage);
    state.expect(allocation_probe::allocations == before, allocationMessage);
  };

  const auto longString = ofsl::ofstd::CanonicalJsonValue::string(std::string(128, 'x'));
  assertNoMaterialization(
      [&] {
        static_cast<void>(ofsl::ofstd::encodeCanonicalJsonValue(
            longString, ofsl::ofstd::kCanonicalJsonValueDescriptor, JsonBudget{65536, 4, 64, 65536}));
      },
      "maxStringBytes 超限必须在完整 raise 前拒绝",
      "maxStringBytes 超限不得先分配完整 JSON 文本");

  auto nested = ofsl::ofstd::CanonicalJsonValue::array({
      ofsl::ofstd::CanonicalJsonValue::array({
          ofsl::ofstd::CanonicalJsonValue::string(std::string(128, 'y')),
      }),
  });
  assertNoMaterialization(
      [&] {
        static_cast<void>(ofsl::ofstd::encodeCanonicalJsonValue(
            nested, ofsl::ofstd::kCanonicalJsonValueDescriptor, JsonBudget{65536, 256, 1, 65536}));
      },
      "maxDepth 超限必须在完整 raise 前拒绝",
      "maxDepth 超限不得先分配完整 JSON 文本");

  std::vector<ofsl::ofstd::CanonicalJsonValue> manyValues;
  manyValues.reserve(128);
  for (std::size_t index = 0; index < 128; ++index) {
    manyValues.push_back(ofsl::ofstd::CanonicalJsonValue::string("z"));
  }
  auto manyNodes = ofsl::ofstd::CanonicalJsonValue::array(std::move(manyValues));
  assertNoMaterialization(
      [&] {
        static_cast<void>(ofsl::ofstd::encodeCanonicalJsonValue(
            manyNodes, ofsl::ofstd::kCanonicalJsonValueDescriptor, JsonBudget{65536, 8, 64, 1}));
      },
      "maxNodes 超限必须在完整 raise 前拒绝",
      "maxNodes 超限不得先分配完整 JSON 文本");
}

}  // namespace

int main() {
  TestState state;
  testCanonicalCompatibility(state);
  testCollectionsJsonInternalParse(state);
  testTotalBytes(state);
  testSingleStringBytes(state);
  testDepthAndNodes(state);
  testTypedEncodeDecode(state);
  testEncodeBudgetPreflight(state);
  std::cout << "CANONICAL_JSON_BUDGET checks=" << state.checks
            << " failures=" << state.failures << '\n';
  return state.failures == 0 ? 0 : 1;
}
