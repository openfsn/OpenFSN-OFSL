// 由 OFSL Generator 自动生成的 format_cbor 模块错误码映射片段；请勿手改，由 ofsn_runtime.cpp 按宏包含。
// Generated module error mapping for format_cbor. Included by ofsn_runtime.cpp.
#ifdef OFSN_STATUS_MESSAGE_CASES

    case -60001: return "cbor syntax error";

    case -60002: return "cbor truncated";

    case -60003: return "cbor depth exceeded";

    case -60004: return "cbor node limit exceeded";

    case -60005: return "cbor size limit exceeded";

    case -60006: return "cbor invalid envelope";

#endif

#ifdef OFSN_STATUS_NAME_CASES

    case -60001: return "OFSN_FORMAT_CBOR_ERR_CBOR_SYNTAX_ERROR";

    case -60002: return "OFSN_FORMAT_CBOR_ERR_CBOR_TRUNCATED";

    case -60003: return "OFSN_FORMAT_CBOR_ERR_CBOR_DEPTH_EXCEEDED";

    case -60004: return "OFSN_FORMAT_CBOR_ERR_CBOR_NODE_LIMIT_EXCEEDED";

    case -60005: return "OFSN_FORMAT_CBOR_ERR_CBOR_SIZE_LIMIT_EXCEEDED";

    case -60006: return "OFSN_FORMAT_CBOR_ERR_CBOR_INVALID_ENVELOPE";

#endif
