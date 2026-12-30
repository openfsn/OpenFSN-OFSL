[[nodiscard]] std::string lowerAscii(std::string value) {
  std::transform(value.begin(), value.end(), value.begin(), [](unsigned char character) {
    return static_cast<char>(std::tolower(character));
  });
  return value;
}

[[nodiscard]] std::string trimAscii(std::string value) {
  const auto first = value.find_first_not_of(" \t");
  if (first == std::string::npos) return {};
  const auto last = value.find_last_not_of(" \t");
  return value.substr(first, last - first + 1);
}

[[nodiscard]] bool containsToken(std::string value, std::string_view expected) {
  std::size_t offset = 0;
  while (offset <= value.size()) {
    const auto comma = value.find(',', offset);
    const auto token = trimAscii(value.substr(offset,
        comma == std::string::npos ? std::string::npos : comma - offset));
    if (lowerAscii(token) == expected) return true;
    if (comma == std::string::npos) break;
    offset = comma + 1;
  }
  return false;
}

[[nodiscard]] std::array<std::uint8_t, 20> sha1(std::string_view input) {
  std::vector<std::uint8_t> message;
  message.reserve(input.size() + 72);
  for (const unsigned char character : input) message.push_back(character);
  const auto bitLength = static_cast<std::uint64_t>(message.size()) * 8U;
  message.push_back(0x80U);
  while ((message.size() % 64U) != 56U) message.push_back(0U);
  for (int shift = 56; shift >= 0; shift -= 8) {
    message.push_back(static_cast<std::uint8_t>((bitLength >> shift) & 0xffU));
  }
  std::uint32_t h0 = 0x67452301U;
  std::uint32_t h1 = 0xefcdab89U;
  std::uint32_t h2 = 0x98badcfeU;
  std::uint32_t h3 = 0x10325476U;
  std::uint32_t h4 = 0xc3d2e1f0U;
  for (std::size_t chunk = 0; chunk < message.size(); chunk += 64U) {
    std::array<std::uint32_t, 80> words{};
    for (std::size_t index = 0; index < 16U; ++index) {
      const auto position = chunk + index * 4U;
      words[index] = (static_cast<std::uint32_t>(message[position]) << 24U)
          | (static_cast<std::uint32_t>(message[position + 1U]) << 16U)
          | (static_cast<std::uint32_t>(message[position + 2U]) << 8U)
          | static_cast<std::uint32_t>(message[position + 3U]);
    }
    for (std::size_t index = 16U; index < words.size(); ++index) {
      words[index] = std::rotl(words[index - 3U] ^ words[index - 8U]
          ^ words[index - 14U] ^ words[index - 16U], 1);
    }
    auto a = h0;
    auto b = h1;
    auto c = h2;
    auto d = h3;
    auto e = h4;
    for (std::size_t index = 0; index < words.size(); ++index) {
      const std::uint32_t f = index < 20U ? (b & c) | ((~b) & d)
          : index < 40U ? b ^ c ^ d
          : index < 60U ? (b & c) | (b & d) | (c & d)
          : b ^ c ^ d;
      const std::uint32_t k = index < 20U ? 0x5a827999U
          : index < 40U ? 0x6ed9eba1U
          : index < 60U ? 0x8f1bbcdcU
          : 0xca62c1d6U;
      const auto temporary = std::rotl(a, 5) + f + e + k + words[index];
      e = d;
      d = c;
      c = std::rotl(b, 30);
      b = a;
      a = temporary;
    }
    h0 += a;
    h1 += b;
    h2 += c;
    h3 += d;
    h4 += e;
  }
  const std::array<std::uint32_t, 5> values{h0, h1, h2, h3, h4};
  std::array<std::uint8_t, 20> digest{};
  for (std::size_t index = 0; index < values.size(); ++index) {
    digest[index * 4U] = static_cast<std::uint8_t>(values[index] >> 24U);
    digest[index * 4U + 1U] = static_cast<std::uint8_t>(values[index] >> 16U);
    digest[index * 4U + 2U] = static_cast<std::uint8_t>(values[index] >> 8U);
    digest[index * 4U + 3U] = static_cast<std::uint8_t>(values[index]);
  }
  return digest;
}

[[nodiscard]] std::string base64(std::span<const std::uint8_t> input) {
  constexpr std::string_view alphabet =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  std::string output;
  output.reserve(((input.size() + 2U) / 3U) * 4U);
  for (std::size_t offset = 0; offset < input.size(); offset += 3U) {
    const auto remaining = input.size() - offset;
    const auto value = (static_cast<std::uint32_t>(input[offset]) << 16U)
        | (remaining > 1U ? static_cast<std::uint32_t>(input[offset + 1U]) << 8U : 0U)
        | (remaining > 2U ? static_cast<std::uint32_t>(input[offset + 2U]) : 0U);
    output.push_back(alphabet[(value >> 18U) & 0x3fU]);
    output.push_back(alphabet[(value >> 12U) & 0x3fU]);
    output.push_back(remaining > 1U ? alphabet[(value >> 6U) & 0x3fU] : '=');
    output.push_back(remaining > 2U ? alphabet[value & 0x3fU] : '=');
  }
  return output;
}

[[nodiscard]] std::string makeHandshakeKey() {
  std::random_device random;
  std::array<std::uint8_t, 16> bytes{};
  for (auto& value : bytes) value = static_cast<std::uint8_t>(random());
  return base64(bytes);
}
