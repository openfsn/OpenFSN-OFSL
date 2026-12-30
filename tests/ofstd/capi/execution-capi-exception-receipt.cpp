#include "cpp/c_api/ofsn_execution.h"

#include <cstdint>
#include <cstdio>
#include <stdexcept>

namespace {

ofsn_status_t throwingCallback(void*, std::int32_t, std::uint64_t, const std::uint8_t*, std::uint64_t,
                               std::int32_t*, std::uint64_t*, std::uint8_t**, std::uint64_t*) {
  throw std::runtime_error("注入 C ABI callback 异常");
}

bool isOk(ofsn_status_t status) {
  return status == OFSN_OK;
}

}  // namespace

int main() {
  ofsn_execution_t* context = nullptr;
  ofsn_execution_callback_t* callback = nullptr;
  ofsn_execution_cancellation_token_t* token = nullptr;
  ofsn_execution_executor_t* executor = nullptr;
  ofsn_execution_task_t* task = nullptr;
  ofsn_execution_future_t* future = nullptr;
  const std::uint8_t input[]{1, 2, 3};

  if (!isOk(ofsn_execution_create(&context))
      || !isOk(ofsn_execution_callback_register(context, throwingCallback, nullptr, nullptr, &callback))
      || !isOk(ofsn_execution_cancellation_token_create(context, &token))
      || !isOk(ofsn_execution_executor_create(context, 1, 0, &executor))
      || !isOk(ofsn_execution_task_submit(context, executor, callback, token, 1, 2, input, sizeof(input), &task))
      || !isOk(ofsn_execution_future_create(context, task, &future))) {
    (void)ofsn_execution_destroy(context);
    return 1;
  }

  std::int32_t ran = 0;
  if (!isOk(ofsn_execution_executor_run_one(context, executor, &ran)) || ran != 1) {
    (void)ofsn_execution_destroy(context);
    return 1;
  }
  std::uint64_t required = 0;
  const auto status = ofsn_execution_future_take_result(context, future, nullptr, 0, &required);
  const bool callbackExceptionMapped = status == OFSN_ERR_INTERNAL;
  std::printf("OFSTD_RECEIPT id=requirement:execution-capi:callback-exception path=direct-raw outcome=specified-negative status=%d caseId=requirement:execution-capi:callback-exception ok=%d\n",
              static_cast<int>(status), callbackExceptionMapped ? 1 : 0);

  const bool cleanupOk = isOk(ofsn_execution_future_destroy(context, future))
      && isOk(ofsn_execution_task_destroy(context, task))
      && isOk(ofsn_execution_cancellation_token_destroy(context, token))
      && isOk(ofsn_execution_executor_shutdown(context, executor))
      && isOk(ofsn_execution_executor_destroy(context, executor))
      && isOk(ofsn_execution_callback_unregister(context, callback))
      && isOk(ofsn_execution_destroy(context));
  return callbackExceptionMapped && cleanupOk ? 0 : 1;
}
