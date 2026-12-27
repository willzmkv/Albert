#include "NativeModule.hpp"

#include <windows.h>

#include <atomic>

namespace albert_cs {
namespace {

using StartFn = int (*)();
using TextFn = const char* (*)();

std::atomic<bool> sTried{false};
std::atomic<TextFn> sStatus{nullptr};
std::atomic<TextFn> sLastError{nullptr};

std::wstring ModulePath() {
  HMODULE self = nullptr;
  wchar_t path[MAX_PATH] = L"";
  GetModuleHandleExW(
      GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS | GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
      reinterpret_cast<LPCWSTR>(&StartNativeModule),
      &self);
  const DWORD length = GetModuleFileNameW(self, path, MAX_PATH);
  if (length == 0 || length >= MAX_PATH) return L"";
  std::wstring full(path, length);
  const size_t slash = full.find_last_of(L"\\/");
  return slash == std::wstring::npos ? L"" : full.substr(0, slash + 1) + L"AlbertNative.dll";
}

}  // namespace

void StartNativeModule() {
  if (sTried.exchange(true)) return;
  const std::wstring path = ModulePath();
  if (path.empty()) return;
  HMODULE module = LoadLibraryW(path.c_str());
  if (!module) return;
  sStatus.store(reinterpret_cast<TextFn>(reinterpret_cast<void*>(GetProcAddress(module, "AlbertNativeStatus"))));
  sLastError.store(reinterpret_cast<TextFn>(reinterpret_cast<void*>(GetProcAddress(module, "AlbertNativeLastError"))));
  if (auto start = reinterpret_cast<StartFn>(reinterpret_cast<void*>(GetProcAddress(module, "AlbertNativeStart")))) start();
}

std::string NativeModuleStatus() {
  const TextFn status = sStatus.load();
  if (status) return status();
  return sTried.load() ? "off: AlbertNative.dll not installed" : "not started";
}

std::string NativeModuleLastError() {
  const TextFn error = sLastError.load();
  return error ? error() : "";
}

}  // namespace albert_cs
