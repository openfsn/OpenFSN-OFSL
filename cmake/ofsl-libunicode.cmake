include_guard(GLOBAL)

# Native 与 WASM 复用唯一 third_party/libregexp 内的 QuickJS-ng libunicode 纯内存静态目标；
# 仅向消费者暴露生成的薄头文件目录（仅含 libunicode.h），严格将 cutils.h 隔离在 PRIVATE 作用域，防止 _WIN32 等宏污染消费者。
function(ofsl_define_private_libunicode)
    if(TARGET ofsl_libunicode)
        return()
    endif()

    set(_ofsl_libunicode_root "${OFSL_ROOT}/third_party/libregexp")
    foreach(_required_file IN ITEMS libunicode.c libunicode.h libunicode-table.h cutils.h)
        if(NOT EXISTS "${_ofsl_libunicode_root}/${_required_file}")
            message(FATAL_ERROR "OFSL vendored libunicode source is missing: ${_ofsl_libunicode_root}/${_required_file}")
        endif()
    endforeach()

    # 生成仅含 libunicode.h 的受控公开头文件目录，禁止将 third_party/libregexp 暴露到 INTERFACE_INCLUDE_DIRECTORIES。
    set(_ofsl_libunicode_inc_dir "${CMAKE_BINARY_DIR}/third_party/ofsl-libunicode/include")
    file(MAKE_DIRECTORY "${_ofsl_libunicode_inc_dir}")
    configure_file(
        "${_ofsl_libunicode_root}/libunicode.h"
        "${_ofsl_libunicode_inc_dir}/libunicode.h"
        COPYONLY
    )

    add_library(ofsl_libunicode STATIC
        "${_ofsl_libunicode_root}/libunicode.c"
    )
    target_include_directories(ofsl_libunicode
        PRIVATE
            "${_ofsl_libunicode_root}"
        PUBLIC
            "${_ofsl_libunicode_inc_dir}"
    )
    target_compile_features(ofsl_libunicode PRIVATE c_std_11)
    set_target_properties(ofsl_libunicode PROPERTIES
        POSITION_INDEPENDENT_CODE ON
        C_VISIBILITY_PRESET hidden
        VISIBILITY_INLINES_HIDDEN ON
    )

    if(EMSCRIPTEN OR OFSL_TARGET_WASM)
        if(NOT COMMAND ofsl_apply_wasm_path_prefix_map_options)
            include("${OFSL_ROOT}/cmake/wasm.cmake")
        endif()
        ofsl_apply_wasm_path_prefix_map_options(ofsl_libunicode)
    endif()

    # 仅屏蔽上游第三方 C 源码自身编译告警，绝不削弱 OFSL 自研源码告警级别。
    if(MSVC AND NOT EMSCRIPTEN)
        target_compile_definitions(ofsl_libunicode PRIVATE
            _CRT_SECURE_NO_DEPRECATE
            _CRT_NONSTDC_NO_DEPRECATE
        )
        target_compile_options(ofsl_libunicode PRIVATE /W0 /utf-8)
        if(COMMAND ofsl_apply_msvc_reproducible)
            ofsl_apply_msvc_reproducible(ofsl_libunicode)
        endif()
    elseif(CMAKE_C_COMPILER_ID MATCHES "GNU|Clang|AppleClang" OR EMSCRIPTEN)
        target_compile_options(ofsl_libunicode PRIVATE -w)
    endif()
endfunction()
