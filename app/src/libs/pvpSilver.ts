import { DAILY_PVP_SILVER_CAP } from "@/drizzle/constants";
import type { UserData } from "@/drizzle/schema";
import { getUtcDayKey } from "@/utils/time";

export const pvpSilverToday = (
  user: Pick<UserData, "dailyPvpSilver" | "pvpSilverDay">,
  now: Date,
) => (user.pvpSilverDay === getUtcDayKey(now) ? user.dailyPvpSilver : 0);

export const cappedPvpSilver = (
  user: Pick<UserData, "dailyPvpSilver" | "pvpSilverDay">,
  amount: number,
  now: Date,
) => Math.min(amount, Math.max(0, DAILY_PVP_SILVER_CAP - pvpSilverToday(user, now)));
