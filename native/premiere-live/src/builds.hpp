#pragma once
// Everything that depends on one exact build of Premiere Pro. A build that is
// not listed here gets no native feature at all.
// albert_native_test verifies this table against an installed Premiere.
#include <stdint.h>

namespace albert_live {

enum CodeId {
  kScriptGetValueAtKey,
  kScriptReturnNumber,
  kScriptArgumentTime,
  kRuntimeCast,
  kLockCreate,
  kLockEnter,
  kLockLeave,
  kCompoundCreate,
  kCompoundQuery,
  kCompoundAsAction,
  kKeyframeOwnerFromParam,
  kUndoOwnerFromParam,
  kUndoExecute,
  kPointKeyframeInit,
  kKeyframeCreate,
  kButtonCreate,
  kNameCreate,
  kNamesCopy,
  kNamesDestroy,
  kButtonImages,
  kDelete,
  kParentView,
  kShowTimeline,
  kRowTime,
  kFreeText,
  kFrameSize,
  kSetDraggedClips,
  kCodeCount
};

struct CodeEntry {
  CodeId id;
  uint32_t rva;
  uint8_t bytes[24];
};

enum TableId { kKeyDouble, kKeyFloat, kKeyUInt, kKeyInt, kKeyPoint, kTableCount };

struct TableEntry {
  TableId id;
  uint32_t rva;
  const char* rttiPrefix;
};

// Virtual functions that we wrap, in the Effect Controls panel and in the
// target that receives every drag into Premiere.
enum SlotId {
  kSlotHeaderDestroy,
  kSlotHeaderLayout,
  kSlotHeaderRefresh,
  kSlotPanelCommand,
  kSlotDropTargetEnter,
  kSlotDropTargetLeave,
  kSlotDropTargetDrop,
  kSlotCount
};

struct SlotEntry {
  SlotId id;
  uint32_t rva;
  uint32_t target;
};

// Classes of the Effect Controls panel and the drop target, by virtual table.
enum ClassId { kPanelView, kPanelHeader, kPanelList, kPanelKeyframes, kPanelKeyframesView, kDropTarget, kClassCount };

struct ClassEntry {
  ClassId id;
  uint32_t rva;
  const char* name;
};

struct TypeEntry {
  uint32_t rva;
  const char* name;
};

struct PremiereBuild {
  const char* version;
  uint32_t timestamp;
  CodeEntry code[kCodeCount];
  TableEntry tables[kTableCount];
  TypeEntry scriptObject;
  TypeEntry liveParam;
  ClassEntry classes[kClassCount];
  SlotEntry slots[kSlotCount];
  TypeEntry rowItem;
  TypeEntry rowParameter;
  uint32_t buttonInsets;
  uint32_t interfacesBegin;  // Where virtual tables may live.
  uint32_t interfacesEnd;
  uint32_t compoundClass;
  uint32_t scriptHookBytes;
  uint32_t setDraggedClipsHookBytes;
};

extern const PremiereBuild kBuilds[];
extern const int kBuildCount;

}  // namespace albert_live
