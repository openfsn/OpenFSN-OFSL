#include "ofsn_abi.h"
#include "Foundation.hpp"

#include <cstdint>
#include <cstdio>

int main() {
  ofsn_version_t rawVersion = 0;
  if (ofsn_abi_get_version(&rawVersion) != OFSN_OK) return 1;
  if (rawVersion != OFSN_ABI_VERSION) return 2;
  if (OpenFSN::OFSL::Foundation::abiVersion() != rawVersion) return 3;
  if (OpenFSN::OFSL::Foundation::randomBytes(16).size() != 16) return 4;
  std::printf("[demo:cpp] PASS path=installed-sdk c-abi=ok native=ok abi=%llu\\n",
              static_cast<unsigned long long>(rawVersion));
  return 0;
}
