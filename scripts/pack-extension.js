/**
 * Mert Sözlük — GitHub Release için Tek Adımda Kurulabilir Chrome Eklentisi (.zip) Paketleyici
 * Kullanım:
 *   npm run pack:extension
 *   node scripts/pack-extension.js --api-url=https://mert-sozluk.onrender.com
 */
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

const rootDir = path.resolve(__dirname, '..');
const extDir = path.join(rootDir, 'extension');
const distDir = path.join(rootDir, 'dist');
const outZip = path.join(distDir, 'mert-sozluk-eklenti.zip');

const apiUrlArg = process.argv.find((a) => a.startsWith('--api-url='));
const customApiUrl = apiUrlArg ? apiUrlArg.slice('--api-url='.length).trim().replace(/\/+$/, '') : '';

function main() {
  fs.mkdirSync(distDir, { recursive: true });
  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mert-sozluk-ext-'));

  try {
    const files = fs.readdirSync(extDir);
    for (const file of files) {
      const src = path.join(extDir, file);
      if (!fs.statSync(src).isFile()) continue;
      let content = fs.readFileSync(src, 'utf8');

      // Canlı Render URL'si verildiyse paketlenen eklentinin varsayılan adresi olarak göm
      if (customApiUrl && file === 'background.js') {
        content = content.replace(
          /const DEFAULT_API_BASE = '[^']+';/,
          `const DEFAULT_API_BASE = '${customApiUrl}';`
        );
      }

      fs.writeFileSync(path.join(stageDir, file), content, 'utf8');
    }

    if (fs.existsSync(outZip)) {
      fs.unlinkSync(outZip);
    }

    if (process.platform === 'win32') {
      execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          `Compress-Archive -Path '${stageDir}\\*' -DestinationPath '${outZip}' -Force`
        ],
        { stdio: 'inherit' }
      );
    } else {
      execFileSync('zip', ['-r', outZip, '.'], { cwd: stageDir, stdio: 'inherit' });
    }

    const sizeKb = (fs.statSync(outZip).size / 1024).toFixed(1);
    console.log(
      `[pack:extension] Hazır: ${outZip} (${sizeKb} KB${customApiUrl ? `, varsayılan sunucu: ${customApiUrl}` : ''})`
    );
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true });
  }
}

main();
