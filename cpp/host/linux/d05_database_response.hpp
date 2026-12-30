#pragma once

#if defined(__linux__)

#include "d05_message.hpp"
#include "../../runtime/ofsn_status.h"

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <utility>
#include <vector>

namespace ofsl::host::linux_d05 {

inline void set_database_response_header(const LogicalMessage& request, LogicalMessage& response,
                                         std::size_t body_size) noexcept {
  const auto fragments = (body_size + kMaximumPayloadBytes - 1) / kMaximumPayloadBytes;
  response.header = request.header;
  response.header.type = kResponseType;
  response.header.fragment_index = 0;
  response.header.fragment_count = static_cast<std::uint16_t>(fragments);
  response.header.logical_total = static_cast<std::uint32_t>(body_size);
  response.header.payload_bytes = static_cast<std::uint16_t>(
      std::min(body_size, kMaximumPayloadBytes));
  response.header.flags = 0;
}

inline ofsn_status_t make_database_json_response(const LogicalMessage& request,
                                                 LogicalMessage& response,
                                                 ofsn_status_t status,
                                                 std::uint64_t resource_id,
                                                 std::vector<std::uint8_t>&& json,
                                                 bool& shutting_down) noexcept {
  if (json.empty() || json.size() > kMaximumResponseBytes - kApplicationEnvelopeBytes
      || json.size() > UINT32_MAX) {
    shutting_down = true;
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  const auto json_length = json.size();
  try {
    if (json.capacity() < json_length + kApplicationEnvelopeBytes)
      json.reserve(json_length + kApplicationEnvelopeBytes);
    json.insert(json.begin(), kApplicationEnvelopeBytes, std::uint8_t{0});
  } catch (...) {
    shutting_down = true;
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  ApplicationEnvelope envelope{};
  envelope.resource_id = resource_id;
  envelope.status = status;
  envelope.part1_length = static_cast<std::uint32_t>(json_length);
  encode_application_envelope(envelope, json.data());
  set_database_response_header(request, response, json.size());
  response.bytes = std::move(json);
  return OFSN_OK;
}

inline ofsn_status_t make_database_response(const LogicalMessage& request,
                                            LogicalMessage& response,
                                            ofsn_status_t status,
                                            std::uint64_t resource_id,
                                            const std::uint8_t* part1,
                                            std::size_t part1_length,
                                            const std::uint8_t* part2,
                                            std::size_t part2_length,
                                            bool& shutting_down) noexcept {
  ApplicationEnvelope envelope{};
  envelope.resource_id = resource_id;
  envelope.status = status;
  std::vector<std::uint8_t> body;
  if (!make_logical_body(envelope, part1, part1_length, part2, part2_length,
          kMaximumResponseBytes, body)) {
    shutting_down = true;
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  const auto fragments = (body.size() + kMaximumPayloadBytes - 1) / kMaximumPayloadBytes;
  if (fragments == 0 || fragments > UINT16_MAX) {
    shutting_down = true;
    return OFSN_ERR_RESOURCE_EXHAUSTED;
  }
  set_database_response_header(request, response, body.size());
  response.bytes = std::move(body);
  return OFSN_OK;
}

}  // namespace ofsl::host::linux_d05

#endif  // defined(__linux__)
