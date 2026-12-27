#include "dragdata.hpp"

#include <string.h>

namespace albert_live {

namespace {

constexpr size_t kMaxPaths = 256, kMaxPathLength = 32000;

// Chromium's serialised text: a count of characters, then the characters,
// padded to four bytes.
class Reader {
 public:
  Reader(const uint8_t* bytes, size_t size) : at_(bytes), left_(size) {}
  bool Number(uint32_t& out) {
    if (left_ < 4) return false;
    memcpy(&out, at_, 4);
    at_ += 4;
    left_ -= 4;
    return true;
  }
  bool Text(std::wstring& out) {
    uint32_t count = 0;
    if (!Number(count) || count > left_ / 2) return false;
    static_assert(sizeof(wchar_t) == 2, "Windows text");
    out.resize(count);
    if (count) memcpy(&out[0], at_, count * size_t{2});
    size_t used = (count * size_t{2} + 3) & ~size_t{3};
    if (used > left_) used = left_;
    at_ += used;
    left_ -= used;
    return true;
  }

 private:
  const uint8_t* at_;
  size_t left_;
};

bool IsLetter(wchar_t c) { return (c >= L'a' && c <= L'z') || (c >= L'A' && c <= L'Z'); }

// Accepts drive and network paths only.
bool Normalize(std::wstring& path) {
  for (wchar_t& c : path) {
    if (c == L'/') c = L'\\';
    if (c < 32) return false;
  }
  if (path.size() < 4 || path.size() > kMaxPathLength) return false;
  if (path.compare(0, 4, L"\\\\?\\") == 0) return false;
  return (IsLetter(path[0]) && path[1] == L':' && path[2] == L'\\') || path.compare(0, 2, L"\\\\") == 0;
}

AssetDrag ParseText(const std::wstring& text) {
  AssetDrag drag;
  size_t line = text.find(L'\n');
  if (line == std::wstring::npos) return drag;
  const std::wstring kind = text.substr(0, line);
  while (line != std::wstring::npos) {
    const size_t next = text.find(L'\n', line + 1);
    std::wstring path = text.substr(line + 1, next == std::wstring::npos ? next : next - line - 1);
    if (!path.empty()) {
      if (drag.paths.size() == kMaxPaths || !Normalize(path)) return {};
      drag.paths.push_back(std::move(path));
    }
    line = next;
  }
  if (drag.paths.empty()) return {};
  if (kind == L"media" || kind == L"media-silent") {
    drag.kind = DragKind::kMedia;
    drag.videoOnly = kind == L"media-silent";
  }
  else if (kind == L"template" && drag.paths.size() == 1) drag.kind = DragKind::kTemplate;
  else return {};
  return drag;
}

}  // namespace

AssetDrag ParseAssetDrag(const uint8_t* bytes, size_t size) {
  Reader reader(bytes, bytes ? size : 0);
  uint32_t payload = 0, count = 0;
  if (!reader.Number(payload) || payload > size - 4 || !reader.Number(count)) return {};
  AssetDrag drag;
  std::wstring type, text, definition;
  for (uint32_t i = 0; i < count; ++i) {
    if (!reader.Text(type) || !reader.Text(text)) return {};
    if (type == kAssetDragType) drag = ParseText(text);
    else if (type == kDefinitionDragType) definition = std::move(text);
  }
  if (drag.kind == DragKind::kTemplate) {
    if (definition.empty()) return {};
    drag.definition = std::move(definition);
  }
  return drag;
}

std::wstring AssetListJson(const std::vector<std::wstring>& paths) {
  std::wstring json = L"[";
  for (const std::wstring& path : paths) {
    if (json.size() > 1) json += L',';
    json += L"{\"InPoint\":0,\"OutPoint\":0,\"Path\":\"";
    for (wchar_t c : path) {
      if (c == L'\\' || c == L'"') json += L'\\';
      json += c;
    }
    json += L"\"}";
  }
  return json + L"]";
}

std::wstring LongPath(const std::wstring& path) {
  if (path.compare(0, 2, L"\\\\") == 0) return L"\\\\?\\UNC" + path.substr(1);
  return L"\\\\?\\" + path;
}

}  // namespace albert_live
