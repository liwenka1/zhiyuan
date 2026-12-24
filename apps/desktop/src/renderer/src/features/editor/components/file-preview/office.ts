import { parseOffice, type SupportedFileType } from "officeparser/slim";

export async function readOffice(source: Uint8Array, ext: string) {
  if (!["docx", "pptx", "odt", "odp", "rtf", "epub"].includes(ext)) throw new Error("Unknown format");
  const ast = await parseOffice(source, {
    fileType: ext as SupportedFileType,
    allowRemoteAssets: false,
    ocr: false,
    extractAttachments: true,
    ignoreComments: true,
    ignoreNotes: true,
    decompressionLimits: {
      maxUncompressedBytes: 96 * 1024 * 1024,
      maxZipEntries: 4096,
      maxTableCells: 250000,
      maxXmlElements: 1000000,
      maxRawContentLength: 4000000,
      maxRepeatedContent: 4000000
    }
  });
  const html = (
    await ast.to("html", {
      includeImages: true,
      maxInlineImageBytes: 8 * 1024 * 1024,
      includeCharts: false,
      htmlConfig: { standalone: false }
    })
  ).value;
  if (!ast.content.length || !html.trim() || html.length > 32 * 1024 * 1024)
    throw new Error("Empty or oversized preview");
  return html;
}
