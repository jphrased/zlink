// Serves shared/ on http://localhost:4187/xray-v2/lab.html (or a free port when imported).
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".wasm": "application/wasm", ".glb": "model/gltf-binary" };
export function serve(port = 0) {
  const server = createServer(async (request, reply) => {
    try {
      const path = join(root, normalize(decodeURIComponent(new URL(request.url, "http://x").pathname)));
      if (!path.startsWith(root)) throw Error("outside");
      const body = await readFile(path);
      reply.setHeader("content-type", types[extname(path)] ?? "application/octet-stream");
      reply.end(body);
    } catch {
      reply.statusCode = 404;
      reply.end();
    }
  });
  return new Promise((done) => server.listen(port, "127.0.0.1", () => done(server)));
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = await serve(4187);
  console.log(`http://localhost:${server.address().port}/xray-v2/lab.html`);
}
