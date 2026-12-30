// 由 OFSL Generator 自动生成的 terminal 模块错误码映射片段；请勿手改，由 ofsn_runtime.cpp 按宏包含。
// Generated module error mapping for terminal. Included by ofsn_runtime.cpp.
#ifdef OFSN_STATUS_MESSAGE_CASES

    case -55001: return "not a tty";

    case -55002: return "unsafe escape sequence";

    case -55003: return "io error";

    case -55004: return "limit exceeded";

#endif

#ifdef OFSN_STATUS_NAME_CASES

    case -55001: return "OFSN_TERMINAL_ERR_NOT_A_TTY";

    case -55002: return "OFSN_TERMINAL_ERR_UNSAFE_ESCAPE_SEQUENCE";

    case -55003: return "OFSN_TERMINAL_ERR_IO_ERROR";

    case -55004: return "OFSN_TERMINAL_ERR_LIMIT_EXCEEDED";

#endif
