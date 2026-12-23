import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { handleRoute } from "@/lib/api-helpers";

/**
 * A player's own autodraft queue is only ever returned to that same player -- the "playerId"
 * here isn't an authenticated session (this app has none), just the caller declaring who it's
 * asking for, same trust model as the rest of the app. The point of keeping this a separate
 * endpoint from week-detail is so the regular week payload (visible to everyone) never carries
 * queue contents, only the public autodraftEnabled flag (see lib/queries.ts#getWeekDetail).
 */
export async function GET(req: Request, { params }: { params: { weekId: string } }) {
  return handleRoute(async () => {
    const playerId = new URL(req.url).searchParams.get("playerId");
    if (!playerId) throw new Error("playerId is required");

    const queue = await prisma.draftQueue.findUnique({
      where: { weekId_playerId: { weekId: params.weekId, playerId } },
    });
    return {
      teams: queue ? (JSON.parse(queue.teams) as string[]) : [],
      autodraftEnabled: queue?.autodraftEnabled ?? false,
    };
  });
}

const putSchema = z.object({
  playerId: z.string(),
  teams: z.array(z.string()).optional(),
  autodraftEnabled: z.boolean().optional(),
});

/** Upsert the caller's own queue and/or autodraft toggle. Either field alone is a partial update. */
export async function PUT(req: Request, { params }: { params: { weekId: string } }) {
  return handleRoute(async () => {
    const { playerId, teams, autodraftEnabled } = putSchema.parse(await req.json());

    const existing = await prisma.draftQueue.findUnique({
      where: { weekId_playerId: { weekId: params.weekId, playerId } },
    });
    const nextTeams = teams !== undefined ? JSON.stringify(teams) : existing?.teams ?? "[]";
    const nextEnabled = autodraftEnabled !== undefined ? autodraftEnabled : existing?.autodraftEnabled ?? false;

    await prisma.draftQueue.upsert({
      where: { weekId_playerId: { weekId: params.weekId, playerId } },
      update: { teams: nextTeams, autodraftEnabled: nextEnabled },
      create: { weekId: params.weekId, playerId, teams: nextTeams, autodraftEnabled: nextEnabled },
    });

    return { teams: JSON.parse(nextTeams) as string[], autodraftEnabled: nextEnabled };
  });
}
