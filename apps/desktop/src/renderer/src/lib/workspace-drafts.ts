// Window-local only. A cancelled close/switch leaves every draft intact.
const guards = new Set<() => boolean>();
export function guardWorkspaceDrafts(allowDiscard: () => boolean) {
  guards.add(allowDiscard);
  return () => {
    guards.delete(allowDiscard);
  };
}

export function canLeaveWorkspace() {
  return [...guards].every((allowDiscard) => allowDiscard());
}
