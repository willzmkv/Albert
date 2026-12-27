#include "storage.hpp"

#include <windows.h>

namespace albert_live {

static std::wstring Folder() {
  wchar_t base[MAX_PATH] = L"";
  if (!GetEnvironmentVariableW(L"APPDATA", base, MAX_PATH)) return L"";
  std::wstring dir = std::wstring(base) + L"\\Albert";
  CreateDirectoryW(dir.c_str(), nullptr);
  dir += L"\\native";
  CreateDirectoryW(dir.c_str(), nullptr);
  return dir;
}

std::wstring PresetFile() { return Folder() + L"\\ease-presets.json"; }
std::wstring SettingsFile() { return Folder() + L"\\graph.txt"; }

bool LoadFile(const std::wstring& path, std::string& out) {
  HANDLE file = CreateFileW(path.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING, 0, nullptr);
  if (file == INVALID_HANDLE_VALUE) return false;
  LARGE_INTEGER size;
  bool ok = GetFileSizeEx(file, &size) && size.QuadPart <= 8 * 1024 * 1024;
  if (ok) {
    out.resize(static_cast<size_t>(size.QuadPart));
    DWORD read = 0;
    ok = out.empty() || (ReadFile(file, &out[0], static_cast<DWORD>(out.size()), &read, nullptr) && read == out.size());
  }
  CloseHandle(file);
  return ok;
}

bool SaveFile(const std::wstring& path, const std::string& text) {
  const std::wstring draft = path + L".new";
  HANDLE file = CreateFileW(draft.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, 0, nullptr);
  if (file == INVALID_HANDLE_VALUE) return false;
  DWORD written = 0;
  bool ok = WriteFile(file, text.data(), static_cast<DWORD>(text.size()), &written, nullptr) && written == text.size() && FlushFileBuffers(file);
  CloseHandle(file);
  ok = ok && MoveFileExW(draft.c_str(), path.c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH);
  if (!ok) DeleteFileW(draft.c_str());
  return ok;
}

}  // namespace albert_live
