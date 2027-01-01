import { getPin } from "../../../../lib/store.js";
import { fail, json } from "../../../../lib/http.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request, { params }) {
  try {
    const { id } = await params;
    const row = await getPin(id);
    if (!row) return json({ error: "not found" }, 404);
    return json(row);
  } catch (err) {
    return fail(err);
  }
}
