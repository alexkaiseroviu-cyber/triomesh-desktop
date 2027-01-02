const { app, BrowserWindow, shell, ipcMain, dialog, nativeImage } = require("electron");
const path = require("node:path");
const fs = require("node:fs/promises");
const crypto = require("node:crypto");

const projectPaths = new Map();
const MAX_PROJECT_BYTES = 50 * 1024 * 1024;
const MAX_TEXTURE_BYTES = 20 * 1024 * 1024;
const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"]);

function validRelativeTexture(uri) {
  if (typeof uri !== "string" || !uri || uri.length > 1024 || uri.includes("\0") || uri.includes("\\") || /[\x00-\x1f]/.test(uri)) return false;
  if (uri.startsWith("/") || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(uri)) return false;
  const segments = uri.split("/");
  if (segments.some(segment => segment === "..")) return false;
  const normalized = segments.filter(segment => segment && segment !== ".").join("/");
  return normalized === uri && IMAGE_EXTENSIONS.has(path.extname(uri).toLowerCase());
}

function validImage(bytes) {
  if (!bytes || bytes.length === 0 || bytes.length > MAX_TEXTURE_BYTES) return false;
  const starts = signature => signature.every((value, index) => bytes[index] === value);
  return starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) || starts([0xff, 0xd8, 0xff]) || starts([0x47, 0x49, 0x46, 0x38]) || starts([0x42, 0x4d]) || (starts([0x52, 0x49, 0x46, 0x46]) && bytes.length >= 12 && bytes.subarray(8, 12).toString() === "WEBP");
}

function validDecodedImage(bytes) {
  return validImage(bytes) && !nativeImage.createFromBuffer(bytes).isEmpty();
}

function formatForPath(filePath) {
  const extension = path.extname(filePath).toLowerCase();
  return extension === ".jpg" || extension === ".jpeg" ? "jpeg" : extension.slice(1);
}

function mimeForPath(filePath) {
  const extension = path.extname(filePath).toLowerCase();
  if (extension === ".png") return "image/png";
  if (extension === ".jpg" || extension === ".jpeg") return "image/jpeg";
  if (extension === ".webp") return "image/webp";
  if (extension === ".gif") return "image/gif";
  return "image/bmp";
}

function createWindow() {
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    backgroundColor: "#08090B",
    title: "TRIOMESH",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  const entry = process.env.TRIOMESH_DEV_SERVER;
  if (entry) window.loadURL(entry);
  else window.loadFile(path.join(__dirname, "..", "dist", "index.html"));

  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https:")) shell.openExternal(url);
    return { action: "deny" };
  });
  projectPaths.set(window.webContents.id, null);
  window.webContents.on("destroyed", () => projectPaths.delete(window.webContents.id));
}

ipcMain.handle("project:save", async (event, text) => {
  if (typeof text !== "string" || Buffer.byteLength(text) > MAX_PROJECT_BYTES) throw new Error("Project is too large");
  const result = await dialog.showSaveDialog(BrowserWindow.fromWebContents(event.sender), {
    title: "Save TRIOMESH project",
    defaultPath: "triomesh-project.triomesh",
    filters: [{ name: "TRIOMESH Project", extensions: ["triomesh", "json"] }]
  });
  if (result.canceled || !result.filePath) return null;
  const filePath = path.resolve(result.filePath);
  await fs.writeFile(filePath, text, "utf8");
  projectPaths.set(event.sender.id, filePath);
  return filePath;
});

ipcMain.handle("project:open", async event => {
  const result = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), {
    title: "Open TRIOMESH project",
    properties: ["openFile"],
    filters: [{ name: "TRIOMESH Project", extensions: ["triomesh", "json"] }]
  });
  if (result.canceled || !result.filePaths[0]) return null;
  const filePath = path.resolve(result.filePaths[0]);
  const stat = await fs.stat(filePath);
  if (stat.size > MAX_PROJECT_BYTES) throw new Error("Project is too large");
  const text = await fs.readFile(filePath, "utf8");
  projectPaths.set(event.sender.id, filePath);
  return { text, path: filePath };
});

ipcMain.handle("texture:import", async event => {
  const projectPath = projectPaths.get(event.sender.id);
  if (!projectPath) throw new Error("Save the project before importing textures");
  const result = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), {
    title: "Import texture",
    properties: ["openFile"],
    filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "gif", "bmp"] }]
  });
  if (result.canceled || !result.filePaths[0]) return null;
  const source = path.resolve(result.filePaths[0]);
  if (!IMAGE_EXTENSIONS.has(path.extname(source).toLowerCase())) throw new Error("Unsupported texture format");
  const stat = await fs.stat(source);
  if (stat.size > MAX_TEXTURE_BYTES) throw new Error("Texture exceeds the 20 MB limit");
  const bytes = await fs.readFile(source);
  if (!validDecodedImage(bytes)) throw new Error("Unsupported or corrupted texture data");
  const directory = path.join(path.dirname(projectPath), "textures");
  await fs.mkdir(directory, { recursive: true });
  const realDirectory = await fs.realpath(directory);
  if (realDirectory !== path.resolve(directory)) throw new Error("Texture directory must not be a symlink");
  const destination = path.join(realDirectory, `${crypto.randomUUID()}${path.extname(source).toLowerCase()}`);
  await fs.writeFile(destination, bytes);
  const uri = path.relative(path.dirname(projectPath), destination).split(path.sep).join("/");
  if (!validRelativeTexture(uri)) throw new Error("Texture could not be stored safely");
  return { id: crypto.randomUUID().toUpperCase(), name: path.basename(source), uri, format: formatForPath(source), size: bytes.length, dataUrl: `data:${mimeForPath(source)};base64,${bytes.toString("base64")}` };
});

ipcMain.handle("texture:resolve", async (event, uri) => {
  const projectPath = projectPaths.get(event.sender.id);
  if (!projectPath || !validRelativeTexture(uri)) throw new Error("Invalid texture reference");
  const directory = path.dirname(projectPath);
  const resolved = path.resolve(directory, uri);
  if (resolved === directory || !resolved.startsWith(directory + path.sep)) throw new Error("Texture reference escapes the project directory");
  const realDirectory = await fs.realpath(directory);
  const realResolved = await fs.realpath(resolved);
  if (realResolved === realDirectory || !realResolved.startsWith(realDirectory + path.sep)) throw new Error("Texture reference escapes the project directory");
  const bytes = await fs.readFile(realResolved);
  if (!validDecodedImage(bytes)) throw new Error("Unsupported or corrupted texture data");
  return `data:${mimeForPath(resolved)};base64,${bytes.toString("base64")}`;
});

app.whenReady().then(() => {
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
