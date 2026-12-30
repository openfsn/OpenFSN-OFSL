cmake_minimum_required(VERSION 3.24)
project(OFSLIdSnowflakeSourceFreeCppExample LANGUAGES CXX)

set(ID_SNOWFLAKE_SDK_ROOT "" CACHE PATH "物化 id_snowflake C++ SDK 根目录")
if(NOT ID_SNOWFLAKE_SDK_ROOT)
  message(FATAL_ERROR "必须通过 ID_SNOWFLAKE_SDK_ROOT 指定物化 SDK")
endif()

set(ID_SNOWFLAKE_CPP_ROOT "${ID_SNOWFLAKE_SDK_ROOT}/modules/id_snowflake/cpp")
set(ID_SNOWFLAKE_INCLUDE_ROOT "${ID_SNOWFLAKE_CPP_ROOT}/include")
if(WIN32 AND CMAKE_SIZEOF_VOID_P EQUAL 8)
  set(ID_SNOWFLAKE_DELIVERY_PLATFORM windows-x64)
  set(ID_SNOWFLAKE_CPP_SDK_NAME ofsl_id_snowflake_cpp_sdk_static.lib)
  set(ID_SNOWFLAKE_C_ABI_LINK_NAME ofsl_id_snowflake.lib)
  set(ID_SNOWFLAKE_RUNTIME_NAME ofsl_id_snowflake.dll)
  set(ID_SNOWFLAKE_C_ABI_LINK_KIND lib)
elseif(APPLE)
  if(CMAKE_SYSTEM_PROCESSOR MATCHES "^(arm64|aarch64)$")
    set(ID_SNOWFLAKE_DELIVERY_PLATFORM macos-aarch64)
  else()
    set(ID_SNOWFLAKE_DELIVERY_PLATFORM macos-x86_64)
  endif()
  set(ID_SNOWFLAKE_CPP_SDK_NAME libofsl_id_snowflake_cpp_sdk_static.a)
  set(ID_SNOWFLAKE_C_ABI_LINK_NAME libofsl_id_snowflake.dylib)
  set(ID_SNOWFLAKE_RUNTIME_NAME libofsl_id_snowflake.dylib)
  set(ID_SNOWFLAKE_C_ABI_LINK_KIND bin)
elseif(UNIX)
  if(CMAKE_SYSTEM_PROCESSOR MATCHES "^(arm64|aarch64)$")
    set(ID_SNOWFLAKE_DELIVERY_PLATFORM linux-aarch64)
  else()
    set(ID_SNOWFLAKE_DELIVERY_PLATFORM linux-x64)
  endif()
  set(ID_SNOWFLAKE_CPP_SDK_NAME libofsl_id_snowflake_cpp_sdk_static.a)
  set(ID_SNOWFLAKE_C_ABI_LINK_NAME libofsl_id_snowflake.so)
  set(ID_SNOWFLAKE_RUNTIME_NAME libofsl_id_snowflake.so)
  set(ID_SNOWFLAKE_C_ABI_LINK_KIND bin)
else()
  message(FATAL_ERROR "当前宿主不在 id_snowflake source-free C++ 示例范围内")
endif()

set(ID_SNOWFLAKE_LIBRARY_ROOT "${ID_SNOWFLAKE_CPP_ROOT}/lib/${ID_SNOWFLAKE_DELIVERY_PLATFORM}")
set(ID_SNOWFLAKE_BINARY_ROOT "${ID_SNOWFLAKE_CPP_ROOT}/bin/${ID_SNOWFLAKE_DELIVERY_PLATFORM}")
set(ID_SNOWFLAKE_CPP_SDK_LIBRARY "${ID_SNOWFLAKE_LIBRARY_ROOT}/${ID_SNOWFLAKE_CPP_SDK_NAME}")
set(ID_SNOWFLAKE_C_ABI_LINK_LIBRARY "${ID_SNOWFLAKE_CPP_ROOT}/${ID_SNOWFLAKE_C_ABI_LINK_KIND}/${ID_SNOWFLAKE_DELIVERY_PLATFORM}/${ID_SNOWFLAKE_C_ABI_LINK_NAME}" CACHE FILEPATH "包计划指定的 Native 链接库")
set(ID_SNOWFLAKE_NATIVE_LINKAGE "shared" CACHE STRING "包计划指定的 Native 消费方式")
set(ID_SNOWFLAKE_NATIVE_DEPENDENCIES "" CACHE STRING "包计划指定的 Native 依赖库")
if(NOT ID_SNOWFLAKE_NATIVE_LINKAGE MATCHES "^(shared|static)$")
  message(FATAL_ERROR "未知 Native 消费方式：${ID_SNOWFLAKE_NATIVE_LINKAGE}")
endif()
if(ID_SNOWFLAKE_NATIVE_LINKAGE STREQUAL "shared")
  set(ID_SNOWFLAKE_RUNTIME_LIBRARY "${ID_SNOWFLAKE_BINARY_ROOT}/${ID_SNOWFLAKE_RUNTIME_NAME}" CACHE FILEPATH "包计划指定的运行时动态库")
  get_filename_component(ID_SNOWFLAKE_RUNTIME_NAME "${ID_SNOWFLAKE_RUNTIME_LIBRARY}" NAME)
elseif(ID_SNOWFLAKE_RUNTIME_LIBRARY)
  message(FATAL_ERROR "静态消费者不得混入运行时动态库")
endif()

foreach(required_path IN ITEMS
    "${ID_SNOWFLAKE_INCLUDE_ROOT}/IDSnowflake.hpp"
    "${ID_SNOWFLAKE_INCLUDE_ROOT}/IDSnowflakeTypes.hpp"
    "${ID_SNOWFLAKE_INCLUDE_ROOT}/ofsn_id_snowflake.h"
    "${ID_SNOWFLAKE_INCLUDE_ROOT}/ofsn_status.h"
    "${ID_SNOWFLAKE_CPP_SDK_LIBRARY}"
    "${ID_SNOWFLAKE_C_ABI_LINK_LIBRARY}"
    ${ID_SNOWFLAKE_NATIVE_DEPENDENCIES})
  if(NOT EXISTS "${required_path}")
    message(FATAL_ERROR "物化 id_snowflake C++ SDK 缺少：${required_path}")
  endif()
endforeach()

add_executable(id_snowflake_source_free_cpp_example main.cpp)
target_compile_features(id_snowflake_source_free_cpp_example PRIVATE cxx_std_20)
target_compile_options(id_snowflake_source_free_cpp_example PRIVATE $<$<CXX_COMPILER_ID:MSVC>:/utf-8>)
set_property(TARGET id_snowflake_source_free_cpp_example PROPERTY MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
target_include_directories(id_snowflake_source_free_cpp_example PRIVATE "${ID_SNOWFLAKE_INCLUDE_ROOT}")
target_link_libraries(id_snowflake_source_free_cpp_example PRIVATE
  "${ID_SNOWFLAKE_CPP_SDK_LIBRARY}"
  "${ID_SNOWFLAKE_C_ABI_LINK_LIBRARY}" ${ID_SNOWFLAKE_NATIVE_DEPENDENCIES})
if(UNIX AND NOT APPLE)
  set_target_properties(id_snowflake_source_free_cpp_example PROPERTIES BUILD_RPATH "$ORIGIN")
elseif(APPLE)
  set_target_properties(id_snowflake_source_free_cpp_example PROPERTIES BUILD_RPATH "@loader_path")
endif()
if(ID_SNOWFLAKE_NATIVE_LINKAGE STREQUAL "shared")
  if(NOT EXISTS "${ID_SNOWFLAKE_RUNTIME_LIBRARY}")
    message(FATAL_ERROR "缺少运行时动态库：${ID_SNOWFLAKE_RUNTIME_LIBRARY}")
  endif()
add_custom_command(TARGET id_snowflake_source_free_cpp_example POST_BUILD
  COMMAND "${CMAKE_COMMAND}" -E copy_if_different
    "${ID_SNOWFLAKE_RUNTIME_LIBRARY}"
    "$<TARGET_FILE_DIR:id_snowflake_source_free_cpp_example>/${ID_SNOWFLAKE_RUNTIME_NAME}")
endif()
set_target_properties(id_snowflake_source_free_cpp_example PROPERTIES
  OUTPUT_NAME "OFSL.CPP.id_snowflake.Example")
