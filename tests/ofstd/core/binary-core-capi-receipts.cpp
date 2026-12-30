#include <cstdint>
#include <cstring>

#include "core-capi-receipt.h"
#include "ofsn_alloc.h"
#include "cpp/c_api/ofsn_binary.h"
#include "cpp/core/binary/binary_core.h"

int main() {
  ofstd::test::ReceiptReporter receipts;
  ofsl::binary::BinaryCore core;
  ofsn_binary_t* context = nullptr;
  if (ofsn_binary_create(&context) != OFSN_OK || context == nullptr) return 90;
  auto* input = static_cast<std::uint8_t*>(ofsn_alloc(3));
  auto* output = static_cast<std::uint8_t*>(ofsn_alloc(16));
  auto* undersized = static_cast<std::uint8_t*>(ofsn_alloc(1));
  auto* payload = static_cast<std::uint8_t*>(ofsn_alloc(2));
  if (input == nullptr || output == nullptr || undersized == nullptr || payload == nullptr) return 90;
  std::memcpy(input, "\x02\x41\x42", 3);
  std::memset(output, 0, 16);
  undersized[0] = 0x5aU;
  std::memcpy(payload, "\x41\x42", 2);
  std::uint64_t first = 0;
  std::uint64_t second = 0;
  std::uint64_t third = 0;

  receipts.core("binary:function:readNumeric", ofsl::binary::readNumeric(&core, input, 1, 0, OFSN_BINARY_TYPE_UINT8, OFSN_BINARY_BYTE_ORDER_LITTLE_ENDIAN, &first, &second) == OFSN_OK);
  auto status = ofsn_binary_read_numeric(context, input, 1, 0, OFSN_BINARY_TYPE_UINT8, OFSN_BINARY_BYTE_ORDER_LITTLE_ENDIAN, &first, &second);
  receipts.capi("binary:function:readNumeric", status, ofstd::test::ReceiptReporter::statusOk(status, first == 2 && second == 1));

  receipts.core("binary:function:writeNumeric", ofsl::binary::writeNumeric(&core, OFSN_BINARY_TYPE_UINT16, 0x1234U, OFSN_BINARY_BYTE_ORDER_BIG_ENDIAN, output, 16, &first) == OFSN_OK);
  status = ofsn_binary_write_numeric(context, OFSN_BINARY_TYPE_UINT16, 0x1234U, OFSN_BINARY_BYTE_ORDER_BIG_ENDIAN, output, 16, &first);
  receipts.capi("binary:function:writeNumeric", status, ofstd::test::ReceiptReporter::statusOk(status, first == 2 && output[0] == 0x12U));
  std::uint64_t required = 0;
  status = ofsn_binary_write_numeric(context, OFSN_BINARY_TYPE_UINT16, 0x1234U, OFSN_BINARY_BYTE_ORDER_BIG_ENDIAN, undersized, 1, &required);
  const bool atomic = status == OFSN_ERR_BUFFER_TOO_SMALL && required == 2 && undersized[0] == 0x5aU;
  std::printf("OFSTD_RECEIPT id=vector:binary/write-uint16-big-endian-undersized/cpp path=direct-raw outcome=specified-negative status=%d ok=%d\n",
              static_cast<int>(status), atomic ? 1 : 0);

  receipts.core("binary:function:inspectLengthPrefixedBytes", ofsl::binary::inspectLengthPrefixedBytes(&core, input, 3, 0, OFSN_BINARY_TYPE_UINT8, OFSN_BINARY_BYTE_ORDER_LITTLE_ENDIAN, &first, &second, &third) == OFSN_OK);
  status = ofsn_binary_inspect_length_prefixed_bytes(context, input, 3, 0, OFSN_BINARY_TYPE_UINT8, OFSN_BINARY_BYTE_ORDER_LITTLE_ENDIAN, &first, &second, &third);
  receipts.capi("binary:function:inspectLengthPrefixedBytes", status, ofstd::test::ReceiptReporter::statusOk(status, first == 1 && second == 2 && third == 3));

  receipts.core("binary:function:readLengthPrefixedBytes", ofsl::binary::readLengthPrefixedBytes(&core, input, 3, 0, OFSN_BINARY_TYPE_UINT8, OFSN_BINARY_BYTE_ORDER_LITTLE_ENDIAN, output, 16, &first) == OFSN_OK);
  status = ofsn_binary_read_length_prefixed_bytes(context, input, 3, 0, OFSN_BINARY_TYPE_UINT8, OFSN_BINARY_BYTE_ORDER_LITTLE_ENDIAN, output, 16, &first);
  receipts.capi("binary:function:readLengthPrefixedBytes", status, ofstd::test::ReceiptReporter::statusOk(status, first == 2 && output[0] == 0x41U));

  receipts.core("binary:function:writeLengthPrefixedBytes", ofsl::binary::writeLengthPrefixedBytes(&core, payload, 2, OFSN_BINARY_TYPE_UINT8, OFSN_BINARY_BYTE_ORDER_LITTLE_ENDIAN, output, 16, &first) == OFSN_OK);
  status = ofsn_binary_write_length_prefixed_bytes(context, payload, 2, OFSN_BINARY_TYPE_UINT8, OFSN_BINARY_BYTE_ORDER_LITTLE_ENDIAN, output, 16, &first);
  receipts.capi("binary:function:writeLengthPrefixedBytes", status, ofstd::test::ReceiptReporter::statusOk(status, first == 3 && output[0] == 2));

  if (ofsn_binary_destroy(context) != OFSN_OK) return 91;
  const auto result = receipts.finish("binary") == 0 && atomic ? 0 : 1;
  ofsn_free(input);
  ofsn_free(output);
  ofsn_free(undersized);
  ofsn_free(payload);
  return result;
}
