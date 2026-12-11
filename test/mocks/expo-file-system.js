/** expo-file-system (SDK 54+ File / Directory / Paths API) on the real filesystem, in a temp folder. */
const fs = require('fs');
const os = require('os');
const path = require('path');

const toPath = (x) => decodeURIComponent(String(x).replace(/^file:\/\//, ''));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zlink-fs-'));

class Directory {
  constructor(...parts) { this.path = path.join(...parts.map((p) => (p instanceof Directory || p instanceof File ? p.path : toPath(p)))); fs.mkdirSync(this.path, { recursive: true }); }
  get uri() { return 'file://' + this.path + '/'; }
  get exists() { return fs.existsSync(this.path); }
  create() { fs.mkdirSync(this.path, { recursive: true }); }
}
class File {
  constructor(...parts) { this.path = path.join(...parts.map((p) => (p instanceof Directory || p instanceof File ? p.path : toPath(p)))); }
  get uri() { return 'file://' + this.path; }
  get name() { return path.basename(this.path); }
  get exists() { return fs.existsSync(this.path); }
  get size() { return this.exists ? fs.statSync(this.path).size : 0; }
  delete() { fs.rmSync(this.path); }
  create() { fs.mkdirSync(path.dirname(this.path), { recursive: true }); fs.writeFileSync(this.path, ''); }
  write(text) { fs.writeFileSync(this.path, text); }
  async copy(dest) { fs.copyFileSync(this.path, dest.path); }
  async move(dest) { fs.renameSync(this.path, dest.path); this.path = dest.path; }
  bytesSync() { return fs.readFileSync(this.path); }
  textSync() { return fs.readFileSync(this.path, 'utf8'); }
  static async pickFileAsync() { const p = module.exports.__nextPick; module.exports.__nextPick = null; return p ? { canceled: false, result: new File(p) } : { canceled: true, result: null }; }
}
const Paths = { cache: new Directory(root, 'cache'), document: new Directory(root, 'document') };
module.exports = { File, Directory, Paths, __nextPick: null, __root: root };
