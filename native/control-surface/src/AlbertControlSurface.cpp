#include "AlbertControlSurface.hpp"

#include <cstdio>
#include <cstring>

namespace albert_cs {

namespace {

constexpr wchar_t kPipeName[] = L"\\\\.\\pipe\\AlbertControlSurface";

std::wstring GetStatusDirectoryPath() {
  wchar_t localAppData[MAX_PATH] = {0};
  DWORD len = GetEnvironmentVariableW(L"LOCALAPPDATA", localAppData, MAX_PATH);
  if (len == 0 || len >= MAX_PATH) {
    return L"";
  }
  std::wstring dir(localAppData);
  if (!dir.empty() && dir.back() != L'\\') dir.push_back(L'\\');
  dir += L"Albert\\controlsurface";
  return dir;
}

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
      lastError);
  WriteAtomicTextFileW(dir, L"status.json", json);
}

void AlbertControlSurface::StartPipeServer() {
#ifdef PRWIN_ENV
  if (mPipeThread.joinable()) return;
  mStopRequested.store(false);
  mStopEvent = CreateEventW(nullptr, TRUE, FALSE, nullptr);
  if (!mStopEvent) return;
  mPipeThread = std::thread(&AlbertControlSurface::PipeServerMain, this);
#endif
}

void AlbertControlSurface::StopPipeServer() {
#ifdef PRWIN_ENV
  mStopRequested.store(true);
  if (mStopEvent) {
    SetEvent(mStopEvent);
  }
  if (mPipeThread.joinable()) {
    mPipeThread.join();
  }
  if (mStopEvent) {
    CloseHandle(mStopEvent);
    mStopEvent = nullptr;
  }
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
        suiteReady ? "" : "HostCommandSuite unavailable");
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
