cmake_minimum_required(VERSION 3.24)
project(ofsl_network_family_example LANGUAGES CXX)

foreach(prefix_name IN ITEMS OFSL_NETWORK_PREFIX OFSL_NETWORK_HTTP_PREFIX OFSL_NETWORK_WEBSOCKET_PREFIX OFSL_NETWORK_SERVER_PREFIX)
  if(NOT DEFINED ${prefix_name})
    message(FATAL_ERROR "缺少 ${prefix_name}")
  endif()
  include("${${prefix_name}}/lib/cmake/OpenFSNOFSLNetwork/OpenFSNOFSLNetworkConfig.cmake")
endforeach()

add_executable(ofsl_network_family_example main.cpp)
ofsl_network_copy_runtime_dll(ofsl_network_family_example)
target_compile_features(ofsl_network_family_example PRIVATE cxx_std_20)
target_compile_options(ofsl_network_family_example PRIVATE $<$<CXX_COMPILER_ID:MSVC>:/utf-8>)
target_link_libraries(ofsl_network_family_example PRIVATE
  ofsl_network_static
  ofsl_network_http_static
  ofsl_network_websocket_static
  ofsl_network_server_static)
set_target_properties(ofsl_network_family_example PROPERTIES
  OUTPUT_NAME "ofsl_network_family_example"
  MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
