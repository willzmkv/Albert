#pragma once

#include <string>

namespace albert_cs {

// Loads AlbertNative.dll from this plug-in's own folder and starts it, once per
// process. Call it on Premiere's main thread. A missing module is not an error:
// everything else in Albert works without it.
void StartNativeModule();

// "ready", or why the native features are off. Safe from any thread.
std::string NativeModuleStatus();
std::string NativeModuleLastError();

}  // namespace albert_cs
