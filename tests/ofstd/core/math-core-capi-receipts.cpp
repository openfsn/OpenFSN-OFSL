#include <cstdint>

#include "core-capi-receipt.h"
#include "cpp/c_api/ofsn_math.h"
#include "cpp/core/math/math_core.h"

int main() {
  ofstd::test::ReceiptReporter receipts;
  ofsl::math::MathCore core;
  std::uint64_t output = 0;
  ofsn_math_t* context = nullptr;
  if (ofsn_math_create(&context) != OFSN_OK || context == nullptr) return 90;

  receipts.core("math:function:unary", ofsl::math::unary(&core, OFSN_MATH_OPERATION_FLOOR, OFSN_MATH_TYPE_FLOAT32, 0x3fc00000U, &output) == OFSN_OK);
  const auto status = ofsn_math_unary(context, OFSN_MATH_OPERATION_FLOOR, OFSN_MATH_TYPE_FLOAT32, 0x3fc00000U, &output);
  receipts.capi("math:function:unary", status, ofstd::test::ReceiptReporter::statusOk(status, output == 0x3f800000U));
  if (ofsn_math_destroy(context) != OFSN_OK) return 91;
  return receipts.finish("math");
}
