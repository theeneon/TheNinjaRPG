import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { QUICK_PVP_SETTING } from "@/drizzle/constants";
import { gameSetting, quickPvpQueue, userData } from "@/drizzle/schema";
import { actionReadinessSqlSet } from "@/queries/actionReadiness";
import {
  withoutCaravanEscort,
  withoutDungeonReservation,
} from "@/queries/activityReservation";
import type { DrizzleClient } from "@/server/db";
import type { ActionReadinessWrite } from "@/server/utils/actionReadiness";

const queue = quickPvpQueue;
const live = and(eq(queue.hasClaimed, true), eq(userData.status, "QUEUED"));
const fresh = sql`${queue.createdAt} >= CURRENT_TIMESTAMP(3) - INTERVAL 1 DAY`;
const enabled = and(eq(gameSetting.id, QUICK_PVP_SETTING), eq(gameSetting.value, 1));

export const quickPlayer = (client: DrizzleClient, userId: string) =>
  client.query.userData.findFirst({
    where: eq(userData.userId, userId),
    columns: { status: true, battleId: true, pvpSilverDay: true, dailyPvpSilver: true },
  });

/** Return the caller's claim even after expiry, so it can still be released. */
export const quickEntries = (client: DrizzleClient, userId: string) =>
  client
    .select({
      id: queue.id,
      createdAt: queue.createdAt,
      expired: sql<number>`NOT (${fresh})`.mapWith(Number),
    })
    .from(queue)
    .innerJoin(userData, eq(userData.userId, queue.userId))
    .where(and(live, eq(queue.userId, userId)))
    .limit(1);

export const oldestQuickOpponent = (client: DrizzleClient, userId: string) =>
  client
    .select({ id: queue.id, userId: queue.userId, createdAt: queue.createdAt })
    .from(queue)
    .innerJoin(userData, eq(userData.userId, queue.userId))
    .where(and(live, fresh, ne(queue.userId, userId), eq(userData.isBanned, false)))
    .orderBy(asc(queue.createdAt), asc(queue.id))
    .limit(1);

export const quickPopulation = (client: DrizzleClient) =>
  client.$count(
    queue,
    and(
      eq(queue.hasClaimed, true),
      fresh,
      sql`EXISTS (SELECT 1 FROM ${userData} WHERE ${userData.userId}=${queue.userId} AND ${userData.status}='QUEUED')`,
    ),
  );

export const provisionQuickEntry = (
  client: DrizzleClient,
  userId: string,
  id: string,
) => client.insert(queue).values({ userId, id });

/** The status claim publishes this entry and retires stale claims left by interrupted cleanup. */
export const claimQuickEntry = (
  client: DrizzleClient,
  userId: string,
  id: string,
  readiness: ActionReadinessWrite,
) =>
  client.execute(sql`UPDATE ${userData}
 INNER JOIN ${queue} ON ${queue.userId} = ${userData.userId}
 INNER JOIN ${gameSetting} ON ${enabled}
 LEFT JOIN ${queue} stale ON stale.userId = ${userData.userId} AND stale.hasClaimed = true
 SET ${actionReadinessSqlSet(readiness)} ${userData.status} = 'QUEUED', ${queue.hasClaimed} = true, stale.hasClaimed=false
 WHERE ${userData.userId} = ${userId} AND ${readiness.where ?? eq(userData.status, "AWAKE")}
 AND ${userData.isBanned}=false AND ${withoutCaravanEscort()} AND ${withoutDungeonReservation()}
 AND ${queue.id} = ${id} AND ${queue.hasClaimed} = false`);

export const deleteQuickEntries = (
  client: DrizzleClient,
  ids: string[],
  provisional = false,
) =>
  client
    .delete(queue)
    .where(
      and(
        inArray(queue.id, ids),
        provisional ? eq(queue.hasClaimed, false) : undefined,
      ),
    );

export const deleteQuickQueueForUser = (client: DrizzleClient, userId: string) =>
  client.delete(queue).where(eq(queue.userId, userId));

export const releaseQuickEntry = (client: DrizzleClient, userId: string, id: string) =>
  client.execute(sql`UPDATE ${userData} INNER JOIN ${queue} ON ${queue.userId} = ${userData.userId}
 SET ${userData.status} = 'AWAKE', ${queue.hasClaimed} = false
 WHERE ${userData.userId} = ${userId} AND ${queue.id} = ${id} AND ${live}`);

// A single setting key serializes admission with shutdown. Retiring the claims in
// the same statement also prevents a partial battle rollback from requeuing them.
export const setQuickEnabled = (client: DrizzleClient, isEnabled: boolean) =>
  isEnabled
    ? client
        .insert(gameSetting)
        .values({
          id: QUICK_PVP_SETTING,
          name: QUICK_PVP_SETTING,
          value: 1,
          time: new Date(),
        })
        .onDuplicateKeyUpdate({ set: { value: 1, time: new Date() } })
    : client.execute(sql`UPDATE ${gameSetting}
 LEFT JOIN ${queue} ON ${queue.hasClaimed} = true
 LEFT JOIN ${userData} ON ${userData.userId} = ${queue.userId} AND ${userData.status} = 'QUEUED'
 SET ${gameSetting.value} = 0, ${gameSetting.time} = CURRENT_TIMESTAMP(3),
 ${queue.hasClaimed} = false, ${userData.status} = 'AWAKE'
 WHERE ${gameSetting.id} = ${QUICK_PVP_SETTING}`);

export const cleanQuickQueue = (client: DrizzleClient) =>
  client.execute(sql`DELETE q FROM ${queue} q LEFT JOIN ${userData} u ON u.userId = q.userId
 WHERE q.createdAt < CURRENT_TIMESTAMP(3) - INTERVAL 1 DAY
 OR (q.hasClaimed = true AND (u.userId IS NULL OR u.status NOT IN ('QUEUED','BATTLE')))`);
