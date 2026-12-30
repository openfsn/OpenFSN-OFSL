#include <cstdint>

#include "core-capi-receipt.h"
#include "cpp/c_api/ofsn_atomic.h"
#include "cpp/core/atomic/atomic_core.h"

int main() {
  ofstd::test::ReceiptReporter receipts;
  ofsl::atomic::AtomicCore core;
  const auto coreValue = core.valueCreate(OFSN_ATOMIC_TYPE_UINT64, 1);
  ofsn_atomic_t* context = nullptr;
  ofsn_atomic_value_t* value = nullptr;
  if (ofsn_atomic_create(&context) != OFSN_OK || context == nullptr) return 90;
  const auto createStatus = ofsn_atomic_value_create(context, OFSN_ATOMIC_TYPE_UINT64, 1, &value);
  if (createStatus != OFSN_OK || value == nullptr) return 91;

  receipts.core("atomic:function:valueCreate", coreValue != 0);
  receipts.capi("atomic:function:valueCreate", createStatus, ofstd::test::ReceiptReporter::statusOk(createStatus));

  std::uint64_t output = 0;
  receipts.core("atomic:function:valueLoad", ofsl::atomic::valueLoad(&core, coreValue, OFSN_ATOMIC_MEMORY_ORDER_SEQUENTIALLY_CONSISTENT, &output) == OFSN_OK && output == 1);
  auto status = ofsn_atomic_value_load(context, value, OFSN_ATOMIC_MEMORY_ORDER_SEQUENTIALLY_CONSISTENT, &output);
  receipts.capi("atomic:function:valueLoad", status, ofstd::test::ReceiptReporter::statusOk(status, output == 1));

  receipts.core("atomic:function:valueStore", ofsl::atomic::valueStore(&core, coreValue, 3, OFSN_ATOMIC_MEMORY_ORDER_SEQUENTIALLY_CONSISTENT) == OFSN_OK);
  status = ofsn_atomic_value_store(context, value, 3, OFSN_ATOMIC_MEMORY_ORDER_SEQUENTIALLY_CONSISTENT);
  receipts.capi("atomic:function:valueStore", status, ofstd::test::ReceiptReporter::statusOk(status));

  receipts.core("atomic:function:valueExchange", ofsl::atomic::valueExchange(&core, coreValue, 5, OFSN_ATOMIC_MEMORY_ORDER_SEQUENTIALLY_CONSISTENT, &output) == OFSN_OK && output == 3);
  status = ofsn_atomic_value_exchange(context, value, 5, OFSN_ATOMIC_MEMORY_ORDER_SEQUENTIALLY_CONSISTENT, &output);
  receipts.capi("atomic:function:valueExchange", status, ofstd::test::ReceiptReporter::statusOk(status, output == 3));

  std::int32_t exchanged = 0;
  receipts.core("atomic:function:valueCompareExchange", ofsl::atomic::valueCompareExchange(&core, coreValue, 5, 7, OFSN_ATOMIC_MEMORY_ORDER_SEQUENTIALLY_CONSISTENT, OFSN_ATOMIC_MEMORY_ORDER_SEQUENTIALLY_CONSISTENT, &output, &exchanged) == OFSN_OK && exchanged == 1);
  status = ofsn_atomic_value_compare_exchange(context, value, 5, 7, OFSN_ATOMIC_MEMORY_ORDER_SEQUENTIALLY_CONSISTENT, OFSN_ATOMIC_MEMORY_ORDER_SEQUENTIALLY_CONSISTENT, &output, &exchanged);
  receipts.capi("atomic:function:valueCompareExchange", status, ofstd::test::ReceiptReporter::statusOk(status, exchanged == 1));

  receipts.core("atomic:function:valueFetchCalculate", ofsl::atomic::valueFetchCalculate(&core, coreValue, OFSN_ATOMIC_FETCH_OPERATION_ADD, 2, OFSN_ATOMIC_MEMORY_ORDER_SEQUENTIALLY_CONSISTENT, &output) == OFSN_OK && output == 7);
  status = ofsn_atomic_value_fetch_calculate(context, value, OFSN_ATOMIC_FETCH_OPERATION_ADD, 2, OFSN_ATOMIC_MEMORY_ORDER_SEQUENTIALLY_CONSISTENT, &output);
  receipts.capi("atomic:function:valueFetchCalculate", status, ofstd::test::ReceiptReporter::statusOk(status, output == 7));

  core.valueDestroy(coreValue);
  receipts.core("atomic:function:valueDestroy", true);
  const auto destroyRace = ofstd::test::concurrentDestroy([&] { return ofsn_atomic_value_destroy(context, value); });
  const auto destroyStatus = destroyRace.first == OFSN_OK ? destroyRace.first : destroyRace.second;
  const auto repeatedDestroyStatus = destroyRace.first == OFSN_OK ? destroyRace.second : destroyRace.first;
  receipts.capi("atomic:function:valueDestroy", destroyStatus, ofstd::test::ReceiptReporter::statusOk(destroyStatus));
  const auto useAfterDestroyStatus = ofsn_atomic_value_load(
      context, value, OFSN_ATOMIC_MEMORY_ORDER_SEQUENTIALLY_CONSISTENT, &output);
  receipts.lifecycle("atomic:resource:Value",
                     destroyStatus == OFSN_OK && repeatedDestroyStatus == OFSN_ERR_NOT_INITIALIZED,
                     destroyStatus == OFSN_OK && useAfterDestroyStatus == OFSN_ERR_NOT_INITIALIZED,
                     (destroyRace.first == OFSN_OK && destroyRace.second == OFSN_ERR_NOT_INITIALIZED)
                         || (destroyRace.second == OFSN_OK && destroyRace.first == OFSN_ERR_NOT_INITIALIZED));
  if (ofsn_atomic_destroy(context) != OFSN_OK) return 92;
  return receipts.finish("atomic");
}
