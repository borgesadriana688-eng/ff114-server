const fs = require('fs');

const files = {
  '1.62': 'C:/Users/Gael1/Downloads/1.62.2_decompiled/assets/bin/Data/Managed/Metadata/global-metadata.dat',
  '1.43': 'C:/Users/Gael1/Downloads/1.43.0_decompiled/assets/bin/Data/Managed/Metadata/global-metadata.dat'
};

for (const [ver, path] of Object.entries(files)) {
  const buf = fs.readFileSync(path);
  const str = buf.toString('utf8');
  console.log(`\n=== ${ver} (${buf.length} bytes) ===`);

  // URLs
  const re = /https?:\/\/[a-zA-Z0-9.\-\/]+/g;
  let m;
  const urls = new Set();
  while ((m = re.exec(str)) !== null) urls.add(m[0]);
  console.log('\nURLs:');
  [...urls].sort().forEach(u => console.log('  ' + u));

  // HttpVerInfo fields
  const idx = str.indexOf('is_server_open');
  if (idx !== -1) {
    let s = Math.max(0, idx - 300);
    let e = Math.min(str.length, idx + 300);
    console.log('\nHttpVerInfo context:');
    console.log(str.substring(s, e).replace(/[^\x20-\x7E]/g, '.'));
  }

  // Resource types
  const resIdx = str.indexOf('ResDownloadType');
  if (resIdx !== -1) {
    let s = Math.max(0, resIdx - 50);
    let e = Math.min(str.length, resIdx + 300);
    console.log('\nResource types:');
    console.log(str.substring(s, e).replace(/[^\x20-\x7E]/g, '.'));
  }
}
