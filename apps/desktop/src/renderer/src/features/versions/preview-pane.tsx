import { Component, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { DelayedProgress } from "@/components/ui/delayed-progress";

type Props = { pending: boolean; children: ReactNode };

// Keep the last complete header, document and controls mounted together. They must
// never accept input for a different selection while its data is in flight.
export class RetainedContent extends Component<Props, { content: ReactNode }> {
  state: { content: ReactNode } = { content: null };
  static getDerivedStateFromProps({ pending, children }: Props) {
    return pending ? null : { content: children };
  }
  render() {
    const { pending } = this.props;
    return (
      <div
        className="contents"
        inert={pending}
        onClickCapture={pending ? (event) => event.stopPropagation() : undefined}
      >
        {this.state.content}
      </div>
    );
  }
}

export function PreviewPane({ pending, children, ...attributes }: Props) {
  const { t } = useTranslation("note");
  return (
    <article
      {...attributes}
      className="relative flex min-h-0 min-w-0 flex-1 flex-col"
      aria-busy={pending}
      data-preview-pane
    >
      <RetainedContent pending={pending}>{children}</RetainedContent>
      {pending && <DelayedProgress edge label={t("fileView.loading")} />}
    </article>
  );
}
