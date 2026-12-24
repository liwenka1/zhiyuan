import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { PreviewInput, PreviewResult } from "./preview.worker";
import { TableView } from "./table-view";
import type { Note } from "@/types";
import { OfficeView } from "./office-view";
import { FileLoading, FileUnavailable } from "./file-unavailable";

export function ParsedPreview({
  ext,
  source,
  file,
  tools
}: PreviewInput & { file?: Note; tools?: HTMLElement | null }) {
  const { t } = useTranslation("note");
  const [result, setResult] = useState<PreviewResult>();
  useEffect(() => {
    const worker = new Worker(new URL("./preview.worker.ts", import.meta.url), { type: "module" });
    const timeout = setTimeout(() => finish({ error: true }), 20000);
    function finish(value: PreviewResult) {
      clearTimeout(timeout);
      worker.terminate();
      setResult(value);
    }
    worker.onmessage = ({ data }) => finish(data);
    worker.onerror = () => finish({ error: true });
    if (typeof source === "string") worker.postMessage({ ext, source });
    else {
      const bytes = source.slice();
      worker.postMessage({ ext, source: bytes }, [bytes.buffer]);
    }
    return () => {
      clearTimeout(timeout);
      worker.terminate();
    };
  }, [ext, source]);
  if (!result) return <FileLoading />;
  if ("error" in result && file) return <FileUnavailable file={file} failed />;
  if ("error" in result)
    return (
      <p role="status" className="text-muted-foreground p-6 text-center text-sm">
        {t("fileView.tableError")}
      </p>
    );
  if ("html" in result && file) return <OfficeView html={result.html} file={file} tools={tools} />;
  if ("html" in result) return null;
  return <TableView sheets={result.sheets} />;
}
