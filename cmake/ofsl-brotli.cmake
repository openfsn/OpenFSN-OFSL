include_guard(GLOBAL)

# Native 与 WASM 复用唯一 third_party/brotli v1.2.1（MIT）纯内存静态目标；
# 仅编译 c/{common,dec,enc}/*.c，禁用共享导出符号并开启全隐藏可见性。
function(ofsl_define_private_brotli)
    if(TARGET ofsl_brotli)
        return()
    endif()

    set(_ofsl_brotli_root "${OFSL_ROOT}/third_party/brotli")
    set(_ofsl_brotli_inc "${_ofsl_brotli_root}/c/include")
    if(NOT EXISTS "${_ofsl_brotli_inc}/brotli/encode.h"
        OR NOT EXISTS "${_ofsl_brotli_inc}/brotli/decode.h"
        OR NOT EXISTS "${_ofsl_brotli_root}/LICENSE")
        message(FATAL_ERROR "OFSL vendored brotli source is missing under ${_ofsl_brotli_root}")
    endif()

    file(GLOB _ofsl_brotli_common_sources CONFIGURE_DEPENDS "${_ofsl_brotli_root}/c/common/*.c")
    file(GLOB _ofsl_brotli_dec_sources CONFIGURE_DEPENDS "${_ofsl_brotli_root}/c/dec/*.c")
    file(GLOB _ofsl_brotli_enc_sources CONFIGURE_DEPENDS "${_ofsl_brotli_root}/c/enc/*.c")
    list(SORT _ofsl_brotli_common_sources)
    list(SORT _ofsl_brotli_dec_sources)
    list(SORT _ofsl_brotli_enc_sources)
    set(_ofsl_brotli_sources
        ${_ofsl_brotli_common_sources}
        ${_ofsl_brotli_dec_sources}
        ${_ofsl_brotli_enc_sources}
    )
    if(NOT _ofsl_brotli_sources)
        message(FATAL_ERROR "OFSL vendored brotli C sources are empty under ${_ofsl_brotli_root}/c")
    endif()

    add_library(ofsl_brotli STATIC ${_ofsl_brotli_sources})
    target_include_directories(ofsl_brotli
        PUBLIC
            "${_ofsl_brotli_inc}"
    )
    target_compile_features(ofsl_brotli PRIVATE c_std_99)
    set_target_properties(ofsl_brotli PROPERTIES
        POSITION_INDEPENDENT_CODE ON
        C_VISIBILITY_PRESET hidden
        VISIBILITY_INLINES_HIDDEN ON
    )

    if(EMSCRIPTEN OR OFSL_TARGET_WASM)
        if(NOT COMMAND ofsl_apply_wasm_path_prefix_map_options)
            include("${OFSL_ROOT}/cmake/wasm.cmake")
        endif()
        ofsl_apply_wasm_path_prefix_map_options(ofsl_brotli)
    endif()

    if(MSVC AND NOT EMSCRIPTEN)
        target_compile_definitions(ofsl_brotli PRIVATE
            _CRT_SECURE_NO_WARNINGS
            _CRT_SECURE_NO_DEPRECATE
            _CRT_NONSTDC_NO_DEPRECATE
        )
        target_compile_options(ofsl_brotli PRIVATE /W0 /utf-8)
        if(COMMAND ofsl_apply_msvc_reproducible)
            ofsl_apply_msvc_reproducible(ofsl_brotli)
        endif()
    elseif(CMAKE_C_COMPILER_ID MATCHES "GNU|Clang|AppleClang" OR EMSCRIPTEN)
        target_compile_options(ofsl_brotli PRIVATE -w)
    endif()
endfunction()
