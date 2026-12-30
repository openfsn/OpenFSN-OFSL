#include <cstdint>

#include "core-capi-receipt.h"
#include "ofsn_alloc.h"
#include "cpp/c_api/ofsn_numeric.h"
#include "cpp/core/numeric/numeric_core.h"

int main() {
  ofstd::test::ReceiptReporter receipts;
  ofsl::numeric::NumericCore core;
  std::uint64_t output = 0;
  ofsn_numeric_t* context = nullptr;
  const bool created = ofsn_numeric_create(&context) == OFSN_OK && context != nullptr;
  if (!created) return 90;

  receipts.core("numeric:function:convert", ofsl::numeric::convert(&core, OFSN_NUMERIC_TYPE_INT32, 7, OFSN_NUMERIC_TYPE_UINT64, &output) == OFSN_OK);
  const auto convertStatus = ofsn_numeric_convert(context, OFSN_NUMERIC_TYPE_INT32, 7, OFSN_NUMERIC_TYPE_UINT64, &output);
  receipts.capi("numeric:function:convert", convertStatus, ofstd::test::ReceiptReporter::statusOk(convertStatus, output == 7));

  auto* parseText = static_cast<char*>(ofsn_alloc(1));
  auto* text = static_cast<std::uint8_t*>(ofsn_alloc(32));
  if (parseText == nullptr || text == nullptr) return 90;
  parseText[0] = '7';
  receipts.core("numeric:function:parse", ofsl::numeric::parse(&core, parseText, 1, OFSN_NUMERIC_TYPE_INT32, 10, &output) == OFSN_OK);
  const auto parseStatus = ofsn_numeric_parse(context, parseText, 1, OFSN_NUMERIC_TYPE_INT32, 10, &output);
  receipts.capi("numeric:function:parse", parseStatus, ofstd::test::ReceiptReporter::statusOk(parseStatus, output == 7));

  std::uint64_t textLength = 0;
  receipts.core("numeric:function:format", ofsl::numeric::format(&core, OFSN_NUMERIC_TYPE_INT32, 7, 10, OFSN_NUMERIC_NOTATION_SHORTEST, 0, text, 32, &textLength) == OFSN_OK);
  const auto formatStatus = ofsn_numeric_format(context, OFSN_NUMERIC_TYPE_INT32, 7, 10, OFSN_NUMERIC_NOTATION_SHORTEST, 0, text, 32, &textLength);
  receipts.capi("numeric:function:format", formatStatus, ofstd::test::ReceiptReporter::statusOk(formatStatus, textLength > 0));

  receipts.core("numeric:function:unary", ofsl::numeric::unary(&core, OFSN_NUMERIC_OPERATION_NEGATE, OFSN_NUMERIC_TYPE_INT32, 7, &output) == OFSN_OK);
  const auto unaryStatus = ofsn_numeric_unary(context, OFSN_NUMERIC_OPERATION_NEGATE, OFSN_NUMERIC_TYPE_INT32, 7, &output);
  receipts.capi("numeric:function:unary", unaryStatus, ofstd::test::ReceiptReporter::statusOk(unaryStatus));

  ofsn_numeric_type_t resultType{};
  receipts.core("numeric:function:binary", ofsl::numeric::binary(&core, OFSN_NUMERIC_OPERATION_ADD, OFSN_NUMERIC_TYPE_INT32, 7, OFSN_NUMERIC_TYPE_INT32, 3, &resultType, &output) == OFSN_OK);
  const auto binaryStatus = ofsn_numeric_binary(context, OFSN_NUMERIC_OPERATION_ADD, OFSN_NUMERIC_TYPE_INT32, 7, OFSN_NUMERIC_TYPE_INT32, 3, &resultType, &output);
  receipts.capi("numeric:function:binary", binaryStatus, ofstd::test::ReceiptReporter::statusOk(binaryStatus, output == 10));

  std::int32_t order = 0;
  receipts.core("numeric:function:compare", ofsl::numeric::compare(&core, OFSN_NUMERIC_TYPE_INT32, 3, OFSN_NUMERIC_TYPE_INT32, 7, &order) == OFSN_OK);
  const auto compareStatus = ofsn_numeric_compare(context, OFSN_NUMERIC_TYPE_INT32, 3, OFSN_NUMERIC_TYPE_INT32, 7, &order);
  receipts.capi("numeric:function:compare", compareStatus, ofstd::test::ReceiptReporter::statusOk(compareStatus, order < 0));

  receipts.core("numeric:function:clamp", ofsl::numeric::clamp(&core, OFSN_NUMERIC_TYPE_INT32, 7, 0, 5, &output) == OFSN_OK);
  const auto clampStatus = ofsn_numeric_clamp(context, OFSN_NUMERIC_TYPE_INT32, 7, 0, 5, &output);
  receipts.capi("numeric:function:clamp", clampStatus, ofstd::test::ReceiptReporter::statusOk(clampStatus, output == 5));

  if (ofsn_numeric_destroy(context) != OFSN_OK) return 91;
  const auto result = receipts.finish("numeric");
  ofsn_free(parseText);
  ofsn_free(text);
  return result;
}
