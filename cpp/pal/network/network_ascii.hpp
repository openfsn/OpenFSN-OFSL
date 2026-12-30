#pragma once

#include <cctype>
#include <cstddef>
#include <string_view>

namespace ofsl::network::pal {

// 协议 token 只按 ASCII 比较，避免宿主 locale 改变解析结果。
[[nodiscard]] inline bool startsWithAsciiCaseInsensitive(
    std::string_view value,
    std::string_view prefix) {
  if (value.size() < prefix.size()) return false;
  for (std::size_t index = 0; index < prefix.size(); ++index) {
    if (std::tolower(static_cast<unsigned char>(value[index]))
        != std::tolower(static_cast<unsigned char>(prefix[index]))) {
      return false;
    }
  }
  return true;
}

}  // namespace ofsl::network::pal
