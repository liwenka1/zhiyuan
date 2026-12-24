import { WasmDocument, initSync } from "office-oxide-wasm/web";
import wasmUrl from "@office-wasm/office_oxide_bg.wasm?url";

// file:// assets cannot rely on fetch in an Electron worker.
function loadModule() {
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("GET", wasmUrl);
    request.responseType = "arraybuffer";
    request.onerror = () => reject(new Error("Cannot load the local reader"));
    request.onload = () => resolve(request.response);
    request.send();
  });
}

export async function readLegacy(source: Uint8Array, ext: string) {
  initSync({ module: await loadModule() });
  const doc = new WasmDocument(source, ext);
  try {
    const text = doc.plainText();
    if (!text.trim() || text.length > 4000000) throw new Error("No readable content");
    if (ext === "ppt") return doc.toHtml();
    // Old Word streams sometimes include the same heading twice in the HTML conversion.
    return "<pre>" + text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;") + "</pre>";
  } finally {
    doc.free();
  }
}
