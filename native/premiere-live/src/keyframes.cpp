#include "keyframes.hpp"

#include <algorithm>
#include <cmath>
#include <initializer_list>
#include <string.h>

namespace albert_live {

namespace {

constexpr int64_t kBeforeAllKeys = -0x144e16f29040000;
constexpr int64_t kNoMoreKeys = -0x168fa7b82e80000;
constexpr int kMaxKeys = 20000;

uint8_t* gBase = nullptr;
const PremiereBuild* gBuild = nullptr;

// A keyframe object as Premiere lays it out.
struct NativeKey {
  void* vtable;
  int64_t time;
  int32_t mode;
  int32_t flags;
  double velocityIn;
  double influenceIn;
  double velocityOut;
  double influenceOut;
  union {
    double number;
    float single;
    int32_t integer;
    uint32_t natural;
    struct {
      double x, y;
      int32_t spatialMode, spatialFlags;
      double tangent[4];
    } point;
  };
};
static_assert(offsetof(NativeKey, number) == 56, "keyframe layout");
static_assert(offsetof(NativeKey, point.tangent) == 80, "point keyframe layout");

template <typename Fn>
Fn Code(CodeId id) { return reinterpret_cast<Fn>(PremiereCode(id)); }

int TableOf(const NativeKey* key) {
  for (const TableEntry& t : gBuild->tables) {
    if (key->vtable == gBase + t.rva) return t.id;
  }
  return -1;
}

bool SupportsEase(void* param) {
  return Virtual<char (*)(void*, int)>(param, 0xe8)(param, 5) != 0;
}

void NextKeyTime(void* param, int64_t* time) {
  Virtual<void (*)(void*, int64_t*)>(param, 0x68)(param, time);
}

void FetchKey(void* param, SharedRef* out, int64_t time) {
  Virtual<void* (*)(void*, SharedRef*, int64_t)>(param, 0xb8)(param, out, time);
}

bool Decode(const NativeKey* native, int table, Key& key) {
  key.time = native->time;
  key.mode = native->mode;
  key.flags = native->flags;
  key.velocity[kIn] = native->velocityIn;
  key.velocity[kOut] = native->velocityOut;
  key.influence[kIn] = native->influenceIn;
  key.influence[kOut] = native->influenceOut;
  key.kind = KindOf(key);
  switch (table) {
    case kKeyDouble: key.value = native->number; return true;
    case kKeyFloat: key.value = native->single; return true;
    case kKeyUInt: key.value = native->natural; return true;
    case kKeyInt: key.value = native->integer; return true;
    case kKeyPoint:
      key.x = native->point.x;
      key.y = native->point.y;
      key.spatialMode = native->point.spatialMode;
      key.spatialFlags = native->point.spatialFlags;
      memcpy(key.tangent, native->point.tangent, sizeof key.tangent);
      return true;
    default: return false;
  }
}

bool SameEase(const Key& a, const Key& b) {
  return a.time == b.time && a.mode == b.mode && a.flags == b.flags &&
         memcmp(a.velocity, b.velocity, sizeof a.velocity) == 0 && memcmp(a.influence, b.influence, sizeof a.influence) == 0;
}

bool SameValue(const Key& a, const Key& b) {
  return a.value == b.value && a.x == b.x && a.y == b.y && a.spatialMode == b.spatialMode &&
         a.spatialFlags == b.spatialFlags && memcmp(a.tangent, b.tangent, sizeof a.tangent) == 0;
}

bool ValidKey(const Key& k) {
  if (!std::isfinite(k.value) || !std::isfinite(k.x) || !std::isfinite(k.y)) return false;
  for (int side = kIn; side <= kOut; ++side) {
    if (!std::isfinite(k.velocity[side]) || !(k.influence[side] >= 0 && k.influence[side] <= 1)) return false;
  }
  return true;
}

void Encode(const Key& k, int table, NativeKey* native) {
  Key marked = k;
  MarkKind(marked);
  native->time = k.time;
  native->mode = k.mode;
  native->flags = k.flags;
  native->velocityIn = SavableVelocity(k.velocity[kIn]);
  native->velocityOut = SavableVelocity(k.velocity[kOut]);
  native->influenceIn = marked.influence[kIn];
  native->influenceOut = marked.influence[kOut];
  switch (table) {
    case kKeyDouble: native->number = k.value; break;
    case kKeyFloat: native->single = static_cast<float>(k.value); break;
    case kKeyUInt: native->natural = static_cast<uint32_t>(std::max(0ll, llround(k.value))); break;
    case kKeyInt: native->integer = static_cast<int32_t>(llround(k.value)); break;
    default:
      native->point.x = k.x;
      native->point.y = k.y;
      native->point.spatialMode = k.spatialMode;
      native->point.spatialFlags = k.spatialFlags;
      memcpy(native->point.tangent, k.tangent, sizeof k.tangent);
  }
}

const Key* KeyAt(const Curve& c, int64_t time) {
  auto at = std::lower_bound(c.keys.begin(), c.keys.end(), time, [](const Key& k, int64_t t) { return k.time < t; });
  return at != c.keys.end() && at->time == time ? &*at : nullptr;
}

bool Same(const Curve& c, const Key& a, const Key& b) {
  Key other = b;
  if (c.point) other.value = a.value;  // Distance is ours, not Premiere's.
  return SameEase(a, b) && SameValue(a, other);
}

struct Commit {
  SharedRef key = {};
  InterfaceRef owner = {}, action = {}, created = {}, compound = {}, whole = {}, undo = {}, project = {};
  void* lock = nullptr;
};

// Every reference lives in `c`, so the caller can free them even when Premiere throws.
const char* Run(Commit& c, const InterfaceRef& param, const Curve& before, const Curve& after) {
  void* lock = Code<void* (*)()>(kLockCreate)();
  Code<void (*)(void*, int)>(kLockEnter)(lock, 0);
  c.lock = lock;

  Code<void* (*)(InterfaceRef*, const void*)>(kCompoundCreate)(&c.created, gBase + gBuild->compoundClass);
  Code<void* (*)(InterfaceRef*, InterfaceRef*)>(kCompoundQuery)(&c.compound, &c.created);
  if (!c.compound.Valid()) return "Premiere made no undo group";
  Code<void* (*)(InterfaceRef*, const InterfaceRef*)>(kKeyframeOwnerFromParam)(&c.owner, &param);
  if (!c.owner.Valid()) return "this property cannot change";

  // Arguments passed by value belong to the callee, which releases them.
  auto add = [&c]() -> const char* {
    if (!c.action.iface) return "Premiere made no action";
    InterfaceRef added = c.action;
    Retain(added.block);
    Virtual<void (*)(void*, InterfaceRef*)>(c.compound.iface, 0)(c.compound.iface, &added);
    Clear(c.action);
    return nullptr;
  };
  for (const Key& old : before.keys) {
    const Key* next = KeyAt(after, old.time);
    if (next && Same(after, *next, old)) continue;
    FetchKey(param.iface, &c.key, old.time);
    auto* native = static_cast<NativeKey*>(c.key.object);
    const int table = native ? TableOf(native) : -1;
    Key now;
    if (!native || !Decode(native, table, now)) return "a keyframe is missing";
    if (!Same(after, now, old)) return "a keyframe has changed meanwhile";
    if (next) {
      Encode(*next, table, native);
      SharedRef given = c.key;
      Retain(given.block);
      Virtual<void* (*)(void*, InterfaceRef*, SharedRef*, int)>(c.owner.iface, 0x50)(c.owner.iface, &c.action, &given, 0);
    } else {
      Virtual<void* (*)(void*, InterfaceRef*, int64_t, int64_t)>(c.owner.iface, 0x48)(c.owner.iface, &c.action, old.time, old.time + 1);
    }
    if (const char* error = add()) return error;
    Clear(c.key);
  }
  for (const Key& k : after.keys) {
    if (KeyAt(before, k.time)) continue;
    // Premiere hands out copies, so a neighbour's copy becomes the new keyframe.
    FetchKey(param.iface, &c.key, before.keys.front().time);
    auto* native = static_cast<NativeKey*>(c.key.object);
    const int table = native ? TableOf(native) : -1;
    if (table < 0) return "a keyframe is missing";
    Encode(k, table, native);
    Virtual<void* (*)(void*, InterfaceRef*, const NativeKey*, int)>(c.owner.iface, 0x58)(c.owner.iface, &c.action, native, 0);
    if (const char* error = add()) return error;
    Clear(c.key);
  }

  Code<void* (*)(InterfaceRef*, const InterfaceRef*)>(kCompoundAsAction)(&c.whole, &c.compound);
  InterfaceRef target = param;
  Retain(target.block);
  Code<void* (*)(InterfaceRef*, InterfaceRef*)>(kUndoOwnerFromParam)(&c.undo, &target);
  Release(target.block);
  if (!c.whole.Valid() || !c.undo.Valid()) return "Premiere made no undo step";
  Virtual<void* (*)(void*, InterfaceRef*)>(c.undo.iface, 0x80)(c.undo.iface, &c.project);
  if (!c.project.Valid()) return "the project is closed";

  static const char kKey[] = "MZ.ComponentParam.SetValue";
  static const wchar_t kLabel[] = L"Albert: easing";
  static StringView32 key = {kKey, 0, sizeof kKey - 1, 31};
  static StringView32 label = {kLabel, 0, sizeof kLabel / sizeof(wchar_t) - 1, 15};
  alignas(16) uint8_t options[32] = {};
  const int result = Code<int (*)(InterfaceRef*, InterfaceRef*, const StringView32*, const StringView32*, void*)>(kUndoExecute)(
      &c.undo, &c.whole, &key, &label, options);
  return result < 0 ? "Premiere did not take it" : nullptr;
}

const char* RunGuarded(Commit& c, const InterfaceRef& param, const Curve& before, const Curve& after) {
  __try {
    return Run(c, param, before, after);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    return "Premiere raised an error";
  }
}

const char* ReadKeys(const InterfaceRef& param, Curve& out, SharedRef& ref) {
  if (!SupportsEase(param.iface)) return "this property takes no ease";
  int table = -1;
  int64_t last = kBeforeAllKeys;
  while (static_cast<int>(out.keys.size()) < kMaxKeys) {
    int64_t time = last;
    NextKeyTime(param.iface, &time);
    if (time == kNoMoreKeys || time <= last) break;
    FetchKey(param.iface, &ref, time);
    auto* native = static_cast<NativeKey*>(ref.object);
    if (!native || native->time != time) return "a keyframe is missing";
    const int type = TableOf(native);
    Key key;
    if (!Decode(native, type, key) || (table >= 0 && type != table)) return "unknown keyframe type";
    table = type;
    if (type == kKeyPoint && !out.keys.empty()) key.value = out.keys.back().value + PathLength(out.keys.back(), key);
    out.keys.push_back(key);
    Clear(ref);
    last = time;
  }
  out.point = table == kKeyPoint;
  return out.keys.empty() ? "no keyframes" : nullptr;
}

const char* ReadGuarded(const InterfaceRef& param, Curve& out, SharedRef& ref) {
  __try {
    return ReadKeys(param, out, ref);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    return "Premiere raised an error";
  }
}

void LeaveGuarded(void* lock) {
  __try {
    Code<void (*)(void*)>(kLockLeave)(lock);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
  }
}

}  // namespace

void BindPremiere(uint8_t* base, const PremiereBuild* build) {
  gBase = base;
  gBuild = build;
}

uint8_t* PremiereCode(CodeId id) {
  for (const CodeEntry& e : gBuild->code) {
    if (e.id == id) return gBase + e.rva;
  }
  return nullptr;
}

const char* ReadCurve(const InterfaceRef& param, Curve& out) {
  out = Curve();
  if (!param.Valid()) return "no property";
  SharedRef ref = {};
  const char* error = ReadGuarded(param, out, ref);
  Clear(ref);
  return error;
}

const char* CommitCurve(const InterfaceRef& param, const Curve& before, const Curve& after) {
  if (before.keys.empty() || after.keys.empty()) return "no keyframes";
  bool changed = before.keys.size() != after.keys.size();
  for (size_t i = 0; i < after.keys.size(); ++i) {
    if (!ValidKey(after.keys[i])) return "a number is out of range";
    if (i && after.keys[i].time <= after.keys[i - 1].time) return "two keyframes share a time";
    if (!changed) changed = before.keys[i].time != after.keys[i].time || !Same(after, before.keys[i], after.keys[i]);
  }
  if (!changed) return nullptr;

  Commit c;
  const char* error = RunGuarded(c, param, before, after);
  Clear(c.key);
  for (InterfaceRef* ref : {&c.action, &c.owner, &c.project, &c.undo, &c.whole, &c.compound, &c.created}) Clear(*ref);
  if (c.lock) LeaveGuarded(c.lock);
  if (error) return error;

  Curve now;
  if (const char* unread = ReadCurve(param, now)) return unread;
  if (now.keys.size() != after.keys.size()) return "Premiere did not keep it";
  for (size_t i = 0; i < now.keys.size(); ++i) {
    if (now.keys[i].time != after.keys[i].time || now.keys[i].mode != after.keys[i].mode) return "Premiere did not keep it";
  }
  return nullptr;
}

static void NameGuarded(void* param, wchar_t* out, size_t size) {
  struct { union { wchar_t inside[8]; wchar_t* far_; }; uint64_t size, capacity; } text = {};
  text.capacity = 7;
  __try {
    Virtual<void* (*)(void*, void*)>(param, 0)(param, &text);
    if (text.size > text.capacity || text.size > 500) return;
    wcsncpy(out, text.capacity > 7 ? text.far_ : text.inside, size - 1);
    if (text.capacity > 7) Code<void (*)(void*, size_t)>(kFreeText)(text.far_, text.capacity * 2 + 2);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
  }
}

std::wstring PropertyName(const InterfaceRef& param) {
  wchar_t name[128] = L"";
  if (param.Valid()) NameGuarded(param.iface, name, 128);
  return name[0] ? name : L"Property";
}

}  // namespace albert_live
