#ifndef OPENFSN_OFSL_CPP_CORE_ID_SNOWFLAKE_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_ID_SNOWFLAKE_CORE_H_

// @aiep ofsl-id-snowflake-module-intake-validation-plan#feature/id-core
// WHY：该头文件只暴露确定性 Snowflake64 Core 与 generatedCoreAnchor 所需的稳定类型边界。
#include "../../runtime/ofsn_status.h"

#include <cstdint>
#include <memory>
#include <mutex>
#include <optional>
#include <string>

struct ofsn_snowflake; struct ofsn_snowflake_id128;

namespace ofsl::id_snowflake {

inline constexpr std::uint32_t kStateSchemaVersion = 1;
inline constexpr std::uint8_t kNodeMaximum = 31;
inline constexpr std::uint16_t kSequenceMaximum = 4095;
inline constexpr std::uint64_t kTimestampDeltaMaximum = (UINT64_C(1) << 41U) - 1U;

struct Snowflake64State final {
  std::uint32_t schemaVersion = kStateSchemaVersion;
  std::uint64_t epochMs = 0;
  std::uint8_t datacenterId = 0;
  std::uint8_t workerId = 0;
  bool initialized = false;
  std::uint64_t lastTimestampMs = 0;
  std::uint16_t lastSequence = 0;
};

struct Snowflake64Parts final {
  std::uint64_t timestampMs = 0;
  std::uint8_t datacenterId = 0;
  std::uint8_t workerId = 0;
  std::uint16_t sequence = 0;
};

struct UUIDParts final {
  std::string canonical;
  std::uint8_t version = 0;
  std::uint8_t variant = 0;
  std::optional<std::uint64_t> timestampMs;
};

class UuidCore final {
public:
  static constexpr std::uint64_t kCanonicalLength = 36;
  static constexpr std::uint64_t kMaxTimestampMs = (UINT64_C(1) << 48U) - 1U;

  static ofsn_status_t generateV4(char output[kCanonicalLength]) noexcept;
  static ofsn_status_t generateV7(std::uint64_t timestampMs, char output[kCanonicalLength]) noexcept;
  static ofsn_status_t parse(
      const char* text, std::uint64_t textLength, UUIDParts* output) noexcept;
};

class Snowflake64Core final {
public:
  static ofsn_status_t create(
      std::uint64_t epochMs,
      std::uint8_t datacenterId,
      std::uint8_t workerId,
      const Snowflake64State* state,
      std::unique_ptr<Snowflake64Core>* output) noexcept;

  ofsn_status_t next(std::uint64_t timestampMs, std::uint64_t* output) noexcept;
  ofsn_status_t exportState(Snowflake64State* output) const noexcept;
  static ofsn_status_t parse(
      std::uint64_t id,
      std::uint64_t epochMs,
      Snowflake64Parts* output) noexcept;

private:
  Snowflake64Core(
      std::uint64_t epochMs,
      std::uint8_t datacenterId,
      std::uint8_t workerId,
      const Snowflake64State& state) noexcept;

  std::uint64_t epochMs_ = 0;
  std::uint8_t datacenterId_ = 0;
  std::uint8_t workerId_ = 0;
  bool initialized_ = false;
  std::uint64_t lastTimestampMs_ = 0;
  std::uint16_t lastSequence_ = 0;
  mutable std::mutex mutex_;
};

ofsn_status_t open(
    std::uint64_t epochMs,
    std::uint8_t datacenterId,
    std::uint8_t workerId,
    const std::uint8_t* state,
    std::uint64_t stateLength,
    ofsn_snowflake** output) noexcept;

ofsn_status_t next(
    ofsn_snowflake* handle,
    std::uint64_t timestampMs,
    std::uint64_t* output) noexcept;

ofsn_status_t parse(
    std::uint64_t id,
    std::uint64_t epochMs,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;

ofsn_status_t exportState(
    ofsn_snowflake* handle,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;

ofsn_status_t close(ofsn_snowflake* handle) noexcept;

ofsn_status_t uuidV4(
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;

ofsn_status_t uuidV7(
    std::uint64_t timestampMs,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;

ofsn_status_t uuidParse(
    const char* text,
    std::uint64_t textLength,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;

inline constexpr std::uint32_t kNode128Maximum = (UINT32_C(1) << 24U) - 1U;
inline constexpr std::uint32_t kSequence128Maximum = (UINT32_C(1) << 24U) - 1U;
inline constexpr std::uint64_t kTimestamp128DeltaMaximum = (UINT64_C(1) << 48U) - 1U;
inline constexpr std::uint64_t kSnowflake128HexLength = 32U;

struct Snowflake128State final {
  std::uint32_t schemaVersion = kStateSchemaVersion;
  std::uint64_t epochMs = 0;
  std::uint32_t nodeId = 0;
  bool initialized = false;
  std::uint64_t lastTimestampMs = 0;
  std::uint32_t lastSequence = 0;
};

struct Snowflake128Parts final {
  std::uint64_t timestampMs = 0;
  std::uint32_t nodeId = 0;
  std::uint32_t sequence = 0;
  std::uint32_t randomBits = 0;
};

class Snowflake128Core final {
public:
  static ofsn_status_t create(
      std::uint64_t epochMs,
      std::uint32_t nodeId,
      const Snowflake128State* state,
      std::unique_ptr<Snowflake128Core>* output) noexcept;

  ofsn_status_t preflightNext(std::uint64_t timestampMs) const noexcept;
  ofsn_status_t next(std::uint64_t timestampMs, char output[kSnowflake128HexLength]) noexcept;
  ofsn_status_t exportState(Snowflake128State* output) const noexcept;
  static ofsn_status_t parse(
      const char* idHex,
      std::uint64_t idHexLength,
      std::uint64_t epochMs,
      Snowflake128Parts* output) noexcept;

private:
  Snowflake128Core(
      std::uint64_t epochMs,
      std::uint32_t nodeId,
      const Snowflake128State& state) noexcept;

  std::uint64_t epochMs_ = 0;
  std::uint32_t nodeId_ = 0;
  bool initialized_ = false;
  std::uint64_t lastTimestampMs_ = 0;
  std::uint32_t lastSequence_ = 0;
  mutable std::mutex mutex_;
};

ofsn_status_t ownerCleanup() noexcept;

ofsn_status_t open128(
    std::uint64_t epochMs,
    std::uint32_t nodeId,
    const std::uint8_t* state,
    std::uint64_t stateLength,
    ofsn_snowflake_id128** output) noexcept;

ofsn_status_t next128(
    ofsn_snowflake_id128* handle,
    std::uint64_t timestampMs,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;

ofsn_status_t parse128(
    const char* idHex,
    std::uint64_t idHexLength,
    std::uint64_t epochMs,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;

ofsn_status_t exportState128(
    ofsn_snowflake_id128* handle,
    std::uint8_t* output,
    std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;

ofsn_status_t close128(ofsn_snowflake_id128* handle) noexcept;

}  // namespace ofsl::id_snowflake

#endif
