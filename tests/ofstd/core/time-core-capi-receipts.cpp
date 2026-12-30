#include <cstdint>

#include "core-capi-receipt.h"
#include "cpp/c_api/ofsn_time.h"
#include "cpp/core/time/time_core.h"

int main() {
  ofstd::test::ReceiptReporter receipts;
  ofsl::time::TimeCore core;
  ofsn_time_t* context = nullptr;
  if (ofsn_time_create(&context) != OFSN_OK || context == nullptr) return 90;
  std::int64_t seconds = 0;
  std::int32_t nanoseconds = 0;
  std::int32_t order = 0;
  std::uint64_t high = 0;
  std::uint64_t low = 0;

  receipts.core("time:function:durationNormalize", ofsl::time::durationNormalize(&core, 1, -1, &seconds, &nanoseconds) == OFSN_OK && seconds == 0 && nanoseconds == 999999999);
  auto status = ofsn_time_duration_normalize(context, 1, -1, &seconds, &nanoseconds);
  receipts.capi("time:function:durationNormalize", status, ofstd::test::ReceiptReporter::statusOk(status, seconds == 0 && nanoseconds == 999999999));

  receipts.core("time:function:durationCompare", ofsl::time::durationCompare(&core, 1, 0, 2, 0, &order) == OFSN_OK && order < 0);
  status = ofsn_time_duration_compare(context, 1, 0, 2, 0, &order);
  receipts.capi("time:function:durationCompare", status, ofstd::test::ReceiptReporter::statusOk(status, order < 0));

  receipts.core("time:function:durationAdd", ofsl::time::durationAdd(&core, 1, 0, 2, 0, &seconds, &nanoseconds) == OFSN_OK && seconds == 3);
  status = ofsn_time_duration_add(context, 1, 0, 2, 0, &seconds, &nanoseconds);
  receipts.capi("time:function:durationAdd", status, ofstd::test::ReceiptReporter::statusOk(status, seconds == 3));

  receipts.core("time:function:durationSubtract", ofsl::time::durationSubtract(&core, 3, 0, 2, 0, &seconds, &nanoseconds) == OFSN_OK && seconds == 1);
  status = ofsn_time_duration_subtract(context, 3, 0, 2, 0, &seconds, &nanoseconds);
  receipts.capi("time:function:durationSubtract", status, ofstd::test::ReceiptReporter::statusOk(status, seconds == 1));

  std::int64_t converted = 0;
  receipts.core("time:function:durationConvert", ofsl::time::durationConvert(&core, 1, 0, OFSN_TIME_TIME_UNIT_MILLISECOND, OFSN_TIME_TIME_ROUNDING_TOWARD_ZERO, &converted) == OFSN_OK && converted == 1000);
  status = ofsn_time_duration_convert(context, 1, 0, OFSN_TIME_TIME_UNIT_MILLISECOND, OFSN_TIME_TIME_ROUNDING_TOWARD_ZERO, &converted);
  receipts.capi("time:function:durationConvert", status, ofstd::test::ReceiptReporter::statusOk(status, converted == 1000));

  if (ofsl::time::clockGetTime(&core, OFSN_TIME_CLOCK_KIND_WALL, &seconds, &nanoseconds, &high, &low) != OFSN_OK) return 91;
  std::int64_t cSeconds = 0;
  std::int32_t cNanoseconds = 0;
  std::uint64_t cHigh = 0;
  std::uint64_t cLow = 0;
  const auto clockStatus = ofsn_time_clock_get_time(context, OFSN_TIME_CLOCK_KIND_WALL, &cSeconds, &cNanoseconds, &cHigh, &cLow);
  if (clockStatus != OFSN_OK) return 92;
  receipts.core("time:function:instantCompare", ofsl::time::instantCompare(&core, OFSN_TIME_CLOCK_KIND_WALL, seconds, nanoseconds, high, low, OFSN_TIME_CLOCK_KIND_WALL, seconds + 1, nanoseconds, high, low, &order) == OFSN_OK && order < 0);
  status = ofsn_time_instant_compare(context, OFSN_TIME_CLOCK_KIND_WALL, cSeconds, cNanoseconds, cHigh, cLow, OFSN_TIME_CLOCK_KIND_WALL, cSeconds + 1, cNanoseconds, cHigh, cLow, &order);
  receipts.capi("time:function:instantCompare", status, ofstd::test::ReceiptReporter::statusOk(status, order < 0));

  std::int32_t kind = 0;
  receipts.core("time:function:instantAddDuration", ofsl::time::instantAddDuration(&core, OFSN_TIME_CLOCK_KIND_WALL, seconds, nanoseconds, high, low, 1, 0, &kind, &seconds, &nanoseconds, &high, &low) == OFSN_OK);
  status = ofsn_time_instant_add_duration(context, OFSN_TIME_CLOCK_KIND_WALL, cSeconds, cNanoseconds, cHigh, cLow, 1, 0, &kind, &cSeconds, &cNanoseconds, &cHigh, &cLow);
  receipts.capi("time:function:instantAddDuration", status, ofstd::test::ReceiptReporter::statusOk(status, kind == OFSN_TIME_CLOCK_KIND_WALL));

  receipts.core("time:function:instantSubtractDuration", ofsl::time::instantSubtractDuration(&core, OFSN_TIME_CLOCK_KIND_WALL, seconds, nanoseconds, high, low, 1, 0, &kind, &seconds, &nanoseconds, &high, &low) == OFSN_OK);
  status = ofsn_time_instant_subtract_duration(context, OFSN_TIME_CLOCK_KIND_WALL, cSeconds, cNanoseconds, cHigh, cLow, 1, 0, &kind, &cSeconds, &cNanoseconds, &cHigh, &cLow);
  receipts.capi("time:function:instantSubtractDuration", status, ofstd::test::ReceiptReporter::statusOk(status, kind == OFSN_TIME_CLOCK_KIND_WALL));

  receipts.core("time:function:instantDifference", ofsl::time::instantDifference(&core, OFSN_TIME_CLOCK_KIND_WALL, seconds, nanoseconds, high, low, OFSN_TIME_CLOCK_KIND_WALL, seconds + 1, nanoseconds, high, low, &seconds, &nanoseconds) == OFSN_OK);
  status = ofsn_time_instant_difference(context, OFSN_TIME_CLOCK_KIND_WALL, cSeconds, cNanoseconds, cHigh, cLow, OFSN_TIME_CLOCK_KIND_WALL, cSeconds + 1, cNanoseconds, cHigh, cLow, &seconds, &nanoseconds);
  receipts.capi("time:function:instantDifference", status, ofstd::test::ReceiptReporter::statusOk(status));

  receipts.core("time:function:clockGetTime", true);
  receipts.capi("time:function:clockGetTime", clockStatus, ofstd::test::ReceiptReporter::statusOk(clockStatus));

  std::int32_t supported = 0;
  std::uint64_t version = 0;
  receipts.core("time:function:clockGetInfo", ofsl::time::clockGetInfo(&core, OFSN_TIME_CLOCK_KIND_WALL, &supported, &seconds, &nanoseconds, &version) == OFSN_OK && supported == 1);
  status = ofsn_time_clock_get_info(context, OFSN_TIME_CLOCK_KIND_WALL, &supported, &seconds, &nanoseconds, &version);
  receipts.capi("time:function:clockGetInfo", status, ofstd::test::ReceiptReporter::statusOk(status, supported == 1));

  if (ofsn_time_destroy(context) != OFSN_OK) return 93;
  return receipts.finish("time");
}
