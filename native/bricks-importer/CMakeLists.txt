cmake_minimum_required(VERSION 3.22)
project(AlbertBricksImporter LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

set(PREMIERE_SDK_ROOT "" CACHE PATH "Path to extracted Adobe Premiere Pro SDK (contains Examples/Headers)")

option(ALBERT_BUILD_PARSER_TEST "Build standalone .albertbricks parser smoke binary" ON)
if(ALBERT_BUILD_PARSER_TEST)
  add_executable(albert_bricks_parser_test src/ParserSmokeTest.cpp)
  target_include_directories(albert_bricks_parser_test PRIVATE src)
endif()

if(PREMIERE_SDK_ROOT STREQUAL "" AND DEFINED ENV{PREMIERE_SDK_ROOT})
  set(PREMIERE_SDK_ROOT "$ENV{PREMIERE_SDK_ROOT}")
endif()

# Auto-detect extracted SDK inside local sdk/ subfolder
if(PREMIERE_SDK_ROOT STREQUAL "")
  file(GLOB ALBERT_LOCAL_SDK_CANDIDATES "${CMAKE_CURRENT_SOURCE_DIR}/sdk/*Premiere*")
  foreach(cand IN LISTS ALBERT_LOCAL_SDK_CANDIDATES)
    if(EXISTS "${cand}/Examples/Headers/PrSDKImport.h")
      set(PREMIERE_SDK_ROOT "${cand}")
      break()
    endif()
  endforeach()
endif()

if(NOT PREMIERE_SDK_ROOT STREQUAL "" AND EXISTS "${PREMIERE_SDK_ROOT}/Examples/Headers/PrSDKImport.h")
  message(STATUS "Building Albert_BricksImporter.prm using SDK: ${PREMIERE_SDK_ROOT}")

  add_library(Albert_BricksImporter SHARED
    src/AlbertBricksImporter.cpp
    src/AlbertBricksImporter.rc
  )

  target_include_directories(Albert_BricksImporter PRIVATE
    src
    "${PREMIERE_SDK_ROOT}/Examples/Headers"
    "${PREMIERE_SDK_ROOT}/Examples/Headers/Win"
    "${PREMIERE_SDK_ROOT}/Examples/Utils"
  )

  target_compile_definitions(Albert_BricksImporter PRIVATE
    WIN32
    _WINDOWS
    PRWIN_ENV
    MSWindows
  )

  set_target_properties(Albert_BricksImporter PROPERTIES
    PREFIX ""
    SUFFIX ".prm"
    OUTPUT_NAME "Albert_BricksImporter"
  )
else()
  message(STATUS "PREMIERE_SDK_ROOT not set or PrSDKImport.h not found — skipping .prm plugin target. See native/bricks-importer/README.md.")
endif()
