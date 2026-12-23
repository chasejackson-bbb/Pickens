import { prisma } from "@/lib/prisma";
import { handleRoute } from "@/lib/api-helpers";
import { availableTeams, getCurrentTurn } from "@/lib/draft";
import { makePick, PickRaceError } from "@/lib/makePick";
import { getWeekDetail } from "@/lib/queries";

/**
 * Called repeatedly by any open week page while the draft is live (see the polling effect in
 * WeekBoard.tsx) -- not on a schedule. If it's currently a queued, autodraft-enabled player's
 * turn, this picks the first team still available from their queue on their behalf; otherwise
 * it's a no-op. The queue lookup and the decision of what to pick both happen here, server-
 * side, so no client ever needs to see (and therefore can't display) another player's queue
 * contents just to make autodraft work.
 */
export async function POST(_req: Request, { params }: { params: { weekId: string } }) {
  return handleRoute(async () => {
    const week = await prisma.week.findUnique({
      where: { id: params.weekId },
      include: { games: true, picks: true, draftOrder: true },
    });
    if (!week || week.status !== "drafting" || !week.draftOrder || week.picksPerPlayer === null) {
      return { autoPicked: false, week: await getWeekDetail(params.weekId) };
    }

    const baseOrder: string[] = JSON.parse(week.draftOrder.order);
    const turn = getCurrentTurn(baseOrder, week.picks.length, week.picksPerPlayer);
    if (!turn) {
      return { autoPicked: false, week: await getWeekDetail(params.weekId) };
    }

    const queue = await prisma.draftQueue.findUnique({
      where: { weekId_playerId: { weekId: week.id, playerId: turn.playerId } },
    });
    if (!queue || !queue.autodraftEnabled) {
      return { autoPicked: false, week: await getWeekDetail(params.weekId) };
    }

    const weekTeams = [...new Set(week.games.flatMap((g) => [g.homeTeam, g.awayTeam]))];
    const pickedTeams = week.picks.map((p) => p.teamPicked);
    const pool = availableTeams(weekTeams, pickedTeams);
    const queuedTeams: string[] = JSON.parse(queue.teams);
    const nextTeam = queuedTeams.find((t) => pool.includes(t));

    // Queue exhausted (every team on it is already taken) -- leave it for a manual pick rather
    // than guessing at a substitute.
    if (!nextTeam) {
      return { autoPicked: false, week: await getWeekDetail(params.weekId) };
    }

    try {
      await makePick(week.id, turn.playerId, nextTeam);
    } catch (e) {
      // A concurrent tick from another open tab can win the same turn; the loser just retries
      // on its next tick a few seconds later rather than surfacing this as a real error.
      if (e instanceof PickRaceError) {
        return { autoPicked: false, week: await getWeekDetail(params.weekId) };
      }
      throw e;
    }
    return { autoPicked: true, playerId: turn.playerId, team: nextTeam, week: await getWeekDetail(params.weekId) };
  });
}
