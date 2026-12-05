import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

function copyDirRecursive(srcDir, dstDir) {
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

function addDirToZip(zip, baseDir, currentDir = baseDir) {
  for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
    const fullPath = path.join(currentDir, entry.name);
    const relPath = path.relative(baseDir, fullPath).replace(/\\/g, '/');
    if (entry.isDirectory()) {
      addDirToZip(zip, baseDir, fullPath);
    } else if (entry.isFile()) {
      zip.file(relPath, fs.readFileSync(fullPath));
    }
  }
}

async function main() {
  const skipBuild = process.argv.includes('--skip-build');
  if (!skipBuild) {
    console.log('[pack] Running npm run build...');
    execSync('npm run build', { cwd: rootDir, stdio: 'inherit' });
  }

  const pkgPath = path.join(rootDir, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const version = String(pkg.version || '').trim();
  if (!version) {
    throw new Error('package.json is missing a valid version field');
  }

  const releaseDir = path.join(rootDir, 'dist', 'release');
  const stageDir = path.join(releaseDir, 'stage');
  fs.rmSync(stageDir, { recursive: true, force: true });
  fs.mkdirSync(stageDir, { recursive: true });

  const manifestSrc = path.join(rootDir, 'CSXS', 'manifest.xml');
  const clientDistSrc = path.join(rootDir, 'dist', 'client');
  const jsxDistSrc = path.join(rootDir, 'dist', 'jsx', 'albert-ppro.jsx');
  const swapScriptSrc = path.join(rootDir, 'scripts', 'albert-swap.ps1');

  for (const reqPath of [manifestSrc, clientDistSrc, jsxDistSrc, swapScriptSrc, pkgPath]) {
    if (!fs.existsSync(reqPath)) {
      throw new Error(`Missing required build/package input: ${reqPath}`);
    }
  }

  fs.mkdirSync(path.join(stageDir, 'CSXS'), { recursive: true });
  fs.copyFileSync(manifestSrc, path.join(stageDir, 'CSXS', 'manifest.xml'));
  copyDirRecursive(clientDistSrc, path.join(stageDir, 'client'));
  fs.mkdirSync(path.join(stageDir, 'jsx'), { recursive: true });
  fs.copyFileSync(jsxDistSrc, path.join(stageDir, 'jsx', 'albert-ppro.jsx'));
  fs.mkdirSync(path.join(stageDir, 'scripts'), { recursive: true });
  fs.copyFileSync(swapScriptSrc, path.join(stageDir, 'scripts', 'albert-swap.ps1'));
  fs.copyFileSync(pkgPath, path.join(stageDir, 'package.json'));

  const stagedManifest = fs.readFileSync(path.join(stageDir, 'CSXS', 'manifest.xml'), 'utf8');
  if (!/ExtensionBundleId\s*=\s*["']com\.albert\.premiere["']/.test(stagedManifest)) {
    throw new Error('CSXS/manifest.xml must specify ExtensionBundleId="com.albert.premiere"');
  }
  if (/<ScriptPath>/i.test(stagedManifest)) {
    throw new Error('CSXS/manifest.xml must NOT contain <ScriptPath>');
  }

  const stagedHtmlPath = path.join(stageDir, 'client', 'index.html');
  if (!fs.existsSync(stagedHtmlPath)) {
    throw new Error('Staged client/index.html missing');
  }
  const stagedHtml = fs.readFileSync(stagedHtmlPath, 'utf8');
  if (/https?:\/\//i.test(stagedHtml)) {
    throw new Error('Staged client/index.html contains http:// or https:// reference (offline bundle required)');
  }

  const zip = new JSZip();
  addDirToZip(zip, stageDir);

  const zipName = `Albert-${version}.zip`;
  const zipPath = path.join(releaseDir, zipName);
  const zipBuffer = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 9 },
  });
  fs.writeFileSync(zipPath, zipBuffer);

  const sha256 = crypto.createHash('sha256').update(zipBuffer).digest('hex').toLowerCase();
  const shaPath = `${zipPath}.sha256`;
  fs.writeFileSync(shaPath, `${sha256}  ${zipName}\n`, 'utf8');

  const manifestOut = {
    version,
    releasedAt: new Date().toISOString(),
    notes: [`Albert ${version} release bundle.`],
    minHostVersion: '22.0',
    packageUrl: `https://github.com/willzmkv/Albert/releases/download/v${version}/${zipName}`,
    sha256,
  };
  const updateJsonPath = path.join(releaseDir, 'albert-update.json');
  fs.writeFileSync(updateJsonPath, `${JSON.stringify(manifestOut, null, 2)}\n`, 'utf8');

  console.log(`[pack] Version: ${version}`);
  console.log(`[pack] ZIP: ${zipPath} (${zipBuffer.length} bytes)`);
  console.log(`[pack] SHA-256: ${sha256}`);
  console.log(`[pack] Sidecar: ${shaPath}`);
  console.log(`[pack] Update manifest: ${updateJsonPath}`);
}

main().catch((err) => {
  console.error('[pack] Failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
