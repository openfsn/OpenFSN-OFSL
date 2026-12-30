#pragma once

#include "d05_protocol.hpp"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <utility>
#include <vector>

namespace ofsl::host::linux_d05 {

inline constexpr std::size_t kApplicationEnvelopeBytes = 32;
inline constexpr std::size_t kMaximumSessionOperations = 1024;

struct LogicalMessage final {
  FrameFields header{};
  std::vector<std::uint8_t> bytes;
};

struct MessageAssembler final {
  FrameFields first{};
  std::uint16_t nextFragment = 0;
  std::uint32_t maximumBytes = 0;
  std::vector<std::uint8_t> bytes;
};

struct ApplicationEnvelope final {
  std::uint64_t resource_id = 0;
  std::int32_t status = 0;
  std::uint32_t part1_length = 0;
  std::uint32_t part2_length = 0;
  std::uint32_t flags = 0;
};

inline bool begin_message(const FrameFields& first, std::uint16_t expected_type,
                          const std::array<std::uint8_t, 16>& epoch,
                          std::uint64_t expected_sequence, std::uint32_t maximum_bytes,
                          MessageAssembler& out) noexcept {
  FrameFields expected_epoch{};
  expected_epoch.epoch = epoch;
  if (first.type != expected_type || !equal_epoch(first, expected_epoch)
      || first.sequence != expected_sequence || first.operation_id <= kStartupOperationId
      || first.fragment_index != 0 || first.flags != 0 || first.logical_total < kApplicationEnvelopeBytes
      || first.logical_total > maximum_bytes || first.fragment_count == 0) return false;
  const std::uint32_t minimum_fragments =
      (first.logical_total + static_cast<std::uint32_t>(kMaximumPayloadBytes) - 1)
      / static_cast<std::uint32_t>(kMaximumPayloadBytes);
  if (first.fragment_count != minimum_fragments) return false;
  out.first = first;
  out.nextFragment = 0;
  out.maximumBytes = maximum_bytes;
  try {
    out.bytes.clear();
    out.bytes.reserve(first.logical_total);
  } catch (...) {
    return false;
  }
  return true;
}

inline bool append_message_frame(MessageAssembler& assembler, const FrameFields& fields,
                                 const std::uint8_t* payload, std::size_t payload_length) noexcept {
  if (payload == nullptr || assembler.nextFragment >= assembler.first.fragment_count
      || fields.type != assembler.first.type || fields.opcode != assembler.first.opcode
      || !equal_epoch(fields, assembler.first) || fields.sequence != assembler.first.sequence
      || fields.operation_id != assembler.first.operation_id
      || fields.fragment_index != assembler.nextFragment
      || fields.fragment_count != assembler.first.fragment_count
      || fields.logical_total != assembler.first.logical_total || fields.flags != 0
      || payload_length == 0 || payload_length != fields.payload_bytes
      || payload_length > kMaximumPayloadBytes
      || payload_length > assembler.first.logical_total - assembler.bytes.size()) return false;
  const std::size_t remaining_after = assembler.first.logical_total - assembler.bytes.size() - payload_length;
  const std::size_t fragments_after = assembler.first.fragment_count - assembler.nextFragment - 1;
  if (remaining_after > fragments_after * kMaximumPayloadBytes || remaining_after < fragments_after) return false;
  try {
    assembler.bytes.insert(assembler.bytes.end(), payload, payload + payload_length);
  } catch (...) {
    return false;
  }
  ++assembler.nextFragment;
  return true;
}

inline bool finish_message(MessageAssembler&& assembler, LogicalMessage& out) noexcept {
  if (assembler.nextFragment != assembler.first.fragment_count
      || assembler.bytes.size() != assembler.first.logical_total
      || assembler.bytes.size() > assembler.maximumBytes) return false;
  out.header = assembler.first;
  out.bytes = std::move(assembler.bytes);
  return true;
}

inline bool decode_application_envelope(const LogicalMessage& message,
                                        ApplicationEnvelope& out) noexcept {
  if (message.bytes.size() < kApplicationEnvelopeBytes) return false;
  const std::uint8_t* const bytes = message.bytes.data();
  out.resource_id = read_be64(bytes);
  out.status = static_cast<std::int32_t>(read_be32(bytes + 8));
  out.part1_length = read_be32(bytes + 12);
  out.part2_length = read_be32(bytes + 16);
  out.flags = read_be32(bytes + 20);
  if (read_be64(bytes + 24) != 0 || out.flags != 0) return false;
  const std::uint64_t parts = static_cast<std::uint64_t>(out.part1_length) + out.part2_length;
  return parts == message.bytes.size() - kApplicationEnvelopeBytes;
}

inline void encode_application_envelope(const ApplicationEnvelope& fields,
                                        std::uint8_t* out) noexcept {
  write_be64(out, fields.resource_id);
  write_be32(out + 8, static_cast<std::uint32_t>(fields.status));
  write_be32(out + 12, fields.part1_length);
  write_be32(out + 16, fields.part2_length);
  write_be32(out + 20, fields.flags);
  write_be64(out + 24, 0);
}

inline bool make_logical_body(const ApplicationEnvelope& envelope,
                              const std::uint8_t* part1, std::size_t part1_length,
                              const std::uint8_t* part2, std::size_t part2_length,
                              std::uint32_t maximum_bytes,
                              std::vector<std::uint8_t>& out) noexcept {
  if (maximum_bytes < kApplicationEnvelopeBytes || part1_length > UINT32_MAX || part2_length > UINT32_MAX
      || (part1_length != 0 && part1 == nullptr) || (part2_length != 0 && part2 == nullptr)
      || part1_length + part2_length > maximum_bytes - kApplicationEnvelopeBytes) return false;
  try {
    out.resize(kApplicationEnvelopeBytes + part1_length + part2_length);
  } catch (...) {
    return false;
  }
  encode_application_envelope(envelope, out.data());
  if (part1_length != 0) std::memcpy(out.data() + kApplicationEnvelopeBytes, part1, part1_length);
  if (part2_length != 0) std::memcpy(out.data() + kApplicationEnvelopeBytes + part1_length, part2, part2_length);
  return true;
}

inline bool encode_message_frames(const FrameFields& logical_header,
                                  const std::vector<std::uint8_t>& body,
                                  std::array<std::uint8_t, kMaximumFrameBytes>& frame,
                                  std::size_t& frame_length,
                                  std::size_t fragment_index) noexcept {
  if (body.empty() || body.size() > logical_header.logical_total
      || body.size() <= fragment_index * kMaximumPayloadBytes) return false;
  const std::size_t offset = fragment_index * kMaximumPayloadBytes;
  const std::size_t payload_length = std::min(kMaximumPayloadBytes, body.size() - offset);
  FrameFields fields = logical_header;
  fields.fragment_index = static_cast<std::uint16_t>(fragment_index);
  fields.payload_bytes = static_cast<std::uint16_t>(payload_length);
  if (fields.fragment_count == 0 || fields.fragment_index >= fields.fragment_count
      || body.size() != fields.logical_total) return false;
  encode_message_frame(fields, body.data() + offset, payload_length, frame, frame_length);
  return frame_length != 0;
}

}  // namespace ofsl::host::linux_d05
