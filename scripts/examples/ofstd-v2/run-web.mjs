import { createReadStream, existsSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildConsumers } from './build-typescript.mjs';

function contentType(filePath) {
  return { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.wasm': 'application/wasm' }[extname(filePath)] ?? 'application/octet-stream';
}

function serveFile(runRoot, requestPath, response) {
  const filePath = resolve(runRoot, `.${requestPath === '/' ? '/index.html' : requestPath}`);
  const relativeFilePath = relative(runRoot, filePath);
  if (!relativeFilePath || relativeFilePath === '..' || relativeFilePath.startsWith(`..${sep}`) || isAbsolute(relativeFilePath)) {
    response.writeHead(403); response.end('禁止访问'); return;
  }
  if (!existsSync(filePath)) { response.writeHead(404); response.end('未找到资源'); return; }
  response.writeHead(200, { 'content-type': contentType(filePath) });
  createReadStream(filePath).pipe(response);
}

function writeIndex(runRoot, row, basePath) {
  const packagePath = row.packageName.replaceAll('\\', '/');
  const glue = row.unit === 'foundation' ? 'foundation.wasm.js' : `${row.unit}.wasm.js`;
  const importMap = JSON.stringify({
    imports: {
      '@openfsn/ofsl-runtime': `${basePath}/node_modules/@openfsn/ofsl-runtime/dist/index.js`,
      [row.packageName]: `${basePath}/node_modules/${packagePath}/${row.surface}.js`,
    },
  });
  writeFileSync(resolve(runRoot, 'index.html'), `<!doctype html><meta charset="utf-8"><title>OFSTD ${row.unit}</title><script type="importmap">${importMap}</script><pre id="output">加载中…</pre><script type="module">import { runCase } from './typescript/build/case.js'; const result = await runCase(new URL('${basePath}/node_modules/${packagePath}/${glue}', location.origin)); document.querySelector('#output').textContent = JSON.stringify(result, null, 2);</script>\n`, 'utf8');
}

export function main(args = process.argv.slice(2)) {
  const portArgument = args.find((value) => value.startsWith('--port='));
  const port = portArgument ? Number(portArgument.slice('--port='.length)) : 0;
  try {
    const output = buildConsumers(args, false);
    const routes = new Map(output.results.map((result) => {
      const row = output.rows.find((candidate) => candidate.unit === result.unit);
      if (!row) throw new Error(`缺少 ${result.unit} package metadata`);
      writeIndex(result.runRoot, row, `/${row.unit}`);
      return [row.unit, { result, row }];
    }));
    if (routes.size === 0) throw new Error('没有可服务的 package');
    const server = createServer((request, response) => {
      const requestPath = decodeURIComponent((request.url ?? '/').split('?')[0]);
      const segments = requestPath.split('/').filter(Boolean);
      const unit = segments.shift();
      const selected = unit ? routes.get(unit) : null;
      if (!selected) {
        response.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
        response.end(JSON.stringify({ units: [...routes.keys()] }));
        return;
      }
      serveFile(selected.result.runRoot, segments.length === 0 ? '/' : `/${segments.join('/')}`, response);
    });
    server.listen(port, '127.0.0.1', () => {
      const address = server.address();
      const actualPort = typeof address === 'object' && address ? address.port : port;
      process.stdout.write(`${JSON.stringify({ baseUrl: `http://127.0.0.1:${actualPort}`, units: [...routes.keys()] })}\n`);
    });
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 3;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
