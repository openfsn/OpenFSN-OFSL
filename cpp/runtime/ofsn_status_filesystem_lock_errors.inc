// 由 OFSL Generator 自动生成的 filesystem_lock 模块错误码映射片段；请勿手改，由 ofsn_runtime.cpp 按宏包含。
// Generated module error mapping for filesystem_lock. Included by ofsn_runtime.cpp.
#ifdef OFSN_STATUS_MESSAGE_CASES

    case -36001: return "not found";

    case -36003: return "access denied";

    case -36005: return "lock conflict";

    case -36006: return "is directory";

    case -36008: return "io failed";

    case -36009: return "invalid size";

#endif

#ifdef OFSN_STATUS_NAME_CASES

    case -36001: return "OFSN_FILESYSTEM_LOCK_ERR_NOT_FOUND";

    case -36003: return "OFSN_FILESYSTEM_LOCK_ERR_ACCESS_DENIED";

    case -36005: return "OFSN_FILESYSTEM_LOCK_ERR_LOCK_CONFLICT";

    case -36006: return "OFSN_FILESYSTEM_LOCK_ERR_IS_DIRECTORY";

    case -36008: return "OFSN_FILESYSTEM_LOCK_ERR_IO_FAILED";

    case -36009: return "OFSN_FILESYSTEM_LOCK_ERR_INVALID_SIZE";

#endif
