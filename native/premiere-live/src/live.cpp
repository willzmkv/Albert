// Entry points of AlbertNative.dll and the script bridge.
//
// Albert's scripts reach native keyframes through a call Premiere already has:
//   property.getValueAtKey(time, 41707, command, ...)
// Without this module Premiere treats it as an ordinary call and ignores the
// extra arguments, so scripts must check for the hello reply first.
#include "drag.hpp"
#include "graph.hpp"
#include "image.hpp"
#include "keyframes.hpp"

#include <cmath>
#include <stdio.h>
#include <string.h>

using namespace albert_live;

namespace {

constexpr double kMagic = 41707.0;
constexpr double kHello = 41708.0;

enum Command { kCmdHello = 0, kCmdGet = 1, kCmdSet = 2, kCmdEase = 3, kCmdLinear = 4, kCmdHoldKey = 5, kCmdJoin = 6 };
enum Field { kFieldMode, kFieldInfluence, kFieldVelocity, kFieldValue, kFieldCount, kFieldFlags, kFieldEvaluate };

using ScriptCall = void (*)(VectorView*, void*, void**);

void* volatile gOriginal = nullptr;
volatile LONG gStarted = 0;
volatile LONG gEnabled = 0;
DWORD gMainThread = 0;
uint8_t* gBase = nullptr;
const PremiereBuild* gBuild = nullptr;
char gStatus[128] = "not started";
char gLastError[128] = "";
wchar_t gMarker[MAX_PATH] = L"";

// Each argument is a shared_ptr to a std::any whose type sits after 56 bytes.
bool Number(const VectorView* args, size_t index, double& out) {
  if (!args || !args->begin || index >= static_cast<size_t>(args->end - args->begin) / sizeof(SharedRef)) return false;
  auto* any = static_cast<uint8_t*>(reinterpret_cast<SharedRef*>(args->begin)[index].object);
  if (!any) return false;
  const uint64_t type = *reinterpret_cast<uint64_t*>(any + 56) & ~3ull;
  if (!type) return false;
  const char* name = reinterpret_cast<const char*>(type + 0x10);
  if (strcmp(name, ".N") == 0) out = *reinterpret_cast<double*>(any);
  else if (strcmp(name, ".H") == 0) out = *reinterpret_cast<int32_t*>(any);
  else if (strcmp(name, ".I") == 0) out = *reinterpret_cast<uint32_t*>(any);
  else if (strcmp(name, "._N") == 0) out = *any ? 1 : 0;
  else return false;
  return std::isfinite(out);
}

double Fail(const char* why) {
  snprintf(gLastError, sizeof gLastError, "%s", why);
  return -1;
}

int Nearest(const Curve& c, int64_t time) {
  int best = -1;
  double distance = 0.004;
  for (size_t i = 0; i < c.keys.size(); ++i) {
    const double d = std::fabs(static_cast<double>(c.keys[i].time - time)) / kTicksPerSecond;
    if (d < distance) {
      distance = d;
      best = static_cast<int>(i);
    }
  }
  return best;
}

double Get(const Curve& c, int key, int64_t time, const VectorView* args) {
  double field = 0, side = 0;
  if (!Number(args, 3, field)) return Fail("a field is missing");
  Number(args, 4, side);
  if (field == kFieldCount) return static_cast<double>(c.keys.size());
  if (field == kFieldEvaluate) return Evaluate(c, time);
  if (key < 0) return Fail("no keyframe there");
  double influence = 0, velocity = 0;
  ReadHandle(c, key, side == 0 ? kIn : kOut, influence, velocity);
  switch (static_cast<int>(field)) {
    case kFieldMode: return c.keys[key].mode;
    case kFieldFlags: return c.keys[key].flags;
    case kFieldInfluence: return influence;
    case kFieldVelocity: return velocity;
    case kFieldValue: return c.keys[key].value;
    default: return Fail("unknown field");
  }
}

double Handle(VectorView* args, void* script) {
  double command = 0;
  if (!Number(args, 2, command)) return Fail("no command");
  if (command == kCmdHello) return kHello;
  if (!script) return Fail("no property");
  auto cast = reinterpret_cast<uint8_t* (*)(void*, LONG, void*, void*, BOOL)>(PremiereCode(kRuntimeCast));
  uint8_t* live = cast(script, 0, gBase + gBuild->scriptObject.rva, gBase + gBuild->liveParam.rva, FALSE);
  if (!live) return Fail("not an effect property");
  const InterfaceRef& param = *reinterpret_cast<InterfaceRef*>(live + 0x188);

  Curve before;
  if (const char* error = ReadCurve(param, before)) return Fail(error);
  int64_t time = 0;
  reinterpret_cast<void* (*)(int64_t*, VectorView*, uint32_t)>(PremiereCode(kScriptArgumentTime))(&time, args, 0);
  const int key = Nearest(before, time);
  if (command == kCmdGet) return Get(before, key, time, args);
  if (key < 0) return Fail("no keyframe there");

  Curve after = before;
  double side = 0, influence = 0, velocity = 0;
  const bool hasSide = Number(args, 3, side);
  bool ok = false;
  switch (static_cast<int>(command)) {
    case kCmdSet:
      ok = hasSide && Number(args, 4, influence) && Number(args, 5, velocity) &&
           SetHandle(after, key, side == 0 ? kIn : kOut, influence, velocity);
      break;
    case kCmdEase: ok = EasyEase(after, key, !hasSide || side != 1, !hasSide || side != 0); break;
    case kCmdLinear: ok = MakeLinear(after, key); break;
    case kCmdHoldKey: ok = MakeHold(after, key); break;
    case kCmdJoin: ok = JoinHandles(after, key); break;
    default: return Fail("unknown command");
  }
  if (!ok) return Fail("this keyframe cannot take that");
  if (const char* error = CommitCurve(param, before, after)) return Fail(error);
  gLastError[0] = 0;
  return 1;
}

double HandleGuarded(VectorView* args, void* script) {
  __try {
    return Handle(args, script);
  } __except (EXCEPTION_EXECUTE_HANDLER) {
    return Fail("Premiere raised an error");
  }
}

void HookedGetValueAtKey(VectorView* args, void* result, void** script) {
  double magic = 0;
  const bool ours = gEnabled && Number(args, 1, magic) && magic == kMagic;
  if (ours && GetCurrentThreadId() != gMainThread) {
    snprintf(gLastError, sizeof gLastError, "script on thread %lx, windows on %lx", GetCurrentThreadId(), gMainThread);
  }
  if (!ours || GetCurrentThreadId() != gMainThread) {
    reinterpret_cast<ScriptCall>(gOriginal)(args, result, script);
    return;
  }
  const double answer = HandleGuarded(args, *script);
  reinterpret_cast<void* (*)(double, void*)>(PremiereCode(kScriptReturnNumber))(answer, result);
  // The script object came by value: releasing it is our job, as in the original.
  auto* object = static_cast<uint8_t*>(*script);
  *script = nullptr;
  if (object) {
    const int32_t shift = *reinterpret_cast<int32_t*>(*reinterpret_cast<uint8_t**>(object + 8) + 4);
    void* counted = object + 8 + shift;
    Virtual<void (*)(void*)>(counted, 8)(counted);
  }
}

// The marker exists only while a start is unproven. Finding one means the last
// start took Premiere down, so this one leaves everything untouched.
DWORD WINAPI ProveStart(void*) {
  Sleep(15000);
  DeleteFileW(gMarker);
  return 0;
}

bool PlaceMarker() {
  wchar_t dir[MAX_PATH] = L"";
  if (!GetEnvironmentVariableW(L"LOCALAPPDATA", dir, MAX_PATH - 40)) return false;
  wcscat(dir, L"\\Albert");
  CreateDirectoryW(dir, nullptr);
  wcscat(dir, L"\\native");
  CreateDirectoryW(dir, nullptr);
  wcscpy(gMarker, dir);
  wcscat(gMarker, L"\\starting.txt");
  if (GetFileAttributesW(gMarker) != INVALID_FILE_ATTRIBUTES) {
    snprintf(gStatus, sizeof gStatus, "off: Premiere closed during the last start");
    return false;
  }
  HANDLE file = CreateFileW(gMarker, GENERIC_WRITE, 0, nullptr, CREATE_NEW, FILE_FLAG_WRITE_THROUGH, nullptr);
  if (file == INVALID_HANDLE_VALUE) {
    snprintf(gStatus, sizeof gStatus, "off: cannot write the start marker");
    return false;
  }
  CloseHandle(file);
  return true;
}

BOOL CALLBACK FindMainWindow(HWND window, LPARAM found) {
  DWORD process = 0;
  const DWORD thread = GetWindowThreadProcessId(window, &process);
  wchar_t name[32] = L"";
  if (process != GetCurrentProcessId() || !GetClassNameW(window, name, 32) || wcscmp(name, L"Premiere Pro") != 0) return TRUE;
  *reinterpret_cast<DWORD*>(found) = thread;
  return FALSE;
}

// The thread that owns Premiere's main window. Scripts and undo run there.
DWORD WindowThread() {
  DWORD thread = 0;
  EnumWindows(FindMainWindow, reinterpret_cast<LPARAM>(&thread));
  return thread;
}

}  // namespace

extern "C" __declspec(dllexport) int AlbertNativeStart() {
  if (InterlockedExchange(&gStarted, 1)) return gEnabled;
  gMainThread = WindowThread();
  if (!gMainThread) {
    snprintf(gStatus, sizeof gStatus, "off: no Premiere window");
    return 0;
  }
  gBase = reinterpret_cast<uint8_t*>(GetModuleHandleW(nullptr));
  char reason[96] = "";
  gBuild = IdentifyPremiere(gBase, reason, sizeof reason);
  if (!gBuild) {
    snprintf(gStatus, sizeof gStatus, "off: %s", reason);
    return 0;
  }
  if (!PlaceMarker()) return 0;
  BindPremiere(gBase, gBuild);
  if (InstallHook(PremiereCode(kScriptGetValueAtKey), reinterpret_cast<void*>(&HookedGetValueAtKey), gBuild->scriptHookBytes, &gOriginal)) {
    gEnabled = 1;
    // The panel looks for these words before it relies on this module for drags.
    const bool drag = InstallDrag(gBase, gBuild, gMainThread);
    snprintf(gStatus, sizeof gStatus, drag ? "ready, library drag" : "ready");
    InstallPanel(gBase, gBuild, gMainThread, {GraphTick});
  } else {
    snprintf(gStatus, sizeof gStatus, "off: the code was busy");
  }
  if (HANDLE thread = CreateThread(nullptr, 0, ProveStart, nullptr, 0, nullptr)) CloseHandle(thread);
  return gEnabled;
}

extern "C" __declspec(dllexport) const char* AlbertNativeStatus() { return gStatus; }
extern "C" __declspec(dllexport) const char* AlbertNativePanelStatus() { return PanelStatus(); }
extern "C" __declspec(dllexport) const char* AlbertNativeLastError() { return gLastError; }

BOOL WINAPI DllMain(HINSTANCE self, DWORD why, void*) {
  if (why == DLL_PROCESS_ATTACH) {
    DisableThreadLibraryCalls(self);
    // Premiere's code points here from now on: unloading would crash it.
    HMODULE pinned;
    GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_PIN | GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS, reinterpret_cast<LPCWSTR>(&DllMain), &pinned);
  }
  return TRUE;
}
