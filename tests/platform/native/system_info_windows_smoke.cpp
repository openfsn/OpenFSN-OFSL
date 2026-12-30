#include "system_info_windows.hpp"

#include <iostream>

int main() {
  ofsl::platform::pal::windows::WindowsSystemInfoProvider provider;
  ofsl::platform::pal::SystemInfo observation;
  if (provider.collect(nullptr) != OFSN_ERR_NULL_PTR) return 9;
  if (provider.collect(&observation) != OFSN_OK) return 1;
  if (provider.source() != ofsl::platform::pal::SystemInfoSource::WINDOWS) return 2;
  if (!observation.family || *observation.family != "Windows") return 3;
  if (!observation.name || observation.name->empty()) return 4;
  if (!observation.version || observation.version->empty()) return 5;
  if (!observation.buildNumber || observation.buildNumber->empty()) return 6;
  if (!observation.kernelName || *observation.kernelName != "NT") return 7;
  if (!observation.kernelVersion || observation.kernelVersion->empty()) return 8;
  std::cout << "P001_SYSTEM_INFO_WINDOWS_OK version=" << *observation.version
            << " build=" << *observation.buildNumber << '\n';
  return 0;
}
