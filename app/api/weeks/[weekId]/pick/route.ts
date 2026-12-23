import { z } from "zod";
import { handleRoute } from "@/lib/api-helpers";
import { makePick } from "@/lib/makePick";
import { getWeekDetail } from "@/lib/queries";

const schema = z.object({
  playerId: z.string(),
  team: z.string().min(1),
});

/**
 * Submit the next pick in a live snake draft. Enforces turn order server-side (only the
 * player whose turn it is can succeed) so this is safe to call from any client without
 * trusting the UI to gate it.
 */
export async function POST(req: Request, { params }: { params: { weekId: string } }) {
  return handleRoute(async () => {
    const { playerId, team } = schema.parse(await req.json());
    const pick = await makePick(params.weekId, playerId, team);
    return { pick, week: await getWeekDetail(params.weekId) };
  });
}
