#include "AlbertControlSurface.hpp"
#include "NativeModule.hpp"

#include <chrono>
#include <cstdio>
#include <cstring>

#ifdef PRWIN_ENV
#include <tlhelp32.h>
#endif

namespace albert_cs {

namespace {

constexpr wchar_t kPipeName[] = L"\\\\.\\pipe\\AlbertControlSurface";

std::wstring GetAlbertDataDirectoryPath() {
#ifdef PRWIN_ENV
  wchar_t localAppData[MAX_PATH] = {0};
  DWORD len = GetEnvironmentVariableW(L"LOCALAPPDATA", localAppData, MAX_PATH);
  if (len == 0 || len >= MAX_PATH) {
    return L"";
  }
  std::wstring dir(localAppData);
  if (!dir.empty() && dir.back() != L'\\') dir.push_back(L'\\');
  dir += L"Albert";
  return dir;
#else
  return L"";
#endif
}

std::wstring GetStatusDirectoryPath() {
  std::wstring dataDir = GetAlbertDataDirectoryPath();
  if (dataDir.empty()) return L"";
  return dataDir + L"\\controlsurface";
}

bool FileExistsW(const std::wstring& path) {
#ifdef PRWIN_ENV
  return !path.empty() && GetFileAttributesW(path.c_str()) != INVALID_FILE_ATTRIBUTES;
#else
  return false;
#endif
}

std::string ReadUtf8FileW(const std::wstring& path) {
#ifdef PRWIN_ENV
  if (path.empty()) return "";
  HANDLE hFile = CreateFileW(
      path.c_str(),
      GENERIC_READ,
      FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
      nullptr,
      OPEN_EXISTING,
      FILE_ATTRIBUTE_NORMAL,
      nullptr);
  if (hFile == INVALID_HANDLE_VALUE) return "";
  LARGE_INTEGER fileSize{};
  std::string out;
  if (GetFileSizeEx(hFile, &fileSize) && fileSize.QuadPart > 0 && fileSize.QuadPart <= 1024 * 1024) {
    out.resize(static_cast<std::size_t>(fileSize.QuadPart));
    DWORD readBytes = 0;
    if (!ReadFile(hFile, out.data(), static_cast<DWORD>(out.size()), &readBytes, nullptr)) {
      out.clear();
    } else {
      out.resize(static_cast<std::size_t>(readBytes));
    }
  }
  CloseHandle(hFile);
  return out;
#else
  return "";
#endif
}

#ifdef PRWIN_ENV
bool IsDescendantProcessOfPremiere(DWORD pid, DWORD premierePid) {
  if (pid == 0 || pid == premierePid) return pid == premierePid;
  HANDLE snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
  if (snap == INVALID_HANDLE_VALUE) return false;
  PROCESSENTRY32W entry{};
  entry.dwSize = sizeof(entry);
  struct ProcParent {
    DWORD pid;
    DWORD ppid;
  };
  std::vector<ProcParent> procs;
  if (Process32FirstW(snap, &entry)) {
    do {
      procs.push_back({entry.th32ProcessID, entry.th32ParentProcessID});
    } while (Process32NextW(snap, &entry));
  }
  CloseHandle(snap);

  DWORD cur = pid;
  for (int depth = 0; depth < 6 && cur != 0; ++depth) {
    DWORD parent = 0;
    for (const auto& p : procs) {
      if (p.pid == cur) {
        parent = p.ppid;
        break;
      }
    }
    if (parent == 0) break;
    if (parent == premierePid) return true;
    cur = parent;
  }
  return false;
}

bool IsPremiereOrChildForegroundWindow(DWORD premierePid) {
  HWND fg = GetForegroundWindow();
  if (!fg) return false;
  HWND root = GetAncestor(fg, GA_ROOT);
  DWORD rootPid = 0;
  if (root) {
    GetWindowThreadProcessId(root, &rootPid);
    if (rootPid == premierePid) return true;
  }
  DWORD fgPid = 0;
  GetWindowThreadProcessId(fg, &fgPid);
  if (fgPid == premierePid) return true;

  static DWORD cachedPid = 0;
  static bool cachedResult = false;
  static ULONGLONG cachedAtMs = 0;
  const ULONGLONG nowMs = GetTickCount64();
  if (fgPid != 0 && fgPid == cachedPid && (nowMs - cachedAtMs) < 350) {
    return cachedResult;
  }
  const bool matched = IsDescendantProcessOfPremiere(fgPid, premierePid);
  cachedPid = fgPid;
  cachedResult = matched;
  cachedAtMs = nowMs;
  return matched;
}
#endif

void EnsureDirectoryTreeW(const std::wstring& path) {
  if (path.empty()) return;
  std::wstring current;
  for (std::size_t i = 0; i < path.size(); ++i) {
    wchar_t ch = path[i];
    current.push_back(ch);
    if ((ch == L'\\' || ch == L'/') && current.size() > 3) {
      CreateDirectoryW(current.c_str(), nullptr);
    }
  }
  CreateDirectoryW(path.c_str(), nullptr);
}

void WriteAtomicTextFileW(const std::wstring& dir, const std::wstring& fileName, const std::string& content) {
  if (dir.empty()) return;
  EnsureDirectoryTreeW(dir);
  const std::wstring targetPath = dir + L"\\" + fileName;
  const std::wstring tmpPath = targetPath + L".tmp";
  HANDLE hFile = CreateFileW(
      tmpPath.c_str(),
      GENERIC_WRITE,
      FILE_SHARE_READ,
      nullptr,
      CREATE_ALWAYS,
      FILE_ATTRIBUTE_NORMAL,
      nullptr);
  if (hFile == INVALID_HANDLE_VALUE) return;
  DWORD written = 0;
  BOOL writeOk = TRUE;
  if (!content.empty()) {
    writeOk = WriteFile(hFile, content.data(), static_cast<DWORD>(content.size()), &written, nullptr);
  }
  CloseHandle(hFile);
  if (writeOk) {
    MoveFileExW(tmpPath.c_str(), targetPath.c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH);
  } else {
    DeleteFileW(tmpPath.c_str());
  }
}

} // namespace

AlbertControlSurface::AlbertControlSurface(ADOBESDK_ControlSurfaceHostID hostIdentifier, SPBasicSuite* spBasic)
    : mHostIdentifier(hostIdentifier), mSPBasic(spBasic) {}

AlbertControlSurface::~AlbertControlSurface() {
  SetControlSurfaceHost(nullptr);
}

void AlbertControlSurface::SetControlSurfaceHost(ADOBESDK_ControlSurfaceHostRef hostRef) {
  // Fail and notify queued exec jobs before joining the pipe thread so shutdown never blocks 3s.
#ifdef PRWIN_ENV
  mStopRequested.store(true);
#endif
  {
    std::lock_guard<std::mutex> lock(mExecMutex);
    while (!mExecQueue.empty()) {
      auto job = mExecQueue.front();
      mExecQueue.pop_front();
      std::lock_guard<std::mutex> jobLock(job->jobMutex);
      job->ok = false;
      job->errorMessage = "ControlSurface disconnected";
      job->completed = true;
      job->jobCv.notify_all();
    }
  }
  StopPipeServer();

  ADOBESDK_ControlSurfaceHostCommandSuite1* cmdSuiteToRelease = nullptr;
  {
    std::lock_guard<std::mutex> cmdLock(mCommandDataMutex);
    cmdSuiteToRelease = mHostCommandSuite;
    mHostCommandSuite = nullptr;
    mHostCommandRef = nullptr;
    mAllCommands.clear();
    mAdjCommands.clear();
  }

  if (mSPBasic) {
    if (cmdSuiteToRelease) {
      mSPBasic->ReleaseSuite(kADOBESDK_ControlSurfaceHostCommandSuite, kADOBESDK_ControlSurfaceHostCommandSuite_Version1);
    }
    if (mHostSuite) {
      mSPBasic->ReleaseSuite(kADOBESDK_ControlSurfaceHostSuite, kADOBESDK_ControlSurfaceHostSuite_Version1);
      mHostSuite = nullptr;
    }
    if (mStringSuite) {
      mSPBasic->ReleaseSuite(kADOBESDK_StringSuite, kADOBESDK_StringSuite_Version1);
      mStringSuite = nullptr;
    }
  }

  mHostRef = nullptr;
  mCommandCount.store(0);
  mInitialUpdateLogged = false;

  if (!hostRef || !mSPBasic) {
    WriteStatusFile(false);
    return;
  }

  AcquireSuiteTyped(
      mSPBasic,
      kADOBESDK_StringSuite,
      kADOBESDK_StringSuite_Version1,
      mStringSuite);

  AcquireSuiteTyped(
      mSPBasic,
      kADOBESDK_ControlSurfaceHostSuite,
      kADOBESDK_ControlSurfaceHostSuite_Version1,
      mHostSuite);

  if (!mHostSuite) {
    WriteStatusFile(false, "Failed to acquire ControlSurfaceHostSuite");
    return;
  }

  ADOBESDK_ControlSurfaceHostCommandSuite1* cmdSuite = nullptr;
  ADOBESDK_ControlSurfaceHostCommandRef cmdRef = nullptr;
  if (AcquireSuiteTyped(
          mSPBasic,
          kADOBESDK_ControlSurfaceHostCommandSuite,
          kADOBESDK_ControlSurfaceHostCommandSuite_Version1,
          cmdSuite) == kSPNoError &&
      cmdSuite) {
    if (mHostSuite->GetCommandRef(hostRef, &cmdRef) == kSPNoError && cmdRef) {
      std::lock_guard<std::mutex> cmdLock(mCommandDataMutex);
      mHostCommandRef = cmdRef;
      mHostCommandSuite = cmdSuite;
    } else {
      mSPBasic->ReleaseSuite(kADOBESDK_ControlSurfaceHostCommandSuite, kADOBESDK_ControlSurfaceHostCommandSuite_Version1);
    }
  }

  mHostRef = hostRef;
  DiscoverHostCommands();
  StartPipeServer();
  WriteStatusFile(mHostCommandSuite != nullptr, mHostCommandSuite ? "" : "HostCommandSuite unavailable");
}

ADOBESDK_ControlSurfaceRef AlbertControlSurface::GetControlSurfaceRef() {
  return reinterpret_cast<ADOBESDK_ControlSurfaceRef>(static_cast<adobesdk::ControlSurfaceBase*>(this));
}

SPErr AlbertControlSurface::GetConfigIdentifier(ADOBESDK_String* outConfigIdentifier) const {
  return AllocateUtf8SdkString(mStringSuite, kPluginIdentifier, outConfigIdentifier);
}

SPErr AlbertControlSurface::GetControlSurfaceFlags(uint32_t* outControlSurfaceFlags) const {
  if (!outControlSurfaceFlags) return kSPBadParameterError;
  *outControlSurfaceFlags = kADOBESDK_ControlSurfaceFlag_CanDisplayUnicode;
  return kSPNoError;
}

SPErr AlbertControlSurface::GetCommandRef(ADOBESDK_ControlSurfaceCommandRef* outCommandRef) {
  if (!outCommandRef) return kSPBadParameterError;
  *outCommandRef = reinterpret_cast<ADOBESDK_ControlSurfaceCommandRef>(static_cast<adobesdk::ControlSurfaceCommandBase*>(this));
  return kSPNoError;
}

SPErr AlbertControlSurface::GetUserButtonCount(uint32_t* outButtonCount) const {
  if (!outButtonCount) return kSPBadParameterError;
  *outButtonCount = 0;
  return kSPNoError;
}

SPErr AlbertControlSurface::Update() {
  unsigned long long count = mUpdateCounter.fetch_add(1) + 1;
  if (!mInitialUpdateLogged) {
    mInitialUpdateLogged = true;
    StartNativeModule();
    WriteStatusFile(mHostCommandSuite != nullptr);
  }
  DrainPendingExecJobsOnMainThread();
  (void)count;
  return kSPNoError;
}

void AlbertControlSurface::RegisterSuites(SPSuitesSuite* suitesSuite, SPSuiteListRef suiteList) {
  adobesdk::ControlSurfaceBase::RegisterSuite(suitesSuite, suiteList);
  adobesdk::ControlSurfaceCommandBase::RegisterSuite(suitesSuite, suiteList);
}

std::string AlbertControlSurface::AdobesdkStringToUtf8(const ADOBESDK_String& str) const {
  if (!mStringSuite || !mStringSuite->CopyToUTF8String) return "";
  uint32_t bufSize = 512;
  std::vector<ADOBESDK_UTF8Char> buf(bufSize, 0);
  SPErr err = mStringSuite->CopyToUTF8String(&str, buf.data(), &bufSize);
  if (err == kADOBESDK_Error_StringBufferTooSmall && bufSize > 0 && bufSize < 1024 * 64) {
    buf.assign(bufSize, 0);
    err = mStringSuite->CopyToUTF8String(&str, buf.data(), &bufSize);
  }
  if (err != kSPNoError || bufSize == 0) return "";
  return std::string(reinterpret_cast<const char*>(buf.data()));
}

void AlbertControlSurface::DiscoverHostCommands() {
  std::lock_guard<std::mutex> cmdLock(mCommandDataMutex);
  mAllCommands.clear();
  mAdjCommands.clear();
  mCommandCount.store(0);
  if (!mHostCommandSuite || !mHostCommandRef || !mStringSuite) return;

  uint32_t total = 0;
  if (mHostCommandSuite->GetCommandCount(mHostCommandRef, &total) != kSPNoError) {
    return;
  }
  mCommandCount.store(total);
  for (uint32_t i = 0; i < total; ++i) {
    ADOBESDK_String ctxIdStr = {0};
    ADOBESDK_String ctxNameStr = {0};
    ADOBESDK_String cmdIdStr = {0};
    ADOBESDK_String cmdNameStr = {0};
    if (mHostCommandSuite->GetCommand(mHostCommandRef, i, &ctxIdStr, &ctxNameStr, &cmdIdStr, &cmdNameStr) == kSPNoError) {
      DiscoveredCommand item;
      item.contextId = AdobesdkStringToUtf8(ctxIdStr);
      item.contextName = AdobesdkStringToUtf8(ctxNameStr);
      item.commandId = AdobesdkStringToUtf8(cmdIdStr);
      item.commandName = AdobesdkStringToUtf8(cmdNameStr);
      mAllCommands.push_back(item);
      if (item.commandId.find("adjustmentlayer") != std::string::npos) {
        mAdjCommands.push_back(item);
      }
      mStringSuite->DisposeString(&ctxIdStr);
      mStringSuite->DisposeString(&ctxNameStr);
      mStringSuite->DisposeString(&cmdIdStr);
      mStringSuite->DisposeString(&cmdNameStr);
    }
  }
}

bool AlbertControlSurface::ResolveCommandContext(const PipeCommandRequest& req, std::string& outContextId) const {
  if (req.hasExplicitContext) {
    outContextId = req.contextId;
    return true;
  }
  std::lock_guard<std::mutex> cmdLock(mCommandDataMutex);
  std::string fallbackCtx;
  bool foundAny = false;
  for (const auto& cmd : mAllCommands) {
    if (cmd.commandId == req.commandId) {
      if (!foundAny) {
        fallbackCtx = cmd.contextId;
        foundAny = true;
      }
      if (cmd.contextId.empty() || cmd.contextId == "Timeline" || cmd.contextId == "Global") {
        outContextId = cmd.contextId;
        return true;
      }
    }
  }
  outContextId = foundAny ? fallbackCtx : "";
  return foundAny;
}

void AlbertControlSurface::DrainPendingExecJobsOnMainThread() {
  std::deque<std::shared_ptr<PendingExecJob>> jobs;
  {
    std::lock_guard<std::mutex> lock(mExecMutex);
    if (mExecQueue.empty()) return;
    jobs.swap(mExecQueue);
  }

  for (auto& job : jobs) {
    bool ok = false;
    int spErrVal = 0;
    std::string usedCtx;
    std::string errMsg;

    if (!mHostCommandSuite || !mHostCommandRef || !mStringSuite) {
      spErrVal = kSPLogicError;
      errMsg = "ControlSurfaceHostCommandSuite unavailable";
    } else {
      ResolveCommandContext(job->request, usedCtx);
      const bool passNullCtx = usedCtx.empty();
      ADOBESDK_String ctxSdkStr = {0};
      ADOBESDK_String cmdSdkStr = {0};
      SPErr allocCtx = passNullCtx
          ? kSPNoError
          : mStringSuite->AllocateFromUTF8(reinterpret_cast<const ADOBESDK_UTF8Char*>(usedCtx.c_str()), &ctxSdkStr);
      SPErr allocCmd = mStringSuite->AllocateFromUTF8(
          reinterpret_cast<const ADOBESDK_UTF8Char*>(job->request.commandId.c_str()),
          &cmdSdkStr);
      if (allocCtx == kSPNoError && allocCmd == kSPNoError) {
        SPErr execErr = mHostCommandSuite->ExecuteCommand(
            mHostCommandRef,
            passNullCtx ? nullptr : &ctxSdkStr,
            &cmdSdkStr);
        spErrVal = static_cast<int>(execErr);
        ok = (execErr == kSPNoError);
        if (!ok) {
          char msgBuf[128];
          snprintf(msgBuf, sizeof(msgBuf), "ExecuteCommand failed with SPErr=%d", spErrVal);
          errMsg = msgBuf;
        }
      } else {
        spErrVal = static_cast<int>(allocCmd != kSPNoError ? allocCmd : allocCtx);
        errMsg = "AllocateFromUTF8 failed";
      }
      if (!passNullCtx && allocCtx == kSPNoError) mStringSuite->DisposeString(&ctxSdkStr);
      if (allocCmd == kSPNoError) mStringSuite->DisposeString(&cmdSdkStr);
    }

    {
      std::lock_guard<std::mutex> jobLock(job->jobMutex);
      job->ok = ok;
      job->spErr = spErrVal;
      job->usedContextId = usedCtx;
      job->errorMessage = errMsg;
      job->completed = true;
    }
    job->jobCv.notify_all();
  }
}

void AlbertControlSurface::WriteStatusFile(bool connected, const std::string& lastError) const {
  const std::wstring dir = GetStatusDirectoryPath();
  if (dir.empty()) return;
  std::vector<DiscoveredCommand> adjCopy;
  {
    std::lock_guard<std::mutex> cmdLock(mCommandDataMutex);
    adjCopy = mAdjCommands;
  }
  const std::string json = BuildStatusJson(
      GetCurrentProcessId(),
      connected,
      static_cast<unsigned int>(mHostIdentifier),
      mUpdateCounter.load(),
      mCommandCount.load(),
      adjCopy,
      lastError,
      NativeModuleStatus());
  WriteAtomicTextFileW(dir, L"status.json", json);
}

void AlbertControlSurface::StartPipeServer() {
#ifdef PRWIN_ENV
  if (mPipeThread.joinable()) return;
  mStopRequested.store(false);
  mStopEvent = CreateEventW(nullptr, TRUE, FALSE, nullptr);
  if (!mStopEvent) return;
  mPipeThread = std::thread(&AlbertControlSurface::PipeServerMain, this);
  mHotkeyThread = std::thread(&AlbertControlSurface::HotkeyThreadMain, this);
#endif
}

void AlbertControlSurface::StopPipeServer() {
#ifdef PRWIN_ENV
  mStopRequested.store(true);
  if (mStopEvent) {
    SetEvent(mStopEvent);
  }
  const DWORD hkTid = mHotkeyThreadId.load();
  if (hkTid != 0) {
    PostThreadMessageW(hkTid, WM_QUIT, 0, 0);
  }
  if (mPipeThread.joinable()) {
    mPipeThread.join();
  }
  if (mHotkeyThread.joinable()) {
    mHotkeyThread.join();
  }
  mHotkeyThreadId.store(0);
  if (mStopEvent) {
    CloseHandle(mStopEvent);
    mStopEvent = nullptr;
  }
#endif
}

void AlbertControlSurface::HotkeyThreadMain() {
#ifdef PRWIN_ENV
  mHotkeyThreadId.store(GetCurrentThreadId());

  MSG initMsg{};
  PeekMessageW(&initMsg, nullptr, WM_USER, WM_USER, PM_NOREMOVE);

  HWND msgWnd = CreateWindowExW(
      0,
      L"STATIC",
      L"AlbertControlSurfaceHotkeyWnd",
      0,
      0,
      0,
      0,
      0,
      HWND_MESSAGE,
      nullptr,
      nullptr,
      nullptr);
  if (!msgWnd) {
    mHotkeyThreadId.store(0);
    return;
  }

  const DWORD premierePid = GetCurrentProcessId();
  const std::wstring dataDir = GetAlbertDataDirectoryPath();
  const std::wstring csDir = GetStatusDirectoryPath();
  if (!dataDir.empty()) EnsureDirectoryTreeW(dataDir);
  if (!csDir.empty()) EnsureDirectoryTreeW(csDir);

  const std::wstring configPath = dataDir.empty() ? L"" : (dataDir + L"\\config.json");
  const std::wstring lockPath = csDir.empty() ? L"" : (csDir + L"\\recorder.lock");

  HANDLE dataChangeHandle = INVALID_HANDLE_VALUE;
  if (!dataDir.empty()) {
    dataChangeHandle = FindFirstChangeNotificationW(
        dataDir.c_str(),
        FALSE,
        FILE_NOTIFY_CHANGE_FILE_NAME | FILE_NOTIFY_CHANGE_LAST_WRITE);
  }
  HANDLE csChangeHandle = INVALID_HANDLE_VALUE;
  if (!csDir.empty()) {
    csChangeHandle = FindFirstChangeNotificationW(
        csDir.c_str(),
        FALSE,
        FILE_NOTIFY_CHANGE_FILE_NAME | FILE_NOTIFY_CHANGE_LAST_WRITE);
  }

  constexpr int kHotkeyIdConcierge = 1;
  constexpr int kHotkeyIdCommand = 2;

  std::string conciergeStr = "Ctrl+Alt+K";
  std::string commandStr = "Ctrl+Shift+P";
  unsigned int conciergeMods = 0, conciergeVk = 0;
  unsigned int commandMods = 0, commandVk = 0;

  auto reloadConfig = [&]() {
    std::string nextConcierge = "Ctrl+Alt+K";
    std::string nextCommand = "Ctrl+Shift+P";
    const std::string cfgJson = ReadUtf8FileW(configPath);
    if (!cfgJson.empty()) {
      ExtractConciergeShortcutsFromConfigJson(cfgJson, nextConcierge, nextCommand);
    }
    conciergeStr = nextConcierge;
    commandStr = nextCommand;
    conciergeMods = 0;
    conciergeVk = 0;
    commandMods = 0;
    commandVk = 0;
    std::string dummyCanon;
    ParseWin32HotkeySpec(conciergeStr, conciergeMods, conciergeVk, dummyCanon);
    ParseWin32HotkeySpec(commandStr, commandMods, commandVk, dummyCanon);
  };

  reloadConfig();

  bool registered = false;
  bool lastEligible = false;
  std::string registeredConcierge;
  std::string registeredCommand;
  ULONGLONG lastFireMs = 0;
  int lastFireId = 0;

  auto unregisterAll = [&]() {
    if (registered) {
      UnregisterHotKey(msgWnd, kHotkeyIdConcierge);
      UnregisterHotKey(msgWnd, kHotkeyIdCommand);
      registered = false;
      registeredConcierge.clear();
      registeredCommand.clear();
    }
  };

  auto syncRegistration = [&](bool forceRetry) {
    const bool eligible =
        !mStopRequested.load() &&
        IsPremiereOrChildForegroundWindow(premierePid) &&
        !FileExistsW(lockPath);

    if (!eligible) {
      unregisterAll();
      lastEligible = false;
      return;
    }

    const bool specChanged =
        (conciergeStr != registeredConcierge) || (commandStr != registeredCommand);
    if (registered && !specChanged) {
      lastEligible = true;
      return;
    }
    if (!forceRetry && lastEligible && !specChanged) {
      return;
    }

    unregisterAll();
    if (conciergeVk != 0) {
      RegisterHotKey(
          msgWnd,
          kHotkeyIdConcierge,
          static_cast<UINT>(conciergeMods | MOD_NOREPEAT),
          static_cast<UINT>(conciergeVk));
    }
    if (commandVk != 0 && !(commandMods == conciergeMods && commandVk == conciergeVk)) {
      RegisterHotKey(
          msgWnd,
          kHotkeyIdCommand,
          static_cast<UINT>(commandMods | MOD_NOREPEAT),
          static_cast<UINT>(commandVk));
    }
    registered = true;
    registeredConcierge = conciergeStr;
    registeredCommand = commandStr;
    lastEligible = true;
  };

  syncRegistration(true);

  while (!mStopRequested.load()) {
    HANDLE handles[3] = {};
    DWORD handleCount = 0;
    int stopIdx = -1;
    int dataIdx = -1;
    int csIdx = -1;
    if (mStopEvent) {
      stopIdx = static_cast<int>(handleCount);
      handles[handleCount++] = mStopEvent;
    }
    if (dataChangeHandle != INVALID_HANDLE_VALUE) {
      dataIdx = static_cast<int>(handleCount);
      handles[handleCount++] = dataChangeHandle;
    }
    if (csChangeHandle != INVALID_HANDLE_VALUE) {
      csIdx = static_cast<int>(handleCount);
      handles[handleCount++] = csChangeHandle;
    }

    DWORD waitRes = MsgWaitForMultipleObjects(handleCount, handles, FALSE, 80, QS_ALLINPUT);

    if (stopIdx >= 0 && waitRes == WAIT_OBJECT_0 + static_cast<DWORD>(stopIdx)) {
      break;
    }

    bool configReloaded = false;
    if (dataIdx >= 0 && waitRes == WAIT_OBJECT_0 + static_cast<DWORD>(dataIdx)) {
      FindNextChangeNotification(dataChangeHandle);
      reloadConfig();
      configReloaded = true;
    }
    if (csIdx >= 0 && waitRes == WAIT_OBJECT_0 + static_cast<DWORD>(csIdx)) {
      FindNextChangeNotification(csChangeHandle);
    }

    MSG msg{};
    bool gotQuit = false;
    while (PeekMessageW(&msg, nullptr, 0, 0, PM_REMOVE)) {
      if (msg.message == WM_QUIT) {
        gotQuit = true;
        break;
      }
      if (msg.message == WM_HOTKEY) {
        if (IsPremiereOrChildForegroundWindow(premierePid) && !FileExistsW(lockPath)) {
          const int hkId = static_cast<int>(msg.wParam);
          const ULONGLONG nowTick = GetTickCount64();
          if (!(hkId == lastFireId && (nowTick - lastFireMs) < 140)) {
            lastFireId = hkId;
            lastFireMs = nowTick;
            const std::string mode = hkId == kHotkeyIdCommand ? "cmd" : "concierge";
            const std::string shortcut = hkId == kHotkeyIdCommand ? commandStr : conciergeStr;
            const unsigned long long seq = mHotkeySeq.fetch_add(1) + 1;
            const auto epochMs = static_cast<unsigned long long>(
                std::chrono::duration_cast<std::chrono::milliseconds>(
                    std::chrono::system_clock::now().time_since_epoch())
                    .count());
            WriteAtomicTextFileW(
                csDir,
                L"hotkey.json",
                BuildHotkeyEventJson(seq, mode, shortcut, epochMs));
          }
        }
      }
      TranslateMessage(&msg);
      DispatchMessageW(&msg);
    }
    if (gotQuit || mStopRequested.load()) {
      break;
    }

    syncRegistration(configReloaded);
  }

  unregisterAll();
  if (dataChangeHandle != INVALID_HANDLE_VALUE) {
    FindCloseChangeNotification(dataChangeHandle);
  }
  if (csChangeHandle != INVALID_HANDLE_VALUE) {
    FindCloseChangeNotification(csChangeHandle);
  }
  DestroyWindow(msgWnd);
  mHotkeyThreadId.store(0);
#endif
}

void AlbertControlSurface::PipeServerMain() {
#ifdef PRWIN_ENV
  while (!mStopRequested.load()) {
    HANDLE pipe = CreateNamedPipeW(
        kPipeName,
        PIPE_ACCESS_DUPLEX | FILE_FLAG_OVERLAPPED,
        PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT,
        4,
        16384,
        16384,
        0,
        nullptr);
    if (pipe == INVALID_HANDLE_VALUE) {
      if (mStopEvent) {
        WaitForSingleObject(mStopEvent, 250);
      }
      continue;
    }

    HANDLE connectEvent = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    if (!connectEvent) {
      CloseHandle(pipe);
      break;
    }

    OVERLAPPED ov = {};
    ov.hEvent = connectEvent;
    BOOL connected = ConnectNamedPipe(pipe, &ov);
    bool clientReady = false;
    if (!connected) {
      DWORD lastErr = GetLastError();
      if (lastErr == ERROR_PIPE_CONNECTED) {
        clientReady = true;
      } else if (lastErr == ERROR_IO_PENDING) {
        HANDLE waits[2] = {mStopEvent, connectEvent};
        DWORD waitRes = WaitForMultipleObjects(2, waits, FALSE, INFINITE);
        if (waitRes == WAIT_OBJECT_0 + 1) {
          DWORD transferred = 0;
          clientReady = GetOverlappedResult(pipe, &ov, &transferred, TRUE) != FALSE;
        } else {
          CancelIo(pipe);
          DWORD cancelledBytes = 0;
          GetOverlappedResult(pipe, &ov, &cancelledBytes, TRUE);
        }
      }
    } else {
      clientReady = true;
    }

    CloseHandle(connectEvent);

    if (clientReady && !mStopRequested.load()) {
      HandleSinglePipeClient(pipe);
      FlushFileBuffers(pipe);
      DisconnectNamedPipe(pipe);
    }
    CloseHandle(pipe);
  }
#endif
}

void AlbertControlSurface::HandleSinglePipeClient(HANDLE pipeHandle) {
  std::string rawRequest;
  rawRequest.reserve(512);
  char buf[1024];
  HANDLE readEvent = CreateEventW(nullptr, TRUE, FALSE, nullptr);
  if (!readEvent) return;

  while (rawRequest.size() < 32768 && !mStopRequested.load()) {
    ResetEvent(readEvent);
    OVERLAPPED ov = {};
    ov.hEvent = readEvent;
    DWORD bytesRead = 0;
    BOOL readOk = ReadFile(pipeHandle, buf, sizeof(buf), &bytesRead, &ov);
    if (!readOk) {
      DWORD err = GetLastError();
      if (err == ERROR_IO_PENDING) {
        HANDLE waits[2] = {mStopEvent, readEvent};
        DWORD w = WaitForMultipleObjects(2, waits, FALSE, 2000);
        if (w != WAIT_OBJECT_0 + 1) {
          CancelIo(pipeHandle);
          GetOverlappedResult(pipeHandle, &ov, &bytesRead, TRUE);
          break;
        }
        if (!GetOverlappedResult(pipeHandle, &ov, &bytesRead, TRUE)) {
          break;
        }
      } else {
        break;
      }
    }
    if (bytesRead == 0) break;
    rawRequest.append(buf, bytesRead);
    if (rawRequest.find('\n') != std::string::npos) {
      break;
    }
  }
  CloseHandle(readEvent);

  std::vector<DiscoveredCommand> adjCopy;
  bool suiteReady = false;
  {
    std::lock_guard<std::mutex> cmdLock(mCommandDataMutex);
    suiteReady = (mHostCommandSuite != nullptr && mHostCommandRef != nullptr);
    adjCopy = mAdjCommands;
  }

  PipeCommandRequest req;
  std::string reply;
  if (!ParsePipeRequestJson(rawRequest, req)) {
    reply = BuildExecAckJson(
        false,
        "",
        "invalid",
        "",
        "",
        kSPBadParameterError,
        mUpdateCounter.load(),
        mCommandCount.load(),
        adjCopy,
        "Invalid JSON request");
  } else if (req.op == "ping") {
    reply = BuildExecAckJson(
        suiteReady,
        req.id,
        "ping",
        "",
        "",
        0,
        mUpdateCounter.load(),
        mCommandCount.load(),
        adjCopy,
        suiteReady ? "" : "HostCommandSuite unavailable",
        NativeModuleStatus(),
        NativeModuleLastError());
  } else {
    auto job = std::make_shared<PendingExecJob>();
    job->request = req;
    {
      std::lock_guard<std::mutex> lock(mExecMutex);
      mExecQueue.push_back(job);
    }

    bool finished = false;
    {
      std::unique_lock<std::mutex> jobLock(job->jobMutex);
      finished = job->jobCv.wait_for(jobLock, std::chrono::milliseconds(3000), [&job, this]() {
        return job->completed || mStopRequested.load();
      });
    }

    if (!finished || !job->completed) {
      {
        std::lock_guard<std::mutex> lock(mExecMutex);
        for (auto it = mExecQueue.begin(); it != mExecQueue.end(); ++it) {
          if (*it == job) {
            mExecQueue.erase(it);
            break;
          }
        }
      }
      reply = BuildExecAckJson(
          false,
          req.id,
          "exec",
          req.commandId,
          "",
          kSPLogicError,
          mUpdateCounter.load(),
          mCommandCount.load(),
          adjCopy,
          mStopRequested.load() ? "ControlSurface shutting down" : "Timed out waiting for Premiere ControlSurface Update() tick");
    } else {
      reply = BuildExecAckJson(
          job->ok,
          req.id,
          "exec",
          req.commandId,
          job->usedContextId,
          job->spErr,
          mUpdateCounter.load(),
          mCommandCount.load(),
          adjCopy,
          job->errorMessage);
    }
  }

  HANDLE writeEvent = CreateEventW(nullptr, TRUE, FALSE, nullptr);
  if (!writeEvent) return;
  OVERLAPPED writeOv = {};
  writeOv.hEvent = writeEvent;
  DWORD written = 0;
  BOOL writeOk = WriteFile(pipeHandle, reply.data(), static_cast<DWORD>(reply.size()), &written, &writeOv);
  if (!writeOk && GetLastError() == ERROR_IO_PENDING) {
    DWORD waitWrite = WaitForSingleObject(writeEvent, 2000);
    if (waitWrite != WAIT_OBJECT_0) {
      CancelIo(pipeHandle);
    }
    GetOverlappedResult(pipeHandle, &writeOv, &written, TRUE);
  }
  CloseHandle(writeEvent);
}

} // namespace albert_cs
