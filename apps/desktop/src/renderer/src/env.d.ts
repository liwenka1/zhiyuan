/// <reference types="vite/client" />

declare const __APP_VERSION__: string;
declare const __PDF_DEV_PATH__: string;

declare module "virtual:workspace-file-icons" {
  const icons: {
    extensions: Record<string, string>;
    names: Record<string, string>;
    kinds: Record<import("@shared/workspace-files").WorkspaceFileKind, string>;
  };
  export default icons;
}
