// 由 OFSL Generator 自动生成的 secret_store 模块错误码映射片段；请勿手改，由 ofsn_runtime.cpp 按宏包含。
// Generated module error mapping for secret_store. Included by ofsn_runtime.cpp.
#ifdef OFSN_STATUS_MESSAGE_CASES

    case -44001: return "payload too large";

    case -44002: return "secret not found";

    case -44003: return "secret store unavailable";

    case -44004: return "headless session";

#endif

#ifdef OFSN_STATUS_NAME_CASES

    case -44001: return "OFSN_SECRET_STORE_ERR_PAYLOAD_TOO_LARGE";

    case -44002: return "OFSN_SECRET_STORE_ERR_SECRET_NOT_FOUND";

    case -44003: return "OFSN_SECRET_STORE_ERR_SECRET_STORE_UNAVAILABLE";

    case -44004: return "OFSN_SECRET_STORE_ERR_HEADLESS_SESSION";

#endif
