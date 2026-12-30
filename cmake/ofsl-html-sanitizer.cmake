# @aiep ofsl-plan-0015-v223-format-intl-and-attestation#feature/v223-wave1a-format-family
# OFSL Layer 0 共享纯 C++ HTML 白名单净化器私有静态目标（零外部依赖，Native 与 WASM 双端同源）。
include_guard(GLOBAL)

function(ofsl_define_private_html_sanitizer)
    if(TARGET ofsl_html_sanitizer)
        return()
    endif()

    set(_ofsl_html_sanitizer_root "${OFSL_ROOT}/cpp/core/html_sanitizer")
    set(_ofsl_html_sanitizer_headers
        "${_ofsl_html_sanitizer_root}/html_sanitizer.hpp"
    )
    set(_ofsl_html_sanitizer_sources
        "${_ofsl_html_sanitizer_root}/html_sanitizer.cpp"
    )

    foreach(_required_file IN LISTS _ofsl_html_sanitizer_headers _ofsl_html_sanitizer_sources)
        if(NOT EXISTS "${_required_file}")
            message(FATAL_ERROR "OFSL Layer 0 html_sanitizer source is missing: ${_required_file}")
        endif()
    endforeach()

    add_library(ofsl_html_sanitizer STATIC
        ${_ofsl_html_sanitizer_headers}
        ${_ofsl_html_sanitizer_sources}
    )
    target_include_directories(ofsl_html_sanitizer
        PUBLIC
            "${_ofsl_html_sanitizer_root}"
        PRIVATE
            "${OFSL_ROOT}/cpp/runtime"
    )
    target_compile_features(ofsl_html_sanitizer PRIVATE cxx_std_20)
    set_target_properties(ofsl_html_sanitizer PROPERTIES
        POSITION_INDEPENDENT_CODE ON
        CXX_VISIBILITY_PRESET hidden
        VISIBILITY_INLINES_HIDDEN ON
    )

    if(EMSCRIPTEN OR OFSL_TARGET_WASM)
        if(NOT COMMAND ofsl_apply_wasm_path_prefix_map_options)
            include("${OFSL_ROOT}/cmake/wasm.cmake")
        endif()
        ofsl_apply_wasm_path_prefix_map_options(ofsl_html_sanitizer)
    else()
        if(COMMAND ofsl_apply_hardening_options)
            ofsl_apply_hardening_options(ofsl_html_sanitizer)
        endif()
    endif()

    if(MSVC AND NOT EMSCRIPTEN)
        target_compile_options(ofsl_html_sanitizer PRIVATE /utf-8 /EHsc /W4 /WX)
        if(COMMAND ofsl_apply_msvc_reproducible)
            ofsl_apply_msvc_reproducible(ofsl_html_sanitizer)
        endif()
    elseif(CMAKE_CXX_COMPILER_ID MATCHES "GNU|Clang|AppleClang" OR EMSCRIPTEN)
        target_compile_options(ofsl_html_sanitizer PRIVATE -Wall -Wextra -Werror)
    endif()
endfunction()
