import { boards } from "../../../lib/store.js";
import { fail, json } from "../../../lib/http.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return json(await boards());
  } catch (err) {
    return fail(err);
  }
}
