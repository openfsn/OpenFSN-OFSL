#include <Version.hpp>
#include <owners/hash/SHA256Context.hpp>
#include <iostream>
#include <stdexcept>
#include <vector>

int main() {
  try {
    std::cout << openfsn::foundation::Version::get().outVersion << '\n';
    auto hash = openfsn::crypto::hash::SHA256Context::create();
    hash.update(std::vector<std::uint8_t>{'a'});
    hash.update(std::vector<std::uint8_t>{'b', 'c'});
    const auto digest = hash.digestHex();
    if (digest != "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad") {
      throw std::runtime_error("SHA256 分块摘要不符合已知向量");
    }
    std::cout << digest << '\n';
    return 0;
  } catch (const std::exception& error) {
    std::cerr << error.what() << '\n';
    return 1;
  }
}
