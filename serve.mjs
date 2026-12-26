import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve, extname } from "node:path";
import { spawn } from "node:child_process";
const root = fileURLToPath(new URL("./dist/", import.meta.url));
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
  ".ico": "image/x-icon",
};
const app = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    const file = resolve(
      root,
      "." +
        decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname),
    );
    if (!file.startsWith(root) || !types[extname(file)]) throw Error();
    const data = await readFile(file);
    res.writeHead(200, {
      "Content-Type": types[extname(file)],
      "Cache-Control": "no-cache",
      "Content-Security-Policy":
        "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self' blob: data:; worker-src blob: 'self'; connect-src 'self' blob: data:; style-src 'self' 'unsafe-inline'",
    });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end();
  }
});
let port = Number(process.env.PORT) || 4180;
app.on("error", (e) => {
  if (e.code === "EADDRINUSE" && port < 4300) app.listen(++port, "127.0.0.1");
  else throw e;
});
app.on("listening", () => {
  const url = "http://127.0.0.1:" + port;
  console.log(url);
  if (process.argv.includes("--open") && process.platform === "win32")
    spawn("explorer.exe", [url], { windowsHide: true });
});
app.listen(port, "127.0.0.1");
