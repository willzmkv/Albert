import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_ROOT_DIR = path.resolve(__dirname, '..');

const DEFAULT_CSC_PATH = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';
const FRAMEWORK_DIR = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319';
const WPF_REFERENCES = [
  path.join(FRAMEWORK_DIR, 'WPF', 'PresentationFramework.dll'),
  path.join(FRAMEWORK_DIR, 'WPF', 'PresentationCore.dll'),
  path.join(FRAMEWORK_DIR, 'WPF', 'WindowsBase.dll'),
  path.join(FRAMEWORK_DIR, 'System.Xaml.dll'),
  path.join(FRAMEWORK_DIR, 'System.dll'),
  path.join(FRAMEWORK_DIR, 'System.Core.dll'),
  path.join(FRAMEWORK_DIR, 'System.Drawing.dll'),
  path.join(FRAMEWORK_DIR, 'System.IO.Compression.dll'),
  path.join(FRAMEWORK_DIR, 'System.IO.Compression.FileSystem.dll'),
  path.join(FRAMEWORK_DIR, 'System.Web.Extensions.dll'),
  path.join(FRAMEWORK_DIR, 'System.Xml.dll'),
];

const UXP_REQUIRED_FILES = ['manifest.json', 'index.html', 'index.js'];

export function readPackageVersion(packageJsonPath = path.join(DEFAULT_ROOT_DIR, 'package.json')) {
  if (!fs.existsSync(packageJsonPath)) {
    throw new Error(`Missing package.json: ${packageJsonPath}`);
  }
  const pkg = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
  const version = String(pkg.version || '').trim();
  if (!version) {
    throw new Error('package.json is missing a valid version field');
  }
  return version;
}

export function copyDirRecursive(srcDir, dstDir) {
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const dstPath = path.join(dstDir, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, dstPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

export function collectFilesSorted(baseDir, currentDir = baseDir, acc = []) {
  const entries = fs.readdirSync(currentDir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  for (const entry of entries) {
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      collectFilesSorted(baseDir, fullPath, acc);
    } else if (entry.isFile()) {
      const relPosix = path.relative(baseDir, fullPath).replace(/\\/g, '/');
      acc.push({ fullPath, relPosix });
    }
  }
  return acc;
}

export function addDirToZip(zip, baseDir) {
  for (const item of collectFilesSorted(baseDir)) {
    zip.file(item.relPosix, fs.readFileSync(item.fullPath));
  }
}

export function computeBufferSha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex').toLowerCase();
}

export function resolveControlSurfaceFiles(options = {}) {
  const rootDir = options.rootDir || DEFAULT_ROOT_DIR;
  const installerSrc =
    options.controlSurfaceInstallerPath ||
    path.join(rootDir, 'native', 'control-surface', 'install-control-surface.ps1');

  let acsrfPath = null;
  if (options.controlSurfaceAcsrfPath === null || options.controlSurfaceAcsrfPath === false) {
    acsrfPath = null;
  } else if (typeof options.controlSurfaceAcsrfPath === 'string' && options.controlSurfaceAcsrfPath.trim()) {
    const explicitPath = path.resolve(options.controlSurfaceAcsrfPath);
    if (!fs.existsSync(explicitPath)) {
      throw new Error(`Explicit controlSurfaceAcsrfPath not found: ${explicitPath}`);
    }
    acsrfPath = explicitPath;
  } else {
    const builtPath = path.join(
      rootDir,
      'native',
      'control-surface',
      'build',
      'Release',
      'Albert_ControlSurface.acsrf',
    );
    const localAppData =
      options.localAppDataDir !== undefined ? options.localAppDataDir : process.env.LOCALAPPDATA || '';
    const fallbackPath = localAppData
      ? path.join(localAppData, 'Albert', 'controlsurface', 'Albert_ControlSurface.acsrf')
      : '';

    if (fs.existsSync(builtPath)) {
      acsrfPath = builtPath;
    } else if (fallbackPath && fs.existsSync(fallbackPath)) {
      console.log(`[build-installer] Using fallback ControlSurface binary: ${fallbackPath}`);
      acsrfPath = fallbackPath;
    } else {
      console.log(
        '[build-installer] Notice: Albert_ControlSurface.acsrf not found in native build or %LOCALAPPDATA% fallback; omitting controlsurface/ from bundle.',
      );
      acsrfPath = null;
    }
  }

  return {
    acsrfPath,
    installerPath: acsrfPath && fs.existsSync(installerSrc) ? installerSrc : null,
  };
}

export function stageReleaseFiles(options = {}) {
  const rootDir = options.rootDir || DEFAULT_ROOT_DIR;
  const packageJsonPath = options.packageJsonPath || path.join(rootDir, 'package.json');
  const version = options.version ? String(options.version).trim() : readPackageVersion(packageJsonPath);
  const releaseDir = options.releaseDir || path.join(rootDir, 'dist', 'release');
  const stageDir = options.stageDir || path.join(releaseDir, 'payload-stage');

  const manifestSrc = options.manifestXmlPath || path.join(rootDir, 'CSXS', 'manifest.xml');
  const clientDistSrc = options.clientDistDir || path.join(rootDir, 'dist', 'client');
  const jsxDistSrc = options.jsxFilePath || path.join(rootDir, 'dist', 'jsx', 'albert-ppro.jsx');
  const swapScriptSrc = options.swapScriptPath || path.join(rootDir, 'scripts', 'albert-swap.ps1');
  const uxpBridgeDir = options.uxpBridgeDir || path.join(rootDir, 'uxp-bridge');

  for (const reqPath of [manifestSrc, clientDistSrc, jsxDistSrc, swapScriptSrc, packageJsonPath, uxpBridgeDir]) {
    if (!fs.existsSync(reqPath)) {
      throw new Error(`Missing required build/package input: ${reqPath}`);
    }
  }

  for (const uxpFile of UXP_REQUIRED_FILES) {
    const fullUxpFile = path.join(uxpBridgeDir, uxpFile);
    if (!fs.existsSync(fullUxpFile)) {
      throw new Error(`Missing required UXP bridge file: ${fullUxpFile}`);
    }
  }

  fs.rmSync(stageDir, { recursive: true, force: true });
  fs.mkdirSync(stageDir, { recursive: true });

  fs.mkdirSync(path.join(stageDir, 'CSXS'), { recursive: true });
  fs.copyFileSync(manifestSrc, path.join(stageDir, 'CSXS', 'manifest.xml'));
  copyDirRecursive(clientDistSrc, path.join(stageDir, 'client'));
  fs.mkdirSync(path.join(stageDir, 'jsx'), { recursive: true });
  fs.copyFileSync(jsxDistSrc, path.join(stageDir, 'jsx', 'albert-ppro.jsx'));
  fs.mkdirSync(path.join(stageDir, 'scripts'), { recursive: true });
  fs.copyFileSync(swapScriptSrc, path.join(stageDir, 'scripts', 'albert-swap.ps1'));
  fs.copyFileSync(packageJsonPath, path.join(stageDir, 'package.json'));

  const stagedUxpDir = path.join(stageDir, 'uxp-bridge');
  fs.mkdirSync(stagedUxpDir, { recursive: true });
  for (const uxpFile of UXP_REQUIRED_FILES) {
    fs.copyFileSync(path.join(uxpBridgeDir, uxpFile), path.join(stagedUxpDir, uxpFile));
  }

  const csFiles = resolveControlSurfaceFiles({
    rootDir,
    controlSurfaceAcsrfPath: options.controlSurfaceAcsrfPath,
    controlSurfaceInstallerPath: options.controlSurfaceInstallerPath,
    localAppDataDir: options.localAppDataDir,
  });

  if (csFiles.acsrfPath) {
    const stagedCsDir = path.join(stageDir, 'controlsurface');
    fs.mkdirSync(stagedCsDir, { recursive: true });
    fs.copyFileSync(csFiles.acsrfPath, path.join(stagedCsDir, 'Albert_ControlSurface.acsrf'));
    if (csFiles.installerPath) {
      fs.copyFileSync(csFiles.installerPath, path.join(stagedCsDir, 'install-control-surface.ps1'));
    }
  }

  // Validate CSXS manifest and offline HTML invariants
  const stagedManifest = fs.readFileSync(path.join(stageDir, 'CSXS', 'manifest.xml'), 'utf8');
  if (!/ExtensionBundleId\s*=\s*["']com\.albert\.premiere["']/.test(stagedManifest)) {
    throw new Error('CSXS/manifest.xml must specify ExtensionBundleId="com.albert.premiere"');
  }
  if (/<ScriptPath>/i.test(stagedManifest)) {
    throw new Error('CSXS/manifest.xml must NOT contain <ScriptPath>');
  }

  const clientHtmlPath = path.join(stageDir, 'client', 'index.html');
  if (!fs.existsSync(clientHtmlPath)) {
    throw new Error('Staged client/index.html missing');
  }
  const clientHtml = fs.readFileSync(clientHtmlPath, 'utf8');
  if (/https?:\/\//i.test(clientHtml)) {
    throw new Error('Staged client/index.html contains http:// or https:// reference (offline bundle required)');
  }

  const uxpHtmlPath = path.join(stagedUxpDir, 'index.html');
  if (!fs.existsSync(uxpHtmlPath)) {
    throw new Error('Staged uxp-bridge/index.html missing');
  }
  const uxpHtml = fs.readFileSync(uxpHtmlPath, 'utf8');
  if (/https?:\/\//i.test(uxpHtml)) {
    throw new Error(
      'Staged uxp-bridge/index.html contains http:// or https:// reference (offline bundle required)',
    );
  }

  return {
    version,
    stageDir,
    hasControlSurface: Boolean(csFiles.acsrfPath),
  };
}

export async function buildReleasePayloadZip(options = {}) {
  const rootDir = options.rootDir || DEFAULT_ROOT_DIR;
  const releaseDir = options.releaseDir || path.join(rootDir, 'dist', 'release');
  const stageDir = options.stageDir || path.join(releaseDir, 'payload-stage');
  const outZipPath = options.outZipPath || path.join(releaseDir, 'AlbertPayload.zip');

  const staged = stageReleaseFiles({
    ...options,
    rootDir,
    releaseDir,
    stageDir,
  });

  const filesMap = {};
  for (const item of collectFilesSorted(stageDir)) {
    if (item.relPosix === 'payload-manifest.json') continue;
    filesMap[item.relPosix] = computeBufferSha256(fs.readFileSync(item.fullPath));
  }

  const controlSurfaceSha256 = filesMap['controlsurface/Albert_ControlSurface.acsrf'] || '';
  const payloadManifest = {
    version: staged.version,
    generatedAt: new Date().toISOString(),
    controlSurfaceSha256,
    files: filesMap,
  };

  fs.writeFileSync(
    path.join(stageDir, 'payload-manifest.json'),
    `${JSON.stringify(payloadManifest, null, 2)}\n`,
    'utf8',
  );

  const zip = new JSZip();
  addDirToZip(zip, stageDir);

  const zipBuffer = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 9 },
  });

  fs.mkdirSync(path.dirname(outZipPath), { recursive: true });
  fs.writeFileSync(outZipPath, zipBuffer);

  return {
    version: staged.version,
    stageDir,
    zipPath: outZipPath,
    zipBuffer,
    zipSha256: computeBufferSha256(zipBuffer),
    manifest: payloadManifest,
    controlSurfaceSha256,
  };
}

export function compileAlbertInstaller(options = {}) {
  const rootDir = options.rootDir || DEFAULT_ROOT_DIR;
  const installerDir = options.installerDir || path.join(rootDir, 'installer');
  const releaseDir = options.releaseDir || path.join(rootDir, 'dist', 'release');
  const packageJsonPath = options.packageJsonPath || path.join(rootDir, 'package.json');
  const version = options.version ? String(options.version).trim() : readPackageVersion(packageJsonPath);
  const cscPath = options.cscPath || process.env.ALBERT_CSC_PATH || DEFAULT_CSC_PATH;
  const payloadZipPath = options.payloadZipPath || path.join(releaseDir, 'AlbertPayload.zip');
  const outExePath = options.outExePath || path.join(releaseDir, `Albert-Setup-${version}.exe`);

  const appCs = path.join(installerDir, 'App.cs');
  const windowCs = path.join(installerDir, 'InstallerWindow.cs');
  const coreCs = path.join(installerDir, 'InstallerCore.cs');
  const appManifest = path.join(installerDir, 'app.manifest');
  const iconPath = path.join(installerDir, 'albert-setup.ico');

  for (const reqFile of [cscPath, appCs, windowCs, coreCs, appManifest, payloadZipPath]) {
    if (!fs.existsSync(reqFile)) {
      throw new Error(`Missing required installer compilation input: ${reqFile}`);
    }
  }

  for (const refDll of WPF_REFERENCES) {
    if (!fs.existsSync(refDll)) {
      throw new Error(`Missing .NET Framework reference assembly: ${refDll}`);
    }
  }

  fs.mkdirSync(path.dirname(outExePath), { recursive: true });

  const args = [
    '/nologo',
    '/target:winexe',
    '/platform:x64',
    '/optimize+',
    '/utf8output',
    `/win32manifest:${appManifest}`,
  ];

  if (fs.existsSync(iconPath)) {
    args.push(`/win32icon:${iconPath}`);
  }

  args.push(`/resource:${payloadZipPath},AlbertPayload.zip`);
  args.push(`/out:${outExePath}`);

  for (const refDll of WPF_REFERENCES) {
    args.push(`/reference:${refDll}`);
  }

  args.push(appCs, windowCs, coreCs);

  execFileSync(cscPath, args, {
    cwd: rootDir,
    stdio: 'inherit',
  });

  if (!fs.existsSync(outExePath)) {
    throw new Error(`csc.exe completed but did not produce ${outExePath}`);
  }

  const exeBytes = fs.readFileSync(outExePath);
  const sha256 = computeBufferSha256(exeBytes);
  const exeName = path.basename(outExePath);
  const shaPath = `${outExePath}.sha256`;
  fs.writeFileSync(shaPath, `${sha256}  ${exeName}\n`, 'utf8');

  return {
    version,
    exePath: outExePath,
    shaPath,
    sha256,
    sizeBytes: exeBytes.length,
  };
}

async function main() {
  const skipBuild = process.argv.includes('--skip-build');
  if (!skipBuild) {
    console.log('[build-installer] Running npm run build...');
    execSync('npm run build', { cwd: DEFAULT_ROOT_DIR, stdio: 'inherit' });
  }

  const payload = await buildReleasePayloadZip({ rootDir: DEFAULT_ROOT_DIR });
  console.log(
    `[build-installer] Payload ZIP: ${payload.zipPath} (${payload.zipBuffer.length} bytes, ${Object.keys(payload.manifest.files).length} files)`,
  );

  const installer = compileAlbertInstaller({
    rootDir: DEFAULT_ROOT_DIR,
    version: payload.version,
    payloadZipPath: payload.zipPath,
  });
  console.log(`[build-installer] Installer EXE: ${installer.exePath} (${installer.sizeBytes} bytes)`);
  console.log(`[build-installer] Installer SHA-256: ${installer.sha256}`);
  console.log(`[build-installer] Installer Sidecar: ${installer.shaPath}`);
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isEntrypoint) {
  main().catch((err) => {
    console.error('[build-installer] Failed:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
