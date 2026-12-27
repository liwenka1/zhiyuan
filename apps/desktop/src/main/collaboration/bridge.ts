import { createHash } from "node:crypto";
import { createServer, type Socket } from "node:net";
import { chmodSync } from "node:fs";
import { RequestError } from "./notebook";
import type { NoteReview } from "./review";

export function socketPath(task: string) {
  const address = "zhiyuan-" + createHash("sha256").update(task).digest("hex").slice(0, 40);
  return process.platform === "win32" ? "\\\\.\\pipe\\" + address : "/tmp/" + address + ".sock";
}

// One authenticated local request per connection. No TCP listener or workspace discovery.
export async function openBridge(
  review: NoteReview,
  valid: () => boolean,
  dispatch: (method: unknown, args: Record<string, unknown>, origin: unknown) => unknown = (method, args) =>
    review.call(method, args)
) {
  const address = socketPath(review.task);
  const clients = new Set<Socket>();
  const server = createServer((client) => {
    clients.add(client);
    client.once("close", () => clients.delete(client));
    client.on("error", () => client.destroy());
    client.setTimeout(8000, () => client.destroy());
    let buffer = "";
    let size = 0;
    client.setEncoding("utf8");
    client.on("data", async (chunk: string) => {
      size += Buffer.byteLength(chunk);
      if (size > 1024 * 1024) {
        client.destroy();
        return;
      }
      buffer += chunk;
      if (!buffer.includes("\n")) return;
      client.pause();
      try {
        const request = JSON.parse(buffer);
        if (request.task !== review.task || !valid()) throw new RequestError("Task unavailable");
        const result = await dispatch(request.method, request.args, request.origin);
        if (!valid()) throw new RequestError("Task unavailable");
        client.end(JSON.stringify({ result }) + "\n");
      } catch (error) {
        client.end(JSON.stringify({ error: error instanceof RequestError ? error.message : "Invalid request" }) + "\n");
      }
    });
  });
  server.maxConnections = 8;
  function close() {
    for (const socket of clients) socket.destroy();
    server.close();
  }
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(address, () => {
      try {
        if (process.platform !== "win32") chmodSync(address, 0o600);
        server.removeListener("error", reject);
        server.on("error", close);
        resolve();
      } catch (error) {
        close();
        reject(error);
      }
    });
  });
  return close;
}
