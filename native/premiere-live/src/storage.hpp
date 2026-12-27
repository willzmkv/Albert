#pragma once
#include <string>

namespace albert_live {

std::wstring PresetFile();
std::wstring SettingsFile();
bool LoadFile(const std::wstring& path, std::string& out);
// Writes beside the file and then replaces it, so a crash never leaves half a file.
bool SaveFile(const std::wstring& path, const std::string& text);

}  // namespace albert_live
