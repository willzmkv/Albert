#include "image.hpp"

#include <windows.h>
#include <stdio.h>
#include <string.h>
#include <initializer_list>

namespace albert_live {

static bool Readable(const uint8_t* base, uint32_t imageSize, uint64_t rva, uint32_t bytes) {
  return base && rva + bytes <= imageSize;
}

static const char* RttiName(uint8_t* base, uint32_t imageSize, uint32_t vtable, uint64_t pointerBase) {
  if (vtable < 8 || !Readable(base, imageSize, vtable - 8, 8)) return "";
  const uint64_t locator = *reinterpret_cast<uint64_t*>(base + vtable - 8) - pointerBase;
  if (!Readable(base, imageSize, locator, 24)) return "";
  const uint32_t type = *reinterpret_cast<uint32_t*>(base + locator + 12);
  if (!Readable(base, imageSize, type, 0x100)) return "";
  return reinterpret_cast<const char*>(base + type + 0x10);
}

const PremiereBuild* IdentifyPremiere(uint8_t* base, char* reason, int reasonSize, uint64_t pointerBase) {
  if (!pointerBase) pointerBase = reinterpret_cast<uint64_t>(base);
  auto* dos = reinterpret_cast<IMAGE_DOS_HEADER*>(base);
  if (!base || dos->e_magic != IMAGE_DOS_SIGNATURE) {
    snprintf(reason, reasonSize, "no program image");
    return nullptr;
  }
  auto* nt = reinterpret_cast<IMAGE_NT_HEADERS64*>(base + dos->e_lfanew);
  const uint32_t stamp = nt->FileHeader.TimeDateStamp;
  const uint32_t size = nt->OptionalHeader.SizeOfImage;
  const PremiereBuild* build = nullptr;
  for (int i = 0; i < kBuildCount; ++i) {
    if (kBuilds[i].timestamp == stamp) build = &kBuilds[i];
  }
  if (!build) {
    snprintf(reason, reasonSize, "unknown Premiere build %08x", stamp);
    return nullptr;
  }
  for (const CodeEntry& e : build->code) {
    if (!Readable(base, size, e.rva, sizeof e.bytes) || memcmp(base + e.rva, e.bytes, sizeof e.bytes) != 0) {
      snprintf(reason, reasonSize, "different code at %x", e.rva);
      return nullptr;
    }
  }
  for (const TableEntry& t : build->tables) {
    if (strcmp(RttiName(base, size, t.rva, pointerBase), t.rttiPrefix) != 0) {
      snprintf(reason, reasonSize, "different class at %x", t.rva);
      return nullptr;
    }
  }
  for (const ClassEntry& c : build->classes) {
    if (strcmp(RttiName(base, size, c.rva, pointerBase), c.name) != 0) {
      snprintf(reason, reasonSize, "different panel class at %x", c.rva);
      return nullptr;
    }
  }
  for (const SlotEntry& s : build->slots) {
    if (!Readable(base, size, s.rva, 8) || *reinterpret_cast<uint64_t*>(base + s.rva) - pointerBase != s.target) {
      snprintf(reason, reasonSize, "different panel function at %x", s.rva);
      return nullptr;
    }
  }
  for (const TypeEntry* t : {&build->scriptObject, &build->liveParam, &build->rowItem, &build->rowParameter}) {
    if (!Readable(base, size, t->rva, 0x100) || strcmp(reinterpret_cast<char*>(base + t->rva + 0x10), t->name) != 0) {
      snprintf(reason, reasonSize, "different object class at %x", t->rva);
      return nullptr;
    }
  }
  return build;
}

// Memory a 32-bit jump can reach from `target`.
static uint8_t* AllocateNear(uint8_t* target, size_t bytes) {
  SYSTEM_INFO info;
  GetSystemInfo(&info);
  const uint64_t step = info.dwAllocationGranularity, middle = reinterpret_cast<uint64_t>(target) & ~(step - 1);
  constexpr uint64_t kReach = 0x7ff00000;
  for (uint64_t distance = step; distance < kReach; distance += step) {
    for (const uint64_t at : {middle + distance, middle > distance ? middle - distance : 0}) {
      if (!at) continue;
      MEMORY_BASIC_INFORMATION region;
      if (!VirtualQuery(reinterpret_cast<void*>(at), &region, sizeof region) || region.State != MEM_FREE) continue;
      if (void* memory = VirtualAlloc(reinterpret_cast<void*>(at), bytes, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE)) return static_cast<uint8_t*>(memory);
    }
  }
  return nullptr;
}

static void WriteJump(uint8_t* at, const void* destination) {
  static const uint8_t kJump[6] = {0xff, 0x25, 0, 0, 0, 0};
  memcpy(at, kJump, sizeof kJump);
  memcpy(at + sizeof kJump, &destination, sizeof destination);
}

// Stopping the other threads first, the usual way, deadlocks under Wine: one of
// them can hold a lock that another waits for with signals blocked. So nothing
// stops. The jump goes in with a single aligned store, over whole instructions.
bool InstallHook(uint8_t* target, void* replacement, uint32_t prologueBytes, void* volatile* original) {
  constexpr uint32_t kNearJump = 5, kMaxPrologue = 32, kFarJump = 14;
  if (prologueBytes < kNearJump || prologueBytes > kMaxPrologue || reinterpret_cast<uintptr_t>(target) % 8 != 0) return false;
  uint8_t* stub = AllocateNear(target, 0x80);
  if (!stub) return false;
  uint8_t* copy = stub + 16;
  WriteJump(stub, replacement);
  memcpy(copy, target, prologueBytes);
  WriteJump(copy + prologueBytes, target + prologueBytes);
  static_assert(16 + kMaxPrologue + kFarJump <= 0x80, "stub size");
  DWORD ignored = 0, before = 0;
  VirtualProtect(stub, 0x80, PAGE_EXECUTE_READ, &ignored);
  FlushInstructionCache(GetCurrentProcess(), stub, 0x80);

  if (!VirtualProtect(target, 8, PAGE_EXECUTE_READWRITE, &before)) {
    VirtualFree(stub, 0, MEM_RELEASE);
    return false;
  }
  *original = copy;
  LONG64 patch;
  memcpy(&patch, target, sizeof patch);
  const int32_t distance = static_cast<int32_t>(stub - (target + kNearJump));
  auto* bytes = reinterpret_cast<uint8_t*>(&patch);
  bytes[0] = 0xe9;
  memcpy(bytes + 1, &distance, sizeof distance);
  InterlockedExchange64(reinterpret_cast<volatile LONG64*>(target), patch);
  VirtualProtect(target, 8, before, &ignored);
  FlushInstructionCache(GetCurrentProcess(), target, 8);
  return true;
}

bool InstallSlot(void** slot, void* replacement, void* volatile* original) {
  DWORD before = 0;
  if (!VirtualProtect(slot, sizeof *slot, PAGE_READWRITE, &before)) return false;
  *original = *slot;
  InterlockedExchangePointer(slot, replacement);
  VirtualProtect(slot, sizeof *slot, before, &before);
  return true;
}

}  // namespace albert_live
