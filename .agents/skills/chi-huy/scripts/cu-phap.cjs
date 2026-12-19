// Dev by Thkc — parse only, without importing modules or running the app.
const fs = require('node:fs');
const vm = require('node:vm');

for (const file of JSON.parse(fs.readFileSync(0, 'utf8'))) {
  try {
    const source = fs.readFileSync(file, 'utf8');
    if (file === 'service-worker.js') {
      new vm.Script(source, { filename: file });
    } else {
      new vm.SourceTextModule(source, { identifier: file });
    }
  } catch (error) {
    console.error(file + ': ' + error.message);
    process.exitCode = 1;
  }
}
