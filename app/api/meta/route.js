import { REASON_LABELS, VOTE_WINDOWS } from "../../../lib/store.js";
import { json } from "../../../lib/http.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return json({
    reasons: REASON_LABELS,
    windows: VOTE_WINDOWS,
    disclaimer:
      "Watch list of places that share a pin across public programs. Overlap is not a fraud determination.",
  });
}
