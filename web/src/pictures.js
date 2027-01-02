// Pictures you attach: the model gets a copy that is upright and no bigger than it needs. The file itself stays as it is.
const SIDE = 1536;
export const isPicture = (name) => /\.(png|jpe?g|gif|webp|avif|bmp|heic|heif)$/i.test(name || "");
export const pictureUrl = (path) => "/api/file?path=" + encodeURIComponent(path);

const blob = (canvas, type) => new Promise((ok) => canvas.toBlob(ok, type, 0.9));
export async function copyForModel(file) {
  try {
    const pic = await createImageBitmap(file), k = Math.min(1, SIDE / Math.max(pic.width, pic.height));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(pic.width * k)); c.height = Math.max(1, Math.round(pic.height * k));
    const g = c.getContext("2d");
    g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); // what's see-through becomes white, not black
    g.imageSmoothingQuality = "high"; g.drawImage(pic, 0, 0, c.width, c.height);
    pic.close();
    const copy = await blob(c, /\.(png|gif|bmp)$/i.test(file.name) ? "image/png" : "image/jpeg");
    const r = await (await fetch("/api/picture", { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: copy })).json();
    return r.path || null;
  } catch { return null; } // this browser can't open it, so neither can the model
}
