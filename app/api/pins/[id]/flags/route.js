import { addFlag } from "../../../../../lib/store.js";
import { fail, json } from "../../../../../lib/http.js";
import { allowWrite } from "../../../../../lib/rate.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request, { params }) {
  if (!allowWrite(request, "flag")) return json({ error: "too many flags" }, 429);
  try {
    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    const flag = await addFlag(id, String(body?.reason || ""), body?.note);
    if (!flag) return json({ error: "not found" }, 404);
    return json(flag, 201);
  } catch (err) {
    return fail(err, 400);
  }
}
