#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <cstring>

namespace ofsl::host::linux_d05 {

// 64 字节头部沿用 SPEC0004 的大端布局；高位 type 仅用于私有启动握手。
inline constexpr std::size_t kFrameBytes = 64;
inline constexpr std::size_t kMaximumFrameBytes = 16'384;
inline constexpr std::size_t kFrameHeaderBytes = kFrameBytes;
inline constexpr std::size_t kMaximumPayloadBytes = kMaximumFrameBytes - kFrameHeaderBytes;
inline constexpr std::uint32_t kMaximumRequestBytes = 1'048'608;
inline constexpr std::uint32_t kMaximumResponseBytes = 16'777'248;
inline constexpr std::uint16_t kProtocolVersion = 1;
inline constexpr std::uint16_t kRequestType = 1;
inline constexpr std::uint16_t kResponseType = 2;
inline constexpr std::uint16_t kReadyChallengeType = 0x8001;
inline constexpr std::uint16_t kReadyType = 0x8002;
inline constexpr std::uint16_t kStartupOperationId = 1;
inline constexpr char kGuestModeArgument[] = "--ofsl-d05-private-guest";
inline constexpr char kGuestImageName[] = "ofsl-linux-d05-guest-bootstrap";
inline constexpr char kFrameMagic[4] = {'O', 'F', 'S', 'L'};

struct FrameFields final {
  std::uint16_t type = 0;
  std::uint32_t opcode = 0;
  std::array<std::uint8_t, 16> epoch{};
  std::uint64_t sequence = 0;
  std::uint64_t operation_id = 0;
  std::uint16_t fragment_index = 0;
  std::uint16_t fragment_count = 0;
  std::uint32_t logical_total = 0;
  std::uint16_t payload_bytes = 0;
  std::uint16_t flags = 0;
};

inline void write_be16(std::uint8_t* out, std::uint16_t value) noexcept {
  out[0] = static_cast<std::uint8_t>(value >> 8);
  out[1] = static_cast<std::uint8_t>(value);
}

inline void write_be32(std::uint8_t* out, std::uint32_t value) noexcept {
  out[0] = static_cast<std::uint8_t>(value >> 24);
  out[1] = static_cast<std::uint8_t>(value >> 16);
  out[2] = static_cast<std::uint8_t>(value >> 8);
  out[3] = static_cast<std::uint8_t>(value);
}

inline void write_be64(std::uint8_t* out, std::uint64_t value) noexcept {
  for (std::size_t index = 0; index < 8; ++index) {
    out[index] = static_cast<std::uint8_t>(value >> (56 - 8 * index));
  }
}

inline std::uint16_t read_be16(const std::uint8_t* in) noexcept {
  return static_cast<std::uint16_t>((static_cast<std::uint16_t>(in[0]) << 8) | in[1]);
}

inline std::uint32_t read_be32(const std::uint8_t* in) noexcept {
  return (static_cast<std::uint32_t>(in[0]) << 24)
    | (static_cast<std::uint32_t>(in[1]) << 16)
    | (static_cast<std::uint32_t>(in[2]) << 8)
    | static_cast<std::uint32_t>(in[3]);
}

inline std::uint64_t read_be64(const std::uint8_t* in) noexcept {
  std::uint64_t value = 0;
  for (std::size_t index = 0; index < 8; ++index) value = (value << 8) | in[index];
  return value;
}

inline void encode_frame(const FrameFields& fields, std::array<std::uint8_t, kFrameBytes>& out) noexcept {
  out.fill(0);
  for (std::size_t index = 0; index < sizeof(kFrameMagic); ++index) out[index] = static_cast<std::uint8_t>(kFrameMagic[index]);
  write_be16(out.data() + 4, kProtocolVersion);
  write_be16(out.data() + 6, fields.type);
  write_be32(out.data() + 8, fields.opcode);
  for (std::size_t index = 0; index < fields.epoch.size(); ++index) out[12 + index] = fields.epoch[index];
  write_be64(out.data() + 28, fields.sequence);
  write_be64(out.data() + 36, fields.operation_id);
  write_be16(out.data() + 44, fields.fragment_index);
  write_be16(out.data() + 46, fields.fragment_count);
  write_be32(out.data() + 48, fields.logical_total);
  write_be16(out.data() + 52, fields.payload_bytes);
  write_be16(out.data() + 54, fields.flags);
}

inline void encode_message_frame(const FrameFields& fields, const std::uint8_t* payload,
                                 std::size_t payload_length,
                                 std::array<std::uint8_t, kMaximumFrameBytes>& out,
                                 std::size_t& out_length) noexcept {
  out_length = 0;
  if (payload_length > kMaximumPayloadBytes || fields.payload_bytes != payload_length
      || (payload_length != 0 && payload == nullptr)) return;
  std::array<std::uint8_t, kFrameBytes> header{};
  encode_frame(fields, header);
  std::memcpy(out.data(), header.data(), header.size());
  if (payload_length != 0) std::memcpy(out.data() + header.size(), payload, payload_length);
  out_length = header.size() + payload_length;
}

inline bool decode_frame_header(const std::uint8_t* bytes, std::size_t length, FrameFields& out) noexcept {
  if (bytes == nullptr || length < kFrameHeaderBytes || length > kMaximumFrameBytes) return false;
  for (std::size_t index = 0; index < sizeof(kFrameMagic); ++index) {
    if (bytes[index] != static_cast<std::uint8_t>(kFrameMagic[index])) return false;
  }
  if (read_be16(bytes + 4) != kProtocolVersion) return false;
  for (std::size_t index = 56; index < kFrameHeaderBytes; ++index) if (bytes[index] != 0) return false;
  out.type = read_be16(bytes + 6);
  out.opcode = read_be32(bytes + 8);
  for (std::size_t index = 0; index < out.epoch.size(); ++index) out.epoch[index] = bytes[12 + index];
  out.sequence = read_be64(bytes + 28);
  out.operation_id = read_be64(bytes + 36);
  out.fragment_index = read_be16(bytes + 44);
  out.fragment_count = read_be16(bytes + 46);
  out.logical_total = read_be32(bytes + 48);
  out.payload_bytes = read_be16(bytes + 52);
  out.flags = read_be16(bytes + 54);
  return out.payload_bytes <= kMaximumPayloadBytes;
}

inline bool decode_message_frame(const std::uint8_t* bytes, std::size_t length, FrameFields& out,
                                 const std::uint8_t** out_payload) noexcept {
  if (out_payload == nullptr || !decode_frame_header(bytes, length, out)
      || length != kFrameHeaderBytes + out.payload_bytes) return false;
  *out_payload = bytes + kFrameHeaderBytes;
  return true;
}

inline bool decode_frame(const std::uint8_t* bytes, std::size_t length, FrameFields& out) noexcept {
  if (length != kFrameBytes) return false;
  for (std::size_t index = 0; index < sizeof(kFrameMagic); ++index) {
    if (bytes[index] != static_cast<std::uint8_t>(kFrameMagic[index])) return false;
  }
  if (read_be16(bytes + 4) != kProtocolVersion) return false;
  for (std::size_t index = 56; index < kFrameBytes; ++index) if (bytes[index] != 0) return false;
  out.type = read_be16(bytes + 6);
  out.opcode = read_be32(bytes + 8);
  for (std::size_t index = 0; index < out.epoch.size(); ++index) out.epoch[index] = bytes[12 + index];
  out.sequence = read_be64(bytes + 28);
  out.operation_id = read_be64(bytes + 36);
  out.fragment_index = read_be16(bytes + 44);
  out.fragment_count = read_be16(bytes + 46);
  out.logical_total = read_be32(bytes + 48);
  out.payload_bytes = read_be16(bytes + 52);
  out.flags = read_be16(bytes + 54);
  return true;
}

inline bool is_startup_frame(const FrameFields& fields, std::uint16_t type) noexcept {
  return fields.type == type && fields.opcode == 0 && fields.sequence == 1
    && fields.operation_id == kStartupOperationId && fields.fragment_index == 0
    && fields.fragment_count == 1 && fields.logical_total == 0
    && fields.payload_bytes == 0 && fields.flags == 0;
}

inline bool equal_epoch(const FrameFields& left, const FrameFields& right) noexcept {
  for (std::size_t index = 0; index < left.epoch.size(); ++index) {
    if (left.epoch[index] != right.epoch[index]) return false;
  }
  return true;
}

}  // namespace ofsl::host::linux_d05
