import { useDraftForm, type DraftBinding } from "./role-drafts";
import { useState } from "react";
import {
  latest,
  memoryRef,
  topicKey,
  type MemoryEntry,
  type MemorySource,
  type MemoryAction,
  type MemorySeed,
  type MemorySuggestion,
  type ProjectRole,
  type RoleBook
} from "@shared/role-memory";
import { Button } from "@/components/ui/button";
import { field, muted, useLabels } from "./memory-access";

export type Send = (action: MemoryAction) => Promise<RoleBook | undefined>;
type FormProps = { send: Send; busy: boolean; cancel: () => void; binding: DraftBinding };
export function RoleEditor({
  role,
  copy,
  send,
  busy,
  cancel,
  binding,
  done
}: FormProps & { role?: ProjectRole; copy?: boolean; done: (role: ProjectRole) => void }) {
  const l = useLabels();
  const {
    fields: { title: name, text: brief },
    update,
    finish,
    dirty
  } = useDraftForm(binding, { title: copy ? "" : (role?.name ?? ""), text: role?.brief ?? "" });
  const presets = [
    [
      l("产品经理", "Product manager"),
      l(
        "关注用户目标、约束、优先级和可验证的验收条件。",
        "Check user goals, constraints, priorities and acceptance criteria."
      )
    ],
    [
      l("测试工程师", "Tester"),
      l(
        "关注边界条件、冲突、异常恢复和回归，给出可重复的操作和预期。",
        "Check boundaries and failure recovery with reproducible steps and expected results."
      )
    ],
    [
      l("交互设计师", "Designer"),
      l("关注信息层次、键盘操作、窄窗口和状态反馈。", "Review hierarchy, keyboard use, narrow layouts and feedback.")
    ],
    [
      l("架构师", "Architect"),
      l(
        "关注职责划分、权限隔离、并发和数据完整性。",
        "Assess responsibilities, permission boundaries, concurrency and integrity."
      )
    ],
    [
      l("编辑", "Editor"),
      l("核对文章结构、用词一致性、引用和读者体验。", "Check structure, consistency, citations and readability.")
    ],
    [
      l("研究员", "Researcher"),
      l("关注可核对的来源、矛盾及证据不足的结论。", "Look for sources, conflicts and gaps in evidence.")
    ]
  ];
  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const book = await send({
          type: "role",
          base: role && !copy ? memoryRef(role) : undefined,
          name,
          brief,
          active: copy || role?.active !== false
        });
        const result = book?.roles.find((x) => x.name === name.trim());
        if (result && finish(form)) done(result);
      }}
    >
      {dirty && (
        <span data-local-draft className={muted}>
          {l("未保存 · 仅保留在当前窗口", "Unsaved · in this window only")}
        </span>
      )}
      <h2 className="text-base font-medium">
        {copy
          ? l("复制角色设定", "Duplicate role profile")
          : role
            ? l("编辑角色", "Edit role")
            : l("新建角色", "New role")}
      </h2>
      {!role && (
        <div className="flex flex-wrap gap-1">
          {presets.map(([label, description]) => (
            <Button
              type="button"
              variant="outline"
              size="xs"
              key={label}
              data-role-template={label}
              onClick={() => {
                update({ title: label, text: description });
              }}
            >
              {label}
            </Button>
          ))}
        </div>
      )}
      <label className="block space-y-2">
        {l("角色名称", "Role name")}
        <input
          className={field}
          value={name}
          data-role-name
          required
          maxLength={60}
          onChange={(e) => update({ title: e.target.value })}
        />
      </label>
      <label className="block space-y-2">
        {l("职责与关注点", "Responsibilities and focus")}
        <textarea
          className={field}
          rows={5}
          data-role-instructions
          value={brief}
          required
          maxLength={2000}
          onChange={(e) => update({ text: e.target.value })}
        />
      </label>
      <p className={muted}>
        {l(
          "角色设定随工作区保存。不会自动分享记忆、文件或原对话，也不复制任何授权。",
          "Profiles travel with the workspace. They never grant access or copy existing permissions."
        )}
      </p>
      <div className="flex gap-2">
        <Button type="submit" data-save-role size="sm" disabled={busy || !name.trim() || !brief.trim()}>
          {l("保存角色", "Save role")}
        </Button>
        <Button onClick={cancel} variant="ghost" size="sm" type="button">
          {l("取消", "Cancel")}
        </Button>
      </div>
    </form>
  );
}

export function SourceLabel({ source, open }: { source: MemorySource; open?: (s: MemorySource) => void }) {
  const l = useLabels();
  const labels = {
    manual: l("手动确认", "Manual"),
    task: l("协作任务", "Task"),
    archive: l("对话摘录", "Excerpt"),
    agent: l("协作建议", "Suggestion"),
    wiki: l("知识库", "Library")
  };
  return (
    <div className={muted}>
      {labels[source.kind]} {source.file}
      {source.kind === "task" && source.file && source.revision ? " · #" + source.revision : ""}
      {source.quote && (
        <blockquote className="border-divider my-2 border-l-2 pl-3 select-text">{source.quote}</blockquote>
      )}
      {open && source.group && (source.revision || source.kind === "archive") && (
        <Button data-memory-origin size="xs" variant="link" onClick={() => open(source)} type="button">
          {l("回到来源", "View source")}
        </Button>
      )}
    </div>
  );
}
export function MemoryEditor({
  book,
  owner,
  entry,
  seed,
  draft,
  send,
  busy,
  cancel,
  binding,
  done
}: FormProps & {
  book: RoleBook;
  owner: string | null;
  entry?: MemoryEntry;
  seed?: MemorySeed;
  draft?: MemorySuggestion;
  done: (row: MemoryEntry) => void;
}) {
  const l = useLabels();
  const original = entry && latest(entry);
  const base = entry ?? book.entries.find((e) => e.id === draft?.target?.id);
  const {
    fields: { title, text, role = null, target = "", dependency = "" },
    update,
    finish,
    dirty
  } = useDraftForm(binding, {
    role: owner,
    title: draft?.title ?? original?.title ?? seed?.title ?? "",
    text: draft?.text ?? original?.text ?? seed?.text ?? "",
    dependency: base ? (latest(base).dependency?.id ?? "") : "",
    target: entry?.id ?? draft?.target?.id ?? ""
  });
  const [portable, setPortable] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [compared, setCompared] = useState("");
  const choices = book.entries.filter((x) => x.role === role);
  const current = entry ?? choices.find((x) => x.id === target);
  const prior = current && latest(current);
  const sameTopic = choices.find((x) => x.id !== current?.id && topicKey(latest(x).title) === topicKey(title));
  const shared = current?.portable ?? portable;
  const common = book.entries.filter((e) => !e.role && !e.stale && latest(e).active && (!shared || e.portable));
  const depends = common.find((x) => x.id === dependency);
  const source = draft?.source ?? seed?.source;
  const stale = !!draft?.target && draft.target.id === current?.id && draft.target.stamp !== current?.stamp;
  const needReview = !!current && !entry && (stale || prior?.text !== text || prior?.title !== title);
  const allowed =
    (!role || book.roles.some((r) => r.id === role && r.active)) &&
    !sameTopic &&
    (!target || !!current) &&
    (!dependency || !!depends) &&
    !!title.trim() &&
    !!text.trim() &&
    (!source || confirmed) &&
    (!needReview || compared === current?.stamp);
  return (
    <form
      className="space-y-3"
      data-memory-editor
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        if (!allowed) return;
        const next = await send({
          type: "save",
          base: current && memoryRef(current),
          compared: compared || undefined,
          title,
          text,
          role,
          portable: shared,
          source,
          dependency: depends && memoryRef(depends),
          draft: draft && memoryRef(draft)
        });
        const saved = next?.entries.find((row) => row.role === role && latest(row).title === title.trim());
        if (saved && finish(form)) done(saved);
      }}
    >
      {dirty && (
        <span data-local-draft className={muted}>
          {l("未保存 · 仅保留在当前窗口", "Unsaved · in this window only")}
        </span>
      )}
      <h2 className="text-base font-medium">
        {draft
          ? l("核对记忆建议", "Review suggestion")
          : entry
            ? l("修订记忆", "Revise memory")
            : l("记住一条结论", "Remember a decision")}
      </h2>
      {source && <SourceLabel source={source} />}
      <label className="block space-y-1">
        {l("适用范围", "Scope")}
        <select
          className={field}
          data-memory-owner
          disabled={!!entry}
          value={role ?? ""}
          onChange={(e) => {
            update({ role: e.target.value || null });
            update({ target: "" });
            update({ dependency: "" });
            setCompared("");
            setConfirmed(false);
          }}
        >
          <option value="">{l("项目共识", "Project agreements")}</option>
          {book.roles
            .filter((r) => r.active || r.id === role)
            .map((r) => (
              <option key={r.id} value={r.id} disabled={!r.active}>
                {r.name}
              </option>
            ))}
        </select>
      </label>
      {!entry && (!!choices.length || target) && (
        <label className="block space-y-1">
          {l("保存方式", "Save as")}
          <select
            value={target}
            className={field}
            data-memory-target
            onChange={(e) => {
              update({ target: e.target.value });
              setCompared("");
              setConfirmed(false);
              update({
                dependency: choices.find((row) => row.id === e.target.value)?.versions.at(-1)?.dependency?.id ?? ""
              });
            }}
          >
            <option value="">{l("新建独立条目", "New entry")}</option>
            {choices.map((row) => (
              <option key={row.id} value={row.id}>
                {l("更新", "Update")} · {latest(row).title} · v{row.versions.length}
              </option>
            ))}
          </select>
        </label>
      )}
      {current && prior && (
        <div className="bg-muted/60 space-y-1 rounded-lg p-3 text-[13px]">
          <p className={muted}>
            {l("当前版本", "Current")} · v{current.versions.length} · {prior.title}
          </p>
          <p className="wrap-anywhere whitespace-pre-wrap select-text">{prior.text}</p>
          {current.stale && !current.conflict && (
            <p className="text-destructive">
              {l("原依据已变化。请核实后重新确认结论。", "Sources changed. Verify this rule again.")}
            </p>
          )}
          {stale && (
            <p className="text-destructive">
              {l("建议提交后原记录有新版本，请重新对照。", "There is a newer version. Compare it before saving.")}
            </p>
          )}
        </div>
      )}
      {draft?.counterEvidence && (
        <div className="text-destructive space-y-1 text-xs">
          <p>{l("待核对的反证", "Counterevidence to verify")}</p>
          <p className="wrap-anywhere whitespace-pre-wrap select-text">{draft.counterEvidence}</p>
        </div>
      )}
      <label className="block space-y-1">
        {l("主题", "Topic")}
        <input
          data-memory-title
          className={field}
          required
          maxLength={100}
          value={title}
          onChange={(e) => {
            update({ title: e.target.value });
            setConfirmed(false);
            setCompared("");
          }}
        />
      </label>
      {sameTopic && entry && (
        <p className="text-destructive text-xs">
          {l(
            "此名称已被另一条记忆使用，请换个主题。",
            "Another memory already has this title. Choose a different one."
          )}
        </p>
      )}
      {sameTopic && !entry && (
        <button
          type="button"
          data-match-topic
          className="text-primary text-xs underline"
          onClick={() => {
            update({ target: sameTopic.id });
            update({ dependency: latest(sameTopic).dependency?.id ?? "" });
            setCompared("");
            setConfirmed(false);
          }}
        >
          {l("已有同名条目，点击对照更新", "This topic exists. Compare and update")}
        </button>
      )}
      <label className="block space-y-1">
        {l("结论和适用条件", "Statement and conditions")}
        <textarea
          rows={5}
          maxLength={2000}
          required
          data-memory-text
          className={field}
          value={text}
          onChange={(e) => {
            update({ text: e.target.value });
            setConfirmed(false);
            setCompared("");
          }}
        />
      </label>
      {role && (!!common.length || dependency) && (
        <label className="block space-y-1">
          {l("依据的共识 · 共识变化时提醒复核", "Depends on · review when changed")}
          <select
            data-memory-dep
            className={field}
            value={dependency}
            onChange={(e) => {
              update({ dependency: e.target.value });
              setCompared("");
              setConfirmed(false);
            }}
          >
            <option value="">{l("独立生效", "Independent")}</option>
            {dependency && !depends && (
              <option disabled value={dependency}>
                {l("不可用，请重新选择", "Unavailable, select again")}
              </option>
            )}
            {common.map((x) => (
              <option key={x.id} value={x.id}>
                {latest(x).title} · v{x.versions.length}
              </option>
            ))}
          </select>
          {depends && <div className={muted}>{latest(depends).text}</div>}
        </label>
      )}
      {!current && (
        <label className="flex items-start gap-2 text-xs leading-5">
          <input
            data-memory-portable
            className="accent-primary mt-1"
            type="checkbox"
            checked={portable}
            onChange={(e) => {
              setPortable(e.target.checked);
              setConfirmed(false);
            }}
          />
          {l("随工作区复制。未勾选则仅保存在本机。", "Include with workspace copies. Otherwise keep on this device.")}
        </label>
      )}
      {current && (
        <p className={muted}>
          {shared
            ? l("该条目随工作区复制", "This entry travels with the workspace")
            : l("该条目仅存本机", "This entry stays on this device")}
        </p>
      )}
      {source && (
        <label className="flex items-start gap-2 text-xs leading-5">
          <input
            data-confirm-source
            className="accent-primary mt-1"
            type="checkbox"
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
          />
          {l(
            "已核对来源，这条结论可以脱离原件单独授权。",
            "I verified the source. This statement can be shared independently."
          )}
        </label>
      )}
      {needReview && current && (
        <label className="flex items-start gap-2 text-xs leading-5">
          <input
            data-confirm-replace
            className="accent-primary mt-1"
            type="checkbox"
            checked={compared === current.stamp}
            onChange={(e) => setCompared(e.target.checked ? current.stamp : "")}
          />
          {l("已对照当前版本，确认替换", "I compared the current version and approve replacement")}
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" data-save-memory disabled={busy || !allowed}>
          {current ? l("确认更新", "Update") : l("确认记住", "Remember")}
        </Button>
        <Button size="sm" type="button" variant="ghost" onClick={cancel}>
          {l("取消", "Cancel")}
        </Button>
        {draft && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            data-dismiss-memory
            disabled={busy}
            onClick={async (event) => {
              const button = event.currentTarget;
              if (
                dirty &&
                !window.confirm(l("放弃修改并忽略这条建议？", "Discard your edits and dismiss this suggestion?"))
              )
                return;
              if (await send({ type: "dismiss", draft: memoryRef(draft) })) {
                if (finish(button)) cancel();
              }
            }}
          >
            {l("忽略建议", "Dismiss")}
          </Button>
        )}
      </div>
    </form>
  );
}
