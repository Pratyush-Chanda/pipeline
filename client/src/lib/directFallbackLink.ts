import { httpBatchLink, type TRPCLink } from "@trpc/client";
import { observable } from "@trpc/server/observable";
import superjson from "superjson";
import type { AppRouter } from "../../../server/routers";
import { directProcedures } from "./invidiousDirect";

const PREFER_DIRECT_MS = 5 * 60_000;

/**
 * Video metadata carries stream URLs that Google ties to the IP address that
 * requested them. Fetched through the server they would only play from the
 * server's IP, so these procedures always go to the browser first.
 */
const DIRECT_FIRST = new Set(["invidious.video"]);

type Options = { url: string };

function isInputError(error: unknown): boolean {
  const code = (error as { data?: { code?: string } } | null)?.data?.code;
  return code === "BAD_REQUEST" || code === "PARSE_ERROR";
}

/**
 * Wraps the normal tRPC HTTP link. Mirror data queries go to the server first;
 * when the server cannot reach any mirror (typically because mirrors block
 * datacenter IPs) the same query is answered from the visitor's browser.
 * After one such failure the browser path is tried first for a few minutes so
 * every request does not wait on a server that is known to be blocked.
 */
export function directFallbackLink({ url }: Options): TRPCLink<AppRouter> {
  const serverLink = httpBatchLink({ url, transformer: superjson });
  let preferDirectUntil = 0;

  return (runtime) => {
    const server = serverLink(runtime);

    return (opts) => {
      const { op } = opts;
      const direct = op.type === "query" ? directProcedures[op.path] : undefined;
      if (!direct) return server(opts);

      return observable((observer) => {
        let cancelled = false;
        let unsubscribe: (() => void) | undefined;

        const emitDirect = async (originalError?: unknown) => {
          try {
            const data = await direct(op.input, url);
            if (cancelled) return;
            preferDirectUntil = Date.now() + PREFER_DIRECT_MS;
            observer.next({ result: { type: "data", data }, context: op.context } as never);
            observer.complete();
          } catch (directError) {
            if (cancelled) return;
            // Surface the server's error when we have it: it is the more specific one.
            observer.error((originalError ?? directError) as never);
          }
        };

        const runServer = (onFail: (error: unknown) => void) => {
          const sub = server(opts).subscribe({
            next: (value) => observer.next(value),
            error: onFail,
            complete: () => observer.complete(),
          });
          unsubscribe = () => sub.unsubscribe();
        };

        if (DIRECT_FIRST.has(op.path) || Date.now() < preferDirectUntil) {
          // Direct first; if the browser path fails too, try the server once.
          direct(op.input, url)
            .then((data) => {
              if (cancelled) return;
              if ((data as { unavailable?: boolean } | null)?.unavailable) {
                // Browser could not load it; let the server try, but keep this answer as the floor.
                runServer((error) => {
                  if (cancelled) return;
                  observer.next({ result: { type: "data", data }, context: op.context } as never);
                  observer.complete();
                  void error;
                });
                return;
              }
              observer.next({ result: { type: "data", data }, context: op.context } as never);
              observer.complete();
            })
            .catch(() => {
              if (cancelled) return;
              runServer((error) => observer.error(error as never));
            });
        } else {
          runServer((error) => {
            if (cancelled) return;
            if (isInputError(error)) {
              observer.error(error as never);
              return;
            }
            void emitDirect(error);
          });
        }

        return () => {
          cancelled = true;
          unsubscribe?.();
        };
      });
    };
  };
}
