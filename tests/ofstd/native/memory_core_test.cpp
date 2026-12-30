#include "cpp/core/memory_buffer/memory_buffer_core.h"
#include "cpp/core/text_codec/text_codec_core.h"

#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <stdexcept>
#include <vector>

extern "C" void* ofsn_alloc(std::uint64_t size) {
  return size == 0 ? nullptr : std::malloc(static_cast<std::size_t>(size));
}

extern "C" void ofsn_free(void* pointer) {
  std::free(pointer);
}

namespace ofsl::text_codec {
void textDecoderCleanupAll() noexcept {}
}

namespace {

using Bytes = std::vector<std::uint8_t>;
using ofsl::memory_buffer::MemoryBufferCore;
using ofsl::text_codec::TextCodecCore;

struct TestState final {
  std::uint64_t checks = 0;
  std::uint64_t failures = 0;

  void expect(bool condition) {
    ++checks;
    if (!condition) {
      ++failures;
      std::fprintf(stderr, "Memory Core 失败检查=%llu\n", static_cast<unsigned long long>(checks));
    }
  }

  template <typename Exception, typename Callable>
  void rejects(Callable&& callable) {
    ++checks;
    try {
      callable();
      ++failures;
      std::fprintf(stderr, "Memory Core 未拒绝检查=%llu\n", static_cast<unsigned long long>(checks));
    } catch (const Exception&) {
    } catch (...) {
      ++failures;
      std::fprintf(stderr, "Memory Core 异常类型检查=%llu\n", static_cast<unsigned long long>(checks));
    }
  }
};

void bytesCases(TestState& state, MemoryBufferCore& core) {
  const Bytes input{0x00, 0x01, 0x7f, 0x80, 0xff};
  state.expect(core.bytesCopy(input) == input);
  state.expect(core.bytesMove(input) == input);
  state.expect(core.bytesFill(4, 0xab) == Bytes({0xab, 0xab, 0xab, 0xab}));
  state.expect(core.bytesCompare(Bytes{1, 2}, Bytes{1, 3}) == -1);
  state.expect(core.bytesCompare(Bytes{1, 2}, Bytes{1, 2}) == 0);
  state.expect(core.bytesCompare(Bytes{1, 3}, Bytes{1, 2}) == 1);
  state.expect(core.bytesEqual(input, input));
  state.expect(!core.bytesEqual(input, Bytes{0}));
  const auto found = core.bytesFind(Bytes{1, 2, 3, 2, 3}, Bytes{2, 3}, 2);
  state.expect(found.found && found.offset == 3);
  const auto empty = core.bytesFind(Bytes{1, 2}, Bytes{}, 2);
  state.expect(empty.found && empty.offset == 2);
  const auto missing = core.bytesFind(Bytes{1, 2}, Bytes{3}, 0);
  state.expect(!missing.found && missing.offset == 0);
  state.expect(core.bytesSecureZero(8) == Bytes(8, 0));
  state.rejects<std::invalid_argument>([&] { static_cast<void>(core.bytesFill(1, 256)); });
  state.rejects<std::invalid_argument>([&] { static_cast<void>(core.bytesFind(input, Bytes{}, 6)); });
}

void bufferCases(TestState& state, MemoryBufferCore& core) {
  const auto copied = core.bufferCreateCopy(Bytes{7, 8, 9}, 3);
  state.expect(core.bufferRead(copied, 0, 3) == Bytes({7, 8, 9}));
  state.rejects<std::invalid_argument>([&] { static_cast<void>(core.bufferCreateCopy(Bytes{1, 2}, 1)); });
  core.bufferDestroy(copied);
  const auto buffer = core.bufferCreate(8);
  state.expect(core.bufferGetSize(buffer) == 0);
  state.expect(core.bufferGetMaxSize(buffer) == 8);
  core.bufferReserve(buffer, 6);
  state.expect(core.bufferGetCapacity(buffer) >= 6);
  core.bufferAssign(buffer, Bytes{1, 2, 3});
  core.bufferAppend(buffer, Bytes{4, 5});
  core.bufferInsert(buffer, 2, Bytes{9, 8});
  state.expect(core.bufferRead(buffer, 0, 7) == Bytes({1, 2, 9, 8, 3, 4, 5}));
  core.bufferErase(buffer, 1, 3);
  state.expect(core.bufferRead(buffer, 0, 4) == Bytes({1, 3, 4, 5}));
  core.bufferResize(buffer, 6, 0xaa);
  state.expect(core.bufferRead(buffer, 4, 2) == Bytes({0xaa, 0xaa}));
  const auto before = core.bufferRead(buffer, 0, 6);
  state.rejects<std::bad_alloc>([&] { core.bufferAppend(buffer, Bytes{1, 2, 3}); });
  state.expect(core.bufferRead(buffer, 0, 6) == before);
  state.rejects<std::invalid_argument>([&] { static_cast<void>(core.bufferRead(buffer, 7, 0)); });
  core.bufferClear(buffer);
  state.expect(core.bufferGetSize(buffer) == 0);
  core.bufferDestroy(buffer);
  state.rejects<std::invalid_argument>([&] { static_cast<void>(core.bufferGetSize(buffer)); });
  state.rejects<std::invalid_argument>([&] { core.bufferDestroy(buffer); });
}

void utf8Cases(TestState& state, TextCodecCore& core) {
  const Bytes valid{0x41, 0xc2, 0xa2, 0xe2, 0x82, 0xac, 0xf0, 0x90, 0x8d, 0x88};
  core.utf8Validate(valid, 0);
  state.expect(core.utf8GetCodePointCount(valid) == 4);
  state.expect(!core.utf8IsAscii(valid));
  state.expect(core.utf8IsAscii(Bytes{'O', 'F', 'S', 'T', 'D'}));
  const auto decoded = core.utf8DecodeNext(valid, 1);
  state.expect(decoded.packed == (static_cast<std::uint64_t>(2) << 32 | 0x00a2));
  state.expect(core.utf8EncodeCodePoint(0x1f600) == Bytes({0xf0, 0x9f, 0x98, 0x80}));
  state.expect(core.utf8Compare(Bytes{'a'}, Bytes{0xc2, 0xa2}) == -1);
  core.utf8Validate(Bytes{0}, 0);
  state.rejects<std::invalid_argument>([&] { core.utf8Validate(Bytes{0}, 1); });
  for (const auto& invalid : std::vector<Bytes>{{0x80}, {0xc0, 0x80}, {0xed, 0xa0, 0x80}, {0xf4, 0x90, 0x80, 0x80}, {0xe2, 0x82}}) {
    state.rejects<std::invalid_argument>([&] { core.utf8Validate(invalid, 0); });
  }
  state.rejects<std::invalid_argument>([&] { static_cast<void>(core.utf8DecodeNext(valid, 2)); });
  state.rejects<std::invalid_argument>([&] { static_cast<void>(core.utf8EncodeCodePoint(0xd800)); });
}

void encodingCases(TestState& state, TextCodecCore& core) {
  const Bytes input{'f', 'o', 'o'};
  state.expect(core.encodingEncode(1, input) == Bytes({'6', '6', '6', 'f', '6', 'f'}));
  state.expect(core.encodingEncode(2, input) == Bytes({'6', '6', '6', 'F', '6', 'F'}));
  state.expect(core.encodingDecode(1, Bytes{'6', '6', '6', 'f', '6', 'f'}) == input);
  state.expect(core.encodingEncode(3, input) == Bytes({'Z', 'm', '9', 'v'}));
  state.expect(core.encodingDecode(3, Bytes{'Z', 'm', '9', 'v'}) == input);
  state.expect(core.encodingEncode(4, Bytes{0xfb, 0xff}) == Bytes({'-', '_', '8'}));
  state.expect(core.encodingDecode(4, Bytes{'-', '_', '8'}) == Bytes({0xfb, 0xff}));
  state.rejects<std::invalid_argument>([&] { static_cast<void>(core.encodingDecode(1, Bytes{'6', 'F'})); });
  state.rejects<std::invalid_argument>([&] { static_cast<void>(core.encodingDecode(3, Bytes{'Z', 'h', '=', '='})); });
  state.rejects<std::invalid_argument>([&] { static_cast<void>(core.encodingDecode(3, Bytes{'Z', 'g', '=', ' '})); });
  state.rejects<std::invalid_argument>([&] { static_cast<void>(core.encodingDecode(4, Bytes{'Z', 'g', '=', '='})); });
  state.rejects<std::invalid_argument>([&] { static_cast<void>(core.encodingEncode(99, input)); });
}

}  // namespace

int main() {
  TestState state;
  MemoryBufferCore core;
  TextCodecCore textCodec;
  bytesCases(state, core);
  bufferCases(state, core);
  utf8Cases(state, textCodec);
  encodingCases(state, textCodec);
  std::printf("MEMORY_CORE_NATIVE checks=%llu failures=%llu\n",
              static_cast<unsigned long long>(state.checks),
              static_cast<unsigned long long>(state.failures));
  return state.failures == 0 ? 0 : 1;
}
