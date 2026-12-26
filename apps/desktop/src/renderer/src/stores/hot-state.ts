// Mounted components and lazy imports can reference different revisions of one module.
// Vite keeps hot.data scoped to that module and renderer, never across windows or reloads.
export function keepOnHotReload<T>(data: Record<string, unknown> | undefined, key: string, create: () => T): T {
  if (!data) return create();
  return (data[key] ??= create()) as T;
}
