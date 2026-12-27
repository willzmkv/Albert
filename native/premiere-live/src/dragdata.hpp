#pragma once
// What an asset dragged out of Albert says, and what Premiere's own panels say
// when they drag the same file. Plain data: no COM and no Premiere here.
#include <stddef.h>
#include <stdint.h>
#include <string>
#include <vector>

namespace albert_live {

enum class DragKind { kNone, kMedia, kTemplate };

struct AssetDrag {
  DragKind kind = DragKind::kNone;
  std::vector<std::wstring> paths;
  bool videoOnly = false;  // Of media.
  std::wstring definition;  // Of a template: its definition.json, word for word.
};

// The type Albert's panel sets on the drag. Its text is "media", "media-silent"
// (leaves the sound of videos out) or "template" on the first line, then one
// absolute path per line.
constexpr wchar_t kAssetDragType[] = L"application/x-albert-asset";
// Set as well for a template, which the timeline refuses without it.
constexpr wchar_t kDefinitionDragType[] = L"application/x-albert-definition";

// Reads those types out of "Chromium Web Custom MIME Data Format", the clipboard
// format in which Chromium carries the types it does not know.
AssetDrag ParseAssetDrag(const uint8_t* bytes, size_t size);

// Same entries as the Media Browser sends next to the list of files.
std::wstring AssetListJson(const std::vector<std::wstring>& paths);

// Premiere's own prefix for paths of any length.
std::wstring LongPath(const std::wstring& path);

// A std::vector of std::basic_string as Premiere's compiler lays it out. It
// points into itself, so it stays where it was made.
template <typename Char>
class HostStrings {
 public:
  explicit HostStrings(std::vector<std::basic_string<Char>> texts) : texts_(std::move(texts)) {
    items_.reserve(texts_.size());
    for (const auto& text : texts_) {
      // Above the size kept inside the object, the first word is a pointer.
      const uint64_t capacity = text.size() < kInside ? kInside : text.size();
      items_.push_back({text.c_str(), 0, text.size(), capacity});
    }
    view_[0] = items_.data();
    view_[1] = view_[2] = items_.data() + items_.size();
  }
  HostStrings(const HostStrings&) = delete;
  HostStrings& operator=(const HostStrings&) = delete;
  const void* Get() const { return view_; }

 private:
  static constexpr uint64_t kInside = 16;
  struct Item { const Char* text; uint64_t unused, size, capacity; };
  std::vector<std::basic_string<Char>> texts_;
  std::vector<Item> items_;
  const Item* view_[3];
};

}  // namespace albert_live
