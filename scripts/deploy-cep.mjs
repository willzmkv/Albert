import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { transformSync as esbuildTransformSync } from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function copyDirRecursive(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function populateTarget(targetDir) {
  let preservedVendor = null;
  const vendorDir = path.join(targetDir, 'vendor');
  if (fs.existsSync(vendorDir)) {
    preservedVendor = path.join(
      os.tmpdir(),
      `albert-deploy-vendor-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    );
    copyDirRecursive(vendorDir, preservedVendor);
  }

  if (fs.existsSync(targetDir)) {
    fs.rmSync(targetDir, { recursive: true, force: true });
  }
  fs.mkdirSync(path.join(targetDir, 'CSXS'), { recursive: true });
  fs.mkdirSync(path.join(targetDir, 'client'), { recursive: true });
  fs.mkdirSync(path.join(targetDir, 'jsx'), { recursive: true });
  fs.mkdirSync(path.join(targetDir, 'scripts'), { recursive: true });

  fs.copyFileSync(
    path.join(ROOT, 'CSXS', 'manifest.xml'),
    path.join(targetDir, 'CSXS', 'manifest.xml'),
  );
  copyDirRecursive(path.join(ROOT, 'dist', 'client'), path.join(targetDir, 'client'));
  fs.copyFileSync(
    path.join(ROOT, 'dist', 'jsx', 'albert-ppro.jsx'),
    path.join(targetDir, 'jsx', 'albert-ppro.jsx'),
  );
  fs.copyFileSync(
    path.join(ROOT, 'scripts', 'albert-swap.ps1'),
    path.join(targetDir, 'scripts', 'albert-swap.ps1'),
  );
  fs.copyFileSync(path.join(ROOT, 'package.json'), path.join(targetDir, 'package.json'));

  if (preservedVendor) {
    copyDirRecursive(preservedVendor, path.join(targetDir, 'vendor'));
    fs.rmSync(preservedVendor, { recursive: true, force: true });
  }

  // Verify manifest paths and offline invariant
  const required = [
    path.join(targetDir, 'CSXS', 'manifest.xml'),
    path.join(targetDir, 'client', 'index.html'),
    path.join(targetDir, 'jsx', 'albert-ppro.jsx'),
    path.join(targetDir, 'scripts', 'albert-swap.ps1'),
    path.join(targetDir, 'package.json'),
  ];
  for (const file of required) {
    if (!fs.existsSync(file)) {
      throw new Error(`Missing deployed artifact: ${file}`);
    }
  }

  const indexHtml = fs.readFileSync(path.join(targetDir, 'client', 'index.html'), 'utf8');
  if (/https?:\/\//i.test(indexHtml)) {
    throw new Error('Offline check failed: remote http/https URL found in client/index.html');
  }
}

const DEFAULT_DEBUG_PORT = 8099;

/**
 * Dev-only: lets Chrome DevTools / CDP attach to the panel at http://localhost:<port>
 * (screenshots, DOM inspection, console). Written to the live extension folder only,
 * never to the staged or packaged bundle. Set ALBERT_NO_DEBUG_PORT=1 to skip it.
 */
function writeDebugPortFile(targetDir) {
  if (process.env.ALBERT_NO_DEBUG_PORT === '1') return null;
  const port = Number.parseInt(process.env.ALBERT_DEBUG_PORT ?? '', 10) || DEFAULT_DEBUG_PORT;
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<ExtensionList>
  <Extension Id="com.albert.premiere.panel">
    <HostList>
      <Host Name="PPRO" Port="${port}"/>
    </HostList>
  </Extension>
</ExtensionList>
`;
  fs.writeFileSync(path.join(targetDir, '.debug'), xml, 'utf8');
  return port;
}

const UXP_REQUIRED_FILES = ['manifest.json', 'index.html', 'index.js'];

function populateUxpTarget(srcDir, targetDir) {
  if (fs.existsSync(targetDir)) {
    fs.rmSync(targetDir, { recursive: true, force: true });
  }
  fs.mkdirSync(targetDir, { recursive: true });
  for (const fileName of UXP_REQUIRED_FILES) {
    const srcFile = path.join(srcDir, fileName);
    if (!fs.existsSync(srcFile)) {
      throw new Error(`Missing UXP bridge source file: ${srcFile}`);
    }
    fs.copyFileSync(srcFile, path.join(targetDir, fileName));
  }

  for (const fileName of UXP_REQUIRED_FILES) {
    const deployedFile = path.join(targetDir, fileName);
    if (!fs.existsSync(deployedFile)) {
      throw new Error(`Missing deployed UXP artifact: ${deployedFile}`);
    }
  }

  const uxpHtml = fs.readFileSync(path.join(targetDir, 'index.html'), 'utf8');
  if (/https?:\/\//i.test(uxpHtml)) {
    throw new Error('Offline check failed: remote http/https URL found in uxp-bridge/index.html');
  }
}

function ensureUxpPremierePluginsInfo(appData) {
  const pluginsInfoDir = path.join(appData, 'Adobe', 'UXP', 'PluginsInfo', 'v1');
  const pluginsInfoPath = path.join(pluginsInfoDir, 'premierepro.json');
  fs.mkdirSync(pluginsInfoDir, { recursive: true });

  const albertEntry = {
    hostMinVersion: '25.0.0',
    name: 'Albert',
    path: '$localPlugins\\External\\com.albert.bridge_0.1.0',
    pluginId: 'com.albert.bridge',
    status: 'enabled',
    type: 'uxp',
    versionString: '0.1.0',
  };

  let doc = { plugins: [albertEntry] };
  if (fs.existsSync(pluginsInfoPath)) {
    const raw = fs.readFileSync(pluginsInfoPath, 'utf8').replace(/^\uFEFF/, '');
    if (raw.trim()) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const idx = parsed.findIndex((item) => item && item.pluginId === 'com.albert.bridge');
        if (idx >= 0) {
          parsed[idx] = { ...parsed[idx], ...albertEntry };
        } else {
          parsed.push(albertEntry);
        }
        doc = parsed;
      } else if (parsed && typeof parsed === 'object') {
        const list = Array.isArray(parsed.plugins) ? [...parsed.plugins] : [];
        const idx = list.findIndex((item) => item && item.pluginId === 'com.albert.bridge');
        if (idx >= 0) {
          list[idx] = { ...list[idx], ...albertEntry };
        } else {
          list.push(albertEntry);
        }
        doc = { ...parsed, plugins: list };
      }
    }
  }

  fs.writeFileSync(pluginsInfoPath, JSON.stringify(doc, null, 2), 'utf8');
  return pluginsInfoPath;
}

function loadControlSurfaceXmlHelper(rootDir) {
  const tsPath = path.join(rootDir, 'src', 'shared', 'controlSurfaceXml.ts');
  const transformed = esbuildTransformSync(fs.readFileSync(tsPath, 'utf8'), {
    loader: 'ts',
    format: 'cjs',
  });
  const mod = { exports: {} };
  vm.runInNewContext(transformed.code, { module: mod, exports: mod.exports });
  return mod.exports;
}

function ensureControlSurfaceDeploy(rootDir, appData) {
  const xmlHelper = loadControlSurfaceXmlHelper(rootDir);
  const installPath = xmlHelper.ALBERT_CONTROL_SURFACE_DEFAULT_INSTALL_PATH;
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const stageCsDir = path.join(localAppData, 'Albert', 'controlsurface');
  const distCsDir = path.join(rootDir, 'dist', 'controlsurface');
  const builtAcsrf = path.join(rootDir, 'native', 'control-surface', 'build', 'Release', 'Albert_ControlSurface.acsrf');
  const installerSrc = path.join(rootDir, 'native', 'control-surface', 'install-control-surface.ps1');

  let stagedAcsrf = '';
  let stagedInstaller = '';
  let workspaceInstaller = fs.existsSync(installerSrc) ? installerSrc : '';
  if (fs.existsSync(builtAcsrf)) {
    const builtHash = crypto.createHash('sha256').update(fs.readFileSync(builtAcsrf)).digest('hex').toUpperCase();
    fs.mkdirSync(stageCsDir, { recursive: true });
    fs.mkdirSync(distCsDir, { recursive: true });
    stagedAcsrf = path.join(stageCsDir, 'Albert_ControlSurface.acsrf');
    fs.copyFileSync(builtAcsrf, stagedAcsrf);
    fs.copyFileSync(builtAcsrf, path.join(distCsDir, 'Albert_ControlSurface.acsrf'));
    if (fs.existsSync(installerSrc)) {
      stagedInstaller = path.join(stageCsDir, 'install-control-surface.ps1');
      fs.copyFileSync(installerSrc, stagedInstaller);
      workspaceInstaller = path.join(distCsDir, 'install-control-surface.ps1');
      fs.copyFileSync(installerSrc, workspaceInstaller);
    }
    try {
      fs.mkdirSync(path.dirname(installPath), { recursive: true });
      fs.copyFileSync(builtAcsrf, installPath);
      console.log(`Installed ControlSurface to:  ${installPath} (SHA256=${builtHash.slice(0, 12)})`);
    } catch {
      let installedHash = '';
      if (fs.existsSync(installPath)) {
        try {
          installedHash = crypto.createHash('sha256').update(fs.readFileSync(installPath)).digest('hex').toUpperCase();
        } catch {
          installedHash = 'UNREADABLE';
        }
      }
      console.log(`Staged ControlSurface binary: ${path.join(distCsDir, 'Albert_ControlSurface.acsrf')} (needs Admin copy to Common\\Plug-ins\\ControlSurface)`);
      if (!installedHash) {
        console.warn(`[WARN] ControlSurface NOT installed at ${installPath}. Run ${workspaceInstaller} as Admin.`);
      } else if (installedHash !== builtHash) {
        console.warn(
          `[WARN] Installed ControlSurface at ${installPath} is STALE (installed=${installedHash.slice(0, 12)}, built=${builtHash.slice(0, 12)}). Run ${workspaceInstaller} as Admin with Premiere closed.`
        );
      }
    }
  }

  const premiereAppDataRoot = path.join(appData, 'Adobe', 'Premiere Pro');
  const versions = new Set(['27.0']);
  if (fs.existsSync(premiereAppDataRoot)) {
    for (const entry of fs.readdirSync(premiereAppDataRoot, { withFileTypes: true })) {
      if (entry.isDirectory() && /^\d+\.\d+$/.test(entry.name)) {
        versions.add(entry.name);
      }
    }
  }

  for (const version of Array.from(versions).sort()) {
    const xmlPath = path.join(premiereAppDataRoot, version, 'ControlSurface', 'ControlSurfaceSettings.xml');
    const existing = fs.existsSync(xmlPath) ? fs.readFileSync(xmlPath, 'utf8') : '';
    const patched = xmlHelper.patchControlSurfaceSettingsXml(existing, installPath);
    if (patched.changed || !fs.existsSync(xmlPath)) {
      fs.mkdirSync(path.dirname(xmlPath), { recursive: true });
      const tmpXmlPath = `${xmlPath}.tmp.${process.pid}`;
      fs.writeFileSync(tmpXmlPath, patched.xml, 'utf8');
      fs.renameSync(tmpXmlPath, xmlPath);
      console.log(`Updated ControlSurface XML: ${xmlPath}`);
    }
  }
  return { stagedAcsrf, stagedInstaller };
}

function main() {
  const clientDist = path.join(ROOT, 'dist', 'client', 'index.html');
  const jsxDist = path.join(ROOT, 'dist', 'jsx', 'albert-ppro.jsx');
  const swapScript = path.join(ROOT, 'scripts', 'albert-swap.ps1');
  const pkgJson = path.join(ROOT, 'package.json');
  const uxpSrcDir = path.join(ROOT, 'uxp-bridge');
  if (!fs.existsSync(clientDist) || !fs.existsSync(jsxDist) || !fs.existsSync(swapScript) || !fs.existsSync(pkgJson)) {
    throw new Error('Run "npm run build" before deploying CEP bundle (missing build or swap artifacts).');
  }

  const stageDir = path.join(ROOT, 'dist', 'cep-stage');
  populateTarget(stageDir);

  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const cepTarget = path.join(appData, 'Adobe', 'CEP', 'extensions', 'com.albert.premiere');
  populateTarget(cepTarget);
  const debugPort = writeDebugPortFile(cepTarget);

  const uxpStageDir = path.join(ROOT, 'dist', 'uxp-stage');
  populateUxpTarget(uxpSrcDir, uxpStageDir);
  const uxpTarget = path.join(appData, 'Adobe', 'UXP', 'Plugins', 'External', 'com.albert.bridge_0.1.0');
  populateUxpTarget(uxpSrcDir, uxpTarget);
  const pluginsInfoPath = ensureUxpPremierePluginsInfo(appData);
  ensureControlSurfaceDeploy(ROOT, appData);

  console.log(`Staged unsigned CEP bundle: ${stageDir}`);
  console.log(`Deployed CEP extension to:  ${cepTarget}`);
  if (debugPort) {
    console.log(`CEP debug port:             http://localhost:${debugPort} (restart the panel to apply)`);
  }
  console.log(`Staged UXP bridge bundle:   ${uxpStageDir}`);
  console.log(`Deployed UXP bridge to:     ${uxpTarget}`);
  console.log(`Updated UXP PluginsInfo:    ${pluginsInfoPath}`);
}

main();
