// @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1d-net-fs-tty-ipc-primitives
#ifndef OPENFSN_OFSL_CPP_CORE_NETWORK_CIDR_NETWORK_CIDR_CORE_H_
#define OPENFSN_OFSL_CPP_CORE_NETWORK_CIDR_NETWORK_CIDR_CORE_H_

// network_cidr 纯值 IPv4/IPv6 CIDR 解析、归类、网段包含、重叠与阻断列表匹配核心声明。

#include "../../c_api/ofsn_network_cidr.h"
#include "../ofstd/ofstd_storage.h"

#include <cstdint>

namespace ofsl::network_cidr {

struct CidrInfo final {
  ofsl::ofstd::TextStorage canonical;
  ofsl::ofstd::TextStorage networkAddress;
  std::uint32_t prefixLength = 0U;
  std::uint32_t ipVersion = 0U;
  bool isPrivate = false;
  bool isLoopback = false;
  bool isLinkLocal = false;
};

ofsn_status_t cidrParse(
    const char* cidr_text,
    std::uint64_t cidr_text_len,
    std::uint8_t* out_buf,
    std::uint64_t out_cap,
    std::uint64_t* out_len) noexcept;

ofsn_status_t cidrContains(
    const char* cidr_text,
    std::uint64_t cidr_text_len,
    const char* ip_address,
    std::uint64_t ip_address_len,
    std::int32_t* out_value) noexcept;

ofsn_status_t cidrOverlaps(
    const char* left_cidr,
    std::uint64_t left_cidr_len,
    const char* right_cidr,
    std::uint64_t right_cidr_len,
    std::int32_t* out_value) noexcept;

ofsn_status_t blockListMatch(
    const std::uint8_t* rules,
    std::uint64_t rules_len,
    const char* ip_address,
    std::uint64_t ip_address_len,
    std::int32_t* out_value) noexcept;

}  // namespace ofsl::network_cidr

#endif  // OPENFSN_OFSL_CPP_CORE_NETWORK_CIDR_NETWORK_CIDR_CORE_H_
