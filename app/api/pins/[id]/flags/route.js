import { addFlag } from "../../../../../lib/store.js";
import { fail, json } from "../../../../../lib/http.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request, { params }) {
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
