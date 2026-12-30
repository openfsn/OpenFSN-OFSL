cmake_minimum_required(VERSION 3.24)
project(ofsl_network_chat_client LANGUAGES CXX)

find_package(OpenFSNOFSLNetwork CONFIG REQUIRED)

function(ofsl_load_network_package prefix_variable)
  if(DEFINED ${prefix_variable})
    set(_prefix "${${prefix_variable}}")
    unset(OpenFSNOFSLNetwork_DIR CACHE)
    find_package(OpenFSNOFSLNetwork CONFIG REQUIRED
      PATHS "${_prefix}/lib/cmake/OpenFSNOFSLNetwork"
      NO_DEFAULT_PATH)
  endif()
endfunction()

ofsl_load_network_package(OFSL_NETWORK_HTTP_PREFIX)
ofsl_load_network_package(OFSL_NETWORK_WEBSOCKET_PREFIX)

foreach(_target IN ITEMS ofsl_network_http_static ofsl_network_websocket_static)
  if(NOT TARGET ${_target})
    message(FATAL_ERROR "缺少公开 Network package target: ${_target}")
  endif()
endforeach()

add_executable(ofsl_network_chat_client main.cpp)
ofsl_network_copy_runtime_dll(ofsl_network_chat_client)
target_compile_features(ofsl_network_chat_client PRIVATE cxx_std_20)
target_compile_options(ofsl_network_chat_client PRIVATE $<$<CXX_COMPILER_ID:MSVC>:/utf-8>)
target_link_libraries(ofsl_network_chat_client PRIVATE
  ofsl_network_http_static
  ofsl_network_websocket_static)
set_target_properties(ofsl_network_chat_client PROPERTIES
  OUTPUT_NAME "ofsl_network_chat_client"
  MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
