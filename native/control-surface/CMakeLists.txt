cmake_minimum_required(VERSION 3.20)
project(AlbertControlSurface VERSION 1.0.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

if(NOT DEFINED PR_SDK_ROOT)
  set(PR_SDK_ROOT "${CMAKE_CURRENT_SOURCE_DIR}/../bricks-importer/sdk/Premiere Pro 27.0 C++ SDK")
endif()
if(NOT EXISTS "${PR_SDK_ROOT}/Examples/Headers/adobesdk/controlsurface/ControlSurfaceTypes.h")
  message(FATAL_ERROR "Premiere Pro 27.0 C++ SDK headers not found under ${PR_SDK_ROOT}")
endif()

set(SDK_WRAPPER_DIR "${PR_SDK_ROOT}/Examples/Headers/adobesdk/controlsurface/plugin/wrapper")

add_library(Albert_ControlSurface SHARED
  src/AlbertControlSurfacePlugin.cpp
  src/AlbertControlSurface.cpp
  src/AlbertControlSurface.hpp
  src/NativeModule.cpp
  src/NativeModule.hpp
  src/PipeProtocol.hpp
  "${SDK_WRAPPER_DIR}/ControlSurfaceBase.cpp"
  "${SDK_WRAPPER_DIR}/ControlSurfaceCommandBase.cpp"
)

set_target_properties(Albert_ControlSurface PROPERTIES
  OUTPUT_NAME "Albert_ControlSurface"
  PREFIX ""
  SUFFIX ".acsrf"
)

target_include_directories(Albert_ControlSurface PRIVATE
  "${CMAKE_CURRENT_SOURCE_DIR}/src"
  "${PR_SDK_ROOT}/Examples/Headers"
  "${PR_SDK_ROOT}/Examples/Headers/Win"
  "${PR_SDK_ROOT}/Examples/Utils"
)

target_compile_definitions(Albert_ControlSurface PRIVATE
  WIN_ENV=1
  PRWIN_ENV=1
  MSWindows=1
  _WINDOWS
  _WINDLL
)

add_executable(albert_control_surface_protocol_test
  src/PipeProtocolSmokeTest.cpp
  src/PipeProtocol.hpp
)
target_include_directories(albert_control_surface_protocol_test PRIVATE
  "${CMAKE_CURRENT_SOURCE_DIR}/src"
)
