using System;
using System.Collections;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using Microsoft.Win32;

namespace AlbertInstaller
{
  public enum InstallMode
  {
    InstallOrUpdate,
    Repair,
    Uninstall
  }

  public enum StepState
  {
    Pending,
    Running,
    Done,
    Warning,
    Failed,
    Skipped
  }

  public sealed class EnvironmentStatus
  {
    public string AppVersion;
    public string ExistingVersion;
    public bool PremiereRunning;
    public int PremiereProcessCount;
    public string[] RunningProcessNames;
    public bool CepInstalled;
    public bool UxpInstalled;
    public bool ControlSurfaceInstalled;
    public bool ControlSurfaceUpToDate;
    public string InstalledCsSha256;
    public string BundledCsSha256;
    public bool HasControlSurfacePayload;
    public string[] PremiereProfileVersions;
    public bool PlayerDebugModeEnabled;
    public bool FfmpegFound;
    public string FfmpegLocation;
    public bool UserDataPresent;
    public string OsDisplayName;
    public string LogsDirectoryPath;
    public string CepTargetDir;
    public string UxpTargetDir;
    public string ControlSurfaceTargetPath;
    public string ConfiguredLanguage;
  }

  public sealed class InstallStepReport
  {
    public string StepId;
    public string Title;
    public string Detail;
    public StepState State;
    public int Percent;
  }

  public sealed class InstallResult
  {
    public bool Ok;
    public bool Cancelled;
    public bool NeedsRestartPremiere;
    public string Summary;
    public string ErrorMessage;
    public string LogFilePath;
    public int InstalledFileCount;
    public string ControlSurfaceSha256;
  }

  internal sealed class PayloadManifest
  {
    public string version { get; set; }
    public string generatedAt { get; set; }
    public string controlSurfaceSha256 { get; set; }
    public Dictionary<string, string> files { get; set; }
  }

  internal sealed class InstallPaths
  {
    public bool IsSandbox;
    public string SandboxRoot;
    public string AppData;
    public string LocalAppData;
    public string ProgramFiles;
    public string CepTargetDir;
    public string UxpTargetDir;
    public string PluginsInfoPath;
    public string PremiereAppDataRoot;
    public string AlbertLocalDataDir;
    public string ControlSurfaceStageDir;
    public string ControlSurfaceTargetPath;
    public string LogsDir;
    public string SandboxCsxsRegistryPath;
  }

  public static class InstallerEngine
  {
    private const string PayloadResourceName = "AlbertPayload.zip";
    private const string PayloadManifestEntryName = "payload-manifest.json";
    private const string DefaultBundledVersion = "1.0.0";
    private const string CepBundleId = "com.albert.premiere";
    private const string UxpPluginFolderName = "com.albert.bridge_0.1.0";
    private const string UxpPluginId = "com.albert.bridge";
    private const string UxpBridgeVersion = "0.1.0";
    private const string UxpHostMinVersion = "25.0.0";
    private const string ControlSurfacePluginId = "Albert.ControlSurface";
    private const string ControlSurfacePluginName = "Albert Control Surface";
    private const string ControlSurfaceFileName = "Albert_ControlSurface.acsrf";
    private const string ControlSurfaceInstallScriptName = "install-control-surface.ps1";
    private const string ControlSurfaceDefaultInstallPath =
      @"C:\Program Files\Adobe\Common\Plug-ins\ControlSurface\Albert_ControlSurface.acsrf";

    private static readonly string[] CsxsVersions = new string[]
    {
      "CSXS.9", "CSXS.10", "CSXS.11", "CSXS.12", "CSXS.13", "CSXS.14"
    };

    private static readonly Regex PropListTagRegex = new Regex(@"</?prop\.list(?:\s*/)?>", RegexOptions.Compiled);
    private static readonly Regex ActivePluginIdxRegex = new Regex(@"<key>PluginID(\d+)</key>", RegexOptions.Compiled);
    private static readonly Regex VersionDirRegex = new Regex(@"^\d+\.\d+$", RegexOptions.Compiled);
    private static readonly Regex ReplacePluginListKeyRegex = new Regex(
      @"(<prop\.pair>\s*)<key>[^<]*</key>(\s*<prop\.list>(?:(?!</prop\.list>)[\s\S])*?<ustring>Albert\.ControlSurface</ustring>(?:(?!</prop\.list>)[\s\S])*?</prop\.list>\s*</prop\.pair>)",
      RegexOptions.Compiled);
    private static readonly Regex RemoveActivePairRegex = new Regex(
      @"\s*<prop\.pair>\s*<key>PluginID\d+</key>\s*<ustring>Albert\.ControlSurface</ustring>\s*</prop\.pair>",
      RegexOptions.Compiled);
    private static readonly Regex RemovePluginListPairRegex = new Regex(
      @"\s*<prop\.pair>\s*<key>[^<]*</key>\s*<prop\.list>(?:(?!</prop\.list>)[\s\S])*?<ustring>Albert\.ControlSurface</ustring>(?:(?!</prop\.list>)[\s\S])*?</prop\.list>\s*</prop\.pair>",
      RegexOptions.Compiled);

    public static string GetBundledVersion()
    {
      try
      {
        using (Stream zipStream = OpenPayloadStream())
        {
          if (zipStream == null)
          {
            return DefaultBundledVersion;
          }
          using (ZipArchive archive = new ZipArchive(zipStream, ZipArchiveMode.Read, false))
          {
            PayloadManifest manifest = TryReadManifest(archive);
            if (manifest != null && !string.IsNullOrEmpty(manifest.version))
            {
              return manifest.version.Trim();
            }
            ZipArchiveEntry pkgEntry = FindEntryIgnoreCase(archive, "package.json");
            if (pkgEntry != null)
            {
              string pkgJson = ReadEntryUtf8(pkgEntry);
              string ver = ExtractJsonStringField(pkgJson, "version");
              if (!string.IsNullOrEmpty(ver))
              {
                return ver.Trim();
              }
            }
          }
        }
      }
      catch
      {
        // Best effort version probe
      }
      return DefaultBundledVersion;
    }

    public static int? TryHandleCliArgs(string[] args, out bool shouldLaunchGui)
    {
      shouldLaunchGui = true;
      if (args == null || args.Length == 0)
      {
        return null;
      }

      string elevatedCsSrc = null;
      string elevatedCsHash = null;
      bool hasElevatedCs = false;
      bool hasElevatedRemoveCs = false;
      bool hasInspectJson = false;
      InstallMode? headlessMode = null;
      string sandboxRoot = null;
      bool removeUserData = false;
      bool skipUac = false;
      bool closePremiere = false;
      string languageArg = null;

      for (int i = 0; i < args.Length; i++)
      {
        string arg = args[i] != null ? args[i].Trim() : string.Empty;
        if (string.IsNullOrEmpty(arg))
        {
          continue;
        }

        if (string.Equals(arg, "--elevated-cs", StringComparison.OrdinalIgnoreCase))
        {
          hasElevatedCs = true;
          if (i + 2 >= args.Length)
          {
            shouldLaunchGui = false;
            Console.Error.WriteLine("Usage: --elevated-cs <sourceAcsrfPath> <expectedSha256>");
            return 2;
          }
          elevatedCsSrc = args[++i];
          elevatedCsHash = args[++i];
        }
        else if (string.Equals(arg, "--elevated-remove-cs", StringComparison.OrdinalIgnoreCase))
        {
          hasElevatedRemoveCs = true;
        }
        else if (string.Equals(arg, "--headless-install", StringComparison.OrdinalIgnoreCase))
        {
          headlessMode = InstallMode.InstallOrUpdate;
        }
        else if (string.Equals(arg, "--headless-repair", StringComparison.OrdinalIgnoreCase))
        {
          headlessMode = InstallMode.Repair;
        }
        else if (string.Equals(arg, "--headless-uninstall", StringComparison.OrdinalIgnoreCase))
        {
          headlessMode = InstallMode.Uninstall;
        }
        else if (string.Equals(arg, "--inspect-json", StringComparison.OrdinalIgnoreCase))
        {
          hasInspectJson = true;
        }
        else if (string.Equals(arg, "--sandbox-root", StringComparison.OrdinalIgnoreCase))
        {
          if (i + 1 >= args.Length)
          {
            shouldLaunchGui = false;
            Console.Error.WriteLine("Missing directory after --sandbox-root");
            return 2;
          }
          sandboxRoot = args[++i];
        }
        else if (string.Equals(arg, "--remove-user-data", StringComparison.OrdinalIgnoreCase))
        {
          removeUserData = true;
        }
        else if (string.Equals(arg, "--skip-uac", StringComparison.OrdinalIgnoreCase))
        {
          skipUac = true;
        }
        else if (string.Equals(arg, "--close-premiere", StringComparison.OrdinalIgnoreCase))
        {
          closePremiere = true;
        }
        else if (string.Equals(arg, "--lang", StringComparison.OrdinalIgnoreCase))
        {
          if (i + 1 >= args.Length)
          {
            shouldLaunchGui = false;
            Console.Error.WriteLine("Missing language code after --lang (expected en or pt-BR)");
            return 2;
          }
          languageArg = args[++i];
        }
      }

      if (hasElevatedCs)
      {
        shouldLaunchGui = false;
        return ExecuteElevatedControlSurfaceCopy(elevatedCsSrc, elevatedCsHash);
      }

      if (hasElevatedRemoveCs)
      {
        shouldLaunchGui = false;
        return ExecuteElevatedControlSurfaceRemove();
      }

      if (hasInspectJson)
      {
        shouldLaunchGui = false;
        EnvironmentStatus status = InspectEnvironment(sandboxRoot);
        Console.WriteLine(SerializeJsonPretty(status));
        return 0;
      }

      if (headlessMode.HasValue)
      {
        shouldLaunchGui = false;
        InstallResult result = ExecuteInstall(
          headlessMode.Value,
          closePremiere,
          removeUserData,
          sandboxRoot,
          skipUac,
          null,
          null);
        if (result.Ok && headlessMode.Value != InstallMode.Uninstall && !string.IsNullOrEmpty(languageArg))
        {
          SaveLanguagePreference(sandboxRoot, languageArg, null);
        }
        Console.WriteLine(SerializeJsonPretty(result));
        return result.Ok ? 0 : 1;
      }

      return null;
    }

    public static EnvironmentStatus InspectEnvironment(string sandboxRoot)
    {
      InstallPaths paths = ResolvePaths(sandboxRoot);
      EnvironmentStatus status = new EnvironmentStatus();
      status.AppVersion = GetBundledVersion();

      string pkgPath = Path.Combine(paths.CepTargetDir, "package.json");
      if (File.Exists(pkgPath))
      {
        try
        {
          status.ExistingVersion = ExtractJsonStringField(File.ReadAllText(pkgPath, Encoding.UTF8), "version");
        }
        catch
        {
          status.ExistingVersion = null;
        }
      }

      List<string> procNames = GetRunningPremiereProcessNames();
      status.RunningProcessNames = procNames.ToArray();
      status.PremiereProcessCount = procNames.Count;
      status.PremiereRunning = procNames.Count > 0;

      status.CepInstalled =
        File.Exists(Path.Combine(paths.CepTargetDir, Path.Combine("CSXS", "manifest.xml"))) &&
        File.Exists(Path.Combine(paths.CepTargetDir, Path.Combine("client", "index.html")));

      status.UxpInstalled =
        File.Exists(Path.Combine(paths.UxpTargetDir, "manifest.json")) &&
        File.Exists(Path.Combine(paths.UxpTargetDir, "index.html")) &&
        File.Exists(Path.Combine(paths.UxpTargetDir, "index.js"));

      ProbeBundledControlSurface(status);

      if (File.Exists(paths.ControlSurfaceTargetPath))
      {
        status.ControlSurfaceInstalled = true;
        try
        {
          status.InstalledCsSha256 = ComputeFileSha256(paths.ControlSurfaceTargetPath);
        }
        catch
        {
          status.InstalledCsSha256 = null;
        }
      }

      status.ControlSurfaceUpToDate =
        status.ControlSurfaceInstalled &&
        status.HasControlSurfacePayload &&
        !string.IsNullOrEmpty(status.InstalledCsSha256) &&
        !string.IsNullOrEmpty(status.BundledCsSha256) &&
        string.Equals(status.InstalledCsSha256, status.BundledCsSha256, StringComparison.OrdinalIgnoreCase);

      status.PremiereProfileVersions = DiscoverPremiereProfileVersions(paths.PremiereAppDataRoot, false);
      status.PlayerDebugModeEnabled = CheckPlayerDebugModeEnabled(paths);

      string ffmpegLoc;
      status.FfmpegFound = TryFindFfmpeg(paths, out ffmpegLoc);
      status.FfmpegLocation = ffmpegLoc;

      status.UserDataPresent = CheckUserDataPresent(paths);
      status.OsDisplayName = GetOsDisplayName();
      status.LogsDirectoryPath = paths.LogsDir;
      status.CepTargetDir = paths.CepTargetDir;
      status.UxpTargetDir = paths.UxpTargetDir;
      status.ControlSurfaceTargetPath = paths.ControlSurfaceTargetPath;
      status.ConfiguredLanguage = ReadConfiguredLanguage(paths.AlbertLocalDataDir);
      return status;
    }

    public static string NormalizeLanguageCode(string language)
    {
      if (!string.IsNullOrEmpty(language))
      {
        string trimmed = language.Trim().ToLowerInvariant();
        if (trimmed == "pt-br" || trimmed == "pt_br" || trimmed == "pt" || trimmed.IndexOf("portugu", StringComparison.OrdinalIgnoreCase) >= 0)
        {
          return "pt-BR";
        }
      }
      return "en";
    }

    private static string ReadUtf8TextWithSharingRetry(string filePath)
    {
      const int maxAttempts = 5;
      for (int attempt = 0; attempt < maxAttempts; attempt++)
      {
        try
        {
          using (FileStream fs = new FileStream(filePath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
          using (StreamReader sr = new StreamReader(fs, Encoding.UTF8))
          {
            return sr.ReadToEnd();
          }
        }
        catch (IOException)
        {
          if (attempt == maxAttempts - 1)
          {
            throw;
          }
          Thread.Sleep(25 * (attempt + 1));
        }
      }
      return string.Empty;
    }

    public static void SaveLanguagePreferenceIfNeeded(
      string sandboxRoot,
      string language,
      bool userExplicitlyChangedLanguage,
      Action<string> onLog)
    {
      if (!userExplicitlyChangedLanguage)
      {
        InstallPaths paths = ResolvePaths(sandboxRoot);
        string configPath = Path.Combine(paths.AlbertLocalDataDir, "config.json");
        if (File.Exists(configPath))
        {
          string existingLang = ReadConfiguredLanguage(paths.AlbertLocalDataDir);
          if (!string.IsNullOrEmpty(existingLang))
          {
            SafeLog(onLog, "Preserved existing Albert UI language preference: " + existingLang + " (" + configPath + ")");
            return;
          }
        }
      }
      SaveLanguagePreference(sandboxRoot, language, onLog);
    }

    public static void SaveLanguagePreference(string sandboxRoot, string language, Action<string> onLog)
    {
      InstallPaths paths = ResolvePaths(sandboxRoot);
      string normalized = NormalizeLanguageCode(language);
      string configPath = Path.Combine(paths.AlbertLocalDataDir, "config.json");
      try
      {
        Directory.CreateDirectory(paths.AlbertLocalDataDir);
        JavaScriptSerializer serializer = new JavaScriptSerializer();
        Dictionary<string, object> dict = null;
        if (File.Exists(configPath))
        {
          try
          {
            string existingJson = ReadUtf8TextWithSharingRetry(configPath).TrimStart('\uFEFF');
            if (!string.IsNullOrWhiteSpace(existingJson))
            {
              dict = serializer.Deserialize<Dictionary<string, object>>(existingJson);
            }
          }
          catch (Exception readEx)
          {
            SafeLog(onLog, "Warning: preserved existing config.json because reading/parsing failed (" + readEx.Message + ").");
            return;
          }
          if (dict == null)
          {
            SafeLog(onLog, "Warning: preserved existing config.json because deserialized config object was null.");
            return;
          }
        }
        else
        {
          dict = new Dictionary<string, object>(StringComparer.Ordinal);
        }
        dict["language"] = normalized;
        string serialized = serializer.Serialize(dict) + "\n";
        WriteTextAtomicallyUtf8NoBom(configPath, serialized);
        SafeLog(onLog, "Saved Albert UI language preference: " + normalized + " (" + configPath + ")");
      }
      catch (Exception ex)
      {
        SafeLog(onLog, "Warning: could not persist language preference to config.json: " + ex.Message);
      }
    }

    private static string ReadConfiguredLanguage(string albertLocalDataDir)
    {
      if (string.IsNullOrEmpty(albertLocalDataDir))
      {
        return null;
      }
      string configPath = Path.Combine(albertLocalDataDir, "config.json");
      if (!File.Exists(configPath))
      {
        return null;
      }
      try
      {
        string raw = ReadUtf8TextWithSharingRetry(configPath).TrimStart('\uFEFF');
        if (string.IsNullOrEmpty(raw))
        {
          return null;
        }
        JavaScriptSerializer serializer = new JavaScriptSerializer();
        Dictionary<string, object> dict = serializer.Deserialize<Dictionary<string, object>>(raw);
        object langObj;
        if (dict != null && dict.TryGetValue("language", out langObj) && langObj is string)
        {
          return NormalizeLanguageCode((string)langObj);
        }
      }
      catch
      {
        // Ignore malformed config read during preflight inspection
      }
      return null;
    }

    public static bool ShouldPreferLightTheme()
    {
      try
      {
        using (RegistryKey key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize", false))
        {
          if (key != null)
          {
            object val = key.GetValue("AppsUseLightTheme");
            if (val != null)
            {
              int num;
              if (int.TryParse(Convert.ToString(val), out num))
              {
                return num != 0;
              }
            }
          }
        }
      }
      catch
      {
        // Default to light theme if registry read fails
      }
      return true;
    }

    public static bool TryClosePremiereProcessesGracefully(int timeoutMs, Action<string> log)
    {
      if (timeoutMs < 0)
      {
        timeoutMs = 0;
      }

      List<Process> processes = GetRunningPremiereProcesses();
      if (processes.Count == 0)
      {
        SafeLog(log, "No running Adobe Premiere Pro processes found.");
        return true;
      }

      try
      {
        SafeLog(log, string.Format("Requesting graceful close for {0} Premiere Pro process(es)...", processes.Count));
        for (int i = 0; i < processes.Count; i++)
        {
          Process p = processes[i];
          try
          {
            if (!p.HasExited)
            {
              p.CloseMainWindow();
            }
          }
          catch (Exception ex)
          {
            SafeLog(log, string.Format("Could not send close signal to {0} (PID {1}): {2}", p.ProcessName, p.Id, ex.Message));
          }
        }

        Stopwatch sw = Stopwatch.StartNew();
        while (sw.ElapsedMilliseconds < timeoutMs)
        {
          bool anyAlive = false;
          for (int i = 0; i < processes.Count; i++)
          {
            try
            {
              if (!processes[i].HasExited)
              {
                anyAlive = true;
                break;
              }
            }
            catch
            {
              // Ignore exited/inaccessible process
            }
          }
          if (!anyAlive)
          {
            SafeLog(log, "Adobe Premiere Pro exited cleanly.");
            return true;
          }
          Thread.Sleep(250);
        }

        List<string> remaining = GetRunningPremiereProcessNames();
        if (remaining.Count == 0)
        {
          SafeLog(log, "Adobe Premiere Pro exited cleanly.");
          return true;
        }
        SafeLog(log, "Timed out waiting for Premiere Pro to exit: " + string.Join(", ", remaining.ToArray()));
        return false;
      }
      finally
      {
        DisposeProcessList(processes);
      }
    }

    public static InstallResult ExecuteInstall(
      InstallMode mode,
      bool closePremiereFirst,
      bool removeUserDataOnUninstall,
      string sandboxRoot,
      bool skipUac,
      Action<InstallStepReport> onProgress,
      Action<string> onLog)
    {
      InstallPaths paths = ResolvePaths(sandboxRoot);
      InstallResult result = new InstallResult();
      result.Ok = false;
      result.Cancelled = false;
      result.NeedsRestartPremiere = false;

      string logPath = CreateLogFilePath(paths, mode == InstallMode.Uninstall && removeUserDataOnUninstall);
      result.LogFilePath = logPath;

      StreamWriter logWriter;
      Action<string> log = CreateTimestampedLogger(logPath, onLog, out logWriter);

      try
      {
        log(string.Format("Starting Albert Installer: mode={0}, sandbox={1}, skipUac={2}, closePremiere={3}, removeUserData={4}",
          mode,
          paths.IsSandbox ? paths.SandboxRoot : "<OS>",
          skipUac,
          closePremiereFirst,
          removeUserDataOnUninstall));

        if (mode == InstallMode.Uninstall)
        {
          ExecuteUninstallFlow(paths, closePremiereFirst, removeUserDataOnUninstall, skipUac, onProgress, log, result);
        }
        else
        {
          ExecuteInstallOrRepairFlow(paths, mode, closePremiereFirst, skipUac, onProgress, log, result);
        }
      }
      catch (Exception ex)
      {
        result.Ok = false;
        result.ErrorMessage = ex.Message;
        result.Summary = string.Format("{0} failed: {1}", mode, ex.Message);
        log("ERROR: " + ex.ToString());
      }
      finally
      {
        CloseLogWriter(logWriter);
      }

      return result;
    }

    public static InstallResult ExecuteControlSurfaceSetup(
      string sandboxRoot,
      bool skipUac,
      Action<InstallStepReport> onProgress,
      Action<string> onLog)
    {
      InstallPaths paths = ResolvePaths(sandboxRoot);
      InstallResult result = new InstallResult();
      result.Ok = false;
      result.Cancelled = false;
      result.NeedsRestartPremiere = false;

      string logPath = CreateLogFilePath(paths, false);
      result.LogFilePath = logPath;

      StreamWriter logWriter;
      Action<string> log = CreateTimestampedLogger(logPath, onLog, out logWriter);

      string csStagingTemp = Path.Combine(paths.AlbertLocalDataDir, "controlsurface.__staging_" + Process.GetCurrentProcess().Id);
      SafeDeleteDirectory(csStagingTemp);

      try
      {
        log(string.Format("Starting Albert ControlSurface Setup: sandbox={0}, skipUac={1}",
          paths.IsSandbox ? paths.SandboxRoot : "<OS>",
          skipUac));

        ReportStep(onProgress, "preflight", "Checking environment & payload", "Inspecting payload archive...", StepState.Running, 5);

        List<string> runningProcs = GetRunningPremiereProcessNames();
        bool premiereWasRunning = runningProcs.Count > 0;
        log(string.Format("Premiere Pro running: {0} ({1})", premiereWasRunning, string.Join(", ", runningProcs.ToArray())));

        int verifiedCount = 0;
        bool hasCsBinary = false;
        string bundledCsSha = null;

        try
        {
          using (Stream zipStream = OpenPayloadStream())
          {
            if (zipStream == null)
            {
              throw new FileNotFoundException("Embedded or sibling AlbertPayload.zip could not be found.");
            }
            using (ZipArchive archive = new ZipArchive(zipStream, ZipArchiveMode.Read, false))
            {
              PayloadManifest manifest = TryReadManifest(archive);
              if (manifest == null || manifest.files == null || manifest.files.Count == 0)
              {
                throw new InvalidDataException("AlbertPayload.zip is missing a valid payload-manifest.json.");
              }

              Dictionary<string, string> expectedFiles = BuildNormalizedFileMap(manifest.files);
              HashSet<string> seenCsEntries = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

              for (int i = 0; i < archive.Entries.Count; i++)
              {
                ZipArchiveEntry entry = archive.Entries[i];
                string relPath = NormalizeZipEntryPath(entry.FullName);
                if (relPath == null || string.Equals(relPath, PayloadManifestEntryName, StringComparison.OrdinalIgnoreCase))
                {
                  continue;
                }
                if (!relPath.StartsWith("controlsurface/", StringComparison.OrdinalIgnoreCase))
                {
                  continue;
                }

                string expectedSha;
                if (!expectedFiles.TryGetValue(relPath, out expectedSha))
                {
                  throw new InvalidDataException("Unlisted file in payload archive (not in payload-manifest.json): " + relPath);
                }
                seenCsEntries.Add(relPath);

                string targetRelPath = relPath.Substring("controlsurface/".Length);
                if (string.IsNullOrEmpty(targetRelPath))
                {
                  continue;
                }

                string fullDest = ValidateZipSlipTarget(csStagingTemp, targetRelPath, entry.FullName);
                string parentDir = Path.GetDirectoryName(fullDest);
                if (!string.IsNullOrEmpty(parentDir))
                {
                  Directory.CreateDirectory(parentDir);
                }

                string actualSha = ExtractEntryAndComputeSha256(entry, fullDest);
                if (!string.Equals(actualSha, expectedSha, StringComparison.OrdinalIgnoreCase))
                {
                  throw new InvalidDataException(string.Format(
                    "SHA-256 mismatch for {0}: expected {1}, got {2}", relPath, expectedSha, actualSha));
                }
                verifiedCount++;

                if (string.Equals(targetRelPath, ControlSurfaceFileName, StringComparison.OrdinalIgnoreCase))
                {
                  hasCsBinary = true;
                  bundledCsSha = actualSha;
                  if (!string.IsNullOrEmpty(manifest.controlSurfaceSha256) &&
                      !string.Equals(actualSha, manifest.controlSurfaceSha256, StringComparison.OrdinalIgnoreCase))
                  {
                    throw new InvalidDataException(string.Format(
                      "ControlSurface SHA-256 mismatch against manifest.controlSurfaceSha256: expected {0}, got {1}",
                      manifest.controlSurfaceSha256, actualSha));
                  }
                }
              }

              foreach (KeyValuePair<string, string> kv in expectedFiles)
              {
                if (kv.Key.StartsWith("controlsurface/", StringComparison.OrdinalIgnoreCase) &&
                    !seenCsEntries.Contains(kv.Key))
                {
                  throw new InvalidDataException("Payload archive is missing file listed in payload-manifest.json: " + kv.Key);
                }
              }
            }
          }

          if (!hasCsBinary)
          {
            throw new InvalidDataException("AlbertPayload.zip does not contain controlsurface/" + ControlSurfaceFileName + ".");
          }

          log(string.Format("Verified {0} ControlSurface payload file(s) (SHA-256 OK).", verifiedCount));
          ReportStep(onProgress, "preflight", "Checking environment & payload",
            string.Format("Verified {0} ControlSurface file(s)", verifiedCount), StepState.Done, 30);
        }
        catch (Exception ex)
        {
          SafeDeleteDirectory(csStagingTemp);
          ReportStep(onProgress, "preflight", "Checking environment & payload", ex.Message, StepState.Failed, 30);
          throw;
        }

        result.InstalledFileCount = verifiedCount;
        result.ControlSurfaceSha256 = bundledCsSha;

        int xmlUpdatedCount = PatchControlSurfaceXmlStep(paths, onProgress, log, 45, 60);

        bool alreadyUpToDate;
        bool uacDeclined;
        bool uacFailed;
        string csWarning;
        InstallControlSurfaceBinaryCore(
          paths,
          csStagingTemp,
          bundledCsSha,
          skipUac,
          false,
          onProgress,
          log,
          70,
          90,
          out alreadyUpToDate,
          out uacDeclined,
          out uacFailed,
          out csWarning);

        ReportStep(onProgress, "finalize", "Verifying installation", "Finalizing...", StepState.Running, 95);
        if (!string.IsNullOrEmpty(csWarning))
        {
          result.Ok = false;
          result.Cancelled = uacDeclined;
          result.ErrorMessage = csWarning;
          result.Summary = csWarning;
          log("ControlSurface setup incomplete: " + csWarning);
          ReportStep(onProgress, "finalize", "Verifying installation", result.Summary,
            uacFailed ? StepState.Failed : StepState.Warning, 100);
        }
        else
        {
          result.Ok = true;
          result.NeedsRestartPremiere = premiereWasRunning && (!alreadyUpToDate || xmlUpdatedCount > 0);
          result.Summary = alreadyUpToDate
            ? "Albert ControlSurface is already up to date."
            : "Albert ControlSurface installed successfully.";
          log(result.Summary);
          ReportStep(onProgress, "finalize", "Verifying installation", result.Summary, StepState.Done, 100);
        }
      }
      catch (Exception ex)
      {
        SafeDeleteDirectory(csStagingTemp);
        result.Ok = false;
        result.ErrorMessage = ex.Message;
        result.Summary = "ControlSurface setup failed: " + ex.Message;
        log("ERROR: " + ex.ToString());
      }
      finally
      {
        CloseLogWriter(logWriter);
      }

      return result;
    }

    private static void ExecuteInstallOrRepairFlow(
      InstallPaths paths,
      InstallMode mode,
      bool closePremiereFirst,
      bool skipUac,
      Action<InstallStepReport> onProgress,
      Action<string> log,
      InstallResult result)
    {
      string modeLabel = mode == InstallMode.Repair ? "Repair" : "Install";
      ReportStep(onProgress, "preflight", "Checking environment & payload", "Inspecting payload archive...", StepState.Running, 5);

      List<string> runningProcs = GetRunningPremiereProcessNames();
      bool premiereWasRunning = runningProcs.Count > 0;
      log(string.Format("Premiere Pro running: {0} ({1})", premiereWasRunning, string.Join(", ", runningProcs.ToArray())));

      ReportStep(onProgress, "preflight", "Checking environment & payload", "Environment check complete", StepState.Done, 10);

      // Step 2: Close Premiere if requested
      ReportStep(onProgress, "close-premiere", "Checking Premiere Pro processes",
        premiereWasRunning ? "Premiere Pro is currently running" : "Premiere Pro is not running",
        StepState.Running, 15);

      if (premiereWasRunning)
      {
        if (closePremiereFirst)
        {
          bool closed = TryClosePremiereProcessesGracefully(15000, log);
          if (!closed)
          {
            string msg = "Adobe Premiere Pro is still running and did not close within 15 seconds. Please save your project, close Premiere Pro, and retry.";
            ReportStep(onProgress, "close-premiere", "Checking Premiere Pro processes", msg, StepState.Failed, 15);
            result.ErrorMessage = msg;
            result.Summary = msg;
            return;
          }
          result.NeedsRestartPremiere = false;
          ReportStep(onProgress, "close-premiere", "Checking Premiere Pro processes", "Premiere Pro closed cleanly", StepState.Done, 20);
        }
        else
        {
          result.NeedsRestartPremiere = true;
          ReportStep(onProgress, "close-premiere", "Checking Premiere Pro processes",
            "Premiere Pro left open; restart required after install", StepState.Warning, 20);
        }
      }
      else
      {
        ReportStep(onProgress, "close-premiere", "Checking Premiere Pro processes", "No running Premiere Pro detected", StepState.Skipped, 20);
      }

      // Step 3: Extract & verify payload hashes
      ReportStep(onProgress, "extract-verify", "Extracting & verifying payload hashes", "Validating AlbertPayload.zip...", StepState.Running, 25);

      string cepStaging = paths.CepTargetDir + ".__staging_" + Process.GetCurrentProcess().Id;
      string cepBackup = paths.CepTargetDir + ".__bak_" + Process.GetCurrentProcess().Id;
      string uxpStaging = paths.UxpTargetDir + ".__staging_" + Process.GetCurrentProcess().Id;
      string uxpBackup = paths.UxpTargetDir + ".__bak_" + Process.GetCurrentProcess().Id;
      string csStagingTemp = Path.Combine(paths.AlbertLocalDataDir, "controlsurface.__staging_" + Process.GetCurrentProcess().Id);

      SafeDeleteDirectory(cepStaging);
      SafeDeleteDirectory(cepBackup);
      SafeDeleteDirectory(uxpStaging);
      SafeDeleteDirectory(uxpBackup);
      SafeDeleteDirectory(csStagingTemp);

      PayloadManifest manifest;
      int verifiedCount = 0;
      bool hasCsBinary = false;
      string bundledCsSha = null;

      try
      {
        using (Stream zipStream = OpenPayloadStream())
        {
          if (zipStream == null)
          {
            throw new FileNotFoundException("Embedded or sibling AlbertPayload.zip could not be found.");
          }
          using (ZipArchive archive = new ZipArchive(zipStream, ZipArchiveMode.Read, false))
          {
            manifest = TryReadManifest(archive);
            if (manifest == null || manifest.files == null || manifest.files.Count == 0)
            {
              throw new InvalidDataException("AlbertPayload.zip is missing a valid payload-manifest.json.");
            }

            Dictionary<string, string> expectedFiles = BuildNormalizedFileMap(manifest.files);
            HashSet<string> seenManifestEntries = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            for (int i = 0; i < archive.Entries.Count; i++)
            {
              ZipArchiveEntry entry = archive.Entries[i];
              string relPath = NormalizeZipEntryPath(entry.FullName);
              if (relPath == null)
              {
                // Directory entry
                continue;
              }
              if (string.Equals(relPath, PayloadManifestEntryName, StringComparison.OrdinalIgnoreCase))
              {
                continue;
              }

              string expectedSha;
              if (!expectedFiles.TryGetValue(relPath, out expectedSha))
              {
                throw new InvalidDataException("Unlisted file in payload archive (not in payload-manifest.json): " + relPath);
              }
              seenManifestEntries.Add(relPath);

              string targetSubRoot;
              string targetRelPath;
              ResolvePayloadTargetMapping(relPath, cepStaging, uxpStaging, csStagingTemp, out targetSubRoot, out targetRelPath);

              string fullDest = ValidateZipSlipTarget(targetSubRoot, targetRelPath, entry.FullName);
              string parentDir = Path.GetDirectoryName(fullDest);
              if (!string.IsNullOrEmpty(parentDir))
              {
                Directory.CreateDirectory(parentDir);
              }

              string actualSha = ExtractEntryAndComputeSha256(entry, fullDest);
              if (!string.Equals(actualSha, expectedSha, StringComparison.OrdinalIgnoreCase))
              {
                throw new InvalidDataException(string.Format(
                  "SHA-256 mismatch for {0}: expected {1}, got {2}", relPath, expectedSha, actualSha));
              }
              verifiedCount++;

              if (string.Equals(targetRelPath, ControlSurfaceFileName, StringComparison.OrdinalIgnoreCase) &&
                  string.Equals(targetSubRoot, csStagingTemp, StringComparison.OrdinalIgnoreCase))
              {
                hasCsBinary = true;
                bundledCsSha = actualSha;
                if (!string.IsNullOrEmpty(manifest.controlSurfaceSha256) &&
                    !string.Equals(actualSha, manifest.controlSurfaceSha256, StringComparison.OrdinalIgnoreCase))
                {
                  throw new InvalidDataException(string.Format(
                    "ControlSurface SHA-256 mismatch against manifest.controlSurfaceSha256: expected {0}, got {1}",
                    manifest.controlSurfaceSha256, actualSha));
                }
              }
            }

            foreach (KeyValuePair<string, string> kv in expectedFiles)
            {
              if (!seenManifestEntries.Contains(kv.Key))
              {
                throw new InvalidDataException("Payload archive is missing file listed in payload-manifest.json: " + kv.Key);
              }
            }
          }
        }

        // Verify required CEP and UXP artifacts were extracted
        VerifyRequiredStagingFiles(cepStaging, uxpStaging);
        log(string.Format("Verified {0} payload files (version {1}).", verifiedCount, manifest.version ?? DefaultBundledVersion));
        ReportStep(onProgress, "extract-verify", "Extracting & verifying payload hashes",
          string.Format("Verified {0} files (SHA-256 OK)", verifiedCount), StepState.Done, 40);
      }
      catch (Exception ex)
      {
        SafeDeleteDirectory(cepStaging);
        SafeDeleteDirectory(uxpStaging);
        SafeDeleteDirectory(csStagingTemp);
        ReportStep(onProgress, "extract-verify", "Extracting & verifying payload hashes", ex.Message, StepState.Failed, 40);
        throw;
      }

      result.InstalledFileCount = verifiedCount;
      result.ControlSurfaceSha256 = bundledCsSha;

      // Step 4 & 5: Atomic .bak swaps with coordinated rollback
      bool cepSwapped = false;
      bool cepVendorMovedFromBak = false;
      bool uxpSwapped = false;

      try
      {
        ReportStep(onProgress, "install-cep", "Installing CEP extension", "Swapping CEP extension atomically...", StepState.Running, 50);

        string cepParent = Path.GetDirectoryName(paths.CepTargetDir);
        if (!string.IsNullOrEmpty(cepParent))
        {
          Directory.CreateDirectory(cepParent);
        }

        if (Directory.Exists(paths.CepTargetDir))
        {
          Directory.Move(paths.CepTargetDir, cepBackup);
        }
        Directory.Move(cepStaging, paths.CepTargetDir);
        cepSwapped = true;

        string bakVendor = Path.Combine(cepBackup, "vendor");
        if (Directory.Exists(bakVendor))
        {
          string targetVendor = Path.Combine(paths.CepTargetDir, "vendor");
          if (Directory.Exists(targetVendor))
          {
            SafeDeleteDirectory(targetVendor);
          }
          Directory.Move(bakVendor, targetVendor);
          cepVendorMovedFromBak = true;
          log("Preserved existing CEP vendor/ directory.");
        }

        log("Installed CEP extension to: " + paths.CepTargetDir);
        ReportStep(onProgress, "install-cep", "Installing CEP extension", "CEP extension installed (vendor preserved)", StepState.Done, 60);

        ReportStep(onProgress, "install-uxp", "Installing UXP bridge & PluginsInfo", "Swapping UXP bridge atomically...", StepState.Running, 68);

        string uxpParent = Path.GetDirectoryName(paths.UxpTargetDir);
        if (!string.IsNullOrEmpty(uxpParent))
        {
          Directory.CreateDirectory(uxpParent);
        }

        if (Directory.Exists(paths.UxpTargetDir))
        {
          Directory.Move(paths.UxpTargetDir, uxpBackup);
        }
        Directory.Move(uxpStaging, paths.UxpTargetDir);
        uxpSwapped = true;

        EnsureUxpPremierePluginsInfo(paths.PluginsInfoPath, true);
        log("Installed UXP bridge to: " + paths.UxpTargetDir);
        log("Updated UXP PluginsInfo: " + paths.PluginsInfoPath);
        ReportStep(onProgress, "install-uxp", "Installing UXP bridge & PluginsInfo", "UXP bridge & premierepro.json updated", StepState.Done, 74);

        // Commit swaps by removing backups
        SafeDeleteDirectory(cepBackup);
        SafeDeleteDirectory(uxpBackup);
      }
      catch (Exception ex)
      {
        log("Atomic swap failed, rolling back CEP/UXP changes: " + ex.Message);
        RollbackDirectorySwaps(paths, cepSwapped, cepVendorMovedFromBak, cepBackup, cepStaging, uxpSwapped, uxpBackup, uxpStaging, log);
        SafeDeleteDirectory(csStagingTemp);
        ReportStep(onProgress, cepSwapped ? "install-uxp" : "install-cep",
          cepSwapped ? "Installing UXP bridge & PluginsInfo" : "Installing CEP extension",
          "Rolled back after error: " + ex.Message, StepState.Failed, 74);
        throw;
      }

      // Step 6: CSXS PlayerDebugMode
      ReportStep(onProgress, "csxs-debug", "Configuring CSXS PlayerDebugMode", "Setting PlayerDebugMode=1 for CSXS.9..14...", StepState.Running, 80);
      try
      {
        EnablePlayerDebugMode(paths, log);
        ReportStep(onProgress, "csxs-debug", "Configuring CSXS PlayerDebugMode", "Enabled PlayerDebugMode for CSXS.9..14", StepState.Done, 84);
      }
      catch (Exception ex)
      {
        ReportStep(onProgress, "csxs-debug", "Configuring CSXS PlayerDebugMode", ex.Message, StepState.Failed, 84);
        throw;
      }

      // Step 7: ControlSurfaceSettings.xml
      PatchControlSurfaceXmlStep(paths, onProgress, log, 88, 92);

      // Step 8: ControlSurface binary staging & install
      string csWarning = null;
      if (!hasCsBinary)
      {
        ReportStep(onProgress, "control-surface-bin", "Installing ControlSurface plugin", "Staging ControlSurface binary...", StepState.Running, 95);
        SafeDeleteDirectory(csStagingTemp);
        log("No ControlSurface binary in payload; skipping binary installation.");
        ReportStep(onProgress, "control-surface-bin", "Installing ControlSurface plugin", "Not bundled in payload", StepState.Skipped, 97);
      }
      else
      {
        bool csAlreadyUpToDate;
        bool csUacDeclined;
        bool csUacFailed;
        InstallControlSurfaceBinaryCore(
          paths,
          csStagingTemp,
          bundledCsSha,
          skipUac,
          true,
          onProgress,
          log,
          95,
          97,
          out csAlreadyUpToDate,
          out csUacDeclined,
          out csUacFailed,
          out csWarning);
      }

      // Step 9: Finalize
      ReportStep(onProgress, "finalize", "Verifying installation", "Finalizing...", StepState.Running, 99);
      result.Ok = true;
      if (!string.IsNullOrEmpty(csWarning))
      {
        result.Summary = string.Format("Albert {0} ({1} files) installed with warning: {2}", modeLabel, verifiedCount, csWarning);
      }
      else
      {
        result.Summary = string.Format("Albert {0} completed successfully ({1} files verified).", modeLabel, verifiedCount);
      }
      log(result.Summary);
      ReportStep(onProgress, "finalize", "Verifying installation", result.Summary, StepState.Done, 100);
    }

    private static void ExecuteUninstallFlow(
      InstallPaths paths,
      bool closePremiereFirst,
      bool removeUserDataOnUninstall,
      bool skipUac,
      Action<InstallStepReport> onProgress,
      Action<string> log,
      InstallResult result)
    {
      ReportStep(onProgress, "preflight", "Checking installation state", "Inspecting installed components...", StepState.Running, 5);
      List<string> runningProcs = GetRunningPremiereProcessNames();
      bool premiereWasRunning = runningProcs.Count > 0;
      ReportStep(onProgress, "preflight", "Checking installation state", "Inspection complete", StepState.Done, 12);

      // Close Premiere if requested
      ReportStep(onProgress, "close-premiere", "Checking Premiere Pro processes",
        premiereWasRunning ? "Premiere Pro is currently running" : "Premiere Pro is not running",
        StepState.Running, 18);

      if (premiereWasRunning)
      {
        if (closePremiereFirst)
        {
          if (!TryClosePremiereProcessesGracefully(15000, log))
          {
            string msg = "Adobe Premiere Pro is still running and did not close within 15 seconds. Please close Premiere Pro and retry uninstall.";
            ReportStep(onProgress, "close-premiere", "Checking Premiere Pro processes", msg, StepState.Failed, 18);
            result.ErrorMessage = msg;
            result.Summary = msg;
            return;
          }
          ReportStep(onProgress, "close-premiere", "Checking Premiere Pro processes", "Premiere Pro closed cleanly", StepState.Done, 25);
        }
        else
        {
          result.NeedsRestartPremiere = true;
          ReportStep(onProgress, "close-premiere", "Checking Premiere Pro processes", "Premiere Pro left open; restart recommended", StepState.Warning, 25);
        }
      }
      else
      {
        ReportStep(onProgress, "close-premiere", "Checking Premiere Pro processes", "No running Premiere Pro detected", StepState.Skipped, 25);
      }

      // Remove CEP
      ReportStep(onProgress, "remove-cep", "Removing CEP extension", "Removing CEP files...", StepState.Running, 35);
      if (Directory.Exists(paths.CepTargetDir))
      {
        SafeDeleteDirectory(paths.CepTargetDir);
        log("Removed CEP directory: " + paths.CepTargetDir);
        ReportStep(onProgress, "remove-cep", "Removing CEP extension", "Removed CEP extension", StepState.Done, 45);
      }
      else
      {
        ReportStep(onProgress, "remove-cep", "Removing CEP extension", "CEP extension not present", StepState.Skipped, 45);
      }

      // Remove UXP + PluginsInfo
      ReportStep(onProgress, "remove-uxp", "Removing UXP bridge & PluginsInfo", "Cleaning UXP plugin and registry...", StepState.Running, 55);
      bool uxpRemoved = false;
      if (Directory.Exists(paths.UxpTargetDir))
      {
        SafeDeleteDirectory(paths.UxpTargetDir);
        log("Removed UXP directory: " + paths.UxpTargetDir);
        uxpRemoved = true;
      }
      bool pluginsInfoChanged = EnsureUxpPremierePluginsInfo(paths.PluginsInfoPath, false);
      if (pluginsInfoChanged)
      {
        log("Removed Albert entry from UXP PluginsInfo: " + paths.PluginsInfoPath);
      }
      ReportStep(onProgress, "remove-uxp", "Removing UXP bridge & PluginsInfo",
        (uxpRemoved || pluginsInfoChanged) ? "UXP bridge removed" : "UXP bridge not present",
        (uxpRemoved || pluginsInfoChanged) ? StepState.Done : StepState.Skipped, 65);

      // Clean ControlSurfaceSettings.xml
      ReportStep(onProgress, "remove-control-surface-xml", "Cleaning Premiere ControlSurface XML", "Removing Albert entries...", StepState.Running, 72);
      string[] existingProfiles = DiscoverPremiereProfileVersions(paths.PremiereAppDataRoot, false);
      int xmlCleaned = 0;
      for (int i = 0; i < existingProfiles.Length; i++)
      {
        string xmlPath = Path.Combine(paths.PremiereAppDataRoot, Path.Combine(existingProfiles[i], Path.Combine("ControlSurface", "ControlSurfaceSettings.xml")));
        if (!File.Exists(xmlPath))
        {
          continue;
        }
        string raw = File.ReadAllText(xmlPath, Encoding.UTF8);
        bool changed;
        string cleaned = RemoveAlbertFromControlSurfaceSettingsXml(raw, out changed);
        if (changed)
        {
          WriteTextAtomicallyUtf8NoBom(xmlPath, cleaned);
          xmlCleaned++;
          log("Cleaned ControlSurface XML: " + xmlPath);
        }
      }
      ReportStep(onProgress, "remove-control-surface-xml", "Cleaning Premiere ControlSurface XML",
        xmlCleaned > 0 ? string.Format("Updated {0} XML file(s)", xmlCleaned) : "No XML entries to remove",
        xmlCleaned > 0 ? StepState.Done : StepState.Skipped, 80);

      // Remove ControlSurface binary + staged folder
      string csRemoveWarning = null;
      ReportStep(onProgress, "remove-control-surface-bin", "Removing ControlSurface plugin", "Checking installed binary...", StepState.Running, 85);
      SafeDeleteDirectory(paths.ControlSurfaceStageDir);

      if (!File.Exists(paths.ControlSurfaceTargetPath))
      {
        ReportStep(onProgress, "remove-control-surface-bin", "Removing ControlSurface plugin", "ControlSurface plugin not present", StepState.Skipped, 90);
      }
      else if (paths.IsSandbox || IsCurrentProcessElevated())
      {
        File.Delete(paths.ControlSurfaceTargetPath);
        log("Removed ControlSurface binary: " + paths.ControlSurfaceTargetPath);
        ReportStep(onProgress, "remove-control-surface-bin", "Removing ControlSurface plugin", "Removed ControlSurface plugin", StepState.Done, 90);
      }
      else if (skipUac)
      {
        csRemoveWarning = "Administrator permission required to remove " + paths.ControlSurfaceTargetPath;
        log("WARNING: " + csRemoveWarning);
        ReportStep(onProgress, "remove-control-surface-bin", "Removing ControlSurface plugin", csRemoveWarning, StepState.Warning, 90);
      }
      else
      {
        int uacExit;
        bool uacDeclined;
        string uacError;
        if (RunElevatedHelper("--elevated-remove-cs", out uacExit, out uacDeclined, out uacError))
        {
          log("Removed ControlSurface binary via UAC elevation.");
          ReportStep(onProgress, "remove-control-surface-bin", "Removing ControlSurface plugin", "Removed via Administrator elevation", StepState.Done, 90);
        }
        else
        {
          csRemoveWarning = uacDeclined
            ? "UAC declined; " + paths.ControlSurfaceTargetPath + " was not removed."
            : "Could not remove " + paths.ControlSurfaceTargetPath + " (exit " + uacExit + ").";
          log("WARNING: " + csRemoveWarning);
          ReportStep(onProgress, "remove-control-surface-bin", "Removing ControlSurface plugin", csRemoveWarning, StepState.Warning, 90);
        }
      }

      // Optional user data removal
      ReportStep(onProgress, "remove-user-data", "Removing user data",
        removeUserDataOnUninstall ? "Deleting user data..." : "Preserving user data",
        StepState.Running, 94);
      if (removeUserDataOnUninstall)
      {
        if (Directory.Exists(paths.AlbertLocalDataDir))
        {
          SafeDeleteDirectory(paths.AlbertLocalDataDir);
          log("Removed user data directory: " + paths.AlbertLocalDataDir);
          ReportStep(onProgress, "remove-user-data", "Removing user data", "User data deleted", StepState.Done, 97);
        }
        else
        {
          ReportStep(onProgress, "remove-user-data", "Removing user data", "No user data directory found", StepState.Skipped, 97);
        }
      }
      else
      {
        log("Preserved user data directory: " + paths.AlbertLocalDataDir);
        ReportStep(onProgress, "remove-user-data", "Removing user data", "Preserved user data (Trays, Plates, config)", StepState.Skipped, 97);
      }

      ReportStep(onProgress, "finalize", "Finalizing uninstall", "Completing uninstall...", StepState.Running, 99);
      result.Ok = true;
      result.Summary = string.IsNullOrEmpty(csRemoveWarning)
        ? "Albert uninstalled successfully."
        : "Albert uninstalled with warning: " + csRemoveWarning;
      log(result.Summary);
      ReportStep(onProgress, "finalize", "Finalizing uninstall", result.Summary, StepState.Done, 100);
    }

    private static int ExecuteElevatedControlSurfaceCopy(string sourceAcsrfPath, string expectedSha256)
    {
      if (string.IsNullOrEmpty(sourceAcsrfPath) || string.IsNullOrEmpty(expectedSha256))
      {
        Console.Error.WriteLine("Missing source path or expected SHA-256.");
        return 2;
      }
      string cleanExpected = expectedSha256.Trim();
      if (cleanExpected.Length != 64)
      {
        Console.Error.WriteLine("Invalid SHA-256 hex length.");
        return 2;
      }
      if (!File.Exists(sourceAcsrfPath))
      {
        Console.Error.WriteLine("Source .acsrf not found: " + sourceAcsrfPath);
        return 2;
      }

      string sourceSha = ComputeFileSha256(sourceAcsrfPath);
      if (!string.Equals(sourceSha, cleanExpected, StringComparison.OrdinalIgnoreCase))
      {
        Console.Error.WriteLine(string.Format(
          "SHA-256 mismatch on source .acsrf! Expected {0}, got {1}", cleanExpected, sourceSha));
        return 2;
      }

      WaitForPremiereUnlock(2000, null);

      try
      {
        CopyFileAtomically(sourceAcsrfPath, ControlSurfaceDefaultInstallPath);
        string copiedSha = ComputeFileSha256(ControlSurfaceDefaultInstallPath);
        if (!string.Equals(copiedSha, cleanExpected, StringComparison.OrdinalIgnoreCase))
        {
          Console.Error.WriteLine(string.Format(
            "SHA-256 mismatch after copying to {0}. Expected {1}, got {2}",
            ControlSurfaceDefaultInstallPath, cleanExpected, copiedSha));
          return 4;
        }
        return 0;
      }
      catch (Exception ex)
      {
        Console.Error.WriteLine("Failed to install ControlSurface binary: " + ex.Message);
        return 3;
      }
    }

    private static int ExecuteElevatedControlSurfaceRemove()
    {
      try
      {
        if (File.Exists(ControlSurfaceDefaultInstallPath))
        {
          WaitForPremiereUnlock(2000, null);
          File.Delete(ControlSurfaceDefaultInstallPath);
        }
        return 0;
      }
      catch (Exception ex)
      {
        Console.Error.WriteLine("Failed to remove ControlSurface binary: " + ex.Message);
        return 3;
      }
    }

    private static void WaitForPremiereUnlock(int maxWaitMs, Action<string> log)
    {
      Stopwatch sw = Stopwatch.StartNew();
      while (sw.ElapsedMilliseconds < maxWaitMs)
      {
        List<string> procs = GetRunningPremiereProcessNames();
        if (procs.Count == 0)
        {
          return;
        }
        SafeLog(log, "Waiting for Premiere Pro to release lock...");
        Thread.Sleep(250);
      }
    }

    private static InstallPaths ResolvePaths(string sandboxRoot)
    {
      InstallPaths p = new InstallPaths();
      if (!string.IsNullOrEmpty(sandboxRoot) && sandboxRoot.Trim().Length > 0)
      {
        string root = Path.GetFullPath(sandboxRoot.Trim());
        p.IsSandbox = true;
        p.SandboxRoot = root;
        p.AppData = Path.Combine(root, "AppData");
        p.LocalAppData = Path.Combine(root, "LocalAppData");
        p.ProgramFiles = Path.Combine(root, "ProgramFiles");
        p.SandboxCsxsRegistryPath = Path.Combine(Path.Combine(root, "Registry"), "csxs.json");
      }
      else
      {
        p.IsSandbox = false;
        p.SandboxRoot = null;
        string appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
        if (string.IsNullOrEmpty(appData))
        {
          appData = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), Path.Combine("AppData", "Roaming"));
        }
        string localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        if (string.IsNullOrEmpty(localAppData))
        {
          localAppData = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), Path.Combine("AppData", "Local"));
        }
        string programFiles = Environment.GetEnvironmentVariable("ProgramW6432");
        if (string.IsNullOrEmpty(programFiles))
        {
          programFiles = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
        }
        if (string.IsNullOrEmpty(programFiles))
        {
          programFiles = @"C:\Program Files";
        }
        p.AppData = appData;
        p.LocalAppData = localAppData;
        p.ProgramFiles = programFiles;
        p.SandboxCsxsRegistryPath = null;
      }

      p.CepTargetDir = Path.Combine(p.AppData, Path.Combine("Adobe", Path.Combine("CEP", Path.Combine("extensions", CepBundleId))));
      p.UxpTargetDir = Path.Combine(p.AppData, Path.Combine("Adobe", Path.Combine("UXP", Path.Combine("Plugins", Path.Combine("External", UxpPluginFolderName)))));
      p.PluginsInfoPath = Path.Combine(p.AppData, Path.Combine("Adobe", Path.Combine("UXP", Path.Combine("PluginsInfo", Path.Combine("v1", "premierepro.json")))));
      p.PremiereAppDataRoot = Path.Combine(p.AppData, Path.Combine("Adobe", "Premiere Pro"));
      p.AlbertLocalDataDir = Path.Combine(p.LocalAppData, "Albert");
      p.ControlSurfaceStageDir = Path.Combine(p.AlbertLocalDataDir, "controlsurface");
      p.ControlSurfaceTargetPath = Path.Combine(p.ProgramFiles, Path.Combine("Adobe", Path.Combine("Common", Path.Combine("Plug-ins", Path.Combine("ControlSurface", ControlSurfaceFileName)))));
      p.LogsDir = Path.Combine(p.AlbertLocalDataDir, "logs");
      return p;
    }

    private static Stream OpenPayloadStream()
    {
      Assembly execAsm = Assembly.GetExecutingAssembly();
      Stream s = TryOpenEmbeddedResource(execAsm);
      if (s != null)
      {
        return s;
      }

      Assembly entryAsm = Assembly.GetEntryAssembly();
      if (entryAsm != null && entryAsm != execAsm)
      {
        s = TryOpenEmbeddedResource(entryAsm);
        if (s != null)
        {
          return s;
        }
      }

      List<string> candidateDirs = new List<string>();
      string baseDir = AppDomain.CurrentDomain.BaseDirectory;
      if (!string.IsNullOrEmpty(baseDir))
      {
        candidateDirs.Add(baseDir);
      }
      if (!string.IsNullOrEmpty(execAsm.Location))
      {
        string execDir = Path.GetDirectoryName(execAsm.Location);
        if (!string.IsNullOrEmpty(execDir))
        {
          candidateDirs.Add(execDir);
        }
      }

      for (int i = 0; i < candidateDirs.Count; i++)
      {
        string candidate = Path.Combine(candidateDirs[i], PayloadResourceName);
        if (File.Exists(candidate))
        {
          return new FileStream(candidate, FileMode.Open, FileAccess.Read, FileShare.Read);
        }
      }

      return null;
    }

    private static Stream TryOpenEmbeddedResource(Assembly asm)
    {
      if (asm == null)
      {
        return null;
      }
      Stream exact = asm.GetManifestResourceStream(PayloadResourceName);
      if (exact != null)
      {
        return exact;
      }
      string[] names = asm.GetManifestResourceNames();
      for (int i = 0; i < names.Length; i++)
      {
        if (string.Equals(names[i], PayloadResourceName, StringComparison.OrdinalIgnoreCase) ||
            names[i].EndsWith("." + PayloadResourceName, StringComparison.OrdinalIgnoreCase))
        {
          return asm.GetManifestResourceStream(names[i]);
        }
      }
      return null;
    }

    private static PayloadManifest TryReadManifest(ZipArchive archive)
    {
      ZipArchiveEntry entry = FindEntryIgnoreCase(archive, PayloadManifestEntryName);
      if (entry == null)
      {
        return null;
      }
      string json = ReadEntryUtf8(entry);
      JavaScriptSerializer serializer = new JavaScriptSerializer();
      serializer.MaxJsonLength = int.MaxValue;
      return serializer.Deserialize<PayloadManifest>(json);
    }

    private static ZipArchiveEntry FindEntryIgnoreCase(ZipArchive archive, string targetRelPath)
    {
      for (int i = 0; i < archive.Entries.Count; i++)
      {
        ZipArchiveEntry e = archive.Entries[i];
        string norm = NormalizeZipEntryPath(e.FullName);
        if (norm != null && string.Equals(norm, targetRelPath, StringComparison.OrdinalIgnoreCase))
        {
          return e;
        }
      }
      return null;
    }

    private static string ReadEntryUtf8(ZipArchiveEntry entry)
    {
      using (Stream s = entry.Open())
      using (StreamReader sr = new StreamReader(s, Encoding.UTF8))
      {
        return sr.ReadToEnd();
      }
    }

    private static string NormalizeZipEntryPath(string fullName)
    {
      if (string.IsNullOrEmpty(fullName))
      {
        return null;
      }
      string norm = fullName.Replace('\\', '/');
      if (norm.EndsWith("/", StringComparison.Ordinal))
      {
        return null;
      }
      if (norm.StartsWith("/", StringComparison.Ordinal) ||
          (norm.Length >= 2 && norm[1] == ':'))
      {
        throw new InvalidDataException("Rooted zip entry path rejected: " + fullName);
      }
      string[] parts = norm.Split('/');
      for (int i = 0; i < parts.Length; i++)
      {
        if (parts[i] == ".." || parts[i] == ".")
        {
          throw new InvalidDataException("Unsafe zip entry path segment rejected: " + fullName);
        }
      }
      return norm;
    }

    private static Dictionary<string, string> BuildNormalizedFileMap(Dictionary<string, string> rawFiles)
    {
      Dictionary<string, string> map = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
      foreach (KeyValuePair<string, string> kv in rawFiles)
      {
        string key = NormalizeZipEntryPath(kv.Key);
        if (string.IsNullOrEmpty(key) || string.IsNullOrEmpty(kv.Value))
        {
          throw new InvalidDataException("Invalid entry in payload-manifest.json files map.");
        }
        map[key] = kv.Value.Trim();
      }
      return map;
    }

    private static void ResolvePayloadTargetMapping(
      string relPath,
      string cepStaging,
      string uxpStaging,
      string csStaging,
      out string targetRoot,
      out string targetRelPath)
    {
      if (relPath.StartsWith("uxp-bridge/", StringComparison.OrdinalIgnoreCase))
      {
        targetRoot = uxpStaging;
        targetRelPath = relPath.Substring("uxp-bridge/".Length);
        return;
      }
      if (relPath.StartsWith("controlsurface/", StringComparison.OrdinalIgnoreCase))
      {
        targetRoot = csStaging;
        targetRelPath = relPath.Substring("controlsurface/".Length);
        return;
      }
      if (relPath.StartsWith("cep/", StringComparison.OrdinalIgnoreCase))
      {
        targetRoot = cepStaging;
        targetRelPath = relPath.Substring("cep/".Length);
        return;
      }
      targetRoot = cepStaging;
      targetRelPath = relPath;
    }

    private static string ValidateZipSlipTarget(string destRoot, string relPath, string rawEntryName)
    {
      string normalizedRoot = Path.GetFullPath(destRoot).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
      string combined = Path.Combine(normalizedRoot, relPath.Replace('/', Path.DirectorySeparatorChar));
      string fullTarget = Path.GetFullPath(combined);
      if (!fullTarget.StartsWith(normalizedRoot + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
      {
        throw new InvalidOperationException("Zip-slip path rejected: " + rawEntryName);
      }
      return fullTarget;
    }

    private static string ExtractEntryAndComputeSha256(ZipArchiveEntry entry, string destPath)
    {
      using (SHA256 sha = SHA256.Create())
      using (Stream entryStream = entry.Open())
      using (FileStream fs = new FileStream(destPath, FileMode.Create, FileAccess.Write, FileShare.None))
      {
        byte[] buffer = new byte[65536];
        int read;
        while ((read = entryStream.Read(buffer, 0, buffer.Length)) > 0)
        {
          fs.Write(buffer, 0, read);
          sha.TransformBlock(buffer, 0, read, null, 0);
        }
        sha.TransformFinalBlock(new byte[0], 0, 0);
        return BytesToHexUpper(sha.Hash);
      }
    }

    private static void VerifyRequiredStagingFiles(string cepStaging, string uxpStaging)
    {
      string[] cepRequired = new string[]
      {
        Path.Combine(cepStaging, Path.Combine("CSXS", "manifest.xml")),
        Path.Combine(cepStaging, Path.Combine("client", "index.html")),
        Path.Combine(cepStaging, Path.Combine("jsx", "albert-ppro.jsx")),
        Path.Combine(cepStaging, Path.Combine("scripts", "albert-swap.ps1")),
        Path.Combine(cepStaging, "package.json")
      };
      for (int i = 0; i < cepRequired.Length; i++)
      {
        if (!File.Exists(cepRequired[i]))
        {
          throw new InvalidDataException("Payload missing required CEP artifact: " + cepRequired[i]);
        }
      }

      string[] uxpRequired = new string[]
      {
        Path.Combine(uxpStaging, "manifest.json"),
        Path.Combine(uxpStaging, "index.html"),
        Path.Combine(uxpStaging, "index.js")
      };
      for (int i = 0; i < uxpRequired.Length; i++)
      {
        if (!File.Exists(uxpRequired[i]))
        {
          throw new InvalidDataException("Payload missing required UXP artifact: " + uxpRequired[i]);
        }
      }
    }

    private static void RollbackDirectorySwaps(
      InstallPaths paths,
      bool cepSwapped,
      bool cepVendorMovedFromBak,
      string cepBackup,
      string cepStaging,
      bool uxpSwapped,
      string uxpBackup,
      string uxpStaging,
      Action<string> log)
    {
      try
      {
        if (uxpSwapped)
        {
          SafeDeleteDirectory(paths.UxpTargetDir);
          if (Directory.Exists(uxpBackup))
          {
            Directory.Move(uxpBackup, paths.UxpTargetDir);
          }
        }
      }
      catch (Exception ex)
      {
        SafeLog(log, "Rollback warning (UXP): " + ex.Message);
      }

      try
      {
        if (cepSwapped)
        {
          if (cepVendorMovedFromBak && Directory.Exists(cepBackup))
          {
            string targetVendor = Path.Combine(paths.CepTargetDir, "vendor");
            string bakVendor = Path.Combine(cepBackup, "vendor");
            if (Directory.Exists(targetVendor) && !Directory.Exists(bakVendor))
            {
              Directory.Move(targetVendor, bakVendor);
            }
          }
          SafeDeleteDirectory(paths.CepTargetDir);
          if (Directory.Exists(cepBackup))
          {
            Directory.Move(cepBackup, paths.CepTargetDir);
          }
        }
      }
      catch (Exception ex)
      {
        SafeLog(log, "Rollback warning (CEP): " + ex.Message);
      }

      SafeDeleteDirectory(cepStaging);
      SafeDeleteDirectory(uxpStaging);
    }

    private static bool EnsureUxpPremierePluginsInfo(string pluginsInfoPath, bool install)
    {
      Dictionary<string, object> albertEntry = new Dictionary<string, object>();
      albertEntry["hostMinVersion"] = UxpHostMinVersion;
      albertEntry["name"] = "Albert";
      albertEntry["path"] = @"$localPlugins\External\" + UxpPluginFolderName;
      albertEntry["pluginId"] = UxpPluginId;
      albertEntry["status"] = "enabled";
      albertEntry["type"] = "uxp";
      albertEntry["versionString"] = UxpBridgeVersion;

      JavaScriptSerializer serializer = new JavaScriptSerializer();
      serializer.MaxJsonLength = int.MaxValue;

      object docToWrite = null;
      bool changed = false;

      if (File.Exists(pluginsInfoPath))
      {
        string raw = File.ReadAllText(pluginsInfoPath, Encoding.UTF8).TrimStart('\uFEFF');
        if (!string.IsNullOrEmpty(raw.Trim()))
        {
          object parsed = serializer.DeserializeObject(raw);
          object[] parsedArr = parsed as object[];
          if (parsedArr != null)
          {
            List<object> list = new List<object>(parsedArr);
            changed = UpdatePluginsList(list, albertEntry, install);
            docToWrite = list.ToArray();
          }
          else
          {
            Dictionary<string, object> parsedDict = parsed as Dictionary<string, object>;
            if (parsedDict != null)
            {
              List<object> list = new List<object>();
              object pluginsObj;
              if (parsedDict.TryGetValue("plugins", out pluginsObj))
              {
                object[] existingArr = pluginsObj as object[];
                if (existingArr != null)
                {
                  list.AddRange(existingArr);
                }
              }
              changed = UpdatePluginsList(list, albertEntry, install);
              parsedDict["plugins"] = list.ToArray();
              docToWrite = parsedDict;
            }
          }
        }
      }

      if (docToWrite == null)
      {
        if (!install)
        {
          return false;
        }
        Dictionary<string, object> newDoc = new Dictionary<string, object>();
        newDoc["plugins"] = new object[] { albertEntry };
        docToWrite = newDoc;
        changed = true;
      }

      if (install || changed)
      {
        WriteTextAtomicallyUtf8NoBom(pluginsInfoPath, SerializeJsonPretty(docToWrite));
      }
      return changed;
    }

    private static bool UpdatePluginsList(List<object> list, Dictionary<string, object> albertEntry, bool install)
    {
      int foundIdx = -1;
      for (int i = 0; i < list.Count; i++)
      {
        Dictionary<string, object> item = list[i] as Dictionary<string, object>;
        object idObj;
        if (item != null && item.TryGetValue("pluginId", out idObj))
        {
          string idStr = idObj as string;
          if (string.Equals(idStr, UxpPluginId, StringComparison.OrdinalIgnoreCase))
          {
            foundIdx = i;
            break;
          }
        }
      }

      if (!install)
      {
        if (foundIdx >= 0)
        {
          list.RemoveAt(foundIdx);
          return true;
        }
        return false;
      }

      if (foundIdx >= 0)
      {
        Dictionary<string, object> existing = list[foundIdx] as Dictionary<string, object>;
        Dictionary<string, object> merged = existing != null
          ? new Dictionary<string, object>(existing)
          : new Dictionary<string, object>();
        foreach (KeyValuePair<string, object> kv in albertEntry)
        {
          merged[kv.Key] = kv.Value;
        }
        list[foundIdx] = merged;
      }
      else
      {
        list.Add(albertEntry);
      }
      return true;
    }

    private static void EnablePlayerDebugMode(InstallPaths paths, Action<string> log)
    {
      if (paths.IsSandbox)
      {
        JavaScriptSerializer serializer = new JavaScriptSerializer();
        Dictionary<string, object> root = new Dictionary<string, object>();
        if (File.Exists(paths.SandboxCsxsRegistryPath))
        {
          try
          {
            string raw = File.ReadAllText(paths.SandboxCsxsRegistryPath, Encoding.UTF8);
            Dictionary<string, object> existing = serializer.DeserializeObject(raw) as Dictionary<string, object>;
            if (existing != null)
            {
              root = existing;
            }
          }
          catch
          {
            // Overwrite corrupt sandbox registry file
          }
        }
        for (int i = 0; i < CsxsVersions.Length; i++)
        {
          string ver = CsxsVersions[i];
          Dictionary<string, object> sub = null;
          object existingSub;
          if (root.TryGetValue(ver, out existingSub))
          {
            sub = existingSub as Dictionary<string, object>;
          }
          if (sub == null)
          {
            sub = new Dictionary<string, object>();
          }
          sub["PlayerDebugMode"] = "1";
          root[ver] = sub;
        }
        WriteTextAtomicallyUtf8NoBom(paths.SandboxCsxsRegistryPath, SerializeJsonPretty(root));
        SafeLog(log, "Updated sandbox CSXS registry JSON: " + paths.SandboxCsxsRegistryPath);
        return;
      }

      for (int i = 0; i < CsxsVersions.Length; i++)
      {
        string keyPath = @"Software\Adobe\" + CsxsVersions[i];
        using (RegistryKey key = Registry.CurrentUser.CreateSubKey(keyPath))
        {
          if (key != null)
          {
            key.SetValue("PlayerDebugMode", "1", RegistryValueKind.String);
          }
        }
      }
      SafeLog(log, "Set PlayerDebugMode=1 in HKCU\\Software\\Adobe\\CSXS.9..14");
    }

    private static bool CheckPlayerDebugModeEnabled(InstallPaths paths)
    {
      if (paths.IsSandbox)
      {
        if (!File.Exists(paths.SandboxCsxsRegistryPath))
        {
          return false;
        }
        try
        {
          JavaScriptSerializer serializer = new JavaScriptSerializer();
          string raw = File.ReadAllText(paths.SandboxCsxsRegistryPath, Encoding.UTF8);
          Dictionary<string, object> root = serializer.DeserializeObject(raw) as Dictionary<string, object>;
          if (root == null)
          {
            return false;
          }
          for (int i = 0; i < CsxsVersions.Length; i++)
          {
            object subObj;
            if (!root.TryGetValue(CsxsVersions[i], out subObj))
            {
              return false;
            }
            Dictionary<string, object> sub = subObj as Dictionary<string, object>;
            object valObj;
            if (sub == null || !sub.TryGetValue("PlayerDebugMode", out valObj))
            {
              return false;
            }
            if (!string.Equals(Convert.ToString(valObj), "1", StringComparison.Ordinal))
            {
              return false;
            }
          }
          return true;
        }
        catch
        {
          return false;
        }
      }

      for (int i = 0; i < CsxsVersions.Length; i++)
      {
        string keyPath = @"Software\Adobe\" + CsxsVersions[i];
        using (RegistryKey key = Registry.CurrentUser.OpenSubKey(keyPath, false))
        {
          if (key == null)
          {
            return false;
          }
          object val = key.GetValue("PlayerDebugMode");
          if (val == null || !string.Equals(Convert.ToString(val), "1", StringComparison.Ordinal))
          {
            return false;
          }
        }
      }
      return true;
    }

    // --- ControlSurfaceSettings.xml patching (exact port of src/shared/controlSurfaceXml.ts) ---

    private sealed class PropListBounds
    {
      public int StartTagStart;
      public int StartTagEnd;
      public int EndTagStart;
      public int EndTagEnd;
      public bool SelfClosing;
    }

    private static PropListBounds FindMatchingPropListBounds(string xml, string keyName)
    {
      string keyMarker = "<key>" + keyName + "</key>";
      int keyIdx = xml.IndexOf(keyMarker, StringComparison.Ordinal);
      if (keyIdx < 0)
      {
        return null;
      }

      int afterKeyIdx = keyIdx + keyMarker.Length;
      Match firstMatch = PropListTagRegex.Match(xml, afterKeyIdx);
      if (!firstMatch.Success || firstMatch.Value.StartsWith("</", StringComparison.Ordinal))
      {
        return null;
      }
      string between = xml.Substring(afterKeyIdx, firstMatch.Index - afterKeyIdx);
      if (between.IndexOf("</prop.pair>", StringComparison.Ordinal) >= 0)
      {
        return null;
      }

      int startTagStart = firstMatch.Index;
      int startTagEnd = startTagStart + firstMatch.Length;
      if (firstMatch.Value.EndsWith("/>", StringComparison.Ordinal))
      {
        PropListBounds sc = new PropListBounds();
        sc.StartTagStart = startTagStart;
        sc.StartTagEnd = startTagEnd;
        sc.EndTagStart = startTagEnd;
        sc.EndTagEnd = startTagEnd;
        sc.SelfClosing = true;
        return sc;
      }

      int depth = 1;
      Match match = firstMatch.NextMatch();
      while (match.Success)
      {
        if (match.Value.StartsWith("</", StringComparison.Ordinal))
        {
          depth--;
          if (depth == 0)
          {
            PropListBounds bounds = new PropListBounds();
            bounds.StartTagStart = startTagStart;
            bounds.StartTagEnd = startTagEnd;
            bounds.EndTagStart = match.Index;
            bounds.EndTagEnd = match.Index + match.Length;
            bounds.SelfClosing = false;
            return bounds;
          }
        }
        else if (!match.Value.EndsWith("/>", StringComparison.Ordinal))
        {
          depth++;
        }
        match = match.NextMatch();
      }
      return null;
    }

    private static string DetectLineEnding(string text)
    {
      return text.IndexOf("\r\n", StringComparison.Ordinal) >= 0 ? "\r\n" : "\n";
    }

    private static string BuildActivePluginPairXml(int index, string pluginId, string eol)
    {
      return string.Join(eol, new string[]
      {
        "<prop.pair>",
        string.Format("<key>PluginID{0}</key>", index),
        string.Format("<ustring>{0}</ustring>", pluginId),
        "</prop.pair>"
      });
    }

    private static string BuildPluginListPairXml(string acsrfPath, string pluginId, string pluginName, string eol)
    {
      return string.Join(eol, new string[]
      {
        "<prop.pair>",
        string.Format("<key>{0}</key>", acsrfPath),
        "<prop.list>",
        "<prop.pair>",
        "<key>ID</key>",
        string.Format("<ustring>{0}</ustring>", pluginId),
        "</prop.pair>",
        "<prop.pair>",
        "<key>Name</key>",
        string.Format("<ustring>{0}</ustring>", pluginName),
        "</prop.pair>",
        "</prop.list>",
        "</prop.pair>"
      });
    }

    private static string BuildDefaultControlSurfaceSettingsXml(string acsrfPath)
    {
      string eol = "\r\n";
      return string.Join(eol, new string[]
      {
        "<?xml version=\"1.0\"?>",
        "<prop.map version=\"4\">",
        "<prop.list>",
        "<prop.pair>",
        "<key>ActivePluginIDs</key>",
        "<prop.list>",
        BuildActivePluginPairXml(0, ControlSurfacePluginId, eol),
        "</prop.list>",
        "</prop.pair>",
        "<prop.pair>",
        "<key>PluginList</key>",
        "<prop.list>",
        BuildPluginListPairXml(acsrfPath, ControlSurfacePluginId, ControlSurfacePluginName, eol),
        "</prop.list>",
        "</prop.pair>",
        "<prop.pair>",
        "<key>PluginSettingsList</key>",
        "<prop.list/>",
        "</prop.pair>",
        "<prop.pair>",
        "<key>SettingsVersion</key>",
        "<int size=\"32\" type=\"unsigned\">1</int>",
        "</prop.pair>",
        "</prop.list>",
        "</prop.map>"
      }) + eol;
    }

    private static string InsertIntoPropListBounds(string xml, PropListBounds bounds, string entryXml, string eol)
    {
      if (bounds.SelfClosing)
      {
        return xml.Substring(0, bounds.StartTagStart) +
               "<prop.list>" + eol + entryXml + eol + "</prop.list>" +
               xml.Substring(bounds.EndTagEnd);
      }
      string beforeEnd = xml.Substring(0, bounds.EndTagStart);
      bool needsEolBefore = !beforeEnd.EndsWith("\n", StringComparison.Ordinal) && !beforeEnd.EndsWith("\r", StringComparison.Ordinal);
      return beforeEnd + (needsEolBefore ? eol : string.Empty) + entryXml + eol + xml.Substring(bounds.EndTagStart);
    }

    private static string InsertRootSection(string xml, string sectionXml, string eol, ref bool changed)
    {
      int mapIdx = xml.IndexOf("<prop.map", StringComparison.Ordinal);
      int firstListOpen = mapIdx >= 0 ? xml.IndexOf("<prop.list>", mapIdx, StringComparison.Ordinal) : -1;
      if (firstListOpen >= 0)
      {
        int insertAt = firstListOpen + "<prop.list>".Length;
        changed = true;
        return xml.Substring(0, insertAt) + eol + sectionXml + xml.Substring(insertAt);
      }
      return xml;
    }

    internal static string PatchControlSurfaceSettingsXml(string rawXml, string acsrfPath, out bool changed)
    {
      if (rawXml == null)
      {
        rawXml = string.Empty;
      }
      string trimmed = rawXml.Trim();
      if (string.IsNullOrEmpty(trimmed) || trimmed.IndexOf("<prop.map", StringComparison.Ordinal) < 0)
      {
        changed = true;
        return BuildDefaultControlSurfaceSettingsXml(acsrfPath);
      }

      string eol = DetectLineEnding(rawXml);
      string nextXml = rawXml;
      changed = false;

      PropListBounds activeBounds = FindMatchingPropListBounds(nextXml, "ActivePluginIDs");
      if (activeBounds != null)
      {
        string inner = activeBounds.SelfClosing
          ? string.Empty
          : nextXml.Substring(activeBounds.StartTagEnd, activeBounds.EndTagStart - activeBounds.StartTagEnd);
        bool hasAlbertId = inner.IndexOf("<ustring>" + ControlSurfacePluginId + "</ustring>", StringComparison.Ordinal) >= 0;
        if (!hasAlbertId)
        {
          int maxIdx = -1;
          Match m = ActivePluginIdxRegex.Match(inner);
          while (m.Success)
          {
            int parsedIdx;
            if (int.TryParse(m.Groups[1].Value, out parsedIdx) && parsedIdx > maxIdx)
            {
              maxIdx = parsedIdx;
            }
            m = m.NextMatch();
          }
          string pairXml = BuildActivePluginPairXml(maxIdx + 1, ControlSurfacePluginId, eol);
          nextXml = InsertIntoPropListBounds(nextXml, activeBounds, pairXml, eol);
          changed = true;
        }
      }
      else
      {
        string section = string.Join(eol, new string[]
        {
          "<prop.pair>",
          "<key>ActivePluginIDs</key>",
          "<prop.list>",
          BuildActivePluginPairXml(0, ControlSurfacePluginId, eol),
          "</prop.list>",
          "</prop.pair>"
        });
        nextXml = InsertRootSection(nextXml, section, eol, ref changed);
      }

      PropListBounds pluginListBounds = FindMatchingPropListBounds(nextXml, "PluginList");
      if (pluginListBounds != null)
      {
        string inner = pluginListBounds.SelfClosing
          ? string.Empty
          : nextXml.Substring(pluginListBounds.StartTagEnd, pluginListBounds.EndTagStart - pluginListBounds.StartTagEnd);
        string lowerInner = inner.ToLowerInvariant();
        bool hasAlbertPath = lowerInner.IndexOf("<key>" + acsrfPath.ToLowerInvariant() + "</key>", StringComparison.Ordinal) >= 0;
        bool hasAlbertId = inner.IndexOf("<ustring>" + ControlSurfacePluginId + "</ustring>", StringComparison.Ordinal) >= 0;
        if (!hasAlbertPath && !hasAlbertId)
        {
          string pairXml = BuildPluginListPairXml(acsrfPath, ControlSurfacePluginId, ControlSurfacePluginName, eol);
          nextXml = InsertIntoPropListBounds(nextXml, pluginListBounds, pairXml, eol);
          changed = true;
        }
        else if (hasAlbertId && !hasAlbertPath)
        {
          string updatedInner = ReplacePluginListKeyRegex.Replace(inner, delegate(Match match)
          {
            return match.Groups[1].Value + "<key>" + acsrfPath + "</key>" + match.Groups[2].Value;
          }, 1);
          if (!string.Equals(updatedInner, inner, StringComparison.Ordinal))
          {
            nextXml = nextXml.Substring(0, pluginListBounds.StartTagEnd) +
                      updatedInner +
                      nextXml.Substring(pluginListBounds.EndTagStart);
            changed = true;
          }
        }
      }
      else
      {
        string section = string.Join(eol, new string[]
        {
          "<prop.pair>",
          "<key>PluginList</key>",
          "<prop.list>",
          BuildPluginListPairXml(acsrfPath, ControlSurfacePluginId, ControlSurfacePluginName, eol),
          "</prop.list>",
          "</prop.pair>"
        });
        nextXml = InsertRootSection(nextXml, section, eol, ref changed);
      }

      return nextXml;
    }

    internal static string RemoveAlbertFromControlSurfaceSettingsXml(string rawXml, out bool changed)
    {
      changed = false;
      if (string.IsNullOrEmpty(rawXml))
      {
        return rawXml;
      }

      string nextXml = rawXml;
      PropListBounds activeBounds = FindMatchingPropListBounds(nextXml, "ActivePluginIDs");
      if (activeBounds != null && !activeBounds.SelfClosing)
      {
        string inner = nextXml.Substring(activeBounds.StartTagEnd, activeBounds.EndTagStart - activeBounds.StartTagEnd);
        string cleanedInner = RemoveActivePairRegex.Replace(inner, string.Empty);
        if (!string.Equals(cleanedInner, inner, StringComparison.Ordinal))
        {
          int seq = 0;
          cleanedInner = ActivePluginIdxRegex.Replace(cleanedInner, delegate(Match m)
          {
            return string.Format("<key>PluginID{0}</key>", seq++);
          });
          nextXml = nextXml.Substring(0, activeBounds.StartTagEnd) +
                    cleanedInner +
                    nextXml.Substring(activeBounds.EndTagStart);
          changed = true;
        }
      }

      PropListBounds pluginListBounds = FindMatchingPropListBounds(nextXml, "PluginList");
      if (pluginListBounds != null && !pluginListBounds.SelfClosing)
      {
        string inner = nextXml.Substring(pluginListBounds.StartTagEnd, pluginListBounds.EndTagStart - pluginListBounds.StartTagEnd);
        string cleanedInner = RemovePluginListPairRegex.Replace(inner, string.Empty);
        if (!string.Equals(cleanedInner, inner, StringComparison.Ordinal))
        {
          nextXml = nextXml.Substring(0, pluginListBounds.StartTagEnd) +
                    cleanedInner +
                    nextXml.Substring(pluginListBounds.EndTagStart);
          changed = true;
        }
      }

      return nextXml;
    }

    // --- Discovery & Inspection Helpers ---

    private static string[] DiscoverPremiereProfileVersions(string premiereAppDataRoot, bool includeDefault27)
    {
      HashSet<string> versions = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
      if (includeDefault27)
      {
        versions.Add("27.0");
      }
      if (Directory.Exists(premiereAppDataRoot))
      {
        string[] dirs = Directory.GetDirectories(premiereAppDataRoot);
        for (int i = 0; i < dirs.Length; i++)
        {
          string name = Path.GetFileName(dirs[i]);
          if (!string.IsNullOrEmpty(name) && VersionDirRegex.IsMatch(name))
          {
            versions.Add(name);
          }
        }
      }
      List<string> list = new List<string>(versions);
      list.Sort(StringComparer.OrdinalIgnoreCase);
      return list.ToArray();
    }

    private static void ProbeBundledControlSurface(EnvironmentStatus status)
    {
      try
      {
        using (Stream zipStream = OpenPayloadStream())
        {
          if (zipStream == null)
          {
            return;
          }
          using (ZipArchive archive = new ZipArchive(zipStream, ZipArchiveMode.Read, false))
          {
            ZipArchiveEntry csEntry = FindEntryIgnoreCase(archive, "controlsurface/" + ControlSurfaceFileName);
            if (csEntry != null)
            {
              status.HasControlSurfacePayload = true;
              using (SHA256 sha = SHA256.Create())
              using (Stream s = csEntry.Open())
              {
                byte[] hash = sha.ComputeHash(s);
                status.BundledCsSha256 = BytesToHexUpper(hash);
              }
              return;
            }

            PayloadManifest manifest = TryReadManifest(archive);
            if (manifest != null && !string.IsNullOrEmpty(manifest.controlSurfaceSha256))
            {
              status.BundledCsSha256 = manifest.controlSurfaceSha256.Trim().ToUpperInvariant();
            }
          }
        }
      }
      catch
      {
        // Best-effort payload probe
      }
    }

    private static bool TryFindFfmpeg(InstallPaths paths, out string location)
    {
      location = null;
      string configPath = Path.Combine(paths.AlbertLocalDataDir, "config.json");
      if (File.Exists(configPath))
      {
        try
        {
          string cfgRaw = ReadUtf8TextWithSharingRetry(configPath);
          string configured = ExtractJsonStringField(cfgRaw, "ffmpegPath");
          if (!string.IsNullOrEmpty(configured) && File.Exists(configured))
          {
            location = Path.GetFullPath(configured);
            return true;
          }
        }
        catch
        {
          // Ignore malformed config.json
        }
      }

      string pathEnv = Environment.GetEnvironmentVariable("PATH");
      if (!string.IsNullOrEmpty(pathEnv))
      {
        string[] dirs = pathEnv.Split(Path.PathSeparator);
        for (int i = 0; i < dirs.Length; i++)
        {
          string d = dirs[i] != null ? dirs[i].Trim().Trim('"') : string.Empty;
          if (string.IsNullOrEmpty(d))
          {
            continue;
          }
          try
          {
            string candidate = Path.Combine(d, "ffmpeg.exe");
            if (File.Exists(candidate))
            {
              location = Path.GetFullPath(candidate);
              return true;
            }
          }
          catch
          {
            // Ignore invalid PATH segment
          }
        }
      }

      string[] commonCandidates = new string[]
      {
        @"C:\ffmpeg\bin\ffmpeg.exe",
        Path.Combine(paths.ProgramFiles, Path.Combine("ffmpeg", Path.Combine("bin", "ffmpeg.exe"))),
        Path.Combine(paths.LocalAppData, Path.Combine("Microsoft", Path.Combine("WinGet", Path.Combine("Links", "ffmpeg.exe")))),
        @"C:\ProgramData\chocolatey\bin\ffmpeg.exe"
      };
      for (int i = 0; i < commonCandidates.Length; i++)
      {
        try
        {
          if (File.Exists(commonCandidates[i]))
          {
            location = Path.GetFullPath(commonCandidates[i]);
            return true;
          }
        }
        catch
        {
          // Ignore invalid path
        }
      }
      return false;
    }

    private static bool CheckUserDataPresent(InstallPaths paths)
    {
      if (!Directory.Exists(paths.AlbertLocalDataDir))
      {
        return false;
      }
      string[] markers = new string[]
      {
        "config.json",
        "valet-profiles.json",
        "Trays",
        "Plates"
      };
      for (int i = 0; i < markers.Length; i++)
      {
        string p = Path.Combine(paths.AlbertLocalDataDir, markers[i]);
        if (File.Exists(p) || Directory.Exists(p))
        {
          return true;
        }
      }
      return false;
    }

    private static string GetOsDisplayName()
    {
      try
      {
        RegistryView view = Environment.Is64BitOperatingSystem ? RegistryView.Registry64 : RegistryView.Default;
        using (RegistryKey hklm = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, view))
        using (RegistryKey key = hklm.OpenSubKey(@"SOFTWARE\Microsoft\Windows NT\CurrentVersion", false))
        {
          if (key != null)
          {
            int buildNumber = 0;
            object buildObj = key.GetValue("CurrentBuildNumber");
            if (buildObj != null)
            {
              int.TryParse(Convert.ToString(buildObj).Trim(), out buildNumber);
            }

            int major = 0;
            object majorObj = key.GetValue("CurrentMajorVersionNumber");
            if (majorObj != null)
            {
              int.TryParse(Convert.ToString(majorObj).Trim(), out major);
            }
            if (major <= 0)
            {
              major = Environment.OSVersion.Version.Major;
            }

            string baseName;
            if (buildNumber >= 22000)
            {
              baseName = "Windows 11";
            }
            else if (major >= 10 || buildNumber >= 10240)
            {
              baseName = "Windows 10";
            }
            else
            {
              return "Windows";
            }

            object displayVerObj = key.GetValue("DisplayVersion");
            if (displayVerObj != null)
            {
              string displayVer = Convert.ToString(displayVerObj).Trim();
              if (!string.IsNullOrEmpty(displayVer) &&
                  displayVer.Length <= 12 &&
                  displayVer.IndexOf(' ') < 0)
              {
                return baseName + " " + displayVer;
              }
            }
            return baseName;
          }
        }
      }
      catch
      {
        // Best effort OS display name lookup
      }
      return "Windows";
    }

    private static int PatchControlSurfaceXmlStep(
      InstallPaths paths,
      Action<InstallStepReport> onProgress,
      Action<string> log,
      int runPercent,
      int donePercent)
    {
      ReportStep(onProgress, "control-surface-xml", "Updating Premiere ControlSurface XML", "Patching ControlSurfaceSettings.xml...", StepState.Running, runPercent);
      int xmlUpdatedCount = 0;
      try
      {
        string[] versions = DiscoverPremiereProfileVersions(paths.PremiereAppDataRoot, true);
        for (int i = 0; i < versions.Length; i++)
        {
          string xmlPath = Path.Combine(paths.PremiereAppDataRoot, Path.Combine(versions[i], Path.Combine("ControlSurface", "ControlSurfaceSettings.xml")));
          bool exists = File.Exists(xmlPath);
          string existing = exists ? File.ReadAllText(xmlPath, Encoding.UTF8) : string.Empty;
          bool changed;
          string patched = PatchControlSurfaceSettingsXml(existing, ControlSurfaceDefaultInstallPath, out changed);
          if (changed || !exists)
          {
            WriteTextAtomicallyUtf8NoBom(xmlPath, patched);
            xmlUpdatedCount++;
            log("Updated ControlSurface XML: " + xmlPath);
          }
        }
        ReportStep(onProgress, "control-surface-xml", "Updating Premiere ControlSurface XML",
          string.Format("Checked {0} profile(s), updated {1}", versions.Length, xmlUpdatedCount), StepState.Done, donePercent);
        return xmlUpdatedCount;
      }
      catch (Exception ex)
      {
        ReportStep(onProgress, "control-surface-xml", "Updating Premiere ControlSurface XML", ex.Message, StepState.Failed, donePercent);
        throw;
      }
    }

    private static void InstallControlSurfaceBinaryCore(
      InstallPaths paths,
      string csStagingTemp,
      string bundledCsSha,
      bool skipUac,
      bool partOfFullInstall,
      Action<InstallStepReport> onProgress,
      Action<string> log,
      int runPercent,
      int donePercent,
      out bool alreadyUpToDate,
      out bool uacDeclined,
      out bool uacFailed,
      out string warningOrError)
    {
      alreadyUpToDate = false;
      uacDeclined = false;
      uacFailed = false;
      warningOrError = null;

      ReportStep(onProgress, "control-surface-bin", "Installing ControlSurface plugin", "Staging ControlSurface binary...", StepState.Running, runPercent);
      try
      {
        // Stage into %LOCALAPPDATA%\Albert\controlsurface\
        Directory.CreateDirectory(paths.ControlSurfaceStageDir);
        string stagedAcsrf = Path.Combine(paths.ControlSurfaceStageDir, ControlSurfaceFileName);
        string stagedPs1 = Path.Combine(paths.ControlSurfaceStageDir, ControlSurfaceInstallScriptName);

        string tempAcsrf = Path.Combine(csStagingTemp, ControlSurfaceFileName);
        if (File.Exists(tempAcsrf))
        {
          CopyFileAtomically(tempAcsrf, stagedAcsrf);
        }
        string tempPs1 = Path.Combine(csStagingTemp, ControlSurfaceInstallScriptName);
        if (File.Exists(tempPs1))
        {
          CopyFileAtomically(tempPs1, stagedPs1);
        }
        SafeDeleteDirectory(csStagingTemp);

        log("Staged ControlSurface binary to: " + stagedAcsrf);

        string existingInstalledSha = File.Exists(paths.ControlSurfaceTargetPath)
          ? TryComputeFileSha256(paths.ControlSurfaceTargetPath)
          : null;

        if (!string.IsNullOrEmpty(existingInstalledSha) &&
            string.Equals(existingInstalledSha, bundledCsSha, StringComparison.OrdinalIgnoreCase))
        {
          alreadyUpToDate = true;
          log("ControlSurface binary already up to date at: " + paths.ControlSurfaceTargetPath);
          ReportStep(onProgress, "control-surface-bin", "Installing ControlSurface plugin", "Already up to date", StepState.Done, donePercent);
        }
        else if (paths.IsSandbox)
        {
          CopyFileAtomically(stagedAcsrf, paths.ControlSurfaceTargetPath);
          string copiedSha = ComputeFileSha256(paths.ControlSurfaceTargetPath);
          if (!string.Equals(copiedSha, bundledCsSha, StringComparison.OrdinalIgnoreCase))
          {
            throw new InvalidDataException("Sandbox ControlSurface SHA-256 verification failed after copy.");
          }
          log("Installed sandbox ControlSurface binary to: " + paths.ControlSurfaceTargetPath);
          ReportStep(onProgress, "control-surface-bin", "Installing ControlSurface plugin", "Installed to sandbox ProgramFiles", StepState.Done, donePercent);
        }
        else if (IsCurrentProcessElevated())
        {
          WaitForPremiereUnlock(2000, log);
          CopyFileAtomically(stagedAcsrf, paths.ControlSurfaceTargetPath);
          string copiedSha = ComputeFileSha256(paths.ControlSurfaceTargetPath);
          if (!string.Equals(copiedSha, bundledCsSha, StringComparison.OrdinalIgnoreCase))
          {
            throw new InvalidDataException("ControlSurface SHA-256 verification failed after copy.");
          }
          log("Installed ControlSurface binary (already elevated) to: " + paths.ControlSurfaceTargetPath);
          ReportStep(onProgress, "control-surface-bin", "Installing ControlSurface plugin", "Installed to Common Plug-ins", StepState.Done, donePercent);
        }
        else if (skipUac)
        {
          warningOrError = partOfFullInstall
            ? string.Format("CEP + UXP succeeded, but Albert_ControlSurface.acsrf still needs Administrator install from {0}.", stagedAcsrf)
            : string.Format("Administrator permission is required to install Albert_ControlSurface.acsrf to {0}. Staged at {1}.", paths.ControlSurfaceTargetPath, stagedAcsrf);
          log("WARNING: " + warningOrError);
          ReportStep(onProgress, "control-surface-bin", "Installing ControlSurface plugin", warningOrError, StepState.Warning, donePercent);
        }
        else
        {
          int uacExit;
          string uacError;
          if (RunElevatedHelper(string.Format("--elevated-cs \"{0}\" \"{1}\"", stagedAcsrf, bundledCsSha), out uacExit, out uacDeclined, out uacError))
          {
            log("Installed ControlSurface binary via UAC elevation to: " + paths.ControlSurfaceTargetPath);
            ReportStep(onProgress, "control-surface-bin", "Installing ControlSurface plugin", "Installed via Administrator elevation", StepState.Done, donePercent);
          }
          else if (uacDeclined)
          {
            warningOrError = partOfFullInstall
              ? string.Format("CEP + UXP succeeded, but UAC elevation was declined. Albert_ControlSurface.acsrf is staged at {0} and still needs Administrator install.", stagedAcsrf)
              : string.Format("UAC elevation was declined. Albert_ControlSurface.acsrf is staged at {0} and still needs Administrator install.", stagedAcsrf);
            log("WARNING: " + warningOrError);
            ReportStep(onProgress, "control-surface-bin", "Installing ControlSurface plugin", warningOrError, StepState.Warning, donePercent);
          }
          else
          {
            uacFailed = true;
            warningOrError = partOfFullInstall
              ? string.Format(
                  "CEP + UXP succeeded, but ControlSurface Admin install failed (exit {0}{1}). Staged at {2}.",
                  uacExit,
                  string.IsNullOrEmpty(uacError) ? string.Empty : ": " + uacError,
                  stagedAcsrf)
              : string.Format(
                  "ControlSurface Admin install failed (exit {0}{1}). Staged at {2}.",
                  uacExit,
                  string.IsNullOrEmpty(uacError) ? string.Empty : ": " + uacError,
                  stagedAcsrf);
            log("WARNING: " + warningOrError);
            ReportStep(onProgress, "control-surface-bin", "Installing ControlSurface plugin", warningOrError,
              partOfFullInstall ? StepState.Warning : StepState.Failed, donePercent);
          }
        }
      }
      catch (Exception ex)
      {
        SafeDeleteDirectory(csStagingTemp);
        ReportStep(onProgress, "control-surface-bin", "Installing ControlSurface plugin", ex.Message, StepState.Failed, donePercent);
        throw;
      }
    }

    private static List<Process> GetRunningPremiereProcesses()
    {
      List<Process> matched = new List<Process>();
      Process[] all = Process.GetProcesses();
      for (int i = 0; i < all.Length; i++)
      {
        Process proc = all[i];
        bool keep = false;
        try
        {
          string name = proc.ProcessName;
          if (!string.IsNullOrEmpty(name) &&
              name.StartsWith("Adobe Premiere Pro", StringComparison.OrdinalIgnoreCase))
          {
            keep = true;
          }
        }
        catch
        {
          keep = false;
        }

        if (keep)
        {
          matched.Add(proc);
        }
        else
        {
          try
          {
            proc.Dispose();
          }
          catch
          {
            // Ignore dispose
          }
        }
      }
      return matched;
    }

    private static List<string> GetRunningPremiereProcessNames()
    {
      List<string> names = new List<string>();
      List<Process> procs = GetRunningPremiereProcesses();
      try
      {
        for (int i = 0; i < procs.Count; i++)
        {
          try
          {
            names.Add(procs[i].ProcessName);
          }
          catch
          {
            // Ignore
          }
        }
      }
      finally
      {
        DisposeProcessList(procs);
      }
      return names;
    }

    private static void DisposeProcessList(List<Process> procs)
    {
      for (int i = 0; i < procs.Count; i++)
      {
        try
        {
          procs[i].Dispose();
        }
        catch
        {
          // Ignore
        }
      }
    }

    // --- UAC / Security / File Helpers ---

    private static bool IsCurrentProcessElevated()
    {
      try
      {
        using (WindowsIdentity id = WindowsIdentity.GetCurrent())
        {
          if (id == null)
          {
            return false;
          }
          WindowsPrincipal principal = new WindowsPrincipal(id);
          return principal.IsInRole(WindowsBuiltInRole.Administrator);
        }
      }
      catch
      {
        return false;
      }
    }

    private static bool RunElevatedHelper(string arguments, out int exitCode, out bool uacDeclined, out string errorMsg)
    {
      exitCode = -1;
      uacDeclined = false;
      errorMsg = null;

      string exePath = null;
      Assembly entryAsm = Assembly.GetEntryAssembly();
      if (entryAsm != null && !string.IsNullOrEmpty(entryAsm.Location))
      {
        exePath = entryAsm.Location;
      }
      if (string.IsNullOrEmpty(exePath))
      {
        try
        {
          exePath = Process.GetCurrentProcess().MainModule.FileName;
        }
        catch
        {
          exePath = null;
        }
      }
      if (string.IsNullOrEmpty(exePath) || !File.Exists(exePath))
      {
        errorMsg = "Could not locate installer executable for UAC elevation.";
        return false;
      }

      try
      {
        ProcessStartInfo psi = new ProcessStartInfo();
        psi.FileName = exePath;
        psi.Arguments = arguments;
        psi.UseShellExecute = true;
        psi.Verb = "runas";
        using (Process proc = Process.Start(psi))
        {
          if (proc == null)
          {
            errorMsg = "Failed to launch elevated helper process.";
            return false;
          }
          proc.WaitForExit();
          exitCode = proc.ExitCode;
          return exitCode == 0;
        }
      }
      catch (Win32Exception ex)
      {
        if (ex.NativeErrorCode == 1223)
        {
          uacDeclined = true;
          errorMsg = "UAC prompt was cancelled by the user.";
          return false;
        }
        errorMsg = ex.Message;
        return false;
      }
      catch (Exception ex)
      {
        errorMsg = ex.Message;
        return false;
      }
    }

    private static void CopyFileAtomically(string srcPath, string destPath)
    {
      string destDir = Path.GetDirectoryName(destPath);
      if (!string.IsNullOrEmpty(destDir))
      {
        Directory.CreateDirectory(destDir);
      }
      string tmpPath = destPath + ".tmp." + Process.GetCurrentProcess().Id;
      string bakPath = destPath + ".bak." + Process.GetCurrentProcess().Id;

      if (File.Exists(tmpPath))
      {
        File.Delete(tmpPath);
      }
      if (File.Exists(bakPath))
      {
        File.Delete(bakPath);
      }

      File.Copy(srcPath, tmpPath, true);
      if (File.Exists(destPath))
      {
        try
        {
          File.Replace(tmpPath, destPath, bakPath, true);
          if (File.Exists(bakPath))
          {
            try
            {
              File.Delete(bakPath);
            }
            catch
            {
              // Ignore stale backup cleanup error
            }
          }
        }
        catch
        {
          if (File.Exists(tmpPath))
          {
            try
            {
              File.Delete(tmpPath);
            }
            catch
            {
              // Ignore
            }
          }
          throw;
        }
      }
      else
      {
        File.Move(tmpPath, destPath);
      }
    }

    private static void WriteTextAtomicallyUtf8NoBom(string destPath, string content)
    {
      string destDir = Path.GetDirectoryName(destPath);
      if (!string.IsNullOrEmpty(destDir))
      {
        Directory.CreateDirectory(destDir);
      }
      string tmpPath = destPath + ".tmp." + Process.GetCurrentProcess().Id;
      File.WriteAllText(tmpPath, content, new UTF8Encoding(false));
      try
      {
        if (File.Exists(destPath))
        {
          File.Replace(tmpPath, destPath, null, true);
        }
        else
        {
          File.Move(tmpPath, destPath);
        }
      }
      catch
      {
        if (File.Exists(tmpPath))
        {
          try
          {
            File.Delete(tmpPath);
          }
          catch
          {
            // Ignore temp cleanup error
          }
        }
        throw;
      }
    }

    private static void SafeDeleteDirectory(string path)
    {
      if (string.IsNullOrEmpty(path) || !Directory.Exists(path))
      {
        return;
      }
      ClearReadOnlyAttributes(path);
      Directory.Delete(path, true);
    }

    private static void ClearReadOnlyAttributes(string dirPath)
    {
      try
      {
        string[] files = Directory.GetFiles(dirPath);
        for (int i = 0; i < files.Length; i++)
        {
          FileAttributes attrs = File.GetAttributes(files[i]);
          if ((attrs & FileAttributes.ReadOnly) != 0)
          {
            File.SetAttributes(files[i], attrs & ~FileAttributes.ReadOnly);
          }
        }
        string[] subdirs = Directory.GetDirectories(dirPath);
        for (int i = 0; i < subdirs.Length; i++)
        {
          ClearReadOnlyAttributes(subdirs[i]);
        }
      }
      catch
      {
        // Best-effort attribute reset before delete
      }
    }

    private static string ComputeFileSha256(string filePath)
    {
      using (SHA256 sha = SHA256.Create())
      using (FileStream fs = new FileStream(filePath, FileMode.Open, FileAccess.Read, FileShare.Read))
      {
        byte[] hash = sha.ComputeHash(fs);
        return BytesToHexUpper(hash);
      }
    }

    private static string TryComputeFileSha256(string filePath)
    {
      try
      {
        return ComputeFileSha256(filePath);
      }
      catch
      {
        return null;
      }
    }

    private static string BytesToHexUpper(byte[] bytes)
    {
      StringBuilder sb = new StringBuilder(bytes.Length * 2);
      for (int i = 0; i < bytes.Length; i++)
      {
        sb.Append(bytes[i].ToString("X2"));
      }
      return sb.ToString();
    }

    private static string ExtractJsonStringField(string json, string fieldName)
    {
      if (string.IsNullOrEmpty(json))
      {
        return null;
      }
      try
      {
        JavaScriptSerializer serializer = new JavaScriptSerializer();
        Dictionary<string, object> dict = serializer.DeserializeObject(json) as Dictionary<string, object>;
        object val;
        if (dict != null && dict.TryGetValue(fieldName, out val) && val != null)
        {
          return Convert.ToString(val);
        }
      }
      catch
      {
        // Ignore parse failure
      }
      return null;
    }

    private static string SerializeJsonPretty(object value)
    {
      JavaScriptSerializer serializer = new JavaScriptSerializer();
      serializer.MaxJsonLength = int.MaxValue;
      string compact = serializer.Serialize(value);
      return FormatJsonString(compact);
    }

    private static string FormatJsonString(string json)
    {
      if (string.IsNullOrEmpty(json))
      {
        return json;
      }
      StringBuilder sb = new StringBuilder(json.Length * 2);
      int indent = 0;
      bool inString = false;
      bool escaped = false;

      for (int i = 0; i < json.Length; i++)
      {
        char ch = json[i];
        if (inString)
        {
          sb.Append(ch);
          if (escaped)
          {
            escaped = false;
          }
          else if (ch == '\\')
          {
            escaped = true;
          }
          else if (ch == '"')
          {
            inString = false;
          }
          continue;
        }

        if (char.IsWhiteSpace(ch))
        {
          continue;
        }

        switch (ch)
        {
          case '"':
            inString = true;
            sb.Append(ch);
            break;
          case '{':
          case '[':
            sb.Append(ch);
            if (i + 1 < json.Length && json[i + 1] != (ch == '{' ? '}' : ']'))
            {
              indent++;
              sb.Append('\n');
              AppendIndent(sb, indent);
            }
            break;
          case '}':
          case ']':
            if (sb.Length > 0 && sb[sb.Length - 1] != (ch == '}' ? '{' : '['))
            {
              indent--;
              sb.Append('\n');
              AppendIndent(sb, indent);
            }
            sb.Append(ch);
            break;
          case ',':
            sb.Append(ch);
            sb.Append('\n');
            AppendIndent(sb, indent);
            break;
          case ':':
            sb.Append(": ");
            break;
          default:
            sb.Append(ch);
            break;
        }
      }
      return sb.ToString();
    }

    private static void AppendIndent(StringBuilder sb, int level)
    {
      for (int i = 0; i < level; i++)
      {
        sb.Append("  ");
      }
    }

    private static string CreateLogFilePath(InstallPaths paths, bool externalToLocalAppData)
    {
      string stamp = DateTime.Now.ToString("yyyyMMdd-HHmmss");
      string fileName = "installer-" + stamp + ".log";
      if (externalToLocalAppData)
      {
        string dir = paths.IsSandbox ? paths.SandboxRoot : Path.GetTempPath();
        return Path.Combine(dir, "albert-uninstall-" + stamp + ".log");
      }
      return Path.Combine(paths.LogsDir, fileName);
    }

    private static Action<string> CreateTimestampedLogger(string logPath, Action<string> onLog, out StreamWriter logWriter)
    {
      StreamWriter writer = OpenLogWriter(logPath);
      logWriter = writer;
      return delegate(string msg)
      {
        string line = string.Format("[{0}] {1}", DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"), msg);
        if (writer != null)
        {
          try
          {
            writer.WriteLine(line);
            writer.Flush();
          }
          catch
          {
            // Ignore log file write error
          }
        }
        SafeLog(onLog, line);
      };
    }

    private static void CloseLogWriter(StreamWriter logWriter)
    {
      if (logWriter != null)
      {
        try
        {
          logWriter.Flush();
          logWriter.Dispose();
        }
        catch
        {
          // Ignore dispose errors
        }
      }
    }

    private static StreamWriter OpenLogWriter(string logPath)
    {
      try
      {
        string dir = Path.GetDirectoryName(logPath);
        if (!string.IsNullOrEmpty(dir))
        {
          Directory.CreateDirectory(dir);
        }
        return new StreamWriter(logPath, true, new UTF8Encoding(false));
      }
      catch
      {
        return null;
      }
    }

    private static void ReportStep(
      Action<InstallStepReport> onProgress,
      string stepId,
      string title,
      string detail,
      StepState state,
      int percent)
    {
      if (onProgress == null)
      {
        return;
      }
      try
      {
        InstallStepReport report = new InstallStepReport();
        report.StepId = stepId;
        report.Title = title;
        report.Detail = detail;
        report.State = state;
        report.Percent = percent;
        onProgress(report);
      }
      catch
      {
        // Never allow UI progress callback exceptions to abort install
      }
    }

    private static void SafeLog(Action<string> log, string message)
    {
      if (log == null)
      {
        return;
      }
      try
      {
        log(message);
      }
      catch
      {
        // Never allow logging callback exceptions to abort install
      }
    }
  }
}
