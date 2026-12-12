import db from "../database/db";
import { voiceSessions } from "../database/schema";
import { sql, eq, and } from "drizzle-orm";
import { normalizeChannelName } from "./channelAliases";
import {
    getParisDateStr,
    getParisMonth,
    getOverlapSecondsInParisHourRange,
} from "./parisTime";

export interface DBTimeUserStats {
    totalSec: number | null;
    activeSec: number;
    deafSec: number;
    totalSessions: number;
    maxSessionSec: number;
}

export interface DBTimeLeaderboardRow {
    userId: string;
    userName: string;
    totalSec: number;
}

export interface DBTimeFavChan {
    channelName: string;
    totalSec: number;
}

export interface DBBestDay {
    dayStr: string;
    totalSec: number;
}

export interface DBBestMonth {
    monthStr: string;
    totalSec: number;
}

export interface DBPartnerRow {
    userId: string;
    userName: string;
    overlapSec: number;
    privateDuoSec: number;
}

export interface UserYearBreakdown {
    aloneSec: number;
    duoSec: number;
    groupSec: number;
    nightSec: number;
    validSessions: number;
}

export function getUserStatsForYear(userId: string, year: number): DBTimeUserStats | undefined {
    const yearStr = String(year);
    return db
        .select({
            totalSec: sql<number>`SUM(${voiceSessions.durationSec})`,
            activeSec: sql<number>`SUM(${voiceSessions.activeSec})`,
            deafSec: sql<number>`SUM(${voiceSessions.deafSec})`,
            totalSessions: sql<number>`COUNT(*)`,
            maxSessionSec: sql<number>`MAX(${voiceSessions.durationSec})`,
        })
        .from(voiceSessions)
        .where(
            and(
                eq(voiceSessions.userId, userId),
                sql`strftime('%Y', ${voiceSessions.joinTime}) = ${yearStr}`
            )
        )
        .get() as DBTimeUserStats | undefined;
}

export function getUserRankForYear(userId: string, year: number): number {
    const yearStr = String(year);
    const row = db
        .select({
            rank: sql<number>`rank`,
        })
        .from(
            sql`(
                SELECT user_id, ROW_NUMBER() OVER (ORDER BY SUM(duration_sec) DESC) as rank
                FROM voice_sessions
                WHERE strftime('%Y', join_time) = ${yearStr}
                GROUP BY user_id
            )`
        )
        .where(sql`user_id = ${userId}`)
        .get() as { rank: number } | undefined;
    return row ? row.rank : 99;
}

export function getUserFavChannelForYear(userId: string, year: number): DBTimeFavChan | undefined {
    const yearStr = String(year);
    const rows = db
        .select({
            channelName: voiceSessions.channelName,
            totalSec: sql<number>`SUM(${voiceSessions.durationSec})`,
        })
        .from(voiceSessions)
        .where(
            and(
                eq(voiceSessions.userId, userId),
                sql`strftime('%Y', ${voiceSessions.joinTime}) = ${yearStr}`
            )
        )
        .groupBy(voiceSessions.channelName)
        .all() as DBTimeFavChan[];

    if (rows.length === 0) {
        return undefined;
    }

    const totals = new Map<string, number>();
    for (const r of rows) {
        const norm = normalizeChannelName(r.channelName);
        totals.set(norm, (totals.get(norm) || 0) + r.totalSec);
    }

    const best = Array.from(totals.entries()).sort((a, b) => b[1] - a[1])[0];
    return best ? { channelName: best[0], totalSec: best[1] } : undefined;
}

export function getUserBestDayForYear(userId: string, year: number): DBBestDay | undefined {
    const yearStr = String(year);
    const rows = db
        .select({
            joinTime: voiceSessions.joinTime,
            durationSec: voiceSessions.durationSec,
        })
        .from(voiceSessions)
        .where(
            and(
                eq(voiceSessions.userId, userId),
                sql`strftime('%Y', ${voiceSessions.joinTime}) = ${yearStr}`,
            ),
        )
        .all() as { joinTime: string; durationSec: number }[];

    const dayTotals = new Map<string, number>();
    for (const r of rows) {
        const ms = Date.parse(r.joinTime);
        if (Number.isNaN(ms)) {
            continue;
        }
        const dayStr = getParisDateStr(new Date(ms));
        dayTotals.set(dayStr, (dayTotals.get(dayStr) || 0) + r.durationSec);
    }

    const best = Array.from(dayTotals.entries()).sort((a, b) => b[1] - a[1])[0];
    return best ? { dayStr: best[0], totalSec: best[1] } : undefined;
}

export function getUserBestMonthForYear(userId: string, year: number): DBBestMonth | undefined {
    const yearStr = String(year);
    const rows = db
        .select({
            joinTime: voiceSessions.joinTime,
            durationSec: voiceSessions.durationSec,
        })
        .from(voiceSessions)
        .where(
            and(
                eq(voiceSessions.userId, userId),
                sql`strftime('%Y', ${voiceSessions.joinTime}) = ${yearStr}`,
            ),
        )
        .all() as { joinTime: string; durationSec: number }[];

    const monthTotals = new Map<number, number>();
    for (const r of rows) {
        const ms = Date.parse(r.joinTime);
        if (Number.isNaN(ms)) {
            continue;
        }
        const m = getParisMonth(new Date(ms));
        monthTotals.set(m, (monthTotals.get(m) || 0) + r.durationSec);
    }

    const best = Array.from(monthTotals.entries()).sort((a, b) => b[1] - a[1])[0];
    return best
        ? { monthStr: String(best[0]).padStart(2, "0"), totalSec: best[1] }
        : undefined;
}

export function getUserActiveMonthsCountForYear(userId: string, year: number): number {
    const breakdown = getUserMonthlyBreakdown(userId, year);
    return breakdown.filter((sec) => sec > 0).length;
}

export function getUserYearBreakdown(userId: string, year: number): UserYearBreakdown {
    const yearStr = String(year);
    const userRows = db
        .select({
            channelName: voiceSessions.channelName,
            joinTime: voiceSessions.joinTime,
            leaveTime: voiceSessions.leaveTime,
            durationSec: voiceSessions.durationSec,
        })
        .from(voiceSessions)
        .where(
            and(
                eq(voiceSessions.userId, userId),
                sql`${voiceSessions.durationSec} > 0`,
                sql`strftime('%Y', ${voiceSessions.joinTime}) = ${yearStr}`,
            ),
        )
        .all() as {
        channelName: string;
        joinTime: string;
        leaveTime: string;
        durationSec: number;
    }[];

    let nightSec = 0;
    let validSessions = 0;
    const targetChans = new Set<string>();
    for (const r of userRows) {
        if (r.durationSec >= 10) {
            validSessions++;
        }
        targetChans.add(normalizeChannelName(r.channelName));
        const startMs = Date.parse(r.joinTime);
        const endMs = Date.parse(r.leaveTime);
        if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs > startMs) {
            nightSec += getOverlapSecondsInParisHourRange(startMs, endMs, 0, 6);
        }
    }

    if (targetChans.size === 0) {
        return { aloneSec: 0, duoSec: 0, groupSec: 0, nightSec: 0, validSessions: 0 };
    }

    const allYearRows = db
        .select({
            userId: voiceSessions.userId,
            channelName: voiceSessions.channelName,
            joinTime: voiceSessions.joinTime,
            leaveTime: voiceSessions.leaveTime,
        })
        .from(voiceSessions)
        .where(
            and(
                sql`${voiceSessions.durationSec} > 0`,
                sql`strftime('%Y', ${voiceSessions.joinTime}) = ${yearStr}`,
            ),
        )
        .all() as {
        userId: string;
        channelName: string;
        joinTime: string;
        leaveTime: string;
    }[];

    const chanMap = new Map<string, typeof allYearRows>();
    for (const r of allYearRows) {
        const norm = normalizeChannelName(r.channelName);
        if (!targetChans.has(norm)) {
            continue;
        }
        const list = chanMap.get(norm) || [];
        list.push(r);
        chanMap.set(norm, list);
    }

    let aloneMs = 0;
    let duoMs = 0;
    let groupMs = 0;

    for (const chanSessions of chanMap.values()) {
        const events: { time: number; type: "leave" | "join"; userId: string }[] = [];
        for (const s of chanSessions) {
            const start = Date.parse(s.joinTime);
            const end = Date.parse(s.leaveTime);
            if (Number.isNaN(start) || Number.isNaN(end) || end <= start) {
                continue;
            }
            events.push({ time: start, type: "join", userId: s.userId });
            events.push({ time: end, type: "leave", userId: s.userId });
        }
        events.sort((a, b) => a.time - b.time || (a.type === "leave" ? -1 : 1));
        const refCounts = new Map<string, number>();
        let prevTime: number | null = null;
        for (const ev of events) {
            if (prevTime !== null && ev.time > prevTime && refCounts.has(userId)) {
                const delta = ev.time - prevTime;
                if (refCounts.size === 1) {
                    aloneMs += delta;
                } else if (refCounts.size === 2) {
                    duoMs += delta;
                } else {
                    groupMs += delta;
                }
            }
            if (ev.type === "join") {
                refCounts.set(ev.userId, (refCounts.get(ev.userId) || 0) + 1);
            } else {
                const cur = refCounts.get(ev.userId) || 1;
                if (cur <= 1) {
                    refCounts.delete(ev.userId);
                } else {
                    refCounts.set(ev.userId, cur - 1);
                }
            }
            prevTime = ev.time;
        }
    }

    return {
        aloneSec: Math.floor(aloneMs / 1000),
        duoSec: Math.floor(duoMs / 1000),
        groupSec: Math.floor(groupMs / 1000),
        nightSec,
        validSessions,
    };
}

export function getUserMonthlyBreakdown(userId: string, year: number): number[] {
    const yearStr = String(year);
    const rows = db
        .select({
            monthNum: sql<number>`CAST(strftime('%m', ${voiceSessions.joinTime}) AS INTEGER)`,
            totalSec: sql<number>`SUM(${voiceSessions.durationSec})`,
        })
        .from(voiceSessions)
        .where(
            and(
                eq(voiceSessions.userId, userId),
                sql`strftime('%Y', ${voiceSessions.joinTime}) = ${yearStr}`
            )
        )
        .groupBy(sql`strftime('%m', ${voiceSessions.joinTime})`)
        .all() as { monthNum: number; totalSec: number }[];

    const breakdown = new Array(12).fill(0);
    rows.forEach((r) => {
        if (r.monthNum >= 1 && r.monthNum <= 12) {
            breakdown[r.monthNum - 1] = r.totalSec;
        }
    });
    return breakdown;
}

export function getUserTopPartnersForYear(userId: string, year: number, limit = 3): DBPartnerRow[] {
    const yearStr = String(year);
    const allYearRows = db
        .select({
            userId: voiceSessions.userId,
            userName: voiceSessions.userName,
            channelName: voiceSessions.channelName,
            joinTime: voiceSessions.joinTime,
            leaveTime: voiceSessions.leaveTime,
        })
        .from(voiceSessions)
        .where(
            and(
                sql`${voiceSessions.durationSec} > 0`,
                sql`strftime('%Y', ${voiceSessions.joinTime}) = ${yearStr}`,
            ),
        )
        .all() as {
        userId: string;
        userName: string;
        channelName: string;
        joinTime: string;
        leaveTime: string;
    }[];

    const targetChans = new Set<string>();
    for (const r of allYearRows) {
        if (r.userId === userId) {
            targetChans.add(normalizeChannelName(r.channelName));
        }
    }
    if (targetChans.size === 0) {
        return [];
    }

    const chanMap = new Map<string, typeof allYearRows>();
    for (const r of allYearRows) {
        const norm = normalizeChannelName(r.channelName);
        if (!targetChans.has(norm)) {
            continue;
        }
        const list = chanMap.get(norm) || [];
        list.push(r);
        chanMap.set(norm, list);
    }

    const partnerMap = new Map<
        string,
        { userName: string; overlapMs: number; privateMs: number }
    >();

    for (const chanSessions of chanMap.values()) {
        const events: {
            time: number;
            type: "leave" | "join";
            userId: string;
            userName: string;
        }[] = [];
        for (const s of chanSessions) {
            const start = Date.parse(s.joinTime);
            const end = Date.parse(s.leaveTime);
            if (Number.isNaN(start) || Number.isNaN(end) || end <= start) {
                continue;
            }
            events.push({
                time: start,
                type: "join",
                userId: s.userId,
                userName: s.userName,
            });
            events.push({
                time: end,
                type: "leave",
                userId: s.userId,
                userName: s.userName,
            });
        }
        events.sort((a, b) => a.time - b.time || (a.type === "leave" ? -1 : 1));
        const refCounts = new Map<string, number>();
        const userNames = new Map<string, string>();
        let prevTime: number | null = null;

        for (const ev of events) {
            if (prevTime !== null && ev.time > prevTime && refCounts.has(userId)) {
                const delta = ev.time - prevTime;
                const isPrivateDuo = refCounts.size === 2;
                for (const otherId of refCounts.keys()) {
                    if (otherId === userId) {
                        continue;
                    }
                    const existing = partnerMap.get(otherId) || {
                        userName: userNames.get(otherId) || "Inconnu",
                        overlapMs: 0,
                        privateMs: 0,
                    };
                    existing.overlapMs += delta;
                    if (isPrivateDuo) {
                        existing.privateMs += delta;
                    }
                    existing.userName = userNames.get(otherId) || existing.userName;
                    partnerMap.set(otherId, existing);
                }
            }
            if (ev.type === "join") {
                refCounts.set(ev.userId, (refCounts.get(ev.userId) || 0) + 1);
                userNames.set(ev.userId, ev.userName);
            } else {
                const cur = refCounts.get(ev.userId) || 1;
                if (cur <= 1) {
                    refCounts.delete(ev.userId);
                } else {
                    refCounts.set(ev.userId, cur - 1);
                }
            }
            prevTime = ev.time;
        }
    }

    return Array.from(partnerMap.entries())
        .map(([id, data]) => ({
            userId: id,
            userName: data.userName,
            overlapSec: Math.floor(data.overlapMs / 1000),
            privateDuoSec: Math.floor(data.privateMs / 1000),
        }))
        .sort((a, b) => b.overlapSec - a.overlapSec)
        .slice(0, limit);
}

export function getYearlyLeaderboard(year: number): DBTimeLeaderboardRow[] {
    const yearStr = String(year);
    return db
        .select({
            userId: voiceSessions.userId,
            userName: voiceSessions.userName,
            totalSec: sql<number>`SUM(${voiceSessions.durationSec})`,
        })
        .from(voiceSessions)
        .where(sql`strftime('%Y', ${voiceSessions.joinTime}) = ${yearStr}`)
        .groupBy(voiceSessions.userId)
        .orderBy(sql`SUM(${voiceSessions.durationSec}) DESC`)
        .all() as DBTimeLeaderboardRow[];
}

export function getMonthlyLeaderboard(year: number, month: number): DBTimeLeaderboardRow[] {
    const yearMonthStr = `${year}-${String(month).padStart(2, "0")}`;
    return db
        .select({
            userId: voiceSessions.userId,
            userName: voiceSessions.userName,
            totalSec: sql<number>`SUM(${voiceSessions.durationSec})`,
        })
        .from(voiceSessions)
        .where(sql`strftime('%Y-%m', ${voiceSessions.joinTime}) = ${yearMonthStr}`)
        .groupBy(voiceSessions.userId)
        .orderBy(sql`SUM(${voiceSessions.durationSec}) DESC`)
        .all() as DBTimeLeaderboardRow[];
}

export function getYearlyServerOverview(year: number): {
    totalSec: number;
    totalActiveSec: number;
    totalDeafSec: number;
    uniqueUsers: number;
    totalSessions: number;
    topChannel: string;
    busiestDay: string;
} {
    const yearStr = String(year);

    const totals = db
        .select({
            totalSec: sql<number>`SUM(${voiceSessions.durationSec})`,
            totalActiveSec: sql<number>`SUM(${voiceSessions.activeSec})`,
            totalDeafSec: sql<number>`SUM(${voiceSessions.deafSec})`,
            uniqueUsers: sql<number>`COUNT(DISTINCT ${voiceSessions.userId})`,
            totalSessions: sql<number>`COUNT(*)`,
        })
        .from(voiceSessions)
        .where(sql`strftime('%Y', ${voiceSessions.joinTime}) = ${yearStr}`)
        .get() as {
        totalSec: number | null;
        totalActiveSec: number | null;
        totalDeafSec: number | null;
        uniqueUsers: number;
        totalSessions: number;
    } | undefined;

    const yearChanRows = db
        .select({
            channelName: voiceSessions.channelName,
            totalSec: sql<number>`SUM(${voiceSessions.durationSec})`,
        })
        .from(voiceSessions)
        .where(sql`strftime('%Y', ${voiceSessions.joinTime}) = ${yearStr}`)
        .groupBy(voiceSessions.channelName)
        .all() as { channelName: string; totalSec: number }[];

    const yearChanTotals = new Map<string, number>();
    for (const r of yearChanRows) {
        const norm = normalizeChannelName(r.channelName);
        yearChanTotals.set(norm, (yearChanTotals.get(norm) || 0) + r.totalSec);
    }
    const topChanEntry = Array.from(yearChanTotals.entries()).sort(
        (a, b) => b[1] - a[1],
    )[0];
    const topChan = topChanEntry
        ? { channelName: topChanEntry[0], totalSec: topChanEntry[1] }
        : undefined;

    const busiestDayRows = db
        .select({
            joinTime: voiceSessions.joinTime,
            durationSec: voiceSessions.durationSec,
        })
        .from(voiceSessions)
        .where(sql`strftime('%Y', ${voiceSessions.joinTime}) = ${yearStr}`)
        .all() as { joinTime: string; durationSec: number }[];

    const dayTotals = new Map<string, number>();
    for (const r of busiestDayRows) {
        const ms = Date.parse(r.joinTime);
        if (Number.isNaN(ms)) {
            continue;
        }
        const dayStr = getParisDateStr(new Date(ms));
        dayTotals.set(dayStr, (dayTotals.get(dayStr) || 0) + r.durationSec);
    }
    const busiestEntry = Array.from(dayTotals.entries()).sort(
        (a, b) => b[1] - a[1],
    )[0];
    const busiestDayRow = busiestEntry
        ? { dayStr: busiestEntry[0], totalSec: busiestEntry[1] }
        : undefined;

    return {
        totalSec: totals?.totalSec || 0,
        totalActiveSec: totals?.totalActiveSec || 0,
        totalDeafSec: totals?.totalDeafSec || 0,
        uniqueUsers: totals?.uniqueUsers || 0,
        totalSessions: totals?.totalSessions || 0,
        topChannel: topChan?.channelName || "Inconnu",
        busiestDay: busiestDayRow?.dayStr || "Aucun",
    };
}

