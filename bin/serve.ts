// Local preview only. Serves dist/ on this machine's loopback address.
import { createReadStream, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../dist/", import.meta.url)),
  port = Number(process.env.PORT || 4180),
  types: Record<string, string> = {
    ".html": "text/html",
    ".md": "text/plain",
    ".txt": "text/plain",
  };
createServer((request, response) => {
  try {
    const { pathname } = new URL(request.url || "/", "http://localhost"),
      file = fileURLToPath(
        new URL(
          "." + (pathname === "/" ? "/index.html" : pathname),
          import.meta.resolve("../dist/"),
        ),
      );
    if (!file.startsWith(root.endsWith(sep) ? root : root + sep)) throw Error();
    if (!statSync(file).isFile()) throw Error();
    response.writeHead(200, {
      "content-type": `${types[extname(file)] || "application/octet-stream"}; charset=utf-8`,
      "x-content-type-options": "nosniff",
    });
    createReadStream(file).pipe(response);
  } catch {
    response.writeHead(404).end("Not found");
  }
}).listen(port, "127.0.0.1", () =>
  console.log(`Housing Kit is at http://127.0.0.1:${port} · Ctrl-C to stop`),
);
