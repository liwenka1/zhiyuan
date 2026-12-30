import { getDocument, PDFWorker } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

export function openPdf(data: Uint8Array, fail: (password?: boolean) => void) {
  const port = new Worker(workerUrl, { type: "module" });
  port.onerror = () => fail();
  const worker = PDFWorker.create({ port });
  const assets = new URL(import.meta.env.DEV ? __PDF_DEV_PATH__ : "./pdf-assets/", document.baseURI).href;
  const task = getDocument({
    data: data.slice(),
    worker,
    useWorkerFetch: false,
    cMapUrl: assets + "cmaps/",
    standardFontDataUrl: assets + "standard_fonts/",
    wasmUrl: assets + "wasm/",
    iccUrl: assets + "iccs/",
    maxImageSize: 32000000,
    canvasMaxAreaInBytes: 64000000
  });
  task.onPassword = () => fail(true);
  return {
    task,
    close() {
      void task
        .destroy()
        .catch(() => {})
        .finally(() => {
          worker.destroy();
          port.terminate();
        });
    }
  };
}
