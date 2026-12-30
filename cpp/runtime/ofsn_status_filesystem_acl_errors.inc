// 由 OFSL Generator 自动生成的 filesystem_acl 模块错误码映射片段；请勿手改，由 ofsn_runtime.cpp 按宏包含。
// Generated module error mapping for filesystem_acl. Included by ofsn_runtime.cpp.
#ifdef OFSN_STATUS_MESSAGE_CASES

    case -37001: return "not found";

    case -37002: return "already exists";

    case -37003: return "access denied";

    case -37004: return "private access denied";

    case -37008: return "io failed";

#endif

#ifdef OFSN_STATUS_NAME_CASES

    case -37001: return "OFSN_FILESYSTEM_ACL_ERR_NOT_FOUND";

    case -37002: return "OFSN_FILESYSTEM_ACL_ERR_ALREADY_EXISTS";

    case -37003: return "OFSN_FILESYSTEM_ACL_ERR_ACCESS_DENIED";

    case -37004: return "OFSN_FILESYSTEM_ACL_ERR_PRIVATE_ACCESS_DENIED";

    case -37008: return "OFSN_FILESYSTEM_ACL_ERR_IO_FAILED";

#endif
