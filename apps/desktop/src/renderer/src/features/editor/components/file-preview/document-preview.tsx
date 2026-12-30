import { useState, useEffect } from "react";
import { extension } from "@shared/workspace-files";
import { fileIpc } from "@/ipc";
import type { Note } from "@/types";
import { FileUnavailable } from "./file-unavailable";
import { ParsedPreview } from "./parsed-preview";

type DocumentSource = { data: Uint8Array; PdfReader?: typeof import("./pdf-reader").default };

export default function DocumentPreview({ file, tools }: { file: Note; tools?: HTMLElement | null }) {
  const [source, setSource] = useState<DocumentSource>();
  const [failed, setFailed] = useState<boolean | "large" | "password">(false);
  const pdf = extension(file.id) === "pdf";
  useEffect(() => {
    if (!file.filePath) return;
    let active = true;
    async function read(path: string) {
      try {
        // Start the disk read immediately, in parallel with the on-demand PDF engine.
        const [data, reader] = await Promise.all([fileIpc.readPreview(path), pdf ? import("./pdf-reader") : undefined]);
        if (active) setSource({ data, PdfReader: reader?.default });
      } catch (error) {
        if (active) setFailed(error instanceof Error && error.message === "Preview file too large" ? "large" : true);
      }
    }
    void read(file.filePath);
    return () => {
      active = false;
    };
  }, [file.filePath, pdf]);
  if (!file.filePath || failed) return <FileUnavailable file={file} failed={failed} />;
  if (!source) return null;
  const { data, PdfReader } = source;
  return PdfReader ? (
    <PdfReader data={data} tools={tools} onError={setFailed} />
  ) : (
    <ParsedPreview file={file} ext={extension(file.id)} source={data} tools={tools} />
  );
}
