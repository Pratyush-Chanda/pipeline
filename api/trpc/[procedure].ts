import express from "express";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { appRouter } from "../../../server/routers";
import { createContext } from "../../../server/_core/context";
import { createCorsMiddleware } from "../../../server/_core/cors";

const app = express();

// Avoid exposing framework details in public response headers.
app.disable("x-powered-by");
app.use(createCorsMiddleware());

app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ limit: "2mb", extended: true }));

// Vercel routes /api/trpc/:procedure to this dynamic function. Mounting the
// same prefix as the regular server keeps Express' path handling identical
// across local and serverless deployments.
app.use(
  "/api/trpc",
  createExpressMiddleware({
    router: appRouter,
    createContext,
    onError({ error, path }) {
      console.error(`[tRPC] ${path ?? "unknown procedure"} failed:`, error);
    },
  }),
);

export default app;
