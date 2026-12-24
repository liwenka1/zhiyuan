import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { PreviewInput, PreviewResult } from "./preview.worker";
import { TableView } from "./table-view";
import { FileLoading } from "./file-unavailable";

export function ParsedPreview({ ext, source }: PreviewInput) {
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
    worker.postMessage({ ext, source });
    return () => {
      clearTimeout(timeout);
      worker.terminate();
    };
  }, [ext, source]);
  if (!result) return <FileLoading />;
  if ("error" in result)
    return (
      <p role="status" className="text-muted-foreground p-6 text-center text-sm">
        {t("fileView.tableError")}
      </p>
    );
  return <TableView sheets={result.sheets} />;
}
