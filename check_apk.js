const fs = require('fs');
const str = fs.readFileSync('C:/Users/Gael1/Downloads/Rizem_decompiled/AndroidManifest.xml', 'utf8');
console.log('Package:', str.match(/package="([^"]+)"/));
console.log('VersionCode:', str.match(/versionCode="(\d+)"/));
console.log('VersionName:', str.match(/versionName="([^"]+)"/));
