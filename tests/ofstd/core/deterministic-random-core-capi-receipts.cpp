#include <cstdint>

#include "core-capi-receipt.h"
#include "ofsn_alloc.h"
#include "cpp/c_api/ofsn_deterministic_random.h"
#include "cpp/core/deterministic_random/deterministic_random_core.h"

int main() {
  ofstd::test::ReceiptReporter receipts;
  ofsl::deterministic_random::DeterministicRandomCore core;
  const auto coreEngine = core.engineCreate(OFSN_DETERMINISTIC_RANDOM_DETERMINISTIC_RANDOM_ALGORITHM_MT19937_64_V1, 7);
  ofsn_deterministic_random_t* context = nullptr;
  ofsn_deterministic_random_engine_t* engine = nullptr;
  if (ofsn_deterministic_random_create(&context) != OFSN_OK || context == nullptr) return 90;
  const auto createStatus = ofsn_deterministic_random_engine_create(context, OFSN_DETERMINISTIC_RANDOM_DETERMINISTIC_RANDOM_ALGORITHM_MT19937_64_V1, 7, &engine);
  if (createStatus != OFSN_OK || engine == nullptr) return 91;

  receipts.core("deterministic_random:function:engineCreate", coreEngine != 0);
  receipts.capi("deterministic_random:function:engineCreate", createStatus, ofstd::test::ReceiptReporter::statusOk(createStatus));

  core.engineDestroy(coreEngine);
  receipts.core("deterministic_random:function:engineDestroy", true);
  const auto destroyEngineStatus = ofsn_deterministic_random_engine_destroy(context, engine);
  receipts.capi("deterministic_random:function:engineDestroy", destroyEngineStatus, ofstd::test::ReceiptReporter::statusOk(destroyEngineStatus));

  const auto coreLiveEngine = core.engineCreate(OFSN_DETERMINISTIC_RANDOM_DETERMINISTIC_RANDOM_ALGORITHM_MT19937_64_V1, 9);
  if (ofsn_deterministic_random_engine_create(context, OFSN_DETERMINISTIC_RANDOM_DETERMINISTIC_RANDOM_ALGORITHM_MT19937_64_V1, 9, &engine) != OFSN_OK) return 92;
  auto* bytes = static_cast<std::uint8_t*>(ofsn_alloc(8));
  if (bytes == nullptr) return 92;
  std::uint64_t length = 0;
  receipts.core("deterministic_random:function:engineFillBytes", ofsl::deterministic_random::engineFillBytes(&core, coreLiveEngine, 4, bytes, 8, &length) == OFSN_OK && length == 4);
  const auto fillStatus = ofsn_deterministic_random_engine_fill_bytes(context, engine, 4, bytes, 8, &length);
  receipts.capi("deterministic_random:function:engineFillBytes", fillStatus, ofstd::test::ReceiptReporter::statusOk(fillStatus, length == 4));

  std::uint64_t value = 0;
  receipts.core("deterministic_random:function:engineNextUint64", ofsl::deterministic_random::engineNextUint64(&core, coreLiveEngine, &value) == OFSN_OK);
  const auto nextStatus = ofsn_deterministic_random_engine_next_uint64(context, engine, &value);
  receipts.capi("deterministic_random:function:engineNextUint64", nextStatus, ofstd::test::ReceiptReporter::statusOk(nextStatus));

  std::int32_t algorithm = 0;
  receipts.core("deterministic_random:function:engineGetAlgorithm", ofsl::deterministic_random::engineGetAlgorithm(&core, coreLiveEngine, &algorithm) == OFSN_OK && algorithm == OFSN_DETERMINISTIC_RANDOM_DETERMINISTIC_RANDOM_ALGORITHM_MT19937_64_V1);
  ofsn_deterministic_random_deterministic_random_algorithm_t capiAlgorithm = 0;
  const auto algorithmStatus = ofsn_deterministic_random_engine_get_algorithm(context, engine, &capiAlgorithm);
  receipts.capi("deterministic_random:function:engineGetAlgorithm", algorithmStatus, ofstd::test::ReceiptReporter::statusOk(algorithmStatus, capiAlgorithm == OFSN_DETERMINISTIC_RANDOM_DETERMINISTIC_RANDOM_ALGORITHM_MT19937_64_V1));

  const auto destroyRace = ofstd::test::concurrentDestroy([&] {
    return ofsn_deterministic_random_engine_destroy(context, engine);
  });
  const auto lifecycleDestroyStatus = ofstd::test::destroyRaceWinner(destroyRace);
  const auto repeatedDestroyStatus = ofstd::test::destroyRaceLoser(destroyRace);
  const auto useAfterDestroyStatus = ofsn_deterministic_random_engine_get_algorithm(context, engine, &capiAlgorithm);
  receipts.lifecycle("deterministic_random:resource:Engine",
                     lifecycleDestroyStatus == OFSN_OK && repeatedDestroyStatus == OFSN_ERR_NOT_INITIALIZED,
                     lifecycleDestroyStatus == OFSN_OK && useAfterDestroyStatus == OFSN_ERR_NOT_INITIALIZED,
                     ofstd::test::destroyRaceSucceeded(destroyRace));
  if (ofsn_deterministic_random_destroy(context) != OFSN_OK) return 94;
  const auto result = receipts.finish("deterministic_random");
  ofsn_free(bytes);
  return result;
}
