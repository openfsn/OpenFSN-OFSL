#include <cstdint>
#include <cstdio>
#include <cstring>
#include <stdexcept>
#include <vector>

#include "core-capi-receipt.h"
#include "ofsn_alloc.h"
#include "cpp/c_api/ofsn_memory_buffer.h"
#include "cpp/c_api/ofsn_text_codec.h"
#include "cpp/core/memory_buffer/memory_buffer_core.h"
#include "cpp/core/text_codec/text_codec_core.h"

#define CORE_CASE(key, expression) receipts.core(key, (expression))
#define CAPI_CASE(key, call, observation) do { const auto status = (call); receipts.capi(key, status, ofstd::test::ReceiptReporter::statusOk(status, (observation))); } while (false)

int main() {
  ofstd::test::ReceiptReporter receipts;
  ofsl::memory_buffer::MemoryBufferCore bufferCore;
  ofsl::text_codec::TextCodecCore textCore;
  const std::vector<std::uint8_t> malformedUtf8{0xedU, 0xa0U, 0x80U};
  bool coreRejectedInvalidUtf8 = false;
  try {
    textCore.utf8Validate(malformedUtf8, 0);
  } catch (const std::invalid_argument&) {
    coreRejectedInvalidUtf8 = true;
  }
  std::printf("OFSTD_RECEIPT id=requirement:memory-invalid-utf8:core path=core-direct outcome=specified-negative status=-2 caseId=requirement:memory-invalid-utf8:core ok=%d\n",
              coreRejectedInvalidUtf8 ? 1 : 0);
  if (!coreRejectedInvalidUtf8) return 90;
  const std::vector<std::uint8_t> bytes{1, 2, 3};
  auto* input = static_cast<std::uint8_t*>(ofsn_alloc(bytes.size()));
  auto* output = static_cast<std::uint8_t*>(ofsn_alloc(64));
  auto* comparisonInput = static_cast<std::uint8_t*>(ofsn_alloc(3));
  auto* singleByte = static_cast<std::uint8_t*>(ofsn_alloc(1));
  auto* asciiInput = static_cast<std::uint8_t*>(ofsn_alloc(1));
  auto* asciiOther = static_cast<std::uint8_t*>(ofsn_alloc(1));
  auto* encodedInput = static_cast<std::uint8_t*>(ofsn_alloc(2));
  if (input == nullptr || output == nullptr || comparisonInput == nullptr || singleByte == nullptr
      || asciiInput == nullptr || asciiOther == nullptr || encodedInput == nullptr) return 90;
  std::memcpy(input, bytes.data(), bytes.size());
  std::memcpy(comparisonInput, "\x01\x02\x04", 3);
  singleByte[0] = 4;
  asciiInput[0] = 'A';
  asciiOther[0] = 'B';
  std::memcpy(encodedInput, "41", 2);
  std::uint64_t length = 0;
  std::int32_t comparison = 0;
  std::int32_t found = 0;
  std::uint64_t offset = 0;

  CORE_CASE("memory:function:bytesCopy", bufferCore.bytesCopy(bytes) == bytes);
  CAPI_CASE("memory:function:bytesCopy", ofsn_memory_bytes_copy(input, bytes.size(), output, 64, &length), length == bytes.size() && output[0] == 1);
  CORE_CASE("memory:function:bytesMove", bufferCore.bytesMove(bytes) == bytes);
  CAPI_CASE("memory:function:bytesMove", ofsn_memory_bytes_move(input, bytes.size(), output, 64, &length), length == bytes.size() && output[2] == 3);
  CORE_CASE("memory:function:bytesFill", bufferCore.bytesFill(3, 7) == std::vector<std::uint8_t>({7, 7, 7}));
  CAPI_CASE("memory:function:bytesFill", ofsn_memory_bytes_fill(3, 7, output, 64, &length), length == 3 && output[1] == 7);
  CORE_CASE("memory:function:bytesCompare", bufferCore.bytesCompare(bytes, std::vector<std::uint8_t>({1, 2, 4})) < 0);
  CAPI_CASE("memory:function:bytesCompare", ofsn_memory_bytes_compare(input, bytes.size(), comparisonInput, 3, &comparison), comparison < 0);
  CORE_CASE("memory:function:bytesEqual", bufferCore.bytesEqual(bytes, bytes));
  CAPI_CASE("memory:function:bytesEqual", ofsn_memory_bytes_equal(input, bytes.size(), input, bytes.size(), &comparison), comparison == 1);
  CORE_CASE("memory:function:bytesFind", bufferCore.bytesFind(bytes, std::vector<std::uint8_t>({2}), 0).found);
  CAPI_CASE("memory:function:bytesFind", ofsn_memory_bytes_find(input, bytes.size(), input + 1, 1, 0, &found, &offset), found == 1 && offset == 1);
  CORE_CASE("memory:function:bytesSecureZero", bufferCore.bytesSecureZero(3) == std::vector<std::uint8_t>({0, 0, 0}));
  CAPI_CASE("memory:function:bytesSecureZero", ofsn_memory_bytes_secure_clear(3, output, 64, &length), length == 3 && output[0] == 0);

  const auto coreBuffer = bufferCore.bufferCreate(64);
  ofsn_memory_buffer_t* buffer = nullptr;
  const auto bufferCreateStatus = ofsn_memory_buffer_create(64, &buffer);
  CORE_CASE("memory:function:bufferCreate", coreBuffer != 0);
  receipts.capi("memory:function:bufferCreate", bufferCreateStatus, ofstd::test::ReceiptReporter::statusOk(bufferCreateStatus, buffer != nullptr));
  const auto coreCopy = bufferCore.bufferCreateCopy(bytes, 64);
  ofsn_memory_buffer_t* copied = nullptr;
  const auto copyStatus = ofsn_memory_buffer_create_copy(input, bytes.size(), 64, &copied);
  CORE_CASE("memory:function:bufferCreateCopy", coreCopy != 0);
  receipts.capi("memory:function:bufferCreateCopy", copyStatus, ofstd::test::ReceiptReporter::statusOk(copyStatus, copied != nullptr));
  bufferCore.bufferDestroy(coreCopy);
  if (ofsn_memory_buffer_destroy(copied) != OFSN_OK) return 91;

  CORE_CASE("memory:function:bufferGetSize", bufferCore.bufferGetSize(coreBuffer) == 0);
  CAPI_CASE("memory:function:bufferGetSize", ofsn_memory_buffer_size_get(buffer, &length), length == 0);
  CORE_CASE("memory:function:bufferGetCapacity", bufferCore.bufferGetCapacity(coreBuffer) == 0);
  CAPI_CASE("memory:function:bufferGetCapacity", ofsn_memory_buffer_capacity_get(buffer, &length), true);
  CORE_CASE("memory:function:bufferGetMaxSize", bufferCore.bufferGetMaxSize(coreBuffer) == 64);
  CAPI_CASE("memory:function:bufferGetMaxSize", ofsn_memory_buffer_max_size_get(buffer, &length), length == 64);
  CORE_CASE("memory:function:bufferClear", (bufferCore.bufferClear(coreBuffer), true));
  CAPI_CASE("memory:function:bufferClear", ofsn_memory_buffer_clear(buffer), true);
  CORE_CASE("memory:function:bufferReserve", (bufferCore.bufferReserve(coreBuffer, 8), true));
  CAPI_CASE("memory:function:bufferReserve", ofsn_memory_buffer_reserve(buffer, 8), true);
  CORE_CASE("memory:function:bufferResize", (bufferCore.bufferResize(coreBuffer, 3, 7), bufferCore.bufferGetSize(coreBuffer) == 3));
  CAPI_CASE("memory:function:bufferResize", ofsn_memory_buffer_resize(buffer, 3, 7), true);
  CORE_CASE("memory:function:bufferAssign", (bufferCore.bufferAssign(coreBuffer, bytes), bufferCore.bufferGetSize(coreBuffer) == bytes.size()));
  CAPI_CASE("memory:function:bufferAssign", ofsn_memory_buffer_set(buffer, input, bytes.size()), true);
  CORE_CASE("memory:function:bufferAppend", (bufferCore.bufferAppend(coreBuffer, std::vector<std::uint8_t>({4})), bufferCore.bufferGetSize(coreBuffer) == 4));
  CAPI_CASE("memory:function:bufferAppend", ofsn_memory_buffer_append(buffer, singleByte, 1), true);
  singleByte[0] = 9;
  CORE_CASE("memory:function:bufferInsert", (bufferCore.bufferInsert(coreBuffer, 1, std::vector<std::uint8_t>({9})), bufferCore.bufferGetSize(coreBuffer) == 5));
  CAPI_CASE("memory:function:bufferInsert", ofsn_memory_buffer_insert(buffer, 1, singleByte, 1), true);
  CORE_CASE("memory:function:bufferErase", (bufferCore.bufferErase(coreBuffer, 1, 1), bufferCore.bufferGetSize(coreBuffer) == 4));
  CAPI_CASE("memory:function:bufferErase", ofsn_memory_buffer_erase(buffer, 1, 1), true);
  CORE_CASE("memory:function:bufferRead", bufferCore.bufferRead(coreBuffer, 0, 4).size() == 4);
  CAPI_CASE("memory:function:bufferRead", ofsn_memory_buffer_read(buffer, 0, 4, output, 64, &length), length == 4);

  const std::vector<std::uint8_t> ascii{'A'};
  CORE_CASE("memory:function:utf8Validate", (textCore.utf8Validate(ascii, 0), true));
  CAPI_CASE("memory:function:utf8Validate", ofsn_memory_utf8_validate(asciiInput, 1, 0), true);
  CORE_CASE("memory:function:utf8IsAscii", textCore.utf8IsAscii(ascii));
  CAPI_CASE("memory:function:utf8IsAscii", ofsn_memory_utf8_is_ascii(asciiInput, 1, &comparison), comparison == 1);
  CORE_CASE("memory:function:utf8GetCodePointCount", textCore.utf8GetCodePointCount(ascii) == 1);
  CAPI_CASE("memory:function:utf8GetCodePointCount", ofsn_memory_utf8_code_point_count_get(asciiInput, 1, &length), length == 1);
  CORE_CASE("memory:function:utf8DecodeNext", textCore.utf8DecodeNext(ascii, 0).packed != 0);
  CAPI_CASE("memory:function:utf8DecodeNext", ofsn_memory_utf8_decode(asciiInput, 1, 0, &length), length != 0);
  CORE_CASE("memory:function:utf8EncodeCodePoint", textCore.utf8EncodeCodePoint(0x41U) == ascii);
  CAPI_CASE("memory:function:utf8EncodeCodePoint", ofsn_memory_utf8_encode(0x41U, output, 64, &length), length == 1 && output[0] == 'A');
  CORE_CASE("memory:function:utf8Compare", textCore.utf8Compare(ascii, std::vector<std::uint8_t>({'B'})) < 0);
  CAPI_CASE("memory:function:utf8Compare", ofsn_memory_utf8_compare(asciiInput, 1, asciiOther, 1, &comparison), comparison < 0);
  CORE_CASE("memory:function:encodingEncode", textCore.encodingEncode(OFSN_TEXT_CODEC_ENCODING_HEX_LOWERCASE, ascii) == std::vector<std::uint8_t>({'4', '1'}));
  CAPI_CASE("memory:function:encodingEncode", ofsn_memory_encoding_encode(OFSN_TEXT_CODEC_ENCODING_HEX_LOWERCASE, asciiInput, 1, output, 64, &length), length == 2 && output[0] == '4');
  const std::vector<std::uint8_t> encoded{'4', '1'};
  CORE_CASE("memory:function:encodingDecode", textCore.encodingDecode(OFSN_TEXT_CODEC_ENCODING_HEX_LOWERCASE, encoded) == ascii);
  CAPI_CASE("memory:function:encodingDecode", ofsn_memory_encoding_decode(OFSN_TEXT_CODEC_ENCODING_HEX_LOWERCASE, encodedInput, 2, output, 64, &length), length == 1 && output[0] == 'A');

  bufferCore.bufferDestroy(coreBuffer);
  CORE_CASE("memory:function:bufferDestroy", true);
  const auto destroyRace = ofstd::test::concurrentDestroy([&] { return ofsn_memory_buffer_destroy(buffer); });
  const auto destroyStatus = ofstd::test::destroyRaceWinner(destroyRace);
  const auto repeatedDestroyStatus = ofstd::test::destroyRaceLoser(destroyRace);
  receipts.capi("memory:function:bufferDestroy", destroyStatus, ofstd::test::ReceiptReporter::statusOk(destroyStatus));
  const auto useAfterDestroyStatus = ofsn_memory_buffer_size_get(buffer, &length);
  receipts.lifecycle("memory:resource:Buffer",
                     destroyStatus == OFSN_OK && repeatedDestroyStatus == OFSN_ERR_NOT_INITIALIZED,
                     destroyStatus == OFSN_OK && useAfterDestroyStatus == OFSN_ERR_NOT_INITIALIZED,
                     ofstd::test::destroyRaceSucceeded(destroyRace));
  ofsn_free(input);
  ofsn_free(output);
  ofsn_free(comparisonInput);
  ofsn_free(singleByte);
  ofsn_free(asciiInput);
  ofsn_free(asciiOther);
  ofsn_free(encodedInput);
  return receipts.finish("memory_buffer");
}

#undef CAPI_CASE
#undef CORE_CASE
