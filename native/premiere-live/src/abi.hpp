#pragma once
// Plain-memory views of the objects Premiere hands out. Premiere is built with
// MSVC; no C++ library type may cross this boundary, whatever compiler builds us.
#include <windows.h>
#include <stdint.h>

namespace albert_live {

using Slot = void*;

inline Slot* VTable(void* object) { return *reinterpret_cast<Slot**>(object); }

template <typename Fn>
inline Fn Virtual(void* object, size_t byteOffset) {
  return reinterpret_cast<Fn>(VTable(object)[byteOffset / sizeof(Slot)]);
}

// Control block of an MSVC shared_ptr: vtable, strong count, weak count.
struct ControlBlock {
  Slot* vtable;
  volatile LONG strong;
  volatile LONG weak;
};

inline void Retain(ControlBlock* block) {
  if (block) InterlockedIncrement(&block->strong);
}

inline void Release(ControlBlock* block) {
  if (!block) return;
  if (InterlockedDecrement(&block->strong) == 0) {
    reinterpret_cast<void (*)(ControlBlock*)>(block->vtable[0])(block);
    if (InterlockedDecrement(&block->weak) == 0) {
      reinterpret_cast<void (*)(ControlBlock*)>(block->vtable[1])(block);
    }
  }
}

// shared_ptr<T>
struct SharedRef {
  void* object;
  ControlBlock* block;
};

// Interface pointer followed by the shared_ptr that keeps its owner alive.
struct InterfaceRef {
  void* iface;
  void* object;
  ControlBlock* block;
  bool Valid() const { return iface && object; }
};

inline void Clear(SharedRef& ref) {
  ControlBlock* block = ref.block;
  ref = {};
  Release(block);
}

inline void Clear(InterfaceRef& ref) {
  ControlBlock* block = ref.block;
  ref = {};
  Release(block);
}

// std::string / std::wstring in their long form, over static storage. Only for
// arguments that Premiere reads.
struct StringView32 {
  const void* text;
  uint64_t unused;
  uint64_t size;
  uint64_t capacity;
};
static_assert(sizeof(StringView32) == 32, "MSVC string layout");

struct VectorView {
  uint8_t* begin;
  uint8_t* end;
  uint8_t* capacity;
};

}  // namespace albert_live
