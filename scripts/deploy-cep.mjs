import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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

function main() {
  const clientDist = path.join(ROOT, 'dist', 'client', 'index.html');
  const jsxDist = path.join(ROOT, 'dist', 'jsx', 'albert-ppro.jsx');
  const swapScript = path.join(ROOT, 'scripts', 'albert-swap.ps1');
  const pkgJson = path.join(ROOT, 'package.json');
  if (!fs.existsSync(clientDist) || !fs.existsSync(jsxDist) || !fs.existsSync(swapScript) || !fs.existsSync(pkgJson)) {
    throw new Error('Run "npm run build" before deploying CEP bundle (missing build or swap artifacts).');
  }

  const stageDir = path.join(ROOT, 'dist', 'cep-stage');
  populateTarget(stageDir);

  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const cepTarget = path.join(appData, 'Adobe', 'CEP', 'extensions', 'com.albert.premiere');
  populateTarget(cepTarget);

  console.log(`Staged unsigned CEP bundle: ${stageDir}`);
  console.log(`Deployed CEP extension to:  ${cepTarget}`);
}

main();
