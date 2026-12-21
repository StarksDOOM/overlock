import { Request } from "express";
import jwt from "jsonwebtoken";

export interface JwtPayload {
  sub: string;
  role?: string;
  iat?: number;
  exp?: number;
}

export class AuthError extends Error {
  public readonly status = 401;
  constructor(message: string) {
    super(message);
    this.name = "AuthError";
  }
}

export function expressAuthentication(
  request: Request,
  securityName: string,
  _scopes?: string[]
): Promise<JwtPayload> {
  if (securityName !== "jwt") {
    return Promise.reject(new AuthError(`Unknown security scheme: ${securityName}`));
  }

  const authHeader = request.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return Promise.reject(new AuthError("Missing or invalid Authorization header"));
  }

  const token = authHeader.slice("Bearer ".length).trim();
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    return Promise.reject(new Error("JWT_SECRET environment variable is not configured"));
  }

  return new Promise((resolve, reject) => {
    jwt.verify(token, secret, (err, decoded) => {
      if (err || !decoded || typeof decoded === "string") {
        reject(new AuthError("Invalid or expired JWT token"));
        return;
      }
      const payload = decoded as JwtPayload;
      if (!payload.sub || typeof payload.sub !== "string" || !payload.sub.trim()) {
        reject(new AuthError("JWT subject (sub) is required"));
        return;
      }
      resolve({ ...payload, sub: payload.sub.trim() });
    });
  });
}
