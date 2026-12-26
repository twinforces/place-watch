import { listPins } from "../../../lib/store.js";
import { fail, json } from "../../../lib/http.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return json(await listPins());
  } catch (err) {
    return fail(err);
  }
}
