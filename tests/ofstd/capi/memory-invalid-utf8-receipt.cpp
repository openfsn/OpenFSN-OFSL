#include "cpp/c_api/ofsn_text_codec.h"

#include <cstdint>
#include <cstdio>

int main() {
  const std::uint8_t malformedSurrogate[] = {0xedU, 0xa0U, 0x80U};
  std::uint64_t packed = 0xfeedfacecafebeefULL;
  const auto status = ofsn_memory_utf8_decode(malformedSurrogate, sizeof(malformedSurrogate), 0, &packed);
  const bool ok = status == OFSN_ERR_INVALID_ARG && packed == 0xfeedfacecafebeefULL;
  std::printf("OFSTD_RECEIPT id=requirement:memory-invalid-utf8:capi path=direct-raw outcome=specified-negative status=%d caseId=requirement:memory-invalid-utf8:capi ok=%d\n", static_cast<int>(status), ok ? 1 : 0);
  return ok ? 0 : 1;
}
