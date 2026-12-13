import { toNextJsHandler } from "better-auth/next-js";
import { getAuth, runInAuthTx } from "@/features/auth/server/auth";

export const dynamic = "force-dynamic";

function wrapHandler(fn: (request: Request) => Promise<Response>) {
  return (request: Request) => runInAuthTx(() => fn(request));
}

export async function GET(request: Request) {
  const handlers = toNextJsHandler(getAuth());
  return wrapHandler(handlers.GET)(request);
}

export async function POST(request: Request) {
  const handlers = toNextJsHandler(getAuth());
  return wrapHandler(handlers.POST)(request);
}

export async function PATCH(request: Request) {
  const handlers = toNextJsHandler(getAuth());
  return wrapHandler(handlers.PATCH)(request);
}

export async function PUT(request: Request) {
  const handlers = toNextJsHandler(getAuth());
  return wrapHandler(handlers.PUT)(request);
}

export async function DELETE(request: Request) {
  const handlers = toNextJsHandler(getAuth());
  return wrapHandler(handlers.DELETE)(request);
}
