import express, { json, urlencoded, Request, Response, NextFunction } from "express";
import swaggerUi from "swagger-ui-express";
import { ValidateError } from "tsoa";
import { RegisterRoutes } from "./tsoa/routes";
import { HttpError } from "./errors/http-error";
import { AuthError } from "./auth/authentication";

export const app = express();

app.use(json());
app.use(urlencoded({ extended: true }));

// Minimal CORS support for local frontend dashboard
app.use((req: Request, res: Response, next: NextFunction) => {
  const origin = process.env.CORS_ORIGIN ?? "http://localhost:3000";
  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type,Authorization,X-Idempotency-Key"
  );
  if (req.method === "OPTIONS") {
    res.sendStatus(204);
    return;
  }
  next();
});

// Swagger UI serving generated OpenAPI 3.0 spec
app.use("/docs", swaggerUi.serve, async (_req: Request, res: Response) => {
  const spec = await import("./tsoa/swagger.json");
  res.send(swaggerUi.generateHTML(spec));
});

RegisterRoutes(app);

// 404 handler
app.use((_req: Request, res: Response) => {
  res.status(404).json({ error: "NOT_FOUND", message: "Route not found" });
});

// Centralized error handler
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof ValidateError) {
    res.status(422).json({
      error: "VALIDATION_FAILED",
      message: "Request validation failed",
      details: err.fields,
    });
    return;
  }

  if (err instanceof AuthError) {
    res.status(err.status).json({
      error: "UNAUTHORIZED",
      message: err.message,
    });
    return;
  }

  if (err instanceof HttpError) {
    res.status(err.status).json({
      error: err.code,
      message: err.message,
      details: err.details,
    });
    return;
  }

  const message = err instanceof Error ? err.message : "Internal server error";
  console.error("Unhandled error:", message);
  res.status(500).json({ error: "INTERNAL_ERROR", message: "Internal server error" });
});
