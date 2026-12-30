// 由 OFSL Generator 自动生成的 crypto_stream 模块错误码映射片段；请勿手改，由 ofsn_runtime.cpp 按宏包含。
// Generated module error mapping for crypto_stream. Included by ofsn_runtime.cpp.
#ifdef OFSN_STATUS_MESSAGE_CASES

    case -30001: return "invalid ciphertext";

    case -30002: return "invalid key";

    case -30003: return "unsupported algorithm";

    case -30004: return "invalid state";

#endif

#ifdef OFSN_STATUS_NAME_CASES

    case -30001: return "OFSN_CRYPTO_STREAM_ERR_INVALID_CIPHERTEXT";

    case -30002: return "OFSN_CRYPTO_STREAM_ERR_INVALID_KEY";

    case -30003: return "OFSN_CRYPTO_STREAM_ERR_UNSUPPORTED_ALGORITHM";

    case -30004: return "OFSN_CRYPTO_STREAM_ERR_INVALID_STATE";

#endif
