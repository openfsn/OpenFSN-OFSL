#include "ofsn_abi.h"
#include "Foundation.hpp"

#include <cstdint>
#include <cstdio>

int main() {
  ofsn_version_t rawVersion = 0;
  if (ofsn_abi_get_version(&rawVersion) != OFSN_OK) return 1;
  if (rawVersion != OFSN_ABI_VERSION) return 2;
  const auto versionRes = openfsn::foundation::Version::get();
  if (!versionRes.ok() || versionRes.value().outVersion != rawVersion) return 3;
  uint8_t randomBytes[16]{};
  if (!openfsn::foundation::SecureRandom::fill(randomBytes, sizeof(randomBytes)).ok()) return 4;
  std::printf("[demo:cpp] PASS path=installed-sdk c-abi=ok native=ok abi=%llu\n",
              static_cast<unsigned long long>(rawVersion));
  return 0;
}
