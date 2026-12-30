#include "id_snowflake_core.h"

// @aiep ofsl-id-snowflake-module-intake-validation-plan#feature/id-core
// WHY：Core 只接受调用者提供的毫秒时间，确保 Native/WASM 共享确定性状态机。
#include "../../runtime/ofsn_random.h"

#include <array>
#include <limits>
#include <new>

namespace {

ofsn_status_t validateState(
    std::uint64_t epochMs,
    std::uint8_t datacenterId,
    std::uint8_t workerId,
    const ofsl::id_snowflake::Snowflake64State& state) noexcept {
  if (state.schemaVersion != ofsl::id_snowflake::kStateSchemaVersion
      || state.epochMs != epochMs
      || state.datacenterId != datacenterId
      || state.workerId != workerId
      || state.datacenterId > ofsl::id_snowflake::kNodeMaximum
      || state.workerId > ofsl::id_snowflake::kNodeMaximum
      || state.lastSequence > ofsl::id_snowflake::kSequenceMaximum) {
    return OFSN_ERR_INVALID_ARG;
  }
  if (!state.initialized) {
    return state.lastTimestampMs == 0 && state.lastSequence == 0
        ? OFSN_OK : OFSN_ERR_INVALID_ARG;
  }
  if (state.lastTimestampMs < epochMs
      || state.lastTimestampMs - epochMs > ofsl::id_snowflake::kTimestampDeltaMaximum) {
    return OFSN_ERR_INVALID_ARG;
  }
  return OFSN_OK;
}

ofsn_status_t validateTimestamp(
    std::uint64_t epochMs,
    std::uint64_t timestampMs,
    std::uint64_t* delta) noexcept {
  if (timestampMs < epochMs) return OFSN_ERR_INVALID_ARG;
  const auto candidate = timestampMs - epochMs;
  if (candidate > ofsl::id_snowflake::kTimestampDeltaMaximum) return OFSN_ERR_INVALID_ARG;
  if (delta != nullptr) *delta = candidate;
  return OFSN_OK;
}

}  // namespace

namespace ofsl::id_snowflake {

Snowflake64Core::Snowflake64Core(
    const std::uint64_t epochMs,
    const std::uint8_t datacenterId,
    const std::uint8_t workerId,
    const Snowflake64State& state) noexcept
    : epochMs_(epochMs),
      datacenterId_(datacenterId),
      workerId_(workerId),
      initialized_(state.initialized),
      lastTimestampMs_(state.lastTimestampMs),
      lastSequence_(state.lastSequence) {}

ofsn_status_t Snowflake64Core::create(
    const std::uint64_t epochMs,
    const std::uint8_t datacenterId,
    const std::uint8_t workerId,
    const Snowflake64State* state,
    std::unique_ptr<Snowflake64Core>* output) noexcept {
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  output->reset();
  if (datacenterId > kNodeMaximum || workerId > kNodeMaximum) return OFSN_ERR_INVALID_ARG;
  Snowflake64State candidate{};
  candidate.epochMs = epochMs;
  candidate.datacenterId = datacenterId;
  candidate.workerId = workerId;
  if (state != nullptr) candidate = *state;
  const auto stateStatus = validateState(epochMs, datacenterId, workerId, candidate);
  if (stateStatus != OFSN_OK) return stateStatus;
  try {
    *output = std::unique_ptr<Snowflake64Core>(
        new Snowflake64Core(epochMs, datacenterId, workerId, candidate));
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

ofsn_status_t Snowflake64Core::next(
    const std::uint64_t timestampMs, std::uint64_t* output) noexcept {
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  std::uint64_t delta = 0;
  const auto timestampStatus = validateTimestamp(epochMs_, timestampMs, &delta);
  if (timestampStatus != OFSN_OK) return timestampStatus;

  std::lock_guard<std::mutex> lock(mutex_);
  if (initialized_ && timestampMs < lastTimestampMs_) return OFSN_ERR_BUSY;
  const auto sequence = !initialized_ || timestampMs > lastTimestampMs_
      ? std::uint16_t{0}
      : (lastSequence_ == kSequenceMaximum
          ? static_cast<std::uint16_t>(kSequenceMaximum + 1U)
          : static_cast<std::uint16_t>(lastSequence_ + 1U));
  if (sequence > kSequenceMaximum) return OFSN_ERR_RESOURCE_EXHAUSTED;

  const auto candidate = (delta << 22U)
      | (static_cast<std::uint64_t>(datacenterId_) << 17U)
      | (static_cast<std::uint64_t>(workerId_) << 12U)
      | sequence;
  *output = candidate;
  initialized_ = true;
  lastTimestampMs_ = timestampMs;
  lastSequence_ = sequence;
  return OFSN_OK;
}

ofsn_status_t Snowflake64Core::exportState(Snowflake64State* output) const noexcept {
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  std::lock_guard<std::mutex> lock(mutex_);
  Snowflake64State candidate{
      kStateSchemaVersion,
      epochMs_,
      datacenterId_,
      workerId_,
      initialized_,
      lastTimestampMs_,
      lastSequence_,
  };
  *output = candidate;
  return OFSN_OK;
}

ofsn_status_t Snowflake64Core::parse(
    const std::uint64_t id,
    const std::uint64_t epochMs,
    Snowflake64Parts* output) noexcept {
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  if ((id & (UINT64_C(1) << 63U)) != 0) return OFSN_ERR_INVALID_ARG;
  const auto delta = id >> 22U;
  if (epochMs > std::numeric_limits<std::uint64_t>::max() - delta) {
    return OFSN_ERR_INVALID_ARG;
  }
  const Snowflake64Parts candidate{
      epochMs + delta,
      static_cast<std::uint8_t>((id >> 17U) & kNodeMaximum),
      static_cast<std::uint8_t>((id >> 12U) & kNodeMaximum),
      static_cast<std::uint16_t>(id & kSequenceMaximum),
  };
  *output = candidate;
  return OFSN_OK;
}

namespace {

// 将 16 字节 RFC 9562 UUID 格式化为 36 字节规范小写连字符文本。
void formatUuidBytes(const std::array<std::uint8_t, 16>& raw, char output[36]) noexcept {
  static constexpr char kHex[] = "0123456789abcdef";
  std::size_t outIndex = 0;
  for (std::size_t byteIndex = 0; byteIndex < 16; ++byteIndex) {
    if (byteIndex == 4 || byteIndex == 6 || byteIndex == 8 || byteIndex == 10) {
      output[outIndex++] = '-';
    }
    output[outIndex++] = kHex[(raw[byteIndex] >> 4U) & 0x0FU];
    output[outIndex++] = kHex[raw[byteIndex] & 0x0FU];
  }
}

bool decodeHexNibble(char ch, std::uint8_t* nibble) noexcept {
  if (ch >= '0' && ch <= '9') {
    *nibble = static_cast<std::uint8_t>(ch - '0');
    return true;
  }
  if (ch >= 'a' && ch <= 'f') {
    *nibble = static_cast<std::uint8_t>(ch - 'a' + 10);
    return true;
  }
  if (ch >= 'A' && ch <= 'F') {
    *nibble = static_cast<std::uint8_t>(ch - 'A' + 10);
    return true;
  }
  return false;
}

}  // namespace

ofsn_status_t UuidCore::generateV4(char output[kCanonicalLength]) noexcept {
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  std::array<std::uint8_t, 16> raw{};
  const auto status = ofsn_random_fill(raw.data(), raw.size());
  if (status != OFSN_OK) return status;
  raw[6] = static_cast<std::uint8_t>((raw[6] & 0x0FU) | 0x40U);
  raw[8] = static_cast<std::uint8_t>((raw[8] & 0x3FU) | 0x80U);
  formatUuidBytes(raw, output);
  return OFSN_OK;
}

ofsn_status_t UuidCore::generateV7(
    const std::uint64_t timestampMs, char output[kCanonicalLength]) noexcept {
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  if (timestampMs > kMaxTimestampMs) return OFSN_ERR_INVALID_ARG;
  std::array<std::uint8_t, 16> raw{};
  raw[0] = static_cast<std::uint8_t>((timestampMs >> 40U) & 0xFFU);
  raw[1] = static_cast<std::uint8_t>((timestampMs >> 32U) & 0xFFU);
  raw[2] = static_cast<std::uint8_t>((timestampMs >> 24U) & 0xFFU);
  raw[3] = static_cast<std::uint8_t>((timestampMs >> 16U) & 0xFFU);
  raw[4] = static_cast<std::uint8_t>((timestampMs >> 8U) & 0xFFU);
  raw[5] = static_cast<std::uint8_t>(timestampMs & 0xFFU);
  const auto status = ofsn_random_fill(raw.data() + 6, 10);
  if (status != OFSN_OK) return status;
  raw[6] = static_cast<std::uint8_t>((raw[6] & 0x0FU) | 0x70U);
  raw[8] = static_cast<std::uint8_t>((raw[8] & 0x3FU) | 0x80U);
  formatUuidBytes(raw, output);
  return OFSN_OK;
}

ofsn_status_t UuidCore::parse(
    const char* text, const std::uint64_t textLength, UUIDParts* output) noexcept {
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  if (text == nullptr && textLength != 0) return OFSN_ERR_NULL_PTR;
  if (text == nullptr || textLength != kCanonicalLength) return OFSN_ERR_INVALID_ARG;
  if (text[8] != '-' || text[13] != '-' || text[18] != '-' || text[23] != '-') {
    return OFSN_ERR_INVALID_ARG;
  }

  std::array<std::uint8_t, 16> raw{};
  std::size_t cursor = 0;
  for (std::size_t byteIndex = 0; byteIndex < 16; ++byteIndex) {
    if (cursor == 8 || cursor == 13 || cursor == 18 || cursor == 23) ++cursor;
    std::uint8_t high = 0;
    std::uint8_t low = 0;
    if (!decodeHexNibble(text[cursor], &high) || !decodeHexNibble(text[cursor + 1], &low)) {
      return OFSN_ERR_INVALID_ARG;
    }
    raw[byteIndex] = static_cast<std::uint8_t>((high << 4U) | low);
    cursor += 2;
  }

  const auto version = static_cast<std::uint8_t>((raw[6] >> 4U) & 0x0FU);
  std::uint8_t variant = 0;
  if ((raw[8] & 0x80U) == 0x00U) variant = 0;
  else if ((raw[8] & 0xC0U) == 0x80U) variant = 1;
  else if ((raw[8] & 0xE0U) == 0xC0U) variant = 2;
  else variant = 3;

  std::optional<std::uint64_t> timestampMs;
  if (variant == 1 && version == 7) {
    std::uint64_t value = 0;
    for (std::size_t index = 0; index < 6; ++index) {
      value = (value << 8U) | static_cast<std::uint64_t>(raw[index]);
    }
    timestampMs = value;
  }

  char canonicalBuffer[kCanonicalLength]{};
  formatUuidBytes(raw, canonicalBuffer);
  try {
    UUIDParts candidate{};
    candidate.canonical.assign(canonicalBuffer, kCanonicalLength);
    candidate.version = version;
    candidate.variant = variant;
    candidate.timestampMs = timestampMs;
    *output = std::move(candidate);
    return OFSN_OK;
  } catch (const std::bad_alloc&) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } catch (...) {
    return OFSN_ERR_INTERNAL;
  }
}

namespace {

ofsn_status_t validateState128(
    const std::uint64_t epochMs,
    const std::uint32_t nodeId,
    const Snowflake128State& state) noexcept {
  if (state.schemaVersion != kStateSchemaVersion
      || state.epochMs != epochMs
      || state.nodeId != nodeId
      || state.nodeId > kNode128Maximum
      || state.lastSequence > kSequence128Maximum) {
    return OFSN_ERR_INVALID_ARG;
  }
  if (!state.initialized) {
    return state.lastTimestampMs == 0 && state.lastSequence == 0
        ? OFSN_OK : OFSN_ERR_INVALID_ARG;
  }
  if (state.lastTimestampMs < epochMs
      || state.lastTimestampMs - epochMs > kTimestamp128DeltaMaximum) {
    return OFSN_ERR_INVALID_ARG;
  }
  return OFSN_OK;
}

ofsn_status_t validateTimestamp128(
    const std::uint64_t epochMs,
    const std::uint64_t timestampMs,
    std::uint64_t* delta) noexcept {
  if (timestampMs < epochMs) return OFSN_ERR_INVALID_ARG;
  const auto candidate = timestampMs - epochMs;
  if (candidate > kTimestamp128DeltaMaximum) return OFSN_ERR_INVALID_ARG;
  if (delta != nullptr) *delta = candidate;
  return OFSN_OK;
}

void formatHex128Bytes(const std::array<std::uint8_t, 16>& raw, char output[32]) noexcept {
  static constexpr char kHex[] = "0123456789abcdef";
  for (std::size_t index = 0; index < 16; ++index) {
    output[index * 2U] = kHex[(raw[index] >> 4U) & 0x0FU];
    output[index * 2U + 1U] = kHex[raw[index] & 0x0FU];
  }
}

}  // namespace

Snowflake128Core::Snowflake128Core(
    const std::uint64_t epochMs,
    const std::uint32_t nodeId,
    const Snowflake128State& state) noexcept
    : epochMs_(epochMs),
      nodeId_(nodeId),
      initialized_(state.initialized),
      lastTimestampMs_(state.lastTimestampMs),
      lastSequence_(state.lastSequence) {}

ofsn_status_t Snowflake128Core::create(
    const std::uint64_t epochMs,
    const std::uint32_t nodeId,
    const Snowflake128State* state,
    std::unique_ptr<Snowflake128Core>* output) noexcept {
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  output->reset();
  if (nodeId > kNode128Maximum) return OFSN_ERR_INVALID_ARG;
  Snowflake128State candidate{};
  candidate.epochMs = epochMs;
  candidate.nodeId = nodeId;
  if (state != nullptr) candidate = *state;
  const auto stateStatus = validateState128(epochMs, nodeId, candidate);
  if (stateStatus != OFSN_OK) return stateStatus;
  auto* rawCore = new (std::nothrow) Snowflake128Core(epochMs, nodeId, candidate);
  if (rawCore == nullptr) return OFSN_ERR_RESOURCE_EXHAUSTED;
  output->reset(rawCore);
  return OFSN_OK;
}

ofsn_status_t Snowflake128Core::preflightNext(const std::uint64_t timestampMs) const noexcept {
  const auto timestampStatus = validateTimestamp128(epochMs_, timestampMs, nullptr);
  if (timestampStatus != OFSN_OK) return timestampStatus;
  std::lock_guard<std::mutex> lock(mutex_);
  if (initialized_ && timestampMs < lastTimestampMs_) return OFSN_ERR_BUSY;
  if (initialized_ && timestampMs == lastTimestampMs_ && lastSequence_ >= kSequence128Maximum) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  return OFSN_OK;
}

ofsn_status_t Snowflake128Core::next(
    const std::uint64_t timestampMs, char output[kSnowflake128HexLength]) noexcept {
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  std::uint64_t delta = 0;
  const auto timestampStatus = validateTimestamp128(epochMs_, timestampMs, &delta);
  if (timestampStatus != OFSN_OK) return timestampStatus;

  std::lock_guard<std::mutex> lock(mutex_);
  if (initialized_ && timestampMs < lastTimestampMs_) return OFSN_ERR_BUSY;
  std::uint32_t sequence = 0;
  if (!initialized_ || timestampMs > lastTimestampMs_) {
    sequence = 0;
  } else if (lastSequence_ >= kSequence128Maximum) {
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  } else {
    sequence = lastSequence_ + 1U;
  }

  std::array<std::uint8_t, 16> raw{};
  raw[0] = static_cast<std::uint8_t>((delta >> 40U) & 0xFFU);
  raw[1] = static_cast<std::uint8_t>((delta >> 32U) & 0xFFU);
  raw[2] = static_cast<std::uint8_t>((delta >> 24U) & 0xFFU);
  raw[3] = static_cast<std::uint8_t>((delta >> 16U) & 0xFFU);
  raw[4] = static_cast<std::uint8_t>((delta >> 8U) & 0xFFU);
  raw[5] = static_cast<std::uint8_t>(delta & 0xFFU);
  raw[6] = static_cast<std::uint8_t>((nodeId_ >> 16U) & 0xFFU);
  raw[7] = static_cast<std::uint8_t>((nodeId_ >> 8U) & 0xFFU);
  raw[8] = static_cast<std::uint8_t>(nodeId_ & 0xFFU);
  raw[9] = static_cast<std::uint8_t>((sequence >> 16U) & 0xFFU);
  raw[10] = static_cast<std::uint8_t>((sequence >> 8U) & 0xFFU);
  raw[11] = static_cast<std::uint8_t>(sequence & 0xFFU);
  const auto randomStatus = ofsn_random_fill(raw.data() + 12, 4);
  if (randomStatus != OFSN_OK) return randomStatus;

  formatHex128Bytes(raw, output);
  initialized_ = true;
  lastTimestampMs_ = timestampMs;
  lastSequence_ = sequence;
  return OFSN_OK;
}

ofsn_status_t Snowflake128Core::exportState(Snowflake128State* output) const noexcept {
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  std::lock_guard<std::mutex> lock(mutex_);
  *output = Snowflake128State{
      kStateSchemaVersion,
      epochMs_,
      nodeId_,
      initialized_,
      lastTimestampMs_,
      lastSequence_,
  };
  return OFSN_OK;
}

ofsn_status_t Snowflake128Core::parse(
    const char* idHex,
    const std::uint64_t idHexLength,
    const std::uint64_t epochMs,
    Snowflake128Parts* output) noexcept {
  if (output == nullptr) return OFSN_ERR_NULL_PTR;
  if (idHex == nullptr && idHexLength != 0) return OFSN_ERR_NULL_PTR;
  if (idHex == nullptr || idHexLength != kSnowflake128HexLength) {
    return OFSN_ERR_INVALID_ARG;
  }

  std::array<std::uint8_t, 16> raw{};
  for (std::size_t index = 0; index < 16; ++index) {
    std::uint8_t high = 0;
    std::uint8_t low = 0;
    if (!decodeHexNibble(idHex[index * 2U], &high)
        || !decodeHexNibble(idHex[index * 2U + 1U], &low)) {
      return OFSN_ERR_INVALID_ARG;
    }
    raw[index] = static_cast<std::uint8_t>((high << 4U) | low);
  }

  const std::uint64_t delta =
      (static_cast<std::uint64_t>(raw[0]) << 40U)
      | (static_cast<std::uint64_t>(raw[1]) << 32U)
      | (static_cast<std::uint64_t>(raw[2]) << 24U)
      | (static_cast<std::uint64_t>(raw[3]) << 16U)
      | (static_cast<std::uint64_t>(raw[4]) << 8U)
      | static_cast<std::uint64_t>(raw[5]);
  if (epochMs > std::numeric_limits<std::uint64_t>::max() - delta) {
    return OFSN_ERR_INVALID_ARG;
  }

  const std::uint32_t nodeId =
      (static_cast<std::uint32_t>(raw[6]) << 16U)
      | (static_cast<std::uint32_t>(raw[7]) << 8U)
      | static_cast<std::uint32_t>(raw[8]);
  const std::uint32_t sequence =
      (static_cast<std::uint32_t>(raw[9]) << 16U)
      | (static_cast<std::uint32_t>(raw[10]) << 8U)
      | static_cast<std::uint32_t>(raw[11]);
  const std::uint32_t randomBits =
      (static_cast<std::uint32_t>(raw[12]) << 24U)
      | (static_cast<std::uint32_t>(raw[13]) << 16U)
      | (static_cast<std::uint32_t>(raw[14]) << 8U)
      | static_cast<std::uint32_t>(raw[15]);

  *output = Snowflake128Parts{
      epochMs + delta,
      nodeId,
      sequence,
      randomBits,
  };
  return OFSN_OK;
}

}  // namespace ofsl::id_snowflake
