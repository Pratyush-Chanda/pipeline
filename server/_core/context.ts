import type { CreateExpressContextOptions } from "@trpc/server/adapters/express";

// pipeline has no accounts or sessions: every procedure is public.
export type TrpcContext = {
  req: CreateExpressContextOptions["req"];
  res: CreateExpressContextOptions["res"];
};

export async function createContext(
  opts: CreateExpressContextOptions
): Promise<TrpcContext> {
  return { req: opts.req, res: opts.res };
}
