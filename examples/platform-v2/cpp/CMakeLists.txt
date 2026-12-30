cmake_minimum_required(VERSION 3.24)
project(OFSLPlatformSourceFreeCppExample LANGUAGES CXX)

set(PLATFORM_SDK_ROOT "" CACHE PATH "物化 platform C++ SDK 根目录")
if(NOT PLATFORM_SDK_ROOT)
  message(FATAL_ERROR "必须通过 PLATFORM_SDK_ROOT 指定物化 SDK")
endif()

set(PLATFORM_CPP_ROOT "${PLATFORM_SDK_ROOT}/modules/platform/cpp")
set(PLATFORM_INCLUDE_ROOT "${PLATFORM_CPP_ROOT}/include")
if(WIN32 AND CMAKE_SIZEOF_VOID_P EQUAL 8)
  set(PLATFORM_DELIVERY_PLATFORM windows-x64)
  set(PLATFORM_CPP_SDK_NAME ofsl_platform_cpp_sdk_static.lib)
  set(PLATFORM_C_ABI_LINK_NAME ofsl_platform.lib)
  set(PLATFORM_RUNTIME_NAME ofsl_platform.dll)
  set(PLATFORM_C_ABI_LINK_KIND lib)
elseif(APPLE)
  if(CMAKE_SYSTEM_PROCESSOR MATCHES "^(arm64|aarch64)$")
    set(PLATFORM_DELIVERY_PLATFORM macos-aarch64)
  else()
    set(PLATFORM_DELIVERY_PLATFORM macos-x86_64)
  endif()
  set(PLATFORM_CPP_SDK_NAME libofsl_platform_cpp_sdk_static.a)
  set(PLATFORM_C_ABI_LINK_NAME libofsl_platform.dylib)
  set(PLATFORM_RUNTIME_NAME libofsl_platform.dylib)
  set(PLATFORM_C_ABI_LINK_KIND bin)
elseif(UNIX)
  if(CMAKE_SYSTEM_PROCESSOR MATCHES "^(arm64|aarch64)$")
    set(PLATFORM_DELIVERY_PLATFORM linux-aarch64)
  else()
    set(PLATFORM_DELIVERY_PLATFORM linux-x64)
  endif()
  set(PLATFORM_CPP_SDK_NAME libofsl_platform_cpp_sdk_static.a)
  set(PLATFORM_C_ABI_LINK_NAME libofsl_platform.so)
  set(PLATFORM_RUNTIME_NAME libofsl_platform.so)
  set(PLATFORM_C_ABI_LINK_KIND bin)
else()
  message(FATAL_ERROR "当前宿主不在 platform source-free C++ 示例范围内")
endif()
set(PLATFORM_LIBRARY_ROOT "${PLATFORM_CPP_ROOT}/lib/${PLATFORM_DELIVERY_PLATFORM}")
set(PLATFORM_BINARY_ROOT "${PLATFORM_CPP_ROOT}/bin/${PLATFORM_DELIVERY_PLATFORM}")
set(PLATFORM_CPP_SDK_LIBRARY "${PLATFORM_LIBRARY_ROOT}/${PLATFORM_CPP_SDK_NAME}")
set(PLATFORM_C_ABI_LINK_LIBRARY "${PLATFORM_CPP_ROOT}/${PLATFORM_C_ABI_LINK_KIND}/${PLATFORM_DELIVERY_PLATFORM}/${PLATFORM_C_ABI_LINK_NAME}" CACHE FILEPATH "包计划指定的 Native 链接库")
set(PLATFORM_NATIVE_LINKAGE "shared" CACHE STRING "包计划指定的 Native 消费方式")
set(PLATFORM_NATIVE_DEPENDENCIES "" CACHE STRING "包计划指定的 Native 依赖库")
if(NOT PLATFORM_NATIVE_LINKAGE MATCHES "^(shared|static)$")
  message(FATAL_ERROR "未知 Native 消费方式：${PLATFORM_NATIVE_LINKAGE}")
endif()
if(PLATFORM_NATIVE_LINKAGE STREQUAL "shared")
  set(PLATFORM_RUNTIME_LIBRARY "${PLATFORM_BINARY_ROOT}/${PLATFORM_RUNTIME_NAME}" CACHE FILEPATH "包计划指定的运行时动态库")
  get_filename_component(PLATFORM_RUNTIME_NAME "${PLATFORM_RUNTIME_LIBRARY}" NAME)
elseif(PLATFORM_RUNTIME_LIBRARY)
  message(FATAL_ERROR "静态消费者不得混入运行时动态库")
endif()

foreach(required_path IN ITEMS
    "${PLATFORM_INCLUDE_ROOT}/Platform.hpp"
    "${PLATFORM_INCLUDE_ROOT}/PlatformTypes.hpp"
    "${PLATFORM_INCLUDE_ROOT}/ofsn_platform.h"
    "${PLATFORM_INCLUDE_ROOT}/ofsn_context.h"
    "${PLATFORM_INCLUDE_ROOT}/ofsn_status.h"
    "${PLATFORM_CPP_SDK_LIBRARY}"
    "${PLATFORM_C_ABI_LINK_LIBRARY}"
    ${PLATFORM_NATIVE_DEPENDENCIES})
  if(NOT EXISTS "${required_path}")
    message(FATAL_ERROR "物化 platform C++ SDK 缺少：${required_path}")
  endif()
endforeach()

add_executable(platform_source_free_cpp_example main.cpp)
target_compile_features(platform_source_free_cpp_example PRIVATE cxx_std_20)
target_compile_options(platform_source_free_cpp_example PRIVATE $<$<CXX_COMPILER_ID:MSVC>:/utf-8>)
set_property(TARGET platform_source_free_cpp_example PROPERTY MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
target_include_directories(platform_source_free_cpp_example PRIVATE "${PLATFORM_INCLUDE_ROOT}")
target_link_libraries(platform_source_free_cpp_example PRIVATE
  "${PLATFORM_CPP_SDK_LIBRARY}"
  "${PLATFORM_C_ABI_LINK_LIBRARY}" ${PLATFORM_NATIVE_DEPENDENCIES})
if(UNIX AND NOT APPLE)
  set_target_properties(platform_source_free_cpp_example PROPERTIES BUILD_RPATH "$ORIGIN")
elseif(APPLE)
  set_target_properties(platform_source_free_cpp_example PROPERTIES BUILD_RPATH "@loader_path")
endif()
if(PLATFORM_NATIVE_LINKAGE STREQUAL "shared")
  if(NOT EXISTS "${PLATFORM_RUNTIME_LIBRARY}")
    message(FATAL_ERROR "缺少运行时动态库：${PLATFORM_RUNTIME_LIBRARY}")
  endif()
add_custom_command(TARGET platform_source_free_cpp_example POST_BUILD
  COMMAND "${CMAKE_COMMAND}" -E copy_if_different
    "${PLATFORM_RUNTIME_LIBRARY}"
    "$<TARGET_FILE_DIR:platform_source_free_cpp_example>/${PLATFORM_RUNTIME_NAME}")
endif()
set_target_properties(platform_source_free_cpp_example PROPERTIES
  OUTPUT_NAME "OFSL.CPP.platform.Example")
