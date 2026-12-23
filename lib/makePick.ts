import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { availableTeams, getCurrentTurn, isDraftComplete } from "./draft";
import { deriveLockedSpread } from "./scoring";

/** Thrown when two concurrent calls raced for the same turn -- see the transaction note below. */
export class PickRaceError extends Error {
  constructor() {
    super("Someone else just made a pick at the same moment -- please try again.");
    this.name = "PickRaceError";
  }
}

/**
 * Submit the next pick in a live snake draft. Enforces turn order and availability itself (not
 * just the caller's UI), so it's safe to call from anywhere that already knows it should be
 * this player's turn -- the manual "pick a team" button (app/api/weeks/[weekId]/pick/route.ts)
 * and the autodraft tick (app/api/weeks/[weekId]/autodraft/tick/route.ts) both go through this
 * one function so the two paths can never drift apart.
 *
 * Runs as a single Serializable transaction because autodraft means multiple open tabs can now
 * poll and attempt a pick for the same turn within the same few-second window (previously only
 * a human double-click could race, and even that was rare) -- without this, two concurrent
 * calls can both read "this team is still available" before either one's insert lands, and
 * both succeed, producing two picks for the same slot. Serializable isolation makes Postgres
 * detect that overlap and abort one side instead; the aborted caller gets a PickRaceError,
 * which the tick route treats as "try again next tick" and the manual route surfaces as a
 * plain "try again" message.
 */
export async function makePick(weekId: string, playerId: string, team: string) {
  try {
    return await prisma.$transaction(
      async (tx) => {
        const week = await tx.week.findUnique({
          where: { id: weekId },
          include: { games: true, picks: true, draftOrder: true },
        });
        if (!week) throw new Error("Week not found");
        if (week.status !== "drafting") throw new Error(`Week is not currently drafting (status: ${week.status})`);
        if (!week.draftOrder || week.picksPerPlayer === null) throw new Error("Draft order not set for this week");

        const baseOrder: string[] = JSON.parse(week.draftOrder.order);
        const picksMade = week.picks.length;
        const turn = getCurrentTurn(baseOrder, picksMade, week.picksPerPlayer);
        if (!turn) throw new Error("The draft for this week is already complete");
        if (turn.playerId !== playerId) throw new Error("It's not your turn to pick");

        const weekTeams = [...new Set(week.games.flatMap((g) => [g.homeTeam, g.awayTeam]))];
        const pickedTeams = week.picks.map((p) => p.teamPicked);
        const pool = availableTeams(weekTeams, pickedTeams);
        if (!pool.includes(team)) throw new Error(`${team} is not available (already picked or has a bye this week)`);

        const game = week.games.find((g) => g.homeTeam === team || g.awayTeam === team)!;
        const lockedSpread = deriveLockedSpread(team, game.homeTeam, game.homeSpread);

        const pick = await tx.pick.create({
          data: {
            weekId: week.id,
            playerId,
            gameId: game.id,
            teamPicked: team,
            lockedSpread,
            draftOrderPosition: turn.overallPickNumber,
            pickedAt: new Date(),
            result: "pending",
          },
        });

        const nowComplete = isDraftComplete(baseOrder, picksMade + 1, week.picksPerPlayer, pool.length - 1);
        if (nowComplete) {
          await tx.week.update({ where: { id: week.id }, data: { status: "in_progress" } });
        }

        return pick;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
    );
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2034") {
      throw new PickRaceError();
    }
    throw e;
  }
}
