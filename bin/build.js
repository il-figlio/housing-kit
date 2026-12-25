import { build } from "esbuild";
import {
  readFileSync as read,
  mkdirSync,
  writeFileSync,
  cpSync,
} from "node:fs";
const out = await build({
  entryPoints: ["src/app.js"],
  bundle: true,
  minify: true,
  write: false,
  legalComments: "inline",
});
mkdirSync("dist", { recursive: true });
const html = read("src/index.html", "utf8")
  .replace("/*style*/", () => read("src/style.css", "utf8"))
  .replace("/*bundle*/", () => out.outputFiles[0].text);
writeFileSync("dist/index.html", html);
cpSync("licenses", "dist/licenses", { recursive: true });
cpSync("src/guide.html", "dist/guide.html");
