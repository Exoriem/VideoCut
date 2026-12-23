// electron-builder has no option for a custom portable script, so our template
// (loading window with a progress bar) replaces the stock one before each build.
const fs = require('fs'); const path = require('path');
const root = path.join(__dirname, '..');
fs.copyFileSync(path.join(root, 'build', 'portable.nsi'), path.join(root, 'node_modules', 'app-builder-lib', 'templates', 'nsis', 'portable.nsi'));
console.log('portable.nsi: VideoCut template in place');
