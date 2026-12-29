import { createServer, type Server as HttpServer } from "node:http";
import cors from "cors";
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import { rateLimit } from "express-rate-limit";
import helmet from "helmet";
import { Server as SocketIoServer } from "socket.io";
import { analyticsRoutes } from "./audit/analyticsRoutes";
import { flushAuditEvents } from "./audit/auditService";
import { env } from "./config/env";
import { postgres } from "./db/postgres";
import { redis } from "./db/redis";
import { generateEmbedding } from "./knowledge/embeddings";
import { extractIntent } from "./llm/llmAdapter";
import { bankRoutes } from "./mockBank/bankRoutes";
import { registerSupervisorNamespace } from "./handoff/handoffService";
import {
  registerCallNamespace,
  waitForCallClosures,
} from "./voice/callSocketHandler";

const configuredApiKey = env.LLM_PROVIDER === "openai"
  ? env.OPENAI_API_KEY.trim()
  : env.LLM_PROVIDER === "groq"
    ? (env.GROQ_API_KEY?.trim() ?? "")
    : env.GEMINI_API_KEY.trim();
type WarmupStatus = "pending" | "done" | "skipped";
let warmupStatus: WarmupStatus = "pending";

class OperationTimeoutError extends Error {
  constructor(errorCode: string) {
    super(errorCode);
    this.name = "OperationTimeoutError";
  }
}

function withTimeout<T>(
  operation: Promise<T>,
  milliseconds: number,
  errorCode: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<T>((_resolve, reject) => {
    timer = setTimeout(() => reject(new OperationTimeoutError(errorCode)), milliseconds);
  });
  return Promise.race([operation, timeout]).finally(() => clearTimeout(timer));
}

function probePostgres(): Promise<void> {
  return withTimeout(
    postgres.query("SELECT 1").then(() => undefined),
    2500,
    "POSTGRES_HEALTH_CHECK_TIMEOUT",
  );
}

function probeRedis(): Promise<string> {
  return withTimeout(redis.ping(), 2500, "REDIS_HEALTH_CHECK_TIMEOUT");
}

export interface RunningServer {
  app: Express;
  httpServer: HttpServer;
  io: SocketIoServer;
}

export function createApp(): Express {
  const app = express();
  app.use(helmet());
  app.use(cors({
    origin: env.CORS_ORIGIN,
    methods: ["GET", "POST", "OPTIONS"],
  }));
  app.use(rateLimit({
    windowMs: 60_000,
    limit: 120,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_request, response) => {
      response.status(429).json({ error: "RATE_LIMITED" });
    },
  }));
  app.use(express.json({ limit: "100kb" }));

  app.get("/health", async (_request, response) => {
    let dependency = "Postgres";
    try {
      await probePostgres();
      dependency = "Redis";
      if (await probeRedis() !== "PONG") {
        throw new Error("REDIS_HEALTH_CHECK_FAILED");
      }
      response.status(200).json({ status: "ok", warmup: warmupStatus });
    } catch (error) {
      console.warn(
        `${dependency} health check failed:`,
        error instanceof Error ? error.name : "UnknownError",
      );
      response.status(503).json({ status: "unavailable", warmup: warmupStatus });
    }
  });
  app.use("/api/mock-bank", bankRoutes);
  app.use("/api/analytics", analyticsRoutes);
  app.use((_request, response) => {
    response.status(404).json({ error: "NOT_FOUND" });
  });
  app.use((
    error: unknown,
    _request: Request,
    response: Response,
    _next: NextFunction,
  ) => {
    const status =
      typeof error === "object" &&
      error !== null &&
      "status" in error &&
      typeof error.status === "number" &&
      error.status >= 400 &&
      error.status < 600
        ? error.status
        : 500;
    response.status(status).json({
      error: status === 413
        ? "PAYLOAD_TOO_LARGE"
        : status === 400
          ? "INVALID_REQUEST"
          : "INTERNAL_SERVER_ERROR",
    });
  });
  return app;
}

async function runWarmupStep(
  name: string,
  operation: () => Promise<unknown>,
  onTimeout?: () => void,
): Promise<void> {
  try {
    await withTimeout(
      Promise.resolve().then(operation),
      5000,
      `${name.toUpperCase()}_WARMUP_TIMEOUT`,
    );
  } catch (error) {
    if (error instanceof OperationTimeoutError) {
      onTimeout?.();
    }
    console.warn(
      `${name} warm-up failed:`,
      error instanceof Error ? error.name : "UnknownError",
    );
  }
}

async function warmUp(): Promise<WarmupStatus> {
  await runWarmupStep("Postgres", () => postgres.query("SELECT 1"));
  await runWarmupStep("Redis", () => redis.ping());
  if (!configuredApiKey) {
    return "skipped";
  }

  await runWarmupStep(
    "Embedding",
    () => generateEmbedding("AU Vaani startup warm-up"),
  );
  const controller = new AbortController();
  await runWarmupStep(
    "LLM",
    () => extractIntent(
      "Hello, what can you help me with?",
      [],
      undefined,
      { signal: controller.signal },
    ),
    () => controller.abort(),
  );
  return "done";
}

function listen(httpServer: HttpServer, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error) => {
      httpServer.off("listening", onListening);
      reject(error);
    };
    const onListening = () => {
      httpServer.off("error", onError);
      resolve();
    };
    httpServer.once("error", onError);
    httpServer.once("listening", onListening);
    httpServer.listen(port, "0.0.0.0");
  });
}

function registerShutdownHandlers(io: SocketIoServer): void {
  let shutdown: Promise<void> | undefined;
  const shutdownHandler = (signal: NodeJS.Signals) => {
    if (shutdown) {
      return;
    }
    console.info(`Received ${signal}; shutting down.`);
    shutdown = (async () => {
      const failures: unknown[] = [];
      try {
        await new Promise<void>((resolve, reject) => {
          io.close((error?: Error) => error ? reject(error) : resolve());
        });
      } catch (error) {
        failures.push(error);
      }
      try {
        await waitForCallClosures();
      } catch (error) {
        failures.push(error);
      }
      try {
        await flushAuditEvents();
      } catch (error) {
        failures.push(error);
      }
      const resources = await Promise.allSettled([
        postgres.end(),
        redis.quit(),
      ]);
      for (const result of resources) {
        if (result.status === "rejected") {
          failures.push(result.reason);
        }
      }
      if (failures.length > 0) {
        console.error(
          "Graceful shutdown failed:",
          failures[0] instanceof Error ? failures[0].name : "UnknownError",
        );
        process.exitCode = 1;
      }
    })();
  };
  process.once("SIGINT", shutdownHandler);
  process.once("SIGTERM", shutdownHandler);
}

export async function startServer(): Promise<RunningServer> {
  const app = createApp();
  const httpServer = createServer(app);
  const io = new SocketIoServer(httpServer, {
    cors: {
      origin: env.CORS_ORIGIN,
      methods: ["GET", "POST"],
    },
    maxHttpBufferSize: 5 * 1024 * 1024,
    pingInterval: 25_000,
    pingTimeout: 20_000,
  });
  registerCallNamespace(io);
  registerSupervisorNamespace(io);
  warmupStatus = "pending";
  await listen(httpServer, env.PORT);
  console.info(`AU Vaani backend listening on port ${env.PORT}`);
  registerShutdownHandlers(io);
  void warmUp()
    .then((status) => {
      warmupStatus = status;
    })
    .catch((error: unknown) => {
      console.warn(
        "Startup warm-up failed:",
        error instanceof Error ? error.name : "UnknownError",
      );
      warmupStatus = "done";
    });
  return { app, httpServer, io };
}

if (require.main === module) {
  void startServer().catch((error: unknown) => {
    console.error(
      "Server startup failed:",
      error instanceof Error ? error.name : "UnknownError",
    );
    process.exitCode = 1;
  });
}
