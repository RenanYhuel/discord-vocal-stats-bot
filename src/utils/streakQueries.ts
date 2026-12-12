import db from "../database/db";
import { voiceSessions } from "../database/schema";
import { eq } from "drizzle-orm";
import {
    getParisDateStr,
    getPreviousParisDateStr,
    getParisDateRange,
    getParisDayOfWeek,
} from "./parisTime";
import { normalizeChannelName } from "./channelAliases";

export interface UserStreakData {
    currentStreak: number;
    bestStreak: number;
    recentDays: { dateStr: string; dayLabel: string; active: boolean }[];
}

export interface DuoStreakData {
    currentStreak: number;
    bestStreak: number;
}

export interface StreakLeaderboardRow {
    userId: string;
    userName: string;
    streak: number;
}

export interface DuoStreakLeaderboardRow {
    user1Id: string;
    user1Name: string;
    user2Id: string;
    user2Name: string;
    streak: number;
}

export function getUserStreak(userId: string): UserStreakData {
    const rows = db
        .select({
            joinTime: voiceSessions.joinTime,
            leaveTime: voiceSessions.leaveTime,
        })
        .from(voiceSessions)
        .where(eq(voiceSessions.userId, userId))
        .all() as { joinTime: string; leaveTime: string }[];

    if (rows.length === 0) {
        return { currentStreak: 0, bestStreak: 0, recentDays: [] };
    }

    const uniqueDays = new Set<string>();
    for (const r of rows) {
        const start = Date.parse(r.joinTime);
        const end = Date.parse(r.leaveTime);
        if (Number.isNaN(start) || Number.isNaN(end) || end <= start) {
            continue;
        }
        for (const day of getParisDateRange(start, end)) {
            uniqueDays.add(day);
        }
    }

    if (uniqueDays.size === 0) {
        return { currentStreak: 0, bestStreak: 0, recentDays: [] };
    }

    const sortedDays = Array.from(uniqueDays).sort();

    let bestStreak = 0;
    let tempStreak = 0;
    let prevDay: string | null = null;

    for (const d of sortedDays) {
        if (!prevDay) {
            tempStreak = 1;
        } else {
            const expectedPrev = getPreviousParisDateStr(d);
            if (prevDay === expectedPrev) {
                tempStreak++;
            } else {
                tempStreak = 1;
            }
        }
        if (tempStreak > bestStreak) {
            bestStreak = tempStreak;
        }
        prevDay = d;
    }

    const todayParis = getParisDateStr(new Date());
    const yesterdayParis = getPreviousParisDateStr(todayParis);

    let currentStreak = 0;
    let checkDate = uniqueDays.has(todayParis) ? todayParis : (uniqueDays.has(yesterdayParis) ? yesterdayParis : null);

    if (checkDate) {
        while (uniqueDays.has(checkDate)) {
            currentStreak++;
            checkDate = getPreviousParisDateStr(checkDate);
        }
    }

    const dayNames = ["Dim", "Lun", "Mar", "Mer", "Jeu", "Ven", "Sam"];
    const recentDays: { dateStr: string; dayLabel: string; active: boolean }[] = [];
    const now = new Date();

    for (let i = 6; i >= 0; i--) {
        const d = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
        const dStr = getParisDateStr(d);
        const dayLabel = dayNames[getParisDayOfWeek(d)];
        recentDays.push({
            dateStr: dStr,
            dayLabel,
            active: uniqueDays.has(dStr),
        });
    }

    return { currentStreak, bestStreak, recentDays };
}

export function getDuoStreak(userId1: string, userId2: string): DuoStreakData {
    const s1 = db
        .select({
            channelName: voiceSessions.channelName,
            joinTime: voiceSessions.joinTime,
            leaveTime: voiceSessions.leaveTime,
        })
        .from(voiceSessions)
        .where(eq(voiceSessions.userId, userId1))
        .all();

    if (s1.length === 0) {
        return { currentStreak: 0, bestStreak: 0 };
    }

    const s2 = db
        .select({
            channelName: voiceSessions.channelName,
            joinTime: voiceSessions.joinTime,
            leaveTime: voiceSessions.leaveTime,
        })
        .from(voiceSessions)
        .where(eq(voiceSessions.userId, userId2))
        .all();

    if (s2.length === 0) {
        return { currentStreak: 0, bestStreak: 0 };
    }

    const s2ByChannel = new Map<string, { join: number; leave: number }[]>();
    for (const row of s2) {
        const norm = normalizeChannelName(row.channelName);
        const list = s2ByChannel.get(norm) || [];
        list.push({
            join: Date.parse(row.joinTime),
            leave: Date.parse(row.leaveTime),
        });
        s2ByChannel.set(norm, list);
    }

    const commonDays = new Set<string>();

    for (const session of s1) {
        const norm = normalizeChannelName(session.channelName);
        const candidates = s2ByChannel.get(norm);
        if (!candidates) {
            continue;
        }
        const sJoin = Date.parse(session.joinTime);
        const sLeave = Date.parse(session.leaveTime);

        for (const o of candidates) {
            if (o.join >= sLeave || o.leave <= sJoin) {
                continue;
            }
            const overlapStart = Math.max(sJoin, o.join);
            const overlapEnd = Math.min(sLeave, o.leave);
            const diffSec = Math.floor((overlapEnd - overlapStart) / 1000);

            if (diffSec >= 30) {
                for (const day of getParisDateRange(overlapStart, overlapEnd)) {
                    commonDays.add(day);
                }
            }
        }
    }

    const sortedCommonDays = Array.from(commonDays).sort();
    if (sortedCommonDays.length === 0) {
        return { currentStreak: 0, bestStreak: 0 };
    }

    let bestStreak = 0;
    let tempStreak = 0;
    let prevDay: string | null = null;

    for (const d of sortedCommonDays) {
        if (!prevDay) {
            tempStreak = 1;
        } else {
            const expectedPrev = getPreviousParisDateStr(d);
            if (prevDay === expectedPrev) {
                tempStreak++;
            } else {
                tempStreak = 1;
            }
        }
        if (tempStreak > bestStreak) {
            bestStreak = tempStreak;
        }
        prevDay = d;
    }

    const todayParis = getParisDateStr(new Date());
    const yesterdayParis = getPreviousParisDateStr(todayParis);

    let currentStreak = 0;
    let checkDate = commonDays.has(todayParis) ? todayParis : (commonDays.has(yesterdayParis) ? yesterdayParis : null);

    if (checkDate) {
        while (commonDays.has(checkDate)) {
            currentStreak++;
            checkDate = getPreviousParisDateStr(checkDate);
        }
    }

    return { currentStreak, bestStreak };
}

export function getStreakLeaderboard(): StreakLeaderboardRow[] {
    const allUsers = db
        .select({
            userId: voiceSessions.userId,
            userName: voiceSessions.userName,
        })
        .from(voiceSessions)
        .groupBy(voiceSessions.userId)
        .all() as { userId: string; userName: string }[];

    const list: StreakLeaderboardRow[] = [];

    for (const u of allUsers) {
        const streakData = getUserStreak(u.userId);
        if (streakData.currentStreak > 0) {
            list.push({
                userId: u.userId,
                userName: u.userName,
                streak: streakData.currentStreak,
            });
        }
    }

    return list.sort((a, b) => b.streak - a.streak);
}

export function getBestStreakLeaderboard(): StreakLeaderboardRow[] {
    const allUsers = db
        .select({
            userId: voiceSessions.userId,
            userName: voiceSessions.userName,
        })
        .from(voiceSessions)
        .groupBy(voiceSessions.userId)
        .all() as { userId: string; userName: string }[];

    const list: StreakLeaderboardRow[] = [];

    for (const u of allUsers) {
        const streakData = getUserStreak(u.userId);
        if (streakData.bestStreak > 0) {
            list.push({
                userId: u.userId,
                userName: u.userName,
                streak: streakData.bestStreak,
            });
        }
    }

    return list.sort((a, b) => b.streak - a.streak);
}

export function getBestDuoStreakLeaderboard(): DuoStreakLeaderboardRow[] {
    const allUsers = db
        .select({
            userId: voiceSessions.userId,
            userName: voiceSessions.userName,
        })
        .from(voiceSessions)
        .groupBy(voiceSessions.userId)
        .all() as { userId: string; userName: string }[];

    const duoList: DuoStreakLeaderboardRow[] = [];

    for (let i = 0; i < allUsers.length; i++) {
        for (let j = i + 1; j < allUsers.length; j++) {
            const u1 = allUsers[i];
            const u2 = allUsers[j];
            const duoData = getDuoStreak(u1.userId, u2.userId);
            if (duoData.bestStreak > 0) {
                duoList.push({
                    user1Id: u1.userId,
                    user1Name: u1.userName,
                    user2Id: u2.userId,
                    user2Name: u2.userName,
                    streak: duoData.bestStreak,
                });
            }
        }
    }

    return duoList.sort((a, b) => b.streak - a.streak);
}

