import { topVoted, VOTE_WINDOWS } from "../../../lib/store.js";
import { fail, json } from "../../../lib/http.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request) {
  try {
    const allowed = new Set(VOTE_WINDOWS.map((w) => w.id));
    const window = request.nextUrl.searchParams.get("window");
    const id = allowed.has(window) ? window : "all";
    return json(await topVoted(id));
  } catch (err) {
    return fail(err);
  }
}
