#include "ofsn_binary.h"
#include "ofsn_collections.h"
#include "ofsn_memory_buffer.h"
#include "ofsn_numeric.h"
#include "ofsn_status.h"
#include "ofsn_text_codec.h"

#include <algorithm>
#include <array>
#include <cstdint>
#include <cstdio>
#include <fstream>
#include <limits>
#include <string>
#include <string_view>
#include <vector>

namespace {

struct Generator final {
  std::uint64_t state;

  std::uint64_t next() {
    state ^= state << 7U;
    state ^= state >> 9U;
    state ^= state << 8U;
    return state;
  }
};

using Bytes = std::vector<std::uint8_t>;

std::uint64_t statusFailures = 0;

std::uint64_t parseUnsigned(std::string_view value) {
  std::uint64_t result = 0;
  for (const auto character : value) {
    if (character < '0' || character > '9') return 0;
    result = result * 10U + static_cast<std::uint64_t>(character - '0');
  }
  return result;
}

bool parseHex(std::string_view value, Bytes& output) {
  output.clear();
  if ((value.size() % 2U) != 0U) return false;
  for (std::size_t index = 0; index < value.size(); index += 2U) {
    const auto high = value[index];
    const auto low = value[index + 1U];
    const auto hex = [](char character) -> int {
      if (character >= '0' && character <= '9') return character - '0';
      if (character >= 'a' && character <= 'f') return character - 'a' + 10;
      if (character >= 'A' && character <= 'F') return character - 'A' + 10;
      return -1;
    };
    const auto highValue = hex(high);
    const auto lowValue = hex(low);
    if (highValue < 0 || lowValue < 0) return false;
    output.push_back(static_cast<std::uint8_t>((highValue << 4) | lowValue));
  }
  return true;
}

std::vector<Bytes> readCorpus(const char* path) {
  std::ifstream input(path, std::ios::binary);
  if (!input) return {};
  std::vector<Bytes> corpus;
  std::string line;
  while (std::getline(input, line)) {
    Bytes value;
    if (!parseHex(line, value)) return {};
    corpus.push_back(std::move(value));
  }
  return corpus;
}

std::vector<Bytes> parseCorpusArgument(std::string_view value) {
  std::vector<Bytes> corpus;
  std::size_t start = 0;
  while (start <= value.size()) {
    const auto end = value.find('|', start);
    const auto part = value.substr(start, end == std::string_view::npos ? value.size() - start : end - start);
    Bytes parsed;
    if (!parseHex(part, parsed)) return {};
    corpus.push_back(std::move(parsed));
    if (end == std::string_view::npos) break;
    start = end + 1U;
  }
  return corpus;
}

const std::uint8_t* dataOrNull(const Bytes& bytes) {
  return bytes.empty() ? nullptr : bytes.data();
}

std::uint64_t readU64(const Bytes& bytes, std::size_t offset) {
  std::uint64_t result = 0;
  for (std::size_t index = 0; index < sizeof(result); ++index) {
    result |= static_cast<std::uint64_t>(bytes[(offset + index) % bytes.size()]) << (index * 8U);
  }
  return result;
}

void absorb(std::uint64_t& digest, std::int32_t value) {
  digest ^= static_cast<std::uint64_t>(static_cast<std::int64_t>(value));
  digest *= UINT64_C(1099511628211);
}

void absorb(std::uint64_t& digest, std::uint64_t value) {
  digest ^= value;
  digest *= UINT64_C(1099511628211);
}

bool knownStatus(ofsn_status_t status) {
  switch (status) {
    case OFSN_OK:
    case OFSN_ERR_NULL_PTR:
    case OFSN_ERR_INVALID_ARG:
    case OFSN_ERR_BUFFER_TOO_SMALL:
    case OFSN_ERR_NOT_INITIALIZED:
    case OFSN_ERR_NOT_SUPPORTED:
    case OFSN_ERR_RESOURCE_EXHAUSTED:
    case OFSN_ERR_BUSY:
    case OFSN_ERR_TIMEOUT:
    case OFSN_ERR_PERMISSION_DENIED:
    case OFSN_ERR_INTERNAL:
      return true;
    default:
      return false;
  }
}

void absorbStatus(std::uint64_t& digest, ofsn_status_t status) {
  absorb(digest, static_cast<std::int32_t>(status));
  if (!knownStatus(status)) ++statusFailures;
}

void absorbBytes(std::uint64_t& digest, const std::uint8_t* data, std::uint64_t length) {
  absorb(digest, length);
  for (std::uint64_t index = 0; index < length; ++index) absorb(digest, data[index]);
}

std::uint64_t boundedCapacity(Generator& generator, std::size_t size) {
  return generator.next() % (static_cast<std::uint64_t>(size) + 1U);
}

void fuzzMemory(const Bytes& input, Generator& generator, std::uint64_t& digest) {
  std::array<std::uint8_t, 512> output{};
  std::uint64_t length = UINT64_C(0xdeadbeef);
  absorbStatus(digest, ofsn_memory_bytes_copy(dataOrNull(input), input.size(), output.data(), boundedCapacity(generator, output.size()), &length));
  absorb(digest, length);
  absorbStatus(digest, ofsn_memory_bytes_move(dataOrNull(input), input.size(), output.data(), boundedCapacity(generator, output.size()), &length));
  absorbStatus(digest, ofsn_memory_bytes_fill(generator.next() % 300U, generator.next() & 0xffU, output.data(), boundedCapacity(generator, output.size()), &length));

  std::int32_t comparison = 0;
  absorbStatus(digest, ofsn_memory_bytes_compare(dataOrNull(input), input.size(), dataOrNull(input), input.size(), &comparison));
  absorb(digest, comparison);
  absorbStatus(digest, ofsn_memory_bytes_equal(dataOrNull(input), input.size(), dataOrNull(input), input.size(), &comparison));
  absorb(digest, comparison);
  std::uint64_t foundOffset = 0;
  absorbStatus(digest, ofsn_memory_bytes_find(dataOrNull(input), input.size(), dataOrNull(input), input.size(), generator.next() % 300U, &comparison, &foundOffset));
  absorb(digest, foundOffset);

  ofsn_memory_buffer_t* buffer = nullptr;
  const auto maxSize = generator.next() % 300U;
  absorbStatus(digest, ofsn_memory_buffer_create(maxSize, &buffer));
  if (buffer != nullptr) {
    absorbStatus(digest, ofsn_memory_buffer_set(buffer, dataOrNull(input), input.size()));
    absorbStatus(digest, ofsn_memory_buffer_append(buffer, dataOrNull(input), input.size()));
    absorbStatus(digest, ofsn_memory_buffer_insert(buffer, generator.next() % 300U, dataOrNull(input), input.size()));
    absorbStatus(digest, ofsn_memory_buffer_erase(buffer, generator.next() % 300U, generator.next() % 300U));
    absorbStatus(digest, ofsn_memory_buffer_resize(buffer, generator.next() % 300U, generator.next() & 0xffU));
    absorbStatus(digest, ofsn_memory_buffer_read(buffer, generator.next() % 300U, generator.next() % 300U, output.data(), boundedCapacity(generator, output.size()), &length));
    absorb(digest, length);
    absorbStatus(digest, ofsn_memory_buffer_destroy(buffer));
  }

  absorbStatus(digest, ofsn_memory_utf8_validate(dataOrNull(input), input.size(), generator.next() % 3U));
  absorbStatus(digest, ofsn_memory_utf8_is_ascii(dataOrNull(input), input.size(), &comparison));
  absorb(digest, comparison);
  absorbStatus(digest, ofsn_memory_utf8_code_point_count_get(dataOrNull(input), input.size(), &length));
  absorb(digest, length);
  absorbStatus(digest, ofsn_memory_utf8_decode(dataOrNull(input), input.size(), generator.next() % 300U, &length));
  absorb(digest, length);
  absorbStatus(digest, ofsn_memory_utf8_encode(static_cast<std::uint32_t>(generator.next() % 0x120000U), output.data(), boundedCapacity(generator, output.size()), &length));
  absorb(digest, length);
  for (const auto encoding : {1, 2, 3, 4, 0, 5}) {
    absorbStatus(digest, ofsn_memory_encoding_encode(encoding, dataOrNull(input), input.size(), output.data(), boundedCapacity(generator, output.size()), &length));
    absorb(digest, length);
    absorbStatus(digest, ofsn_memory_encoding_decode(encoding, dataOrNull(input), input.size(), output.data(), boundedCapacity(generator, output.size()), &length));
    absorb(digest, length);
  }
}

void fuzzNumeric(const Bytes& input, Generator& generator, std::uint64_t& digest) {
  const auto sourceType = static_cast<std::int32_t>(generator.next() % 13U);
  const auto targetType = static_cast<std::int32_t>(generator.next() % 13U);
  const auto operation = static_cast<std::int32_t>(generator.next() % 11U);
  const auto payload = input.empty() ? generator.next() : readU64(input, 0);
  std::uint64_t result = 0;
  std::int32_t resultType = 0;
  std::int32_t order = 0;
  std::array<std::uint8_t, 512> output{};
  std::uint64_t length = 0;
  absorbStatus(digest, ofsn_numeric_convert(sourceType, payload, targetType, &result));
  absorb(digest, result);
  absorbStatus(digest, ofsn_numeric_parse(reinterpret_cast<const char*>(dataOrNull(input)), input.size(), targetType, generator.next() % 41U, &result));
  absorb(digest, result);
  absorbStatus(digest, ofsn_numeric_format(sourceType, payload, generator.next() % 41U, static_cast<std::int32_t>(generator.next() % 5U), generator.next() % 40U, output.data(), boundedCapacity(generator, output.size()), &length));
  absorb(digest, length);
  absorbStatus(digest, ofsn_numeric_unary_execute(operation, sourceType, payload, &result));
  absorb(digest, result);
  absorbStatus(digest, ofsn_numeric_binary_execute(operation, sourceType, payload, targetType, result, &resultType, &result));
  absorb(digest, resultType);
  absorb(digest, result);
  absorbStatus(digest, ofsn_numeric_compare(sourceType, payload, targetType, result, &order));
  absorb(digest, order);
  absorbStatus(digest, ofsn_numeric_clamp(sourceType, payload, result, payload, &result));
  absorb(digest, result);
}

void fuzzBinary(const Bytes& input, Generator& generator, std::uint64_t& digest) {
  const auto type = static_cast<std::int32_t>(generator.next() % 13U);
  const auto order = static_cast<std::int32_t>(generator.next() % 4U);
  const auto payload = input.empty() ? generator.next() : readU64(input, 0);
  std::array<std::uint8_t, 512> output{};
  std::uint64_t length = 0;
  std::uint64_t nextOffset = 0;
  absorbStatus(digest, ofsn_binary_numeric_read(dataOrNull(input), input.size(), generator.next() % 300U, type, order, &length, &nextOffset));
  absorb(digest, nextOffset);
  absorb(digest, length);
  absorbStatus(digest, ofsn_binary_numeric_write(type, payload, order, output.data(), boundedCapacity(generator, output.size()), &length));
  absorb(digest, length);
  std::uint64_t payloadOffset = 0;
  std::uint64_t payloadLength = 0;
  absorbStatus(digest, ofsn_binary_length_prefixed_bytes_layout_get(dataOrNull(input), input.size(), generator.next() % 300U, type, order, &payloadOffset, &payloadLength, &nextOffset));
  absorb(digest, payloadOffset);
  absorb(digest, payloadLength);
  absorb(digest, nextOffset);
  absorbStatus(digest, ofsn_binary_length_prefixed_bytes_read(dataOrNull(input), input.size(), generator.next() % 300U, type, order, output.data(), boundedCapacity(generator, output.size()), &length));
  absorb(digest, length);
  absorbStatus(digest, ofsn_binary_length_prefixed_bytes_write(dataOrNull(input), input.size(), type, order, output.data(), boundedCapacity(generator, output.size()), &length));
  absorb(digest, length);
}

Bytes createCollectionsCarrier(std::uint64_t scalar, std::uint64_t& digest) {
  std::uint64_t requiredLength = 0;
  auto status = ofsn_collections_value_create(
      OFSN_COLLECTIONS_VALUE_KIND_UINT8, scalar & 0xffU,
      nullptr, 0, nullptr, 0, &requiredLength);
  absorbStatus(digest, status);
  absorb(digest, requiredLength);
  if (status != OFSN_OK || requiredLength == 0 || requiredLength > 512) return {};

  Bytes carrier(static_cast<std::size_t>(requiredLength));
  status = ofsn_collections_value_create(
      OFSN_COLLECTIONS_VALUE_KIND_UINT8, scalar & 0xffU,
      nullptr, 0, carrier.data(), carrier.size(), &requiredLength);
  absorbStatus(digest, status);
  absorb(digest, requiredLength);
  if (status != OFSN_OK || requiredLength != carrier.size()) return {};
  return carrier;
}

void fuzzCollections(const Bytes& input, Generator& generator, std::uint64_t& digest) {
  std::array<std::uint8_t, 512> output{};
  std::uint64_t length = 0;
  std::uint64_t scalar = 0;
  std::uint64_t index = 0;
  std::int32_t present = 0;
  std::int32_t equal = 0;
  ofsn_collections_value_kind_t observedKind = 0;

  absorbStatus(digest, ofsn_collections_value_kind_get(
      dataOrNull(input), input.size(), &observedKind));
  absorb(digest, observedKind);
  absorbStatus(digest, ofsn_collections_value_scalar_get(
      dataOrNull(input), input.size(), &scalar));
  absorb(digest, scalar);
  absorbStatus(digest, ofsn_collections_value_bytes_copy(
      dataOrNull(input), input.size(), output.data(),
      boundedCapacity(generator, output.size()), &length));
  absorb(digest, length);
  absorbStatus(digest, ofsn_collections_value_copy(
      dataOrNull(input), input.size(), output.data(),
      boundedCapacity(generator, output.size()), &length));
  absorb(digest, length);
  absorbStatus(digest, ofsn_collections_value_canonical_json_encode(
      dataOrNull(input), input.size(), output.data(),
      boundedCapacity(generator, output.size()), &length));
  absorb(digest, length);
  absorbStatus(digest, ofsn_collections_value_canonical_json_decode(
      static_cast<ofsn_collections_value_kind_t>(1U + generator.next() % 19U),
      dataOrNull(input), input.size(), 8, 32, 256,
      output.data(), boundedCapacity(generator, output.size()), &length));
  absorb(digest, length);

  const auto carrier = createCollectionsCarrier(generator.next(), digest);
  absorbStatus(digest, ofsn_collections_list_sort(
      dataOrNull(input), input.size(),
      static_cast<ofsn_collections_sort_order_t>(1U + generator.next() % 2U),
      generator.next() % 16U, generator.next() % 16U,
      output.data(), boundedCapacity(generator, output.size()), &length));
  absorbStatus(digest, ofsn_collections_list_binary_search_find(
      dataOrNull(input), input.size(), dataOrNull(carrier), carrier.size(),
      static_cast<ofsn_collections_sort_order_t>(1U + generator.next() % 2U),
      generator.next() % 16U, generator.next() % 16U, &index, &present));
  absorb(digest, index);
  absorb(digest, present);
  absorbStatus(digest, ofsn_collections_list_reverse(
      dataOrNull(input), input.size(), generator.next() % 16U, generator.next() % 16U,
      output.data(), boundedCapacity(generator, output.size()), &length));
  absorbStatus(digest, ofsn_collections_list_rotate(
      dataOrNull(input), input.size(), generator.next() % 16U, generator.next() % 16U,
      static_cast<std::int64_t>(generator.next() % 33U) - 16,
      output.data(), boundedCapacity(generator, output.size()), &length));
  absorbStatus(digest, ofsn_collections_list_equal(
      dataOrNull(input), input.size(), dataOrNull(input), input.size(), &equal));
  absorb(digest, equal);

  if (carrier.empty()) return;
  ofsn_collections_deque_t* deque = nullptr;
  absorbStatus(digest, ofsn_collections_deque_create(
      OFSN_COLLECTIONS_VALUE_KIND_UINT8, 8, 0, &deque));
  if (deque == nullptr) return;
  absorbStatus(digest, ofsn_collections_deque_push(
      deque, OFSN_COLLECTIONS_DEQUE_END_BACK, carrier.data(), carrier.size()));
  absorbStatus(digest, ofsn_collections_deque_size_get(deque, &length));
  absorb(digest, length);
  absorbStatus(digest, ofsn_collections_deque_peek(
      deque, OFSN_COLLECTIONS_DEQUE_END_FRONT,
      output.data(), boundedCapacity(generator, output.size()), &length, &present));
  absorb(digest, length);
  absorb(digest, present);
  absorbStatus(digest, ofsn_collections_deque_pop(
      deque, OFSN_COLLECTIONS_DEQUE_END_BACK,
      output.data(), boundedCapacity(generator, output.size()), &length, &present));
  absorb(digest, length);
  absorb(digest, present);
  absorbStatus(digest, ofsn_collections_deque_clear(deque));
  absorbStatus(digest, ofsn_collections_deque_destroy(deque));
}

Bytes mutate(const Bytes& seed, Generator& generator, std::uint64_t maxInputBytes) {
  Bytes value = seed;
  if (value.size() > maxInputBytes) value.resize(static_cast<std::size_t>(maxInputBytes));
  if (maxInputBytes == 0) return value;
  const auto extra = generator.next() % (maxInputBytes - value.size() + 1U);
  for (std::uint64_t index = 0; index < extra; ++index) value.push_back(static_cast<std::uint8_t>(generator.next()));
  for (std::size_t index = 0; index < value.size(); ++index) {
    if ((generator.next() & 3U) == 0U) value[index] ^= static_cast<std::uint8_t>(generator.next());
  }
  return value;
}

}  // 匿名命名空间

int main(int argc, char** argv) {
  const char* corpusPath = nullptr;
  const char* corpusArgument = nullptr;
  std::uint64_t seed = 0;
  std::uint64_t iterations = 0;
  std::uint64_t maxInputBytes = 0;
  for (int index = 1; index < argc; ++index) {
    const std::string_view argument(argv[index]);
    if (argument.starts_with("--corpus=")) corpusPath = argv[index] + 9;
    else if (argument.starts_with("--corpus-hex=")) corpusArgument = argv[index] + 13;
    else if (argument.starts_with("--seed=")) seed = parseUnsigned(argument.substr(7));
    else if (argument.starts_with("--iterations=")) iterations = parseUnsigned(argument.substr(13));
    else if (argument.starts_with("--max-input-bytes=")) maxInputBytes = parseUnsigned(argument.substr(18));
  }
  if ((corpusPath == nullptr && corpusArgument == nullptr) || iterations == 0 || maxInputBytes == 0) return 2;
  const auto corpus = corpusArgument == nullptr ? readCorpus(corpusPath) : parseCorpusArgument(corpusArgument);
  if (corpus.empty()) return 3;

  statusFailures = 0;
  Generator generator{seed};
  std::uint64_t digest = UINT64_C(1469598103934665603);
  for (std::uint64_t iteration = 0; iteration < iterations; ++iteration) {
    const auto& seedInput = corpus[static_cast<std::size_t>(iteration % corpus.size())];
    const auto input = mutate(seedInput, generator, maxInputBytes);
    absorb(digest, static_cast<std::uint64_t>(input.size()));
    fuzzMemory(input, generator, digest);
    fuzzNumeric(input, generator, digest);
    fuzzBinary(input, generator, digest);
    fuzzCollections(input, generator, digest);
  }
  std::printf("OFSTD_FUZZ seed=%llu iterations=%llu corpus=%llu maxInputBytes=%llu digest=%016llx failures=%llu\n",
              static_cast<unsigned long long>(seed),
              static_cast<unsigned long long>(iterations),
              static_cast<unsigned long long>(corpus.size()),
              static_cast<unsigned long long>(maxInputBytes),
              static_cast<unsigned long long>(digest),
              static_cast<unsigned long long>(statusFailures));
  return statusFailures == 0 ? 0 : 1;
}
