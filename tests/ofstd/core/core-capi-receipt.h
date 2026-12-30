#ifndef OPENFSN_OFSL_TESTS_OFSTD_CORE_CORE_CAPI_RECEIPT_H_
#define OPENFSN_OFSL_TESTS_OFSTD_CORE_CORE_CAPI_RECEIPT_H_

#include <cstdio>
#include <thread>

#include "ofsn_status.h"

namespace ofstd::test {

struct DestroyRaceResult final {
  int first = -1;
  int second = -1;
};

template <typename Destroy>
DestroyRaceResult concurrentDestroy(Destroy destroy) {
  DestroyRaceResult result;
  std::thread first([&] { result.first = destroy(); });
  std::thread second([&] { result.second = destroy(); });
  first.join();
  second.join();
  return result;
}

inline int destroyRaceWinner(const DestroyRaceResult& result) {
  return result.first == OFSN_OK ? result.first : result.second;
}

inline int destroyRaceLoser(const DestroyRaceResult& result) {
  return result.first == OFSN_OK ? result.second : result.first;
}

inline bool destroyRaceSucceeded(const DestroyRaceResult& result) {
  return (result.first == OFSN_OK && result.second == OFSN_ERR_NOT_INITIALIZED)
      || (result.second == OFSN_OK && result.first == OFSN_ERR_NOT_INITIALIZED);
}

class ReceiptReporter final {
public:
  static bool statusOk(int status, bool observation = true) {
    return status == 0 && observation;
  }

  void core(const char* key, bool ok) {
    report(key, "core-direct", ok ? "success" : "specified-negative", ok ? 0 : -1, ok);
  }

  void capi(const char* key, int status, bool ok) {
    report(key, "direct-raw", ok ? "success" : "specified-negative", status, ok);
  }

  void capiNegative(const char* key, int status, int expected) {
    report(key, "direct-raw", "specified-negative", status, status == expected);
  }

  void lifecycle(const char* key, bool repeatedDestroyOk, bool useAfterDestroyOk, bool destroyRaceOk) {
    lifecycleCase(key, "repeated-destroy", repeatedDestroyOk);
    lifecycleCase(key, "use-after-destroy", useAfterDestroyOk);
    lifecycleCase(key, "destroy-race", destroyRaceOk);
  }

  int finish(const char* unit) const {
    std::printf("OFSTD_CORE_CAPI_RECEIPTS unit=%s cases=%d failures=%d\n", unit, cases_, failures_);
    return failures_ == 0 ? 0 : 1;
  }

private:
  void lifecycleCase(const char* key, const char* caseName, bool ok) {
    std::printf("OFSTD_RECEIPT id=lifecycle:%s:%s path=direct-raw outcome=success status=0 caseId=lifecycle:%s:%s ok=%d\n",
                key, caseName, key, caseName, ok ? 1 : 0);
    std::fflush(stdout);
    cases_ += 1;
    if (!ok) failures_ += 1;
  }

  void report(const char* key, const char* path, const char* outcome, int status, bool ok) {
    const char* prefix = path[0] == 'c' ? "core" : "capi-live";
    std::printf("OFSTD_RECEIPT id=%s:%s path=%s outcome=%s status=%d caseId=%s:%s ok=%d\n",
                prefix, key, path, outcome, status, prefix, key, ok ? 1 : 0);
    std::fflush(stdout);
    cases_ += 1;
    if (!ok) failures_ += 1;
  }

  int cases_ = 0;
  int failures_ = 0;
};

}  // namespace ofstd::test

#endif
