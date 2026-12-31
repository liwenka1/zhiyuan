import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { BookMarked, Check } from "lucide-react";
import {
  latest,
  maxSharedMemories,
  memoryRef,
  rankedMemories,
  topicKey,
  type MemoryShare,
  type RoleBook
} from "@shared/role-memory";
import { Button } from "@/components/ui/button";
import type { AccessRequest } from "@shared/collaboration";

export function useLabels() {
  const { i18n } = useTranslation();
  return (cn: string, en: string) => (i18n.language.startsWith("zh") ? cn : en);
}
export const field =
  "border-border focus-visible:border-ring bg-background block w-full min-w-0 rounded-md border px-2.5 py-2 text-sm outline-none";
export const muted = "text-muted-foreground text-xs leading-5 wrap-anywhere";
export function MemoryPicker({
  book,
  goal,
  value,
  change,
  requested,
  preview = false
}: {
  book: RoleBook;
  goal: string;
  value?: MemoryShare;
  change: (v?: MemoryShare) => void;
  requested?: string;
  preview?: boolean;
}) {
  const l = useLabels();
  const [filter, setFilter] = useState("");
  const role = book.roles.find((r) => r.id === value?.role?.id && r.active);
  const rows = rankedMemories(book, role?.id ?? null, goal);
  const checked = value?.entries ?? [];
  const matched = rows.filter((e) => topicKey(latest(e).title + " " + latest(e).text).includes(topicKey(filter)));
  const requestedRole = requested && book.roles.find((r) => r.active && topicKey(r.name) === topicKey(requested));
  const toggle = (e: (typeof rows)[number]) => {
    if (!value) return;
    change({
      ...value,
      entries: checked.some((x) => x.id === e.id) ? checked.filter((x) => x.id !== e.id) : [...checked, memoryRef(e)]
    });
  };
  return (
    <div className="min-w-0 space-y-2 text-sm" data-memory-picker>
      {!preview && (
        <>
          {requested && (
            <div className={muted}>
              {l("对话申请的角色", "Requested role")} · {requested}{" "}
              {!requestedRole && l("（未找到，请手动选择）", "(unavailable, choose manually)")}
            </div>
          )}
          <label className="block space-y-1">
            <span className="flex items-center gap-1.5 font-medium">
              <BookMarked className="size-4" />
              {l("角色与记忆", "Role & memory")}
            </span>
            <select
              data-share-role
              className={field}
              value={value ? (role?.id ?? "project") : ""}
              onChange={(e) => {
                const r = book.roles.find((x) => x.id === e.target.value);
                setFilter("");
                change(e.target.value ? { role: r && memoryRef(r), entries: [], suggestions: false } : undefined);
              }}
            >
              <option value="">{l("不分享", "Do not share")}</option>
              <option value="project">{l("仅项目共识", "Project agreements only")}</option>
              {book.roles
                .filter((x) => x.active)
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                    {requestedRole && requestedRole.id === r.id ? l("（对话申请）", " (requested)") : ""}
                  </option>
                ))}
            </select>
          </label>
        </>
      )}
      {value && (
        <>
          {role && (
            <div className="bg-muted/50 rounded-md p-2.5 leading-6 wrap-anywhere whitespace-pre-wrap" data-role-brief>
              {role.brief}
            </div>
          )}
          <p className={muted}>
            {l(
              "只提供选中的结论，来源和历史版本不随附。",
              "Only checked statements are included. Sources and prior versions stay out."
            )}
          </p>
          {rows.length > 5 && (
            <input
              type="search"
              className={field}
              placeholder={l("搜索可用记忆", "Search available memories")}
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          )}
          <div className="divide-divider max-h-52 divide-y overflow-auto overscroll-contain">
            {matched.map((e) => {
              const v = latest(e);
              const included = checked.some((x) => x.id === e.id);
              return (
                <label
                  key={e.id}
                  className="hover:bg-muted/50 flex cursor-pointer items-start gap-2 rounded-sm px-1 py-2"
                >
                  <input
                    className="accent-primary mt-1"
                    type="checkbox"
                    data-memory-check={e.id}
                    checked={included}
                    disabled={!included && checked.length >= maxSharedMemories}
                    onChange={() => toggle(e)}
                  />
                  <span className="min-w-0 flex-1 wrap-anywhere">
                    <span className="font-medium">{v.title}</span>
                    <span className="text-muted-foreground ml-2 text-xs">
                      {e.role ? l("角色经验", "Role") : l("共识", "Project")} · v{e.versions.length}
                    </span>
                    <span className="block text-[13px] leading-5 whitespace-pre-wrap">{v.text}</span>
                  </span>
                </label>
              );
            })}
            {!matched.length && <p className={muted}>{l("暂无匹配的有效记忆", "No matching active memory")}</p>}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span data-memory-total className={muted}>
              {l("记忆", "Memories")} {checked.length} / {maxSharedMemories}
            </span>
            {matched.length > 0 && (
              <Button
                size="xs"
                variant="ghost"
                type="button"
                data-toggle-memory
                onClick={() =>
                  change({
                    ...value,
                    entries: checked.length ? [] : matched.slice(0, maxSharedMemories).map(memoryRef)
                  })
                }
              >
                {checked.length ? l("清空选择", "Clear selection") : l("选择当前结果", "Select results")}
              </Button>
            )}
          </div>
          {!preview && (
            <label className="flex items-center gap-2">
              <input
                className="accent-primary"
                type="checkbox"
                data-share-suggest
                checked={value.suggestions}
                onChange={(e) => change({ ...value, suggestions: e.target.checked })}
              />
              {l(
                "允许提交待审记忆建议，明确的反证会暂停相关记忆的共享",
                "Allow suggestions for review. Counterevidence pauses sharing of affected memories."
              )}
            </label>
          )}
        </>
      )}
    </div>
  );
}
export function MemoryAccess({
  request,
  root,
  value,
  change
}: {
  request: AccessRequest;
  root: string;
  value?: MemoryShare;
  change: (v?: MemoryShare) => void;
}) {
  const l = useLabels();
  const [book, setBook] = useState<RoleBook | null>();
  useEffect(() => {
    let alive = true;
    let seq = 0;
    function refresh() {
      const n = ++seq;
      void window.api.collaboration.memory(root, { type: "list" }).then((r) => {
        if (alive && n === seq) setBook(r.ok ? r.value : null);
      });
    }
    refresh();
    const off = window.api.collaboration.onMemoryChanged(refresh);
    return () => {
      alive = false;
      off();
    };
  }, [root]);
  const invalid =
    !!value &&
    (!book ||
      (value.role && !book.roles.some((x) => x.id === value.role!.id && x.stamp === value.role!.stamp && x.active)) ||
      value.entries.some(
        (ref) => !book.entries.some((e) => e.id === ref.id && e.stamp === ref.stamp && !e.stale && latest(e).active)
      ));
  useEffect(() => {
    if (invalid) change(undefined);
  }, [invalid, change]);
  if (book === null) return <p className={muted}>{l("记忆暂不可用", "Memory unavailable")}</p>;
  if (!book || (!request.role && !book.roles.length && !book.entries.length)) return null;
  return (
    <div className="border-divider space-y-2 rounded-lg border p-3">
      <MemoryPicker book={book} goal={request.goal} requested={request.role} value={value} change={change} />
      {value && (
        <p className={muted}>
          <Check className="mr-1 inline size-3" />
          {l(
            "仅限发起申请的对话。切换角色会清空其他授权。",
            "Only for the requesting conversation. Switching roles clears other selections."
          )}
        </p>
      )}
    </div>
  );
}
