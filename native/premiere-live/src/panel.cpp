#include "panel.hpp"

#include "image.hpp"
#include "keyframes.hpp"

#include <cmath>
#include <stdio.h>
#include <string.h>

namespace albert_live {

namespace {

constexpr int kCommand = 0x4c42;
constexpr int kButtonRoom = 26, kNarrowestHeader = 150;
constexpr int kSmallestArea = 20;
constexpr double kTicks = 254016000000.0;
constexpr size_t kMaxPanels = 8, kMaxRows = 2000;

// Offsets inside Premiere's panel objects.
constexpr size_t kViewShowsTimeline = 0x76, kViewHeader = 0xb8, kViewList = 0xc8, kViewKeyframes = 0xd8;
constexpr size_t kHeaderTimelineButton = 0xe8;
constexpr size_t kListStart = 0x310, kListTicksPerPixel = 0x320;
constexpr size_t kKeyframesHasPlayhead = 0x80, kKeyframesPlayhead = 0x90;
constexpr size_t kRowChildren = 0x38, kRowHidden = 0x85, kGroupRows = 0x68;
constexpr size_t kControlParam = 0x130, kControlAnimated = 0x334, kControlSelected = 0x86;
constexpr size_t kWindowHandle = 0x510;

struct Box { int x, y, width, height; };
struct Placement { float x, y, scaleX, scaleY; };

struct Panel {
  uint8_t* header;
  ControlBlock* weak;  // Weak reference: the memory stays, the header may not.
  SharedRef button;
};

uint8_t* gBase = nullptr;
const PremiereBuild* gBuild = nullptr;
DWORD gThread = 0;
PanelEvents gEvents = {};
char gStatus[96] = "not started";
bool gBroken = false, gShown = false;
void* volatile gDestroy = nullptr;
void* volatile gLayout = nullptr;
void* volatile gRefresh = nullptr;
void* volatile gCommand = nullptr;
std::vector<Panel> gPanels;
uint8_t* gView = nullptr;  // The panel the graph sits in, with a weak reference.
ControlBlock* gViewWeak = nullptr;
UINT_PTR gTick = 0, gAdopt = 0;
uint8_t* gAdoptHeader = nullptr;
ControlBlock* gAdoptWeak = nullptr;
int gAdoptTries = 0;

template <typename Fn>
Fn Code(CodeId id) { return reinterpret_cast<Fn>(PremiereCode(id)); }

template <typename T>
T& At(void* object, size_t offset) { return *reinterpret_cast<T*>(static_cast<uint8_t*>(object) + offset); }

void* Table(ClassId id) {
  for (const ClassEntry& c : gBuild->classes) {
    if (c.id == id) return gBase + c.rva;
  }
  return nullptr;
}

bool Is(void* object, ClassId id) { return object && *static_cast<void**>(object) == Table(id); }

void ReleaseWeak(ControlBlock*& block) {
  ControlBlock* old = block;
  block = nullptr;
  if (old && InterlockedDecrement(&old->weak) == 0) reinterpret_cast<void (*)(ControlBlock*)>(old->vtable[1])(old);
}

// Every view carries a weak reference to itself in a virtual base.
ControlBlock* SelfBlock(uint8_t* view) {
  const int32_t shift = *reinterpret_cast<int32_t*>(At<uint8_t*>(view, 0x38) + 4);
  return *reinterpret_cast<ControlBlock**>(view + shift + 0x48);
}

bool Alive(ControlBlock* block) { return block && block->strong > 0; }

void Broken(const char* why) {
  gBroken = true;
  snprintf(gStatus, sizeof gStatus, "off: %s", why);
}

Panel* Find(void* header) {
  for (Panel& p : gPanels) {
    if (p.header == header) return &p;
  }
  return nullptr;
}

uint8_t* LiveView() { return Alive(gViewWeak) && Is(gView, kPanelView) ? gView : nullptr; }

void SetView(uint8_t* view) {
  if (view == gView && Alive(gViewWeak)) return;
  ReleaseWeak(gViewWeak);
  gView = view;
  gViewWeak = view ? SelfBlock(view) : nullptr;
  if (gViewWeak) InterlockedIncrement(&gViewWeak->weak);
}

// The panel that owns this header, by walking up. The caller keeps the header alive.
uint8_t* ViewOfHeader(uint8_t* header) {
  SharedRef at = {};
  Virtual<void (*)(void*, SharedRef*)>(header, 0x68)(header, &at);
  for (int i = 0; i < 12 && at.object; ++i) {
    if (Is(at.object, kPanelView)) {
      auto* view = static_cast<uint8_t*>(at.object);
      Clear(at);
      return At<uint8_t*>(view, kViewHeader) == header ? view : nullptr;
    }
    SharedRef up = {};
    Virtual<void (*)(void*, SharedRef*)>(at.object, 0x68)(at.object, &up);
    Clear(at);
    at = up;
  }
  Clear(at);
  return nullptr;
}

// A native toggle button, drawn and themed by Premiere like its neighbour.
bool CreateButton(uint8_t* header) {
  ControlBlock* block = SelfBlock(header);
  if (!Alive(block) || gPanels.size() >= kMaxPanels) return false;
  static void* icon = nullptr;
  if (!icon) {
    static const char kIcon[] = "CurveCompression_18";  // An icon Premiere ships.
    struct { const char* text; size_t size; } name = {kIcon, sizeof kIcon - 1};
    Code<void* (*)(void**, void*)>(kNameCreate)(&icon, &name);
    if (!icon) return false;
  }
  SharedRef parent = {header, block};
  Retain(block);
  SharedRef button = {};
  Code<void* (*)(SharedRef*, SharedRef*)>(kButtonCreate)(&button, &parent);
  if (!button.object) {
    Release(block);
    return false;
  }

  // The button takes a list of icons, one per state. The list counts its names.
  void* names[1] = {icon};
  uint8_t* counted = static_cast<uint8_t*>(icon) + 8;
  counted += *reinterpret_cast<int32_t*>(*reinterpret_cast<uint8_t**>(counted) + 4);
  Virtual<void (*)(void*)>(counted, 0)(counted);
  struct { void **begin, **end; } range = {names, names + 1};
  uint8_t allocator[8] = {};
  VectorView list = {};
  alignas(16) uint8_t images[64] = {};
  Code<void* (*)(VectorView*, void*, void*)>(kNamesCopy)(&list, &range, allocator);
  void* states = Code<void* (*)(void*, VectorView*)>(kButtonImages)(images, &list);
  Code<void (*)(void*, void*, void*)>(kNamesDestroy)(names, names + 1, allocator);

  alignas(16) uint8_t insets[16];
  memcpy(insets, gBase + gBuild->buttonInsets, sizeof insets);
  SharedRef target = {header, block};
  InterlockedIncrement(&block->weak);
  Virtual<void (*)(void*, SharedRef*, uint32_t, void*, void*)>(button.object, 0x170)(button.object, &target, kCommand, insets, states);
  ReleaseWeak(target.block);
  if (list.begin) {
    Code<void (*)(void*, void*, void*)>(kNamesDestroy)(list.begin, list.end, &list);
    Code<void (*)(void*, size_t)>(kDelete)(list.begin, list.capacity - list.begin);
  }

  static const char kTip[] = "Easing graph (Albert)";
  struct { const char* text; size_t zero, size, length; } tip = {kTip, 0, sizeof kTip - 1, sizeof kTip - 1};
  Virtual<void (*)(void*, void*)>(button.object, 0x100)(button.object, &tip);

  InterlockedIncrement(&block->weak);
  gPanels.push_back({header, block, button});
  Release(block);
  snprintf(gStatus, sizeof gStatus, "ready");
  return true;
}

bool CreateGuarded(uint8_t* header) {
  __try {
    return CreateButton(header);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    Broken("the button was refused");
    return false;
  }
}

// Position of the keyframe area inside the window that shows it.
bool Locate(uint8_t* keyframesView, PanelArea& area) {
  auto* at = At<uint8_t*>(keyframesView, 0x40);
  if (!at) return false;
  Box box = {};
  Virtual<void (*)(void*, Box*)>(keyframesView, 0x48)(keyframesView, &box);
  if (box.width < kSmallestArea || box.height < kSmallestArea) return false;
  double x = box.x, y = box.y, scale = 1;
  for (int i = 0; i < 60 && at; ++i) {
    Placement p = {0, 0, 1, 1};
    Virtual<void (*)(void*, Placement*)>(at, 0x48)(at, &p);
    if (!(p.scaleX > 0.1f && p.scaleX < 10)) return false;
    x = x * p.scaleX + p.x;
    y = y * p.scaleX + p.y;
    scale *= p.scaleX;
    at = static_cast<uint8_t*>(Code<void* (*)(void*)>(kParentView)(at));
    if (!at || !Virtual<char (*)(void*)>(at, 0x38)(at)) return false;
    if (!Virtual<char (*)(void*)>(at, 0x208)(at)) continue;
    uint8_t* holder = at + kWindowHandle;
    auto* table = *reinterpret_cast<uint8_t**>(holder);
    if (table < gBase + gBuild->interfacesBegin || table > gBase + gBuild->interfacesEnd) return false;
    area.window = Virtual<HWND (*)(void*, int)>(holder, 8)(holder, 0);
    DWORD process = 0;
    if (!area.window || GetWindowThreadProcessId(area.window, &process) != gThread || process != GetCurrentProcessId()) return false;
    if (!(scale > 0.3 && scale < 6)) return false;
    area.scale = static_cast<float>(scale);
    area.rect = {lround(x), lround(y), lround(x + box.width * scale), lround(y + box.height * scale)};
    RECT client;
    GetClientRect(area.window, &client);
    return area.rect.left >= -8 && area.rect.top >= -8 && area.rect.right <= client.right + 8 && area.rect.bottom <= client.bottom + 8;
  }
  return false;
}

bool ReadArea(PanelArea& area) {
  uint8_t* view = LiveView();
  if (!view || !At<uint8_t>(view, kViewShowsTimeline)) return false;
  auto* list = At<uint8_t*>(view, kViewList);
  auto* keyframes = At<uint8_t*>(view, kViewKeyframes);
  if (!Is(list, kPanelList) || !Is(keyframes, kPanelKeyframes) || !Is(keyframes + 8, kPanelKeyframesView)) {
    Broken("the panel looks different");
    return false;
  }
  if (!Virtual<char (*)(void*)>(keyframes + 8, 0x60)(keyframes + 8)) return false;
  const int64_t start = At<int64_t>(list, kListStart), perPixel = At<int64_t>(list, kListTicksPerPixel);
  if (perPixel <= 0 || perPixel >= (1ll << 52) || !Locate(keyframes + 8, area) || !IsWindowVisible(area.window)) return false;
  area.start = start / kTicks;
  area.end = area.start + (area.rect.right - area.rect.left) / area.scale * (perPixel / kTicks);
  if (At<uint8_t>(keyframes, kKeyframesHasPlayhead)) area.playhead = At<int64_t>(keyframes, kKeyframesPlayhead) / kTicks;
  return true;
}

bool ReadAreaGuarded(PanelArea& area) {
  __try {
    return ReadArea(area);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    Broken("the panel could not be read");
    return false;
  }
}

void MarkButtons() {
  uint8_t* view = LiveView();
  for (Panel& p : gPanels) {
    if (!Alive(p.weak)) continue;
    const char on = gShown && view && At<uint8_t*>(view, kViewHeader) == p.header && At<uint8_t>(view, kViewShowsTimeline);
    void* button = p.button.object;
    if (Virtual<char (*)(void*)>(button, 0x138)(button) != on) Virtual<void (*)(void*, char)>(button, 0x140)(button, on);
  }
}

void MarkGuarded() {
  __try {
    MarkButtons();
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    Broken("the button stopped answering");
  }
}

void StopTicking() {
  if (gTick) KillTimer(nullptr, gTick);
  gTick = 0;
}

// Premiere rebuilds the panel when the workspace changes: follow it there.
uint8_t* FirstPanelView() {
  for (Panel& p : gPanels) {
    if (!Alive(p.weak)) continue;
    if (uint8_t* view = ViewOfHeader(p.header)) return view;
  }
  return nullptr;
}

uint8_t* FirstPanelViewGuarded() {
  __try {
    return FirstPanelView();
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    return nullptr;
  }
}

void CALLBACK Tick(HWND, UINT, UINT_PTR, DWORD) {
  if (gBroken) gShown = false;
  if (gShown && !LiveView()) SetView(FirstPanelViewGuarded());
  PanelArea area;
  const bool visible = gShown && LiveView() && ReadAreaGuarded(area);
  if (gEvents.tick) gEvents.tick(visible ? &area : nullptr);
  MarkGuarded();
  if (!gShown) StopTicking();
}

void OpenTimelineGuarded(uint8_t* view) {
  __try {
    if (!At<uint8_t>(view, kViewShowsTimeline)) Code<void (*)(void*)>(kShowTimeline)(view);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    Broken("the keyframe area would not open");
  }
}

void ToggleFrom(uint8_t* view) {
  const bool showing = gShown && view == LiveView() && At<uint8_t>(view, kViewShowsTimeline);
  SetView(view);
  ShowGraph(!showing);
}

// Moves Premiere's button right and puts ours where it was, or hides ours.
void PlaceGuarded(void* button, void* neighbour, bool visible) {
  __try {
    if (!visible) {
      Virtual<void (*)(void*, int)>(button, 0x58)(button, 0);
      return;
    }
    Box ours = {};
    Virtual<void (*)(void*, Box*)>(neighbour, 0x48)(neighbour, &ours);
    Box moved = ours;
    moved.x += kButtonRoom;
    Virtual<void (*)(void*, const Box*)>(neighbour, 0x30)(neighbour, &moved);
    Virtual<void (*)(void*, const Box*)>(button, 0x30)(button, &ours);
    Virtual<void (*)(void*, int)>(button, 0x50)(button, 1);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    Broken("the button could not be placed");
  }
}

using LayoutCall = void* (*)(void*, const Box*, void*, void*, void*, void*, void*, void*, void*, void*);

void* HookedLayout(void* self, const Box* box, void* a, void* b, void* c, void* d, void* e, void* f, void* g, void* h) {
  auto original = reinterpret_cast<LayoutCall>(gLayout);
  auto* header = static_cast<uint8_t*>(self);
  void* neighbour = At<void*>(header, kHeaderTimelineButton);
  if (GetCurrentThreadId() != gThread) return original(self, box, a, b, c, d, e, f, g, h);
  Panel* panel = Find(self);
  const bool fits = !gBroken && neighbour && box && box->width > kNarrowestHeader;
  if (fits && !panel && CreateGuarded(header)) panel = Find(self);
  if (!fits || !panel) {
    if (panel) PlaceGuarded(panel->button.object, neighbour, false);
    return original(self, box, a, b, c, d, e, f, g, h);
  }
  // Premiere lays the header out one button narrower. Its last button then
  // moves right into the free room, and ours takes the place it left.
  Box narrow = *box;
  narrow.width -= kButtonRoom;
  void* result = original(self, &narrow, a, b, c, d, e, f, g, h);
  if (Panel* placed = Find(self)) PlaceGuarded(placed->button.object, neighbour, true);
  return result;
}

void* HookedDestroy(void* self, void* flags, void* a, void* b) {
  if (GetCurrentThreadId() == gThread) {
    for (size_t i = 0; i < gPanels.size(); ++i) {
      if (gPanels[i].header != self) continue;
      Panel gone = gPanels[i];
      gPanels.erase(gPanels.begin() + i);
      Clear(gone.button);
      ReleaseWeak(gone.weak);
      break;
    }
  }
  return reinterpret_cast<void* (*)(void*, void*, void*, void*)>(gDestroy)(self, flags, a, b);
}

void AskLayoutGuarded(uint8_t* header) {
  __try {
    Virtual<void (*)(void*)>(header, 0x40)(header);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    Broken("the header would not refresh");
  }
}

void CALLBACK Adopt(HWND, UINT, UINT_PTR timer, DWORD) {
  KillTimer(nullptr, timer);
  gAdopt = 0;
  uint8_t* header = gAdoptHeader;
  ControlBlock* weak = gAdoptWeak;
  gAdoptWeak = nullptr;
  if (!gBroken && Alive(weak) && !Find(header)) AskLayoutGuarded(header);
  ReleaseWeak(weak);
}

// Runs whenever the header refreshes. A panel that was open before this module
// started has no button yet: ask it to lay itself out, outside this call.
void* HookedRefresh(void* self, void* a, void* b, void* c) {
  if (!gBroken && !gAdopt && gAdoptTries < 100 && GetCurrentThreadId() == gThread && gPanels.size() < kMaxPanels && !Find(self)) {
    auto* header = static_cast<uint8_t*>(self);
    ControlBlock* block = SelfBlock(header);
    if (Alive(block)) {
      ++gAdoptTries;
      InterlockedIncrement(&block->weak);
      gAdoptHeader = header;
      gAdoptWeak = block;
      gAdopt = SetTimer(nullptr, 0, 10, Adopt);
      if (!gAdopt) ReleaseWeak(gAdoptWeak);
    }
  }
  return reinterpret_cast<void* (*)(void*, void*, void*, void*)>(gRefresh)(self, a, b, c);
}

using CommandCall = void* (*)(void*, const int*, void*, void*, void*, void*, void*, void*, void*, void*);

void* HookedCommand(void* self, const int* command, void* a, void* b, void* c, void* d, void* e, void* f, void* g, void* h) {
  if (command && *command == kCommand && GetCurrentThreadId() == gThread) {
    if (!gBroken) ToggleFrom(static_cast<uint8_t*>(self));
    return reinterpret_cast<void*>(1);
  }
  return reinterpret_cast<CommandCall>(gCommand)(self, command, a, b, c, d, e, f, g, h);
}

bool SaneVector(const VectorView& v) {
  return v.begin && v.begin <= v.end && static_cast<size_t>(v.end - v.begin) < kMaxRows * sizeof(SharedRef);
}

void AddRow(void* item, std::vector<PanelRow>& rows) {
  auto cast = Code<uint8_t* (*)(void*, LONG, void*, void*, BOOL)>(kRuntimeCast);
  uint8_t* control = cast(item, 0, gBase + gBuild->rowItem.rva, gBase + gBuild->rowParameter.rva, FALSE);
  if (!control || !At<uint8_t>(control, kControlAnimated)) return;
  const InterfaceRef& param = At<InterfaceRef>(control, kControlParam);
  if (!param.Valid()) return;
  for (const PanelRow& r : rows) {
    if (r.param.iface == param.iface) return;
  }
  Retain(param.block);
  rows.push_back({param, control, At<uint8_t>(control, kControlSelected) != 0});
}

void CollectRows(const VectorView& items, std::vector<PanelRow>& rows, int depth) {
  if (!SaneVector(items) || depth > 8) return;
  for (auto* ref = reinterpret_cast<SharedRef*>(items.begin); ref < reinterpret_cast<SharedRef*>(items.end); ++ref) {
    if (!ref->object || !ref->block) continue;
    if (depth == 0 && At<uint8_t>(ref->object, kRowHidden)) continue;
    if (Virtual<char (*)(void*)>(ref->object, 0x60)(ref->object)) {
      AddRow(ref->object, rows);
    } else if (depth == 0 || Virtual<char (*)(void*)>(ref->object, 0x88)(ref->object)) {
      CollectRows(At<VectorView>(ref->object, kRowChildren), rows, depth + 1);
    }
  }
}

void ListInto(std::vector<PanelRow>& rows) {
  uint8_t* view = LiveView();
  uint8_t* list = view ? At<uint8_t*>(view, kViewList) : nullptr;
  if (!Is(list, kPanelList)) return;
  const VectorView& groups = At<VectorView>(list, 0xe0);
  if (SaneVector(groups)) {
    for (auto* g = reinterpret_cast<SharedRef*>(groups.begin); g < reinterpret_cast<SharedRef*>(groups.end); ++g) {
      if (g->object && g->block) CollectRows(At<VectorView>(g->object, kGroupRows), rows, 0);
    }
  }
  CollectRows(At<VectorView>(list, 0xb0), rows, 0);
  CollectRows(At<VectorView>(list, 0x98), rows, 0);
}

void ListGuarded(std::vector<PanelRow>& rows) {
  __try {
    ListInto(rows);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    Broken("the list of properties looks different");
  }
}

}  // namespace

bool InstallPanel(uint8_t* base, const PremiereBuild* build, DWORD mainThread, const PanelEvents& events) {
  gBase = base;
  gBuild = build;
  gThread = mainThread;
  gEvents = events;
  gPanels.reserve(kMaxPanels);
  const struct { SlotId id; void* hook; void* volatile* original; } hooks[] = {
      {kSlotHeaderDestroy, reinterpret_cast<void*>(&HookedDestroy), &gDestroy},
      {kSlotPanelCommand, reinterpret_cast<void*>(&HookedCommand), &gCommand},
      {kSlotHeaderLayout, reinterpret_cast<void*>(&HookedLayout), &gLayout},
      {kSlotHeaderRefresh, reinterpret_cast<void*>(&HookedRefresh), &gRefresh},
  };
  for (const auto& hook : hooks) {
    for (const SlotEntry& slot : build->slots) {
      if (slot.id == hook.id && !InstallSlot(reinterpret_cast<void**>(base + slot.rva), hook.hook, hook.original)) {
        Broken("the panel is protected");
        return false;
      }
    }
  }
  snprintf(gStatus, sizeof gStatus, "waiting for Effect Controls");
  return true;
}

const char* PanelStatus() { return gStatus; }

bool GraphShown() { return gShown; }

void ShowGraph(bool on) {
  if (gBroken) on = false;
  if (on && !LiveView()) SetView(FirstPanelViewGuarded());
  if (on && LiveView()) OpenTimelineGuarded(LiveView());
  gShown = on && LiveView() && !gBroken;
  if (gShown && !gTick) gTick = SetTimer(nullptr, 0, 33, Tick);
  Tick(nullptr, 0, 0, 0);
}

std::vector<PanelRow> ListRows() {
  std::vector<PanelRow> rows;
  rows.reserve(64);
  ListGuarded(rows);
  return rows;
}

void FreeRows(std::vector<PanelRow>& rows) {
  for (PanelRow& r : rows) Clear(r.param);
  rows.clear();
}

bool RulerTime(const PanelRow& row, int64_t keyTime, double& seconds) {
  __try {
    int64_t time = 0;
    Code<void* (*)(void*, int64_t*, int64_t)>(kRowTime)(row.control, &time, keyTime);
    seconds = time / kTicks;
    return true;
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    return false;
  }
}

bool FrameOf(const PanelRow& row, int& width, int& height) {
  __try {
    auto* control = static_cast<uint8_t*>(row.control);
    RECT frame = {};
    Code<void* (*)(void*, void*, void*, RECT*)>(kFrameSize)(control + 0x108, control + 0x120, control + kControlParam, &frame);
    width = frame.right - frame.left;
    height = frame.bottom - frame.top;
    return width > 1 && height > 1 && width <= 100000 && height <= 100000;
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    return false;
  }
}

}  // namespace albert_live
