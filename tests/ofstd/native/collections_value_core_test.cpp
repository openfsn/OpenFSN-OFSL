#include "collections_core.h"
#include "ofsn_collections.h"
#include "ofsn_status.h"
#include "tests/ofstd/v2/native/concurrency_wave2_test_support.h"

#include <array>
#include <cstdint>
#include <exception>
#include <iostream>
#include <string>
#include <utility>
#include <vector>

namespace {

using Bytes = std::vector<std::uint8_t>;
using ofsl::collections::CollectionsCore;
using ofsl::collections::List;
using ofsl::collections::Value;
using ofsl::tests::ofstd::wave2::kOutputLengthSentinel;
using ofsl::tests::ofstd::wave2::kPresentSentinel;
using ofsl::tests::ofstd::wave2::kSentinelByte;
using ofsl::tests::ofstd::wave2::remainsSentinel;
using ofsl::tests::ofstd::wave2::runConcurrently;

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

Bytes textBytes(const std::string& text) {
  return Bytes(text.begin(), text.end());
}

void testTypedValues(TestState& state) {
  CollectionsCore core;
  const auto nullValue = core.valueCreate(OFSN_COLLECTIONS_VALUE_KIND_NULL, 0, {});
  const auto booleanValue = core.valueCreate(OFSN_COLLECTIONS_VALUE_KIND_BOOLEAN, 1, {});
  const auto signedValue = core.valueCreate(
      OFSN_COLLECTIONS_VALUE_KIND_INT8, static_cast<std::uint64_t>(-1), {});
  const auto unsignedValue = core.valueCreate(OFSN_COLLECTIONS_VALUE_KIND_UINT32, 42, {});
  const auto stringValue = core.valueCreate(
      OFSN_COLLECTIONS_VALUE_KIND_STRING, 0, textBytes("OpenFSN"));
  auto bytesValue = core.valueCreate(
      OFSN_COLLECTIONS_VALUE_KIND_BYTES, 0, Bytes{0xfb, 0xff});

  state.expect(core.valueGetKind(nullValue) == OFSN_COLLECTIONS_VALUE_KIND_NULL,
               "ValueKind registry 应接受 Null");
  state.expect(core.valueGetScalar(booleanValue) == 1,
               "Boolean 应使用 scalar carrier");
  state.expect(core.valueGetScalar(signedValue) == static_cast<std::uint64_t>(-1),
               "有符号标量应保留规范符号扩展");
  state.expect(core.valueGetScalar(unsignedValue) == 42,
               "无符号标量应保留数值");
  state.expect(core.valueCopyBytes(stringValue) == textBytes("OpenFSN"),
               "String 应使用拥有型 bytes carrier");

  const auto clone = core.valueClone(bytesValue);
  bytesValue.bytesPayload[0] = 0;
  state.expect(clone.bytesPayload == Bytes({0xfb, 0xff}),
               "Value copy 不得借用宿主 bytes");
  state.expect(core.valueCopyBytes(clone) == Bytes({0xfb, 0xff}),
               "Bytes copy 应返回拥有型副本");

  const auto encoded = core.valueEncodeCanonicalJson(clone);
  state.expect(encoded == textBytes("\"-_8\""),
               "Bytes canonical JSON 应使用无填充 Base64URL");
  const auto decoded = core.valueDecodeCanonicalJson(
      OFSN_COLLECTIONS_VALUE_KIND_BYTES, encoded, 8, 32, 256);
  state.expect(decoded.kind == OFSN_COLLECTIONS_VALUE_KIND_BYTES
                   && decoded.bytesPayload == Bytes({0xfb, 0xff}),
               "Bytes canonical JSON 应按 ValueKind 往返");

  state.expectRejected(
      [&] { static_cast<void>(core.valueCreate(0, 0, {})); },
      "未知 ValueKind 必须 fail-fast");
  state.expectRejected(
      [&] { static_cast<void>(core.valueCreate(OFSN_COLLECTIONS_VALUE_KIND_BOOLEAN, 2, {})); },
      "Boolean 非规范 scalar 必须 fail-fast");
  state.expectRejected(
      [&] { static_cast<void>(core.valueCreate(OFSN_COLLECTIONS_VALUE_KIND_UINT8, 256, {})); },
      "UINT8 越界 carrier 必须 fail-fast");
  state.expectRejected(
      [&] { static_cast<void>(core.valueGetScalar(stringValue)); },
      "bytes carrier 不得从 scalar accessor 读取");
  state.expectRejected(
      [&] { static_cast<void>(core.valueCopyBytes(unsignedValue)); },
      "scalar carrier 不得从 bytes accessor 读取");
  state.expectRejected(
      [&] {
        static_cast<void>(core.valueDecodeCanonicalJson(
            OFSN_COLLECTIONS_VALUE_KIND_BYTES, textBytes("\"+/8=\""), 8, 32, 256));
      },
      "标准 Base64 或填充形式必须被 v2 Base64URL 拒绝");
}

void testListAlgorithms(TestState& state) {
  CollectionsCore core;
  const auto one = core.valueCreate(OFSN_COLLECTIONS_VALUE_KIND_UINT8, 1, {});
  const auto two = core.valueCreate(OFSN_COLLECTIONS_VALUE_KIND_UINT8, 2, {});
  const List input{{two, one, two}};

  const auto sorted = core.listSort(input, OFSN_COLLECTIONS_SORT_ORDER_ASCENDING, 0, 3);
  state.expect(input.values[0].scalarPayload == 2
                   && input.values[1].scalarPayload == 1,
               "List sort 不得修改 host-owned 输入");
  state.expect(sorted.values[0].scalarPayload == 1
                   && sorted.values[1].scalarPayload == 2
                   && sorted.values[2].scalarPayload == 2,
               "List sort 应返回稳定排序副本");

  const auto found = core.listBinarySearch(
      sorted, two, OFSN_COLLECTIONS_SORT_ORDER_ASCENDING, 0, 3);
  state.expect(found.has_value() && *found == 1,
               "List binarySearch 应返回第一个匹配索引");

  const auto reversed = core.listReverse(sorted, 0, 3);
  state.expect(reversed.values[0].scalarPayload == 2
                   && reversed.values[1].scalarPayload == 2
                   && reversed.values[2].scalarPayload == 1,
               "List reverse 应返回反转副本");

  const auto rotated = core.listRotate(sorted, 0, 3, 1);
  state.expect(rotated.values[0].scalarPayload == 2
                   && rotated.values[1].scalarPayload == 1
                   && rotated.values[2].scalarPayload == 2,
               "List rotate 正距离应向右移动");
  state.expect(core.listEqual(input, rotated),
               "List equals 应比较 typed value 内容");
  state.expect(!core.listEqual(input, sorted),
               "List equals 应区分不同顺序");

  const auto stringValue = core.valueCreate(
      OFSN_COLLECTIONS_VALUE_KIND_STRING, 0, textBytes("x"));
  state.expectRejected(
      [&] { static_cast<void>(core.listSort(List{{one, stringValue}}, 1, 0, 2)); },
      "异构 List 排序必须 fail-fast");
  state.expectRejected(
      [&] { static_cast<void>(core.listReverse(input, 2, 2)); },
      "List 越界范围必须 fail-fast");
  const auto listValue = core.valueCreate(
      OFSN_COLLECTIONS_VALUE_KIND_LIST, 0, textBytes("[]"));
  state.expectRejected(
      [&] { static_cast<void>(core.listBinarySearch(List{{listValue}}, listValue, 1, 0, 1)); },
      "不可排序 ValueKind 必须 fail-fast");
}

void testTypedDeque(TestState& state) {
  CollectionsCore core;
  const auto deque = core.dequeCreate(OFSN_COLLECTIONS_VALUE_KIND_UINT8, 1, 0);
  const auto value = core.valueCreate(OFSN_COLLECTIONS_VALUE_KIND_UINT8, 7, {});

  state.expect(core.dequeGetSize(deque) == 0,
               "新建 Deque 应为空");
  state.expect(!core.dequePeek(deque, OFSN_COLLECTIONS_DEQUE_END_FRONT).has_value(),
               "空 Deque peek 应返回 absent");
  core.dequePush(deque, OFSN_COLLECTIONS_DEQUE_END_BACK, value);
  state.expect(core.dequeGetSize(deque) == 1,
               "Deque push 应增加 size");
  state.expect(core.dequePeek(deque, OFSN_COLLECTIONS_DEQUE_END_FRONT)->scalarPayload == 7,
               "Deque peek 应返回 typed value 副本");
  state.expectRejected(
      [&] { core.dequePush(deque, OFSN_COLLECTIONS_DEQUE_END_BACK, value); },
      "Deque 容量超限必须 fail-fast");
  state.expect(core.dequePop(deque, OFSN_COLLECTIONS_DEQUE_END_FRONT)->scalarPayload == 7,
               "Deque pop 应返回并消费 typed value");
  core.dequePush(deque, OFSN_COLLECTIONS_DEQUE_END_FRONT, value);
  core.dequeClear(deque);
  state.expect(core.dequeGetSize(deque) == 0,
               "Deque clear 应清空资源");
  core.dequeDestroy(deque);
  state.expectRejected(
      [&] { static_cast<void>(core.dequeGetSize(deque)); },
      "destroy 后的 Deque handle 必须 fail-fast");
}

Bytes createValueCarrier(TestState& state,
                         ofsn_collections_value_kind_t kind,
                         std::uint64_t scalarPayload,
                         const Bytes& bytesPayload) {
  std::uint64_t requiredLength = 0;
  auto status = ofsn_collections_value_create(
      kind, scalarPayload,
      bytesPayload.empty() ? nullptr : bytesPayload.data(), bytesPayload.size(),
      nullptr, 0, &requiredLength);
  state.expect(status == OFSN_OK && requiredLength > 0,
               "Value C API probe 应返回 required length");
  if (status != OFSN_OK || requiredLength == 0) return {};

  Bytes carrier(static_cast<std::size_t>(requiredLength));
  status = ofsn_collections_value_create(
      kind, scalarPayload,
      bytesPayload.empty() ? nullptr : bytesPayload.data(), bytesPayload.size(),
      carrier.data(), carrier.size(), &requiredLength);
  state.expect(status == OFSN_OK && requiredLength == carrier.size(),
               "Value C API 第二阶段应写入完整 carrier");
  return status == OFSN_OK ? carrier : Bytes{};
}

void testCAbiDequeProbe(TestState& state) {
  const auto carrier = createValueCarrier(
      state, OFSN_COLLECTIONS_VALUE_KIND_UINT8, 9, {});
  if (carrier.empty()) return;

  ofsn_collections_deque_t* deque = nullptr;
  state.expect(
      ofsn_collections_deque_create(
          OFSN_COLLECTIONS_VALUE_KIND_UINT8, 1, 0, &deque) == OFSN_OK
          && deque != nullptr,
      "Deque C API 应创建唯一公开 resource");
  if (deque == nullptr) return;

  state.expect(
      ofsn_collections_deque_push(
          deque, OFSN_COLLECTIONS_DEQUE_END_BACK, carrier.data(), carrier.size()) == OFSN_OK,
      "Deque C API 应接收 canonical Value carrier");

  std::uint64_t requiredLength = 0;
  std::int32_t present = 0;
  state.expect(
      ofsn_collections_deque_peek(
          deque, OFSN_COLLECTIONS_DEQUE_END_FRONT,
          nullptr, 0, &requiredLength, &present) == OFSN_OK
          && present == 1 && requiredLength > 0,
      "Deque peek probe 应返回 required length 且不消费");
  state.expect(
      ofsn_collections_deque_pop(
          deque, OFSN_COLLECTIONS_DEQUE_END_FRONT,
          nullptr, 0, &requiredLength, &present) == OFSN_OK
          && present == 1 && requiredLength > 0,
      "Deque pop probe 应返回 required length 与 present");
  std::uint64_t size = 0;
  state.expect(
      ofsn_collections_deque_size_get(deque, &size) == OFSN_OK && size == 1,
      "Deque pop probe 不得消费元素");

  Bytes undersized(static_cast<std::size_t>(requiredLength));
  state.expect(
      ofsn_collections_deque_pop(
          deque, OFSN_COLLECTIONS_DEQUE_END_FRONT,
          undersized.data(), undersized.size() - 1, &requiredLength, &present)
          == OFSN_ERR_BUFFER_TOO_SMALL,
      "Deque pop B2S 应保留 required length");
  state.expect(
      ofsn_collections_deque_size_get(deque, &size) == OFSN_OK && size == 1,
      "Deque pop B2S 不得消费元素");

  Bytes output(static_cast<std::size_t>(requiredLength));
  state.expect(
      ofsn_collections_deque_pop(
          deque, OFSN_COLLECTIONS_DEQUE_END_FRONT,
          output.data(), output.size(), &requiredLength, &present) == OFSN_OK
          && present == 1 && output == carrier,
      "Deque pop 第二阶段应写入并消费 carrier");
  state.expect(
      ofsn_collections_deque_size_get(deque, &size) == OFSN_OK && size == 0,
      "Deque pop 成功后应消费元素");
  state.expect(
      ofsn_collections_deque_push(
          deque, OFSN_COLLECTIONS_DEQUE_END_FRONT, carrier.data(), carrier.size()) == OFSN_OK,
      "Deque clear 前应可再次 push");
  state.expect(ofsn_collections_deque_clear(deque) == OFSN_OK,
               "Deque clear 应清空 C API resource");
  state.expect(
      ofsn_collections_deque_size_get(deque, &size) == OFSN_OK && size == 0,
      "Deque clear 后 size 应为零");
  state.expect(ofsn_collections_deque_destroy(deque) == OFSN_OK,
               "Deque C API destroy 应释放资源");
}

void testConcurrentDequePop(TestState& state) {
  const Bytes payload(512 * 1024, 0x3c);
  const auto carrier = createValueCarrier(
      state, OFSN_COLLECTIONS_VALUE_KIND_BYTES, 0, payload);
  if (carrier.empty()) return;

  ofsn_collections_deque_t* deque = nullptr;
  state.expect(
      ofsn_collections_deque_create(
          OFSN_COLLECTIONS_VALUE_KIND_BYTES, 1, payload.size(), &deque) == OFSN_OK
          && deque != nullptr,
      "并发 Deque 应创建单元素 resource");
  if (deque == nullptr) return;
  state.expect(
      ofsn_collections_deque_push(
          deque, OFSN_COLLECTIONS_DEQUE_END_BACK, carrier.data(), carrier.size()) == OFSN_OK,
      "并发 Deque 应预置单个元素");

  std::uint64_t required = 0;
  std::int32_t present = 0;
  state.expect(
      ofsn_collections_deque_pop(
          deque, OFSN_COLLECTIONS_DEQUE_END_FRONT,
          nullptr, 0, &required, &present) == OFSN_OK
          && present == 1 && required > 0,
      "并发 Deque final 前 probe 不得消费");
  if (required == 0) {
    static_cast<void>(ofsn_collections_deque_destroy(deque));
    return;
  }

  std::array<ofsn_status_t, 2> statuses{OFSN_ERR_INTERNAL, OFSN_ERR_INTERNAL};
  std::array<std::int32_t, 2> presents{kPresentSentinel, kPresentSentinel};
  std::array<std::uint64_t, 2> lengths{
      kOutputLengthSentinel, kOutputLengthSentinel};
  std::array<Bytes, 2> outputs{
      Bytes(static_cast<std::size_t>(required), kSentinelByte),
      Bytes(static_cast<std::size_t>(required), kSentinelByte)};
  runConcurrently(
      [&] {
        statuses[0] = ofsn_collections_deque_pop(
            deque, OFSN_COLLECTIONS_DEQUE_END_FRONT,
            outputs[0].data(), outputs[0].size(), &lengths[0], &presents[0]);
      },
      [&] {
        statuses[1] = ofsn_collections_deque_pop(
            deque, OFSN_COLLECTIONS_DEQUE_END_FRONT,
            outputs[1].data(), outputs[1].size(), &lengths[1], &presents[1]);
      });

  std::uint64_t successful = 0;
  std::uint64_t busy = 0;
  for (std::size_t index = 0; index < statuses.size(); ++index) {
    if (statuses[index] == OFSN_OK) {
      ++successful;
      state.expect(presents[index] == 1 && lengths[index] == required
                       && outputs[index] == carrier,
                   "Deque.pop 唯一成功调用应返回预置元素");
      continue;
    }
    if (statuses[index] == OFSN_ERR_BUSY) ++busy;
    state.expect(statuses[index] == OFSN_ERR_BUSY,
                 "Deque.pop 并发 loser 应返回 BUSY");
    state.expect(remainsSentinel(outputs[index]),
                 "Deque.pop 非OK调用不得改写业务 buffer");
    state.expect(lengths[index] == kOutputLengthSentinel
                     && presents[index] == kPresentSentinel,
                 "Deque.pop 非OK调用不得改写 out_len/present");
  }
  state.expect(successful == 1 && busy == 1,
               "Deque.pop 并发 final 必须恰好消费一次");

  std::uint64_t size = 1;
  state.expect(ofsn_collections_deque_size_get(deque, &size) == OFSN_OK && size == 0,
               "Deque.pop 并发 final 后资源必须为空");
  Bytes emptyOutput(static_cast<std::size_t>(required), kSentinelByte);
  required = emptyOutput.size();
  present = 1;
  state.expect(
      ofsn_collections_deque_pop(
          deque, OFSN_COLLECTIONS_DEQUE_END_FRONT,
          emptyOutput.data(), emptyOutput.size(), &required, &present) == OFSN_OK
          && present == 0 && required == 0 && remainsSentinel(emptyOutput),
      "Deque.pop 后续空结果不得重复消费或污染 buffer");
  state.expect(ofsn_collections_deque_destroy(deque) == OFSN_OK,
               "并发 Deque 应可在线性消费后销毁");
}

void testDequeLifecycleTombstone(TestState& state) {
  ofsn_collections_deque_t* first = nullptr;
  state.expect(
      ofsn_collections_deque_create(
          OFSN_COLLECTIONS_VALUE_KIND_UINT8, 1, 0, &first) == OFSN_OK
          && first != nullptr,
      "Deque lifecycle 应创建首个 resource");
  if (first == nullptr) return;
  auto* const stale = first;
  state.expect(ofsn_collections_deque_destroy(first) == OFSN_OK,
               "Deque lifecycle 首次 destroy 应成功");
  state.expect(ofsn_collections_deque_destroy(stale) == OFSN_ERR_NOT_INITIALIZED,
               "Deque lifecycle 重复 destroy 应稳定返回 NOT_INITIALIZED");
  std::uint64_t staleSize = kOutputLengthSentinel;
  state.expect(
      ofsn_collections_deque_size_get(stale, &staleSize) == OFSN_ERR_NOT_INITIALIZED
          && staleSize == kOutputLengthSentinel,
      "Deque lifecycle 已destroy业务调用应拒绝且保持 out sentinel");

  ofsn_collections_deque_t* replacement = nullptr;
  state.expect(
      ofsn_collections_deque_create(
          OFSN_COLLECTIONS_VALUE_KIND_UINT8, 1, 0, &replacement) == OFSN_OK
          && replacement != nullptr,
      "Deque lifecycle 地址 churn 后应创建新 resource");
  if (replacement == nullptr) return;
  staleSize = kOutputLengthSentinel;
  state.expect(
      ofsn_collections_deque_size_get(stale, &staleSize) == OFSN_ERR_NOT_INITIALIZED
          && staleSize == kOutputLengthSentinel,
      "Deque lifecycle 新资源不得复活旧 raw handle");
  std::uint64_t replacementSize = kOutputLengthSentinel;
  state.expect(
      ofsn_collections_deque_size_get(replacement, &replacementSize) == OFSN_OK
          && replacementSize == 0,
      "Deque lifecycle 新 handle 应保持正常业务语义");
  state.expect(ofsn_collections_deque_destroy(replacement) == OFSN_OK,
               "Deque lifecycle 新 handle 应可正常 destroy");
}

}  // 匿名命名空间

int main() {
  TestState state;
  testTypedValues(state);
  testListAlgorithms(state);
  testTypedDeque(state);
  testCAbiDequeProbe(state);
  testConcurrentDequePop(state);
  testDequeLifecycleTombstone(state);
  std::cout << "COLLECTIONS_VALUE_CORE checks=" << state.checks
            << " failures=" << state.failures << '\n';
  return state.failures == 0 ? 0 : 1;
}
