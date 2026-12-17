import fs from 'fs';
let html = fs.readFileSync('dist/index.html', 'utf8');
html = html.replace(/<script type="importmap">.*?<\/script>/s, '<script type="importmap">{"imports":{"three":"./three-shim.js","mediabunny":"./mediabunny-shim.js","@mediabunny/aac-encoder":"./aac-shim.js"}}</script>');
fs.writeFileSync('tests/e2e/index.html', html);
