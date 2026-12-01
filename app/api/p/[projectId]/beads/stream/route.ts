import { subscribeBeadsChange } from "@/lib/beads-watch";
import { registerSseStream } from "@/lib/sse-registry";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Ctx = { params: Promise<{ projectId: string }> };

/** Keep the connection alive and let the server notice dead sockets. */
const HEARTBEAT_MS = 25_000;

/**
 * Server-Sent Events stream of beads changes for a project.
 *
 * The server watches the project's `.beads/` directory (see lib/beads-watch)
 * and emits a `change` event whenever it mutates. The client reacts by
 * refetching `/api/p/<projectId>/beads`, so this stream is signal-only — it
 * carries no bead data of its own.
 */
export async function GET(req: Request, { params }: Ctx) {
  const { projectId } = await params;
  const encoder = new TextEncoder();
  let close = () => {};

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      let unsubscribe = () => {};
      let unregister = () => {};
      let heartbeat: ReturnType<typeof setInterval> | undefined = undefined;
      close = () => {
        if (closed) return;
        closed = true;
        req.signal.removeEventListener("abort", close);
        clearInterval(heartbeat);
        unsubscribe();
        unregister();
        try {
          controller.close();
        } catch {
          /* Cancellation may already have closed the controller. */
        }
      };
      const send = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          close();
        }
      };

      if (req.signal.aborted) {
        close();
        return;
      }
      send(": connected\n\n");
      if (closed) return;
      unsubscribe = subscribeBeadsChange(projectId, () =>
        send("event: change\ndata: 1\n\n"),
      );
      heartbeat = setInterval(() => send(": ping\n\n"), HEARTBEAT_MS);

      // Let shutdown close this stream before Next drains in-flight requests.
      unregister = registerSseStream(close);
      req.signal.addEventListener("abort", close, { once: true });
    },
    cancel() {
      close();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
