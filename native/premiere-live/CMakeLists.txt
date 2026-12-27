cmake_minimum_required(VERSION 3.20)
project(AlbertNative VERSION 0.1.0 LANGUAGES CXX)

# Windows: MSVC. Linux: clang aimed at mingw-w64. GCC does not work: this
# module needs __try/__except to contain exceptions raised by Premiere.
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

add_library(AlbertNative SHARED src/builds.cpp src/curve.cpp src/drag.cpp src/dragdata.cpp src/ease.cpp src/editor.cpp src/graph.cpp src/image.cpp src/keyframes.cpp
  src/live.cpp src/panel.cpp src/path.cpp src/storage.cpp)
set_target_properties(AlbertNative PROPERTIES PREFIX "")
add_executable(albert_native_test tests/native_test.cpp src/builds.cpp src/curve.cpp src/dragdata.cpp src/ease.cpp src/image.cpp src/path.cpp)
target_include_directories(albert_native_test PRIVATE src)
add_executable(albert_editor_test tests/editor_test.cpp src/curve.cpp src/ease.cpp src/editor.cpp src/path.cpp)
target_include_directories(albert_editor_test PRIVATE src)
target_link_libraries(AlbertNative PRIVATE gdiplus gdi32 comdlg32 ole32 uuid)
target_link_libraries(albert_editor_test PRIVATE gdiplus gdi32)

foreach(target AlbertNative albert_native_test albert_editor_test)
  if(MSVC)
    target_compile_options(${target} PRIVATE /W4 /EHs)
  else()
    target_compile_options(${target} PRIVATE -Wall -Wextra -fms-extensions -Wno-language-extension-token)
    target_link_options(${target} PRIVATE -static -s)
    # Clang does not add the thread library that libstdc++ needs here.
    target_link_libraries(${target} PRIVATE stdc++ winpthread)
  endif()
endforeach()
