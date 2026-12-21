// Serve the same demo as GitHub Pages, with a real 503 endpoint on loopback.
const {createServer} = require('node:http');
const {readFileSync} = require('node:fs');
const {resolve} = require('node:path');

const assets = new Map();
for (const [type, files] of [
  ['text/html; charset=utf-8', ['demo.html', 'index.html', 'privacy.html']],
  ['text/css', ['site.css', 'demo.css']],
  ['text/javascript', ['demo.js']],
  ['image/png', ['icon.png']],
  ['application/json', ['demo/cart.json']]
]) {
  for (const file of files) {
    let body = readFileSync(resolve(__dirname, '../docs', file));
    if (file === 'demo.html') body = body.toString().replace('<body>', '<body data-http-503>');
    assets.set('/' + file, {type, body});
  }
}

const server = createServer((req, res) => {
  const path = req.url.split('?')[0];
  res.setHeader('Cache-Control', 'no-store');
  if (path === '/demo/shipping.json') {
    res.writeHead(503, {'Content-Type': 'application/json'});
    res.end('{"error":"Service unavailable"}');
    return;
  }
  const asset = assets.get(path === '/' ? '/demo.html' : path);
  if (!asset) {
    res.writeHead(404, {'Content-Type': 'application/json'});
    res.end('{"error":"Not found"}');
    return;
  }
  res.writeHead(200, {'Content-Type': asset.type});
  res.end(asset.body);
});

server.listen(0, '127.0.0.1', () => {
  console.log('Request Lens → http://127.0.0.1:' + server.address().port + '/demo.html');
});
