import { lazy, Suspense, useState, useEffect } from "react";
import { extension } from "@shared/workspace-files";
import { fileIpc } from "@/ipc";
import type { Note } from "@/types";
import { FileLoading, FileUnavailable } from "./file-unavailable";

const PdfReader = lazy(() => import("./pdf-reader"));
export default function DocumentPreview({ file, tools }: { file: Note; tools?: HTMLElement | null }) {
  const [data, setData] = useState<Uint8Array>();
  const [failed, setFailed] = useState(false);
  const pdf = extension(file.id) === "pdf";
  useEffect(() => {
    if (!file.filePath || !pdf) return;
    let active = true;
    async function read(path: string) {
      try {
        const result = await fileIpc.readPreview(path);
        if (active) setData(result);
      } catch {
        if (active) setFailed(true);
      }
    }
    void read(file.filePath);
    return () => {
      active = false;
    };
  }, [file.filePath, pdf]);
  if (!file.filePath || !pdf || failed) return <FileUnavailable file={file} failed={failed} />;
  if (!data) return <FileLoading />;
  return (
    <Suspense fallback={<FileLoading />}>
      <PdfReader data={data} tools={tools} onError={setFailed} />
    </Suspense>
  );
}
