// @aiep ofsl-plan-0012-v220-module-split-and-platform-matrix#feature/wave2c-ofstd-db-compression-split
// execution_channel 模块 C++ Core 头文件：有界阻塞通道与多订阅者广播接口。
#ifndef OPENFSN_OFSL_CPP_CORE_EXECUTION_CHANNEL_EXECUTION_CHANNEL_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_EXECUTION_CHANNEL_EXECUTION_CHANNEL_CORE_H_

#include "../../c_api/ofsn_execution_channel.h"

#include <cstdint>
#include <vector>

namespace ofsl::execution_channel {

struct ChannelTakeResult final {
  std::int32_t kind;
  std::uint64_t scalarPayload;
  std::vector<std::uint8_t> bytesPayload;
  bool present;
};

ofsn_status_t channelCreate(
    std::uint64_t capacity, std::uint64_t maxPayloadBytes,
    ofsn_channel_t** output) noexcept;
ofsn_status_t channelDestroy(ofsn_channel_t* channel) noexcept;
ofsn_status_t channelClose(ofsn_channel_t* channel) noexcept;
ofsn_status_t channelPut(
    ofsn_channel_t* channel, std::int32_t kind, std::uint64_t scalarPayload,
    const std::uint8_t* bytesPayload, std::uint64_t bytesPayloadLength,
    std::int64_t timeoutSeconds, std::int32_t timeoutNanoseconds) noexcept;
ofsn_status_t channelTake(
    ofsn_channel_t* channel, std::int64_t timeoutSeconds,
    std::int32_t timeoutNanoseconds, std::uint8_t* output,
    std::uint64_t capacity, std::uint64_t* requiredLength) noexcept;
ofsn_status_t channelSubscribe(
    ofsn_channel_t* channel, std::uint64_t* output) noexcept;
ofsn_status_t channelUnsubscribe(
    ofsn_channel_t* channel, std::uint64_t subscriberId) noexcept;
ofsn_status_t channelPublish(
    ofsn_channel_t* channel, std::int32_t kind, std::uint64_t scalarPayload,
    const std::uint8_t* bytesPayload, std::uint64_t bytesPayloadLength,
    std::uint64_t* output) noexcept;
ofsn_status_t channelPollSubscription(
    ofsn_channel_t* channel, std::uint64_t subscriberId,
    std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
ofsn_status_t channelTakeSubscription(
    ofsn_channel_t* channel, std::uint64_t subscriberId,
    std::int64_t timeoutSeconds, std::int32_t timeoutNanoseconds,
    std::uint8_t* output, std::uint64_t capacity,
    std::uint64_t* requiredLength) noexcept;
ofsn_status_t ownerCleanup() noexcept;

}  // namespace ofsl::execution_channel

#endif
