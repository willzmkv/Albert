#include "AlbertControlSurface.hpp"

#include "adobesdk/AdobesdkStringSuite.h"
#include "adobesdk/controlsurface/plugin/ControlSurfacePluginSuite.h"

namespace {

ADOBESDK_ControlSurfaceHostID sHostIdentifier = kADOBESDK_ControlSurfaceHost_PremierePro;
SPBasicSuite* sSPBasicSuite = nullptr;
SPSuitesSuite* sSPSuitesSuite = nullptr;
SPSuiteListRef sSuiteList = nullptr;
ADOBESDK_StringSuite1* sStringSuite = nullptr;

class AlbertControlSurfacePluginInstance {
 public:
  AlbertControlSurfacePluginInstance() = default;
  ~AlbertControlSurfacePluginInstance() { Disconnect(); }

  ADOBESDK_ControlSurfaceRef Connect(ADOBESDK_ControlSurfaceHostRef hostRef) {
    Disconnect();
    mControlSurface = new albert_cs::AlbertControlSurface(sHostIdentifier, sSPBasicSuite);
    mControlSurface->SetControlSurfaceHost(hostRef);
    return mControlSurface->GetControlSurfaceRef();
  }

  void Disconnect() {
    if (mControlSurface) {
      mControlSurface->SetControlSurfaceHost(nullptr);
      delete mControlSurface;
      mControlSurface = nullptr;
    }
  }

 private:
  albert_cs::AlbertControlSurface* mControlSurface = nullptr;
};

SPErr Plugin_Connect(
    ADOBESDK_ControlSurfacePluginRef inPluginRef,
    ADOBESDK_ControlSurfaceHostRef inHostRef,
    ADOBESDK_ControlSurfaceRef* outControlSurfaceRef) {
  if (!inPluginRef || !outControlSurfaceRef) return kSPBadParameterError;
  *outControlSurfaceRef = reinterpret_cast<AlbertControlSurfacePluginInstance*>(inPluginRef)->Connect(inHostRef);
  return *outControlSurfaceRef ? kSPNoError : kSPLogicError;
}

SPErr Plugin_Disconnect(ADOBESDK_ControlSurfacePluginRef inPluginRef) {
  if (!inPluginRef) return kSPBadParameterError;
  reinterpret_cast<AlbertControlSurfacePluginInstance*>(inPluginRef)->Disconnect();
  return kSPNoError;
}

SPErr Plugin_GetPluginID(ADOBESDK_ControlSurfacePluginRef, ADOBESDK_String* outPluginID) {
  return albert_cs::AllocateUtf8SdkString(sStringSuite, albert_cs::kPluginIdentifier, outPluginID);
}

SPErr Plugin_GetPluginDisplayString(ADOBESDK_ControlSurfacePluginRef, ADOBESDK_String* outDisplayString) {
  return albert_cs::AllocateUtf8SdkString(sStringSuite, albert_cs::kPluginDisplayName, outDisplayString);
}

SPErr Plugin_GetPluginSettings(ADOBESDK_ControlSurfacePluginRef, ADOBESDK_String*) {
  return kSPUnimplementedError;
}

SPErr Plugin_SetPluginSettings(ADOBESDK_ControlSurfacePluginRef, const ADOBESDK_String*) {
  return kSPUnimplementedError;
}

SPErr Plugin_HasSettingsDialog(ADOBESDK_ControlSurfacePluginRef, ADOBESDK_Boolean* outHasSettings) {
  if (outHasSettings) *outHasSettings = kAdobesdk_False;
  return kSPNoError;
}

SPErr Plugin_RunSettingsDialog(ADOBESDK_ControlSurfacePluginRef, void*, ADOBESDK_Boolean* outSettingsChanged) {
  if (outSettingsChanged) *outSettingsChanged = kAdobesdk_False;
  return kSPUnimplementedError;
}

SPErr Plugin_Suspend(ADOBESDK_ControlSurfacePluginRef) {
  return kSPNoError;
}

SPErr Plugin_Resume(ADOBESDK_ControlSurfacePluginRef) {
  return kSPNoError;
}

SPErr Plugin_AppModeChanged(ADOBESDK_ControlSurfacePluginRef, uint32_t) {
  return kSPNoError;
}

ADOBESDK_ControlSurfacePluginSuite2 sPluginSuite = {
    Plugin_Connect,
    Plugin_Disconnect,
    Plugin_GetPluginID,
    Plugin_GetPluginDisplayString,
    Plugin_GetPluginSettings,
    Plugin_SetPluginSettings,
    Plugin_HasSettingsDialog,
    Plugin_RunSettingsDialog,
    Plugin_Suspend,
    Plugin_Resume,
    Plugin_AppModeChanged};

SPErr Plugin_Startup() {
  if (!sSPBasicSuite) return kSPBadParameterError;

  SPErr res = albert_cs::AcquireSuiteTyped(
      sSPBasicSuite,
      kADOBESDK_StringSuite,
      kADOBESDK_StringSuite_Version1,
      sStringSuite);
  if (res != kSPNoError || !sStringSuite) {
    return res != kSPNoError ? res : kSPLogicError;
  }

  res = albert_cs::AcquireSuiteTyped(
      sSPBasicSuite,
      kSPSuitesSuite,
      kSPSuitesSuiteVersion,
      sSPSuitesSuite);
  if (res != kSPNoError || !sSPSuitesSuite) {
    sSPBasicSuite->ReleaseSuite(kADOBESDK_StringSuite, kADOBESDK_StringSuite_Version1);
    sStringSuite = nullptr;
    return res != kSPNoError ? res : kSPLogicError;
  }

  SPSuiteListRef suiteList = nullptr;
  res = sSPSuitesSuite->AllocateSuiteList(kSPRuntimeStringPool, kSPRuntimePluginList, &suiteList);
  if (res != kSPNoError || !suiteList) {
    sSPBasicSuite->ReleaseSuite(kSPSuitesSuite, kSPSuitesSuiteVersion);
    sSPSuitesSuite = nullptr;
    sSPBasicSuite->ReleaseSuite(kADOBESDK_StringSuite, kADOBESDK_StringSuite_Version1);
    sStringSuite = nullptr;
    return res != kSPNoError ? res : kSPOutOfMemoryError;
  }
  sSuiteList = suiteList;

  SPSuiteRef pluginSuiteRef = nullptr;
  SPErr addV1 = sSPSuitesSuite->AddSuite(
      sSuiteList,
      nullptr,
      kADOBESDK_ControlSurfacePluginSuite,
      kADOBESDK_ControlSurfacePluginSuite_Version1,
      kADOBESDK_ControlSurfacePluginSuite_Version1,
      &sPluginSuite,
      &pluginSuiteRef);
  SPErr addV2 = sSPSuitesSuite->AddSuite(
      sSuiteList,
      nullptr,
      kADOBESDK_ControlSurfacePluginSuite,
      kADOBESDK_ControlSurfacePluginSuite_Version2,
      kADOBESDK_ControlSurfacePluginSuite_Version2,
      &sPluginSuite,
      &pluginSuiteRef);
  if (addV1 != kSPNoError && addV2 != kSPNoError) {
    (void)sSPSuitesSuite->FreeSuiteList(sSuiteList);
    sSuiteList = nullptr;
    sSPBasicSuite->ReleaseSuite(kSPSuitesSuite, kSPSuitesSuiteVersion);
    sSPSuitesSuite = nullptr;
    sSPBasicSuite->ReleaseSuite(kADOBESDK_StringSuite, kADOBESDK_StringSuite_Version1);
    sStringSuite = nullptr;
    return addV2 != kSPNoError ? addV2 : addV1;
  }

  albert_cs::AlbertControlSurface::RegisterSuites(sSPSuitesSuite, sSuiteList);
  return kSPNoError;
}

SPErr Plugin_Shutdown() {
  if (sSuiteList && sSPSuitesSuite) {
    (void)sSPSuitesSuite->FreeSuiteList(sSuiteList);
    sSuiteList = nullptr;
  }
  if (sSPSuitesSuite && sSPBasicSuite) {
    sSPBasicSuite->ReleaseSuite(kSPSuitesSuite, kSPSuitesSuiteVersion);
    sSPSuitesSuite = nullptr;
  }
  if (sStringSuite && sSPBasicSuite) {
    sSPBasicSuite->ReleaseSuite(kADOBESDK_StringSuite, kADOBESDK_StringSuite_Version1);
    sStringSuite = nullptr;
  }
  return kSPNoError;
}

SPErr Plugin_CreateInstance(ADOBESDK_ControlSurfacePluginRef* outPluginRef) {
  if (!outPluginRef) return kSPBadParameterError;
  *outPluginRef = reinterpret_cast<ADOBESDK_ControlSurfacePluginRef>(new AlbertControlSurfacePluginInstance());
  return kSPNoError;
}

SPErr Plugin_DeleteInstance(ADOBESDK_ControlSurfacePluginRef inPluginRef) {
  delete reinterpret_cast<AlbertControlSurfacePluginInstance*>(inPluginRef);
  return kSPNoError;
}

SPErr Plugin_GetSuiteList(SPSuiteListRef* outSuiteListRef) {
  if (!outSuiteListRef) return kSPBadParameterError;
  *outSuiteListRef = sSuiteList;
  return kSPNoError;
}

ADOBESDK_ControlSurfacePluginFuncs sPluginFuncs = {
    Plugin_Startup,
    Plugin_Shutdown,
    Plugin_CreateInstance,
    Plugin_DeleteInstance,
    Plugin_GetSuiteList};

} // namespace

extern "C" ADOBE_CONTROLSURFACE_API SPErr EntryPoint(
    struct SPBasicSuite* inSPBasic,
    uint32_t,
    uint32_t,
    ADOBESDK_ControlSurfaceHostID inHostIdentifier,
    ADOBESDK_ControlSurfacePluginFuncs* outPluginFuncs) {
  sHostIdentifier = inHostIdentifier;
  sSPBasicSuite = inSPBasic;
  if (!sSPBasicSuite || !outPluginFuncs) {
    return kSPBadParameterError;
  }
  *outPluginFuncs = sPluginFuncs;
  return kSPNoError;
}
