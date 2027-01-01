#include <Version.hpp>
#include <owners/crypto/stream/HashStream.hpp>
#include <ofsn_context.h>

#include <cstdint>
#include <cstdio>
#include <iostream>
#include <string>

int main() {
  const auto versionRes = openfsn::foundation::Version::get();
  if (!versionRes.ok()) {
    std::cerr << versionRes.name() << ": " << versionRes.message() << '\n';
    return 1;
  }
  std::cout << versionRes.value().outVersion << '\n';

  constexpr char kPermissions[] = "[\"crypto.hash\"]";
  ofsn_context_t* rawContext = nullptr;
  if (ofsn_context_create_from_json(
          reinterpret_cast<const uint8_t*>(kPermissions),
          sizeof(kPermissions) - 1U,
          &rawContext) != OFSN_OK
      || rawContext == nullptr) {
    ofsn_context_destroy(rawContext);
    std::cerr << "无法创建 crypto context\n";
    return 1;
  }
  const openfsn::OfslContext context(rawContext);
  auto hashRes = openfsn::crypto::stream::HashStream::create(context, "SHA-256", 0U);
  if (!hashRes.ok()) {
    ofsn_context_destroy(rawContext);
    std::cerr << hashRes.name() << ": " << hashRes.message() << '\n';
    return 1;
  }
  auto& hash = hashRes.value();
  const uint8_t partA[] = {'a'};
  const uint8_t partBC[] = {'b', 'c'};
  const auto up1 = hash.update(context, openfsn::ByteSpan(partA, sizeof(partA)));
  const auto up2 = up1.ok() ? hash.update(context, openfsn::ByteSpan(partBC, sizeof(partBC))) : up1;
  const auto digestRes = up2.ok() ? hash.digest(context) : openfsn::Result<openfsn::Bytes>::failure(up2.error());
  hash.dispose();
  ofsn_context_destroy(rawContext);
  if (!digestRes.ok()) {
    std::cerr << digestRes.name() << ": " << digestRes.message() << '\n';
    return 1;
  }

  static constexpr char kHex[] = "0123456789abcdef";
  std::string digestHex;
  digestHex.reserve(digestRes.value().size() * 2U);
  for (const uint8_t byte : digestRes.value()) {
    digestHex.push_back(kHex[(byte >> 4U) & 0x0fU]);
    digestHex.push_back(kHex[byte & 0x0fU]);
  }
  if (digestHex != "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad") {
    std::cerr << "SHA256 分块摘要不符合已知向量\n";
    return 1;
  }
  std::cout << digestHex << '\n';
  return 0;
}
