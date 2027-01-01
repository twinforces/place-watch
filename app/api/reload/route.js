import { reload } from "../../../lib/store.js";
import { fail, json } from "../../../lib/http.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request) {
  const token = process.env.RELOAD_TOKEN?.trim() ?? "";
  if (!token) return json({ error: "not found" }, 404);
  if (request.headers.get("x-reload-token") !== token) {
    return json({ error: "unauthorized" }, 401);
  }
  try {
    return json(await reload());
  } catch (err) {
    return fail(err);
  }
}
