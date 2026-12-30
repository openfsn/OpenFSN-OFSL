// 由 OFSL Generator 自动生成的 hardware_attestation 模块错误码映射片段；请勿手改，由 ofsn_runtime.cpp 按宏包含。
// Generated module error mapping for hardware_attestation. Included by ofsn_runtime.cpp.
#ifdef OFSN_STATUS_MESSAGE_CASES

    case -63001: return "attest unavailable";

    case -63002: return "attest nonce invalid";

    case -63003: return "attest rate limited";

    case -63004: return "attest hardware failed";

    case -63005: return "attest invalid request";

#endif

#ifdef OFSN_STATUS_NAME_CASES

    case -63001: return "OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_UNAVAILABLE";

    case -63002: return "OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_NONCE_INVALID";

    case -63003: return "OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_RATE_LIMITED";

    case -63004: return "OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_HARDWARE_FAILED";

    case -63005: return "OFSN_HARDWARE_ATTESTATION_ERR_ATTEST_INVALID_REQUEST";

#endif
