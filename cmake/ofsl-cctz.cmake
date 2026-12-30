include_guard(GLOBAL)

# Native 与 WASM 复用唯一 third_party/cctz v2.5 + third_party/iana-tzdata 2026f 纯内存静态目标；
# 直接由 ofsl_embedded_tzdata.cpp 提供 ZoneInfoSource 基类实现与唯一强符号工厂，替代上游 zone_info_source.cc 弱定义，
# 确保 Windows / Linux / WASM 三端零循环依赖、零宿主文件系统访问与零外网请求。
function(ofsl_define_private_cctz)
    if(TARGET ofsl_cctz)
        return()
    endif()

    set(_ofsl_cctz_root "${OFSL_ROOT}/third_party/cctz")
    set(_ofsl_tzdata_root "${OFSL_ROOT}/third_party/iana-tzdata")

    set(_ofsl_cctz_headers
        "${_ofsl_cctz_root}/include/cctz/civil_time.h"
        "${_ofsl_cctz_root}/include/cctz/civil_time_detail.h"
        "${_ofsl_cctz_root}/include/cctz/time_zone.h"
        "${_ofsl_cctz_root}/include/cctz/zone_info_source.h"
    )
    set(_ofsl_cctz_sources
        "${_ofsl_cctz_root}/src/civil_time_detail.cc"
        "${_ofsl_cctz_root}/src/time_zone_fixed.cc"
        "${_ofsl_cctz_root}/src/time_zone_fixed.h"
        "${_ofsl_cctz_root}/src/time_zone_format.cc"
        "${_ofsl_cctz_root}/src/time_zone_if.cc"
        "${_ofsl_cctz_root}/src/time_zone_if.h"
        "${_ofsl_cctz_root}/src/time_zone_impl.cc"
        "${_ofsl_cctz_root}/src/time_zone_impl.h"
        "${_ofsl_cctz_root}/src/time_zone_info.cc"
        "${_ofsl_cctz_root}/src/time_zone_info.h"
        "${_ofsl_cctz_root}/src/time_zone_libc.cc"
        "${_ofsl_cctz_root}/src/time_zone_libc.h"
        "${_ofsl_cctz_root}/src/time_zone_lookup.cc"
        "${_ofsl_cctz_root}/src/time_zone_posix.cc"
        "${_ofsl_cctz_root}/src/time_zone_posix.h"
        "${_ofsl_cctz_root}/src/tzfile.h"
    )
    set(_ofsl_tzdata_sources
        "${_ofsl_tzdata_root}/ofsl_embedded_tzdata.h"
        "${_ofsl_tzdata_root}/ofsl_embedded_tzdata.cpp"
    )

    foreach(_required_file IN LISTS _ofsl_cctz_headers _ofsl_cctz_sources _ofsl_tzdata_sources)
        if(NOT EXISTS "${_required_file}")
            message(FATAL_ERROR "OFSL vendored cctz/tzdata source is missing: ${_required_file}")
        endif()
    endforeach()

    if(NOT COMMAND ofsl_define_private_zlib)
        include("${OFSL_ROOT}/cmake/ofsl-zlib.cmake")
    endif()
    ofsl_define_private_zlib()

    add_library(ofsl_cctz STATIC
        ${_ofsl_cctz_headers}
        ${_ofsl_cctz_sources}
        ${_ofsl_tzdata_sources}
    )
    target_include_directories(ofsl_cctz
        PUBLIC
            "${_ofsl_cctz_root}/include"
            "${_ofsl_tzdata_root}"
        PRIVATE
            "${_ofsl_cctz_root}/src"
    )
    target_link_libraries(ofsl_cctz
        PRIVATE
            ofsl_zlib
    )
    target_compile_features(ofsl_cctz PRIVATE cxx_std_20)
    set_target_properties(ofsl_cctz PROPERTIES
        POSITION_INDEPENDENT_CODE ON
        CXX_VISIBILITY_PRESET hidden
        VISIBILITY_INLINES_HIDDEN ON
    )

    if(EMSCRIPTEN OR OFSL_TARGET_WASM)
        if(NOT COMMAND ofsl_apply_wasm_path_prefix_map_options)
            include("${OFSL_ROOT}/cmake/wasm.cmake")
        endif()
        ofsl_apply_wasm_path_prefix_map_options(ofsl_cctz)
    endif()

    if(MSVC AND NOT EMSCRIPTEN)
        target_compile_options(ofsl_cctz PRIVATE /W0 /utf-8 /EHsc)
        if(COMMAND ofsl_apply_msvc_reproducible)
            ofsl_apply_msvc_reproducible(ofsl_cctz)
        endif()
    elseif(CMAKE_CXX_COMPILER_ID MATCHES "GNU|Clang|AppleClang" OR EMSCRIPTEN)
        target_compile_options(ofsl_cctz PRIVATE -w)
    endif()
endfunction()
