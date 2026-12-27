#pragma once
#include "builds.hpp"

namespace albert_live {

// Resolves the running Premiere against the table. Returns null and fills
// `reason` when anything at all differs. `pointerBase` is what pointers inside
// the image are relative to: the image itself once it runs.
const PremiereBuild* IdentifyPremiere(uint8_t* base, char* reason, int reasonSize, uint64_t pointerBase = 0);

// Redirects a function. `original` receives a callable copy before the redirect
// goes live, because any thread may enter `replacement` from that instant on.
// `prologueBytes` covers whole instructions, at least 5 bytes, none of them
// relative to its own address. Beyond one instruction, only functions that run
// on the calling thread alone are safe.
bool InstallHook(uint8_t* target, void* replacement, uint32_t prologueBytes, void* volatile* original);

// Same, for one entry of a virtual table.
bool InstallSlot(void** slot, void* replacement, void* volatile* original);

}  // namespace albert_live
