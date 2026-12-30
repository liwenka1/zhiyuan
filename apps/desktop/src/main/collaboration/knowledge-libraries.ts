import { randomUUID } from "node:crypto";
import type { KnowledgeMatches, KnowledgeSearch, LibraryInfo } from "@shared/knowledge";
import { requireInput } from "./notebook";
import { JsonFile, KnowledgeStore, SourceCache, type ReadMaterial } from "./knowledge-store";

type Library = Pick<LibraryInfo, "id" | "name" | "builtIn">;
const key = (name: string) => name.normalize().toLowerCase();
function check(libraries: Library[]) {
  requireInput(Array.isArray(libraries) && libraries.length > 0 && libraries.length <= 100);
  const ids = new Set<string>(),
    names = new Set<string>();
  for (const { id, name } of libraries) {
    requireInput(
      typeof id === "string" &&
        (id === "main" || /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)) &&
        !ids.has(id)
    );
    requireInput(
      typeof name === "string" && name === name.trim() && name.length > 0 && name.length <= 64 && !/\p{Cc}/u.test(name),
      "Invalid library name"
    );
    requireInput(!names.has(key(name)), "Duplicate library name");
    names.add(key(name));
    ids.add(id);
  }
}

// Membership, publication and pending edits belong to a library. Only the
// extraction cache is shared, and only inside a single workspace window.
export class KnowledgeLibraries {
  private registry: JsonFile<Library[]>;
  private cache = new SourceCache();
  constructor(
    readonly root: string,
    private privateDir: string
  ) {
    this.registry = new JsonFile<Library[]>(
      root,
      [".zhiyuan", "knowledge", "libraries"],
      () => [{ id: "main", name: "默认知识库", builtIn: true }],
      check
    );
  }
  problem(id?: string) {
    return id === undefined ? this.registry.problem({ kind: "registry", id: "" }) : this.get(id).problem(id);
  }
  list() {
    return this.registry.read();
  }
  private store(id: string) {
    return new KnowledgeStore(this.root, this.privateDir, id, this.cache);
  }
  get(id: string) {
    requireInput(
      this.list().some((lib) => lib.id === id),
      "Library unavailable"
    );
    return this.store(id);
  }
  directory(): LibraryInfo[] {
    return this.list().map((lib) => {
      const store = this.store(lib.id);
      try {
        const { files, topics, drafts } = store.describe();
        return { ...lib, files, topics, drafts };
      } catch {
        let problem: LibraryInfo["problem"];
        try {
          problem = store.problem(lib.id)?.issue;
        } catch {
          /* Unsafe path. Never open it for recovery. */
        }
        return {
          ...lib,
          files: [],
          topics: [],
          drafts: 0,
          problem: problem ?? { id: lib.id, kind: "library" as const }
        };
      }
    });
  }
  create(name: string) {
    const lib = { id: randomUUID(), name: name.trim().normalize() };
    this.registry.write([...this.list(), lib]);
    return lib.id;
  }
  rename(id: string, name: string) {
    const libs = this.list(),
      target = libs.find((v) => v.id === id);
    requireInput(target);
    target.name = name.trim().normalize();
    delete target.builtIn;
    this.registry.write(libs);
  }
  delete(id: string) {
    const store = this.get(id);
    store.describe();
    const rest = this.list().filter((v) => v.id !== id);
    requireInput(rest.length > 0, "Last library");
    this.registry.write(rest);
    store.clear();
    return rest[0].id;
  }
  reserved() {
    const taken = new Set<string>();
    for (const { id } of this.list()) {
      const { topics, reserved } = this.store(id).describe();
      for (const file of [...topics.map((t) => t.file), ...reserved]) taken.add(key(file));
    }
    return taken;
  }
  async search(req: KnowledgeSearch, read: ReadMaterial): Promise<KnowledgeMatches> {
    if (req.library !== "all") return this.get(req.library).search(req, read);
    const libs = this.directory().filter((lib) => !lib.problem);
    const seen = new Map<string, { version: string; matchedHeader: boolean }>();
    const start = req.offset ?? 0;
    requireInput(Number.isSafeInteger(start) && start >= 0);
    const hits: KnowledgeMatches["hits"] = [];
    let total = 0;
    for (const lib of libs) {
      const page = await this.get(lib.id).search({ ...req, offset: Math.max(0, start - total) }, read, seen);
      for (const hit of page.hits.slice(0, 50 - hits.length)) {
        const libraries =
          hit.kind === "topic" ? [lib.id] : libs.filter((v) => v.files.includes(hit.file)).map((v) => v.id);
        hits.push({ ...hit, libraries });
      }
      total += page.total;
    }
    return { hits, total, start };
  }

  async share(ids: string[], allowed: Set<string>) {
    requireInput(Array.isArray(ids) && ids.length > 0 && new Set(ids).size === ids.length);
    const libs = this.list();
    const versions = new Map<string, { version: string; identity: string }>();
    const snapshots: (Library & { visible: Awaited<ReturnType<KnowledgeStore["grant"]>> })[] = [];
    for (const id of ids) {
      const lib = libs.find((v) => v.id === id);
      requireInput(lib, "Library unavailable");
      snapshots.push({ ...lib, visible: await this.get(id).grant(allowed, versions) });
    }
    // Snapshot names and opaque refs stay private to this grant. A new library
    // with a reused name cannot revive access or change the selected scope.
    const current = () => {
      const present = new Set(this.list().map((lib) => lib.id));
      return snapshots.filter((lib) => present.has(lib.id));
    };
    return {
      names: () => current().map((lib) => lib.name),
      read: (args: Record<string, unknown>) => {
        const { offset = 0, query = "", ref, library } = args;
        requireInput(
          typeof offset === "number" &&
            Number.isSafeInteger(offset) &&
            offset >= 0 &&
            typeof query === "string" &&
            query.length < 500
        );
        const scope = current().filter((lib) => library === undefined || lib.name === library);
        requireInput(library === undefined || scope.length > 0, "Library not shared");
        const entries = scope.flatMap((lib) => lib.visible().map((entry) => ({ ...entry, library: lib.name })));
        if (ref !== undefined) {
          const item = entries.find((e) => e.ref === ref);
          requireInput(item, "Topic not shared or no longer current");
          return {
            ref,
            library: item.library,
            file: item.file,
            text: item.content.slice(offset, offset + 12000),
            next: item.content.length > offset + 12000 ? offset + 12000 : null
          };
        }
        const results = entries.filter((e) =>
          [e.file, ...e.aliases, e.content].join("\n").toLowerCase().includes(query.toLowerCase())
        );
        return {
          items: results
            .slice(offset, offset + 25)
            .map(({ library, file, ref, dependencies }) => ({ library, file, ref, sources: dependencies })),
          next: results.length > offset + 25 ? offset + 25 : null
        };
      }
    };
  }
}
