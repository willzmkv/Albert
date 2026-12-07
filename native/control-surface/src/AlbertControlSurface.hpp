#pragma once

#include "PipeProtocol.hpp"

#include "adobesdk/AdobesdkStringSuite.h"
#include "adobesdk/controlsurface/host/ControlSurfaceHostCommandSuite.h"
#include "adobesdk/controlsurface/host/ControlSurfaceHostSuite.h"
#include "adobesdk/controlsurface/plugin/wrapper/ControlSurfaceBase.h"
#include "adobesdk/controlsurface/plugin/wrapper/ControlSurfaceCommandBase.h"

#include <SPBasic.h>
#include <SPSuites.h>

#ifdef PRWIN_ENV
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#endif

#include <atomic>
#include <condition_variable>
#include <deque>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

namespace albert_cs {

constexpr const char* kPluginIdentifier = "Albert.ControlSurface";
constexpr const char* kPluginDisplayName = "Albert Control Surface";

template <typename SuiteT>
inline SPErr AcquireSuiteTyped(SPBasicSuite* spBasic, const char* name, int version, SuiteT*& outSuite) {
  outSuite = nullptr;
  if (!spBasic || !spBasic->AcquireSuite) return kSPBadParameterError;
  const void* rawSuite = nullptr;
  const SPErr err = spBasic->AcquireSuite(name, version, &rawSuite);
  if (err == kSPNoError && rawSuite) {
    outSuite = reinterpret_cast<SuiteT*>(const_cast<void*>(rawSuite));
  }
  return err;
}

inline SPErr AllocateUtf8SdkString(
    ADOBESDK_StringSuite1* stringSuite,
    const char* utf8Text,
    ADOBESDK_String* outStr) {
  if (!stringSuite || !stringSuite->AllocateFromUTF8 || !utf8Text || !outStr) return kSPBadParameterError;
  return stringSuite->AllocateFromUTF8(reinterpret_cast<const ADOBESDK_UTF8Char*>(utf8Text), outStr);
}

struct PendingExecJob {
  PipeCommandRequest request;
  std::mutex jobMutex;
  std::condition_variable jobCv;
  bool completed = false;
  bool ok = false;
  int spErr = 0;
  std::string usedContextId;
  std::string errorMessage;
};

class AlbertControlSurface
    : public adobesdk::ControlSurfaceBase,
      public adobesdk::ControlSurfaceCommandBase {
 public:
  AlbertControlSurface(ADOBESDK_ControlSurfaceHostID hostIdentifier, SPBasicSuite* spBasic);
  ~AlbertControlSurface() override;

  void SetControlSurfaceHost(ADOBESDK_ControlSurfaceHostRef hostRef);
  ADOBESDK_ControlSurfaceRef GetControlSurfaceRef();

  // ControlSurfaceBase
  SPErr GetConfigIdentifier(ADOBESDK_String* outConfigIdentifier) const override;
  SPErr GetControlSurfaceFlags(uint32_t* outControlSurfaceFlags) const override;
  SPErr GetCommandRef(ADOBESDK_ControlSurfaceCommandRef* outCommandRef) override;
  SPErr Update() override;

  // ControlSurfaceCommandBase
  SPErr GetUserButtonCount(uint32_t* outButtonCount) const override;

  static void RegisterSuites(SPSuitesSuite* suitesSuite, SPSuiteListRef suiteList);

 private:
  void DiscoverHostCommands();
  void StartPipeServer();
  void StopPipeServer();
  void PipeServerMain();
  void HotkeyThreadMain();
  void HandleSinglePipeClient(HANDLE pipeHandle);
  void DrainPendingExecJobsOnMainThread();
  bool ResolveCommandContext(const PipeCommandRequest& req, std::string& outContextId) const;
  std::string AdobesdkStringToUtf8(const ADOBESDK_String& str) const;
  void WriteStatusFile(bool connected, const std::string& lastError = "") const;

  ADOBESDK_ControlSurfaceHostID mHostIdentifier;
  SPBasicSuite* mSPBasic = nullptr;
  ADOBESDK_StringSuite1* mStringSuite = nullptr;
  ADOBESDK_ControlSurfaceHostSuite1* mHostSuite = nullptr;
  ADOBESDK_ControlSurfaceHostCommandSuite1* mHostCommandSuite = nullptr;
  ADOBESDK_ControlSurfaceHostRef mHostRef = nullptr;
  ADOBESDK_ControlSurfaceHostCommandRef mHostCommandRef = nullptr;

  std::atomic<unsigned long long> mUpdateCounter{0};
  std::atomic<unsigned int> mCommandCount{0};
  mutable std::mutex mCommandDataMutex;
  std::vector<DiscoveredCommand> mAllCommands;
  std::vector<DiscoveredCommand> mAdjCommands;
  bool mInitialUpdateLogged = false;

  std::mutex mExecMutex;
  std::deque<std::shared_ptr<PendingExecJob>> mExecQueue;

#ifdef PRWIN_ENV
  std::atomic<bool> mStopRequested{false};
  HANDLE mStopEvent = nullptr;
  std::thread mPipeThread;
  std::thread mHotkeyThread;
  std::atomic<DWORD> mHotkeyThreadId{0};
  std::atomic<unsigned long long> mHotkeySeq{0};
#endif
};

} // namespace albert_cs
