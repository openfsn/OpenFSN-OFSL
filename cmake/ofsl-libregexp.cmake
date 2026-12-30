include_guard(GLOBAL)

# Native 与 WASM 复用唯一 third_party/libregexp 内的 QuickJS-ng libregexp 纯内存静态目标；
# 仅编译 libregexp.c 并公开链接 ofsl_libunicode（绝不重复编译 libunicode.c），
# 仅向消费者暴露生成的薄头文件目录（仅含 libregexp.h），严格将 cutils.h 隔离在 PRIVATE 作用域，防止 _WIN32 等宏污染消费者。
function(ofsl_define_private_libregexp)
    if(TARGET ofsl_libregexp)
        return()
    endif()

    set(_ofsl_libregexp_root "${OFSL_ROOT}/third_party/libregexp")
    foreach(_required_file IN ITEMS libregexp.c libregexp.h libregexp-opcode.h cutils.h libunicode.h LICENSE)
        if(NOT EXISTS "${_ofsl_libregexp_root}/${_required_file}")
            message(FATAL_ERROR "OFSL vendored libregexp source is missing: ${_ofsl_libregexp_root}/${_required_file}")
        endif()
    endforeach()

    # 先确保依赖的 Layer 0 静态目标 ofsl_libunicode 已就绪。
    include("${OFSL_ROOT}/cmake/ofsl-libunicode.cmake")
    ofsl_define_private_libunicode()

    # 生成仅含 libregexp.h 的受控公开头文件目录，禁止将 third_party/libregexp 暴露到 PUBLIC/INTERFACE。
    set(_ofsl_libregexp_inc_dir "${CMAKE_BINARY_DIR}/third_party/ofsl-libregexp/include")
    file(MAKE_DIRECTORY "${_ofsl_libregexp_inc_dir}")
    configure_file(
        "${_ofsl_libregexp_root}/libregexp.h"
        "${_ofsl_libregexp_inc_dir}/libregexp.h"
        COPYONLY
    )

    add_library(ofsl_libregexp STATIC
        "${_ofsl_libregexp_root}/libregexp.c"
    )
    target_link_libraries(ofsl_libregexp PUBLIC ofsl_libunicode)
    target_include_directories(ofsl_libregexp
        PRIVATE
            "${_ofsl_libregexp_root}"
        PUBLIC
            "${_ofsl_libregexp_inc_dir}"
    )
    target_compile_features(ofsl_libregexp PRIVATE c_std_11)
    set_target_properties(ofsl_libregexp PROPERTIES
        POSITION_INDEPENDENT_CODE ON
        C_VISIBILITY_PRESET hidden
        VISIBILITY_INLINES_HIDDEN ON
    )

    if(EMSCRIPTEN OR OFSL_TARGET_WASM)
        if(NOT COMMAND ofsl_apply_wasm_path_prefix_map_options)
            include("${OFSL_ROOT}/cmake/wasm.cmake")
        endif()
        ofsl_apply_wasm_path_prefix_map_options(ofsl_libregexp)
    endif()

    # 仅屏蔽上游第三方 C 源码自身编译告警，绝不削弱 OFSL 自研源码告警级别。
    if(MSVC AND NOT EMSCRIPTEN)
        target_compile_definitions(ofsl_libregexp PRIVATE
            _CRT_SECURE_NO_DEPRECATE
            _CRT_NONSTDC_NO_DEPRECATE
        )
        target_compile_options(ofsl_libregexp PRIVATE /W0 /utf-8)
        if(COMMAND ofsl_apply_msvc_reproducible)
            ofsl_apply_msvc_reproducible(ofsl_libregexp)
        endif()
    elseif(CMAKE_C_COMPILER_ID MATCHES "GNU|Clang|AppleClang" OR EMSCRIPTEN)
        target_compile_options(ofsl_libregexp PRIVATE -w)
    endif()
endfunction()
