// Run after geometry.mjs. Bundle from the disposable copy only.
process.chdir(require("node:path").join(__dirname, "dist"));
const fs = require("fs"),
  es = require("esbuild"),
  read = (p) => fs.readFileSync(p, "utf8");
const code = read("viewer.js")
  .replace("new URLSearchParams(location.search).get('embed') === '1'", "true")
  .replace(
    "'./zlink_nissan_z.glb'",
    "'data:model/gltf-binary;base64," +
      fs.readFileSync("zlink_nissan_z.glb").toString("base64") +
      "'",
  );
const js = es.buildSync({
  stdin: { contents: code, resolveDir: process.cwd() },
  alias: { three: process.cwd() + "/three.module.js" },
  bundle: true,
  write: false,
  minify: true,
  format: "iife",
}).outputFiles[0].text;
const html = read("zlink-viewer.html")
  .replace(
    /<script type="importmap">[\s\S]*?<\/script>\s*<script type="module".*?<\/script>/,
    () => "<script>" + js + "</script>",
  )
  .replace(
    "</head>",
    `<style>
body.embedded #topbar{top:10px;left:50%;transform:translateX(-50%);right:auto;max-width:97vw;display:flex;gap:4px;background:#0b131edb;border:1px solid #99ccec38;border-radius:13px;padding:5px;width:max-content;overflow-x:auto}
.embedded #topbar button{background:#1a2835;color:#e4f5ff;border:1px solid #496478;padding:8px;border-radius:8px;font:12px system-ui}
.embedded #topbar button.active,.embedded #topbar button[aria-pressed=true]{background:#104c67}
#btn-xray{display:none}
@media(max-width:540px){body.embedded #topbar{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));width:95vw;gap:4px;top:4px}#btn-demo{padding:3px;font-size:10px}.embedded #topbar button{font-size:11px;padding:6px}}
</style></head>`,
  )
  .replace("<body>", '<body data-start="xray">')
  .replace("Drivetrain X-Ray", "X-Ray")
  .replace(
    "</body>",
    "<!--" +
      read("LICENSE-three.txt") +
      read("../../../LICENSE") +
      "--></body>",
  );
fs.writeFileSync("ZLink-Showroom-V5.html", html);
