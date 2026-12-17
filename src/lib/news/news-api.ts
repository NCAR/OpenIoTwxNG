import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { adminMiddleware } from "../platform/middleware";

const topic = z.enum(["heat", "flood", "storm", "drought", "fire", "cold", "local"]);

/** The news list. Public: no account needed. */
export const newsList = createServerFn({ method: "GET" })
  .validator(z.object({ topic: topic.nullable().optional(), limit: z.number().int().min(1).max(60).default(30), offset: z.number().int().min(0).max(1000).default(0) }))
  .handler(async ({ data }) => (await import("./news.server")).listNews({ topic: data.topic ?? null, limit: data.limit, offset: data.offset }));

/** Which sources are used, why, and how the last fetch of each went. Public: the list is part of how the page earns trust. */
export const newsSources = createServerFn({ method: "GET" }).handler(async () => (await import("./news.server")).newsSourceStatus());

/** Administrators can fetch right now instead of waiting for the next refresh. */
export const newsRefreshNow = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .handler(async () => (await import("./news.server")).refreshNews());
