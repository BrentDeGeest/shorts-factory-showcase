import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import type { SystemStatus } from "@shorts-factory/contracts";
import type { DatabaseState } from "./database.js";

export function buildApp(
  database: { status(): Promise<DatabaseState> },
  options: { webRoot?: string } = {},
) {
  // No request logging: configuration, tokens and request content are never logged.
  const app = Fastify({ logger: false, bodyLimit: 16_384 });
  app.addHook("onSend", async (_request, reply) => {
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: studio-capture: studio-shorts:; media-src 'self' studio-media: studio-capture: studio-shorts:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
  });
  if (options.webRoot)
    app.register(fastifyStatic, {
      root: options.webRoot,
      wildcard: false,
      index: "index.html",
    });
  app.get("/health/live", async () => ({ status: "ok" }));
  app.get("/health/ready", async (_request, reply) => {
    const state = await database.status();
    const ready = state === "ready";
    return reply
      .code(ready ? 200 : 503)
      .send({ status: ready ? "ready" : "not_ready", database: state });
  });
  app.get(
    "/v1/system/status",
    async (): Promise<SystemStatus> => ({
      stage: "skeleton",
      processing: "not_implemented",
      publishing: "disabled",
      cloud: "disabled",
      database: await database.status(),
    }),
  );
  // M0 deliberately cannot lease real work before M1 authentication and rights gates exist.
  app.post("/v1/jobs/claim", async (request, reply) =>
    reply.code(501).send({
      error: {
        code: "worker_not_enabled",
        message: "Job leasing is not enabled in this skeleton.",
        retryable: false,
        trace_id: request.id,
      },
    }),
  );
  app.setNotFoundHandler((request, reply) =>
    reply.code(404).send({
      error: {
        code: "not_found",
        message: "This endpoint is not available.",
        retryable: false,
        trace_id: request.id,
      },
    }),
  );
  app.setErrorHandler((error, request, reply) => {
    const candidate =
      error && typeof error === "object" && "statusCode" in error
        ? error.statusCode
        : undefined;
    const status =
      typeof candidate === "number" && candidate >= 400 && candidate < 500
        ? candidate
        : 500;
    return reply.code(status).send({
      error: {
        code: status < 500 ? "invalid_request" : "internal_error",
        message:
          status < 500
            ? "The request could not be accepted."
            : "The request could not be completed.",
        retryable: false,
        trace_id: request.id,
      },
    });
  });
  return app;
}
