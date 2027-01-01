import { addVote } from "../../../../../lib/store.js";
import { fail, json } from "../../../../../lib/http.js";
import { allowWrite } from "../../../../../lib/rate.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request, { params }) {
  if (!allowWrite(request, "vote")) return json({ error: "too many votes" }, 429);
  try {
    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    const row = await addVote(id, String(body?.kind || "sketchy"), body?.name);
    if (!row) return json({ error: "not found" }, 404);
    return json(row, 201);
  } catch (err) {
    return fail(err, 400);
  }
}
