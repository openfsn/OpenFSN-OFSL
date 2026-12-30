#include "ram_info_windows.hpp"

#include <array>
#include <iostream>

int main() {
  ofsl::hardware::pal::windows::WindowsRAMInfoProvider provider;
  ofsl::hardware::pal::RAMInfoObservation observation;
  if (provider.collect(nullptr) != OFSN_ERR_NULL_PTR) return 9;
  if (provider.collect(&observation) != OFSN_OK) return 1;
  if (provider.source() != ofsl::hardware::pal::RAMInfoSource::WINDOWS) return 2;
  if (!observation.data.installedBytes || *observation.data.installedBytes == 0) return 3;
  if (!observation.data.usableBytes || *observation.data.usableBytes == 0) return 4;
  if (!observation.data.availableBytes || *observation.data.availableBytes == 0) return 5;
  if (!observation.data.swapTotalBytes || !observation.data.swapFreeBytes) return 6;
  if (*observation.data.availableBytes > *observation.data.usableBytes) return 7;
  if (*observation.data.usableBytes > *observation.data.installedBytes) return 8;
  if (*observation.data.swapFreeBytes > *observation.data.swapTotalBytes) return 10;
  if (observation.invalidSource != std::array<bool, 5>{}) return 11;
  std::cout << "P006_RAM_INFO_WINDOWS_OK\n";
  return 0;
}
