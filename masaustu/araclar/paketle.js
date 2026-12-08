// Windows (64 bit) için taşınabilir klasör hazırlar: dist/Farabi Servis Takip-win32-x64/
'use strict';
const path = require('path');
const fs = require('fs');
const { packager } = require('@electron/packager');

(async () => {
  const kok = path.join(__dirname, '..');
  const simge = path.join(kok, 'simge.ico');
  const yollar = await packager({
    dir: kok,
    out: path.join(kok, 'dist'),
    platform: 'win32',
    arch: 'x64',
    overwrite: true,
    asar: true,
    prune: true,
    name: 'Farabi Servis Takip',
    executableName: 'Farabi Servis Takip',
    icon: fs.existsSync(simge) ? simge : undefined,
    appCopyright: 'Kişisel kullanım',
    win32metadata: { CompanyName: 'Kişisel', FileDescription: 'Farabi Servis Takip', ProductName: 'Farabi Servis Takip' },
    ignore: [/^\/dist($|\/)/, /^\/testler($|\/)/, /^\/araclar($|\/)/, /^\/ekran-test\.png$/, /^\/simge\.ico$/],
  });
  console.log('Hazır:', yollar.join(', '));
})().catch(e => { console.error(e); process.exit(1); });
