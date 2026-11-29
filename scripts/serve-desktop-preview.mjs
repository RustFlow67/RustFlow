// Static desktop export for browser tests only; native IPC is mocked there.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve('out');
const mime={'.html':'text/html','.js':'application/javascript','.css':'text/css','.woff2':'font/woff2','.svg':'image/svg+xml','.png':'image/png','.json':'application/json'};
http.createServer((req,res)=>{
  try {
    const url=new URL(req.url || '/', 'http://localhost');
    const relative=decodeURIComponent(url.pathname).replace(/^\/+/, '');
    let file=path.resolve(root,relative);
    if(file!==root && !file.startsWith(root+path.sep)){res.writeHead(403).end();return;}
    if(fs.statSync(file).isDirectory())file=path.join(file,'index.html');
    res.writeHead(200,{'Content-Type':mime[path.extname(file)] || 'application/octet-stream'});
    fs.createReadStream(file).on('error',()=>res.destroy()).pipe(res);
  } catch {res.writeHead(404).end();}
}).listen(3001,'0.0.0.0',()=>console.log('Desktop preview on port 3001'));
