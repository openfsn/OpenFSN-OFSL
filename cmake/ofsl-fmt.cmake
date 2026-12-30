# @aiep ofsl-plan-0014-v222-async-model-and-stdlib-core#feature/wave1c-ofstd-decimal-collections-text
# 私有 header-only fmt 接入模块：零修改复用仓内 third_party/soci/3rdparty/fmt/include，
# 严禁定义上游全局目标名 fmt::fmt，防止与 SOCI 内部 fmt 符号或目标冲突。
include_guard(GLOBAL)

function(ofsl_define_private_fmt)
    if(TARGET ofsl_fmt_header_only)
        return()
    endif()
    set(_ofsl_fmt_include_dir "${OFSL_ROOT}/third_party/soci/3rdparty/fmt/include")
    if(NOT EXISTS "${_ofsl_fmt_include_dir}/fmt/format.h")
        message(FATAL_ERROR "OFSL vendored header-only fmt 头文件缺失：${_ofsl_fmt_include_dir}/fmt/format.h")
    endif()

    add_library(ofsl_fmt_header_only INTERFACE)
    target_include_directories(ofsl_fmt_header_only INTERFACE "${_ofsl_fmt_include_dir}")
    target_compile_definitions(ofsl_fmt_header_only INTERFACE FMT_HEADER_ONLY=1)
endfunction()
