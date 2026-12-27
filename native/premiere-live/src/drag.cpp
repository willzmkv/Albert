#include "drag.hpp"

#include "dragdata.hpp"
#include "image.hpp"

#include <ole2.h>
#include <stdio.h>
#include <string.h>
#include <memory>
#include <vector>

namespace albert_live {

namespace {

using EnterCall = HRESULT(__stdcall*)(void*, IDataObject*, DWORD, POINTL, DWORD*);
using LeaveCall = HRESULT(__stdcall*)(void*);

struct Format {
  CLIPFORMAT id;
  std::vector<uint8_t> bytes;
};

struct Offer {
  std::vector<Format> formats;
  std::unique_ptr<HostStrings<wchar_t>> files, projectItems;
  std::unique_ptr<HostStrings<char>> templates;

  void Add(const char* name, const void* data, size_t size) {
    char full[96];
    snprintf(full, sizeof full, "Adobe%lu/Premiere/%s", GetCurrentProcessId(), name);
    auto* bytes = static_cast<const uint8_t*>(data);
    formats.push_back({static_cast<CLIPFORMAT>(RegisterClipboardFormatA(full)), {bytes, bytes + size}});
  }
  void AddPointer(const char* name, const void* pointer) { Add(name, &pointer, sizeof pointer); }
};

class Formats final : public IEnumFORMATETC {
 public:
  Formats(std::shared_ptr<const Offer> offer, size_t at) : offer_(std::move(offer)), at_(at) {}
  HRESULT __stdcall QueryInterface(REFIID id, void** out) override {
    if (!out) return E_POINTER;
    *out = IsEqualIID(id, IID_IUnknown) || IsEqualIID(id, IID_IEnumFORMATETC) ? this : nullptr;
    if (!*out) return E_NOINTERFACE;
    AddRef();
    return S_OK;
  }
  ULONG __stdcall AddRef() override { return InterlockedIncrement(&references_); }
  ULONG __stdcall Release() override {
    const LONG left = InterlockedDecrement(&references_);
    if (!left) delete this;
    return left;
  }
  HRESULT __stdcall Next(ULONG wanted, FORMATETC* out, ULONG* given) override {
    ULONG count = 0;
    for (; count < wanted && at_ < offer_->formats.size(); ++count, ++at_) {
      out[count] = {offer_->formats[at_].id, nullptr, DVASPECT_CONTENT, -1, TYMED_HGLOBAL};
    }
    if (given) *given = count;
    return count == wanted ? S_OK : S_FALSE;
  }
  HRESULT __stdcall Skip(ULONG count) override {
    const size_t left = offer_->formats.size() - at_;
    at_ += count < left ? count : left;
    return count <= left ? S_OK : S_FALSE;
  }
  HRESULT __stdcall Reset() override {
    at_ = 0;
    return S_OK;
  }
  HRESULT __stdcall Clone(IEnumFORMATETC** out) override {
    *out = new Formats(offer_, at_);
    return S_OK;
  }

 private:
  ~Formats() = default;
  std::shared_ptr<const Offer> offer_;
  size_t at_;
  LONG references_ = 1;
};

class HostData final : public IDataObject {
 public:
  explicit HostData(std::shared_ptr<const Offer> offer) : offer_(std::move(offer)) {}
  HRESULT __stdcall QueryInterface(REFIID id, void** out) override {
    if (!out) return E_POINTER;
    *out = IsEqualIID(id, IID_IUnknown) || IsEqualIID(id, IID_IDataObject) ? this : nullptr;
    if (!*out) return E_NOINTERFACE;
    AddRef();
    return S_OK;
  }
  ULONG __stdcall AddRef() override { return InterlockedIncrement(&references_); }
  ULONG __stdcall Release() override {
    const LONG left = InterlockedDecrement(&references_);
    if (!left) delete this;
    return left;
  }
  HRESULT __stdcall GetData(FORMATETC* wanted, STGMEDIUM* out) override {
    const Format* format = Find(wanted);
    if (!format || !out) return DV_E_FORMATETC;
    HGLOBAL memory = GlobalAlloc(GMEM_MOVEABLE, format->bytes.size());
    if (!memory) return E_OUTOFMEMORY;
    memcpy(GlobalLock(memory), format->bytes.data(), format->bytes.size());
    GlobalUnlock(memory);
    out->tymed = TYMED_HGLOBAL;
    out->hGlobal = memory;
    out->pUnkForRelease = nullptr;
    return S_OK;
  }
  HRESULT __stdcall QueryGetData(FORMATETC* wanted) override { return Find(wanted) ? S_OK : DV_E_FORMATETC; }
  HRESULT __stdcall EnumFormatEtc(DWORD direction, IEnumFORMATETC** out) override {
    if (direction != DATADIR_GET) return E_NOTIMPL;
    *out = new Formats(offer_, 0);
    return S_OK;
  }
  HRESULT __stdcall GetDataHere(FORMATETC*, STGMEDIUM*) override { return E_NOTIMPL; }
  HRESULT __stdcall GetCanonicalFormatEtc(FORMATETC*, FORMATETC* out) override {
    if (out) out->ptd = nullptr;
    return E_NOTIMPL;
  }
  HRESULT __stdcall SetData(FORMATETC*, STGMEDIUM*, BOOL) override { return E_NOTIMPL; }
  HRESULT __stdcall DAdvise(FORMATETC*, DWORD, IAdviseSink*, DWORD*) override { return OLE_E_ADVISENOTSUPPORTED; }
  HRESULT __stdcall DUnadvise(DWORD) override { return OLE_E_ADVISENOTSUPPORTED; }
  HRESULT __stdcall EnumDAdvise(IEnumSTATDATA**) override { return OLE_E_ADVISENOTSUPPORTED; }

 private:
  ~HostData() = default;
  const Format* Find(const FORMATETC* wanted) const {
    if (!wanted || !(wanted->tymed & TYMED_HGLOBAL)) return nullptr;
    for (const Format& format : offer_->formats) {
      if (format.id == wanted->cfFormat) return &format;
    }
    return nullptr;
  }
  std::shared_ptr<const Offer> offer_;
  LONG references_ = 1;
};

DWORD gThread = 0;
CLIPFORMAT gWebFormat = 0;
void* volatile gEnter = nullptr;
void* volatile gLeave = nullptr;
void* volatile gDrop = nullptr;

// Our object for the drag now over Premiere, if it is one of Albert's.
IDataObject* gCurrent = nullptr;
// Premiere may still read the lists after a drop, so they last until the next drag.
std::shared_ptr<const Offer> gLastOffer;
void* volatile gSetDraggedClips = nullptr;
bool gVideoOnly = false;

std::string Utf8(const std::wstring& text) {
  const int size = WideCharToMultiByte(CP_UTF8, 0, text.data(), static_cast<int>(text.size()), nullptr, 0, nullptr, nullptr);
  std::string out(size, 0);
  WideCharToMultiByte(CP_UTF8, 0, text.data(), static_cast<int>(text.size()), &out[0], size, nullptr, nullptr);
  return out;
}

AssetDrag ReadAssetDrag(IDataObject* data) {
  FORMATETC wanted = {gWebFormat, nullptr, DVASPECT_CONTENT, -1, TYMED_HGLOBAL};
  STGMEDIUM medium = {};
  if (data->QueryGetData(&wanted) != S_OK || data->GetData(&wanted, &medium) != S_OK) return {};
  AssetDrag drag;
  if (medium.tymed == TYMED_HGLOBAL && medium.hGlobal) {
    if (const void* bytes = GlobalLock(medium.hGlobal)) {
      drag = ParseAssetDrag(static_cast<const uint8_t*>(bytes), GlobalSize(medium.hGlobal));
      GlobalUnlock(medium.hGlobal);
    }
  }
  ReleaseStgMedium(&medium);
  for (const std::wstring& path : drag.paths) {
    if (GetFileAttributesW(LongPath(path).c_str()) == INVALID_FILE_ATTRIBUTES) return {};
  }
  return drag;
}

std::shared_ptr<const Offer> MakeOffer(const AssetDrag& drag) {
  auto offer = std::make_shared<Offer>();
  if (drag.kind == DragKind::kTemplate) {
    offer->templates = std::make_unique<HostStrings<char>>(std::vector<std::string>{Utf8(drag.paths[0])});
    offer->AddPointer("Capsule", offer->templates->Get());
    offer->Add("CapsuleJson", drag.definition.c_str(), (drag.definition.size() + 1) * sizeof(wchar_t));
    return offer;
  }
  std::vector<std::wstring> files;
  for (const std::wstring& path : drag.paths) files.push_back(LongPath(path));
  offer->files = std::make_unique<HostStrings<wchar_t>>(std::move(files));
  // The timeline wants this list present, even though it is empty.
  offer->projectItems = std::make_unique<HostStrings<wchar_t>>(std::vector<std::wstring>());
  const std::wstring json = AssetListJson(drag.paths);
  const uint8_t stillSequence = 0;
  offer->AddPointer("Files", offer->files->Get());
  offer->Add("Files/Asset", json.c_str(), (json.size() + 1) * sizeof(wchar_t));
  offer->AddPointer("FilesProjectItemVector", offer->projectItems->Get());
  offer->Add("FilesProjectStillSequence", &stillSequence, sizeof stillSequence);
  return offer;
}

void Forget() {
  IDataObject* old = gCurrent;
  gCurrent = nullptr;
  gVideoOnly = false;
  if (old) old->Release();
}

// The timeline prepares the clips of a drag here, and is told whether to take
// the video and the sound. The Source Monitor chooses them, with its buttons to
// drag only one of the two. For files the timeline always asks for both.
uint8_t HookedSetDraggedClips(void* drag, void* clips, void* parts, uint8_t video, uint8_t audio, uint8_t data, void* out) {
  if (GetCurrentThreadId() == gThread && gVideoOnly) audio = 0;
  auto original = reinterpret_cast<uint8_t (*)(void*, void*, void*, uint8_t, uint8_t, uint8_t, void*)>(gSetDraggedClips);
  return original(drag, clips, parts, video, audio, data, out);
}

// Premiere keeps the object from DragEnter for every later DragOver without
// taking a reference. Wine frees it as soon as DragEnter returns when the drag
// comes from another process, so each DragOver then fails and nothing can be
// dropped. Ours lives until the drag ends.
//
// Every other drag passes through untouched. Holding the object of a file from
// another program is not enough: the timeline then shows it but never finishes
// the drop, and the next drag places that file instead of its own.
HRESULT __stdcall HookedEnter(void* target, IDataObject* data, DWORD keys, POINTL at, DWORD* effect) {
  if (data && GetCurrentThreadId() == gThread) {
    Forget();
    const AssetDrag drag = ReadAssetDrag(data);
    if (drag.kind != DragKind::kNone) {
      gLastOffer = MakeOffer(drag);
      data = gCurrent = new HostData(gLastOffer);
      gVideoOnly = drag.videoOnly;
    }
  }
  return reinterpret_cast<EnterCall>(gEnter)(target, data, keys, at, effect);
}

HRESULT __stdcall HookedLeave(void* target) {
  const HRESULT result = reinterpret_cast<LeaveCall>(gLeave)(target);
  if (GetCurrentThreadId() == gThread) Forget();
  return result;
}

HRESULT __stdcall HookedDrop(void* target, IDataObject* data, DWORD keys, POINTL at, DWORD* effect) {
  const bool mainThread = GetCurrentThreadId() == gThread;
  // A drop can run a nested message loop, and with it another drag.
  IDataObject* ours = mainThread ? gCurrent : nullptr;
  if (ours) ours->AddRef();
  const HRESULT result = reinterpret_cast<EnterCall>(gDrop)(target, ours ? ours : data, keys, at, effect);
  if (ours) ours->Release();
  if (mainThread) Forget();
  return result;
}

}  // namespace

bool InstallDrag(uint8_t* base, const PremiereBuild* build, DWORD mainThread) {
  gThread = mainThread;
  gWebFormat = static_cast<CLIPFORMAT>(RegisterClipboardFormatW(L"Chromium Web Custom MIME Data Format"));
  if (!gWebFormat) return false;
  for (const CodeEntry& code : build->code) {
    if (code.id == kSetDraggedClips &&
        !InstallHook(base + code.rva, reinterpret_cast<void*>(&HookedSetDraggedClips), build->setDraggedClipsHookBytes, &gSetDraggedClips)) {
      return false;
    }
  }
  // Leaving and dropping first: entering is what starts to need them.
  const struct { SlotId id; void* hook; void* volatile* original; } hooks[] = {
      {kSlotDropTargetLeave, reinterpret_cast<void*>(&HookedLeave), &gLeave},
      {kSlotDropTargetDrop, reinterpret_cast<void*>(&HookedDrop), &gDrop},
      {kSlotDropTargetEnter, reinterpret_cast<void*>(&HookedEnter), &gEnter},
  };
  for (const auto& hook : hooks) {
    for (const SlotEntry& slot : build->slots) {
      if (slot.id == hook.id && !InstallSlot(reinterpret_cast<void**>(base + slot.rva), hook.hook, hook.original)) return false;
    }
  }
  return true;
}

}  // namespace albert_live
