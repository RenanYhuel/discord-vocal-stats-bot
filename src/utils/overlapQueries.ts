import db from "../database/db";
import { voiceSessions } from "../database/schema";
import { sql, and, eq } from "drizzle-orm";
import { normalizeChannelName } from "./channelAliases";

interface SessionRow {
    userId: string;
    userName: string;
    channelName: string;
    joinTime: string;
    leaveTime: string;
}

interface TimelineEvent {
    time: number;
    type: "leave" | "join";
    userId: string;
    userName: string;
}

export interface PairOverlapStats {
    commonSec: number;
    privateDuoSec: number;
}

export interface AloneUserStat {
    userId: string;
    userName: string;
    totalSec: number;
}

function fetchSessions(year?: number, channelNames?: string[]): SessionRow[] {
    const conditions = [sql`${voiceSessions.durationSec} > 0`];

    if (year) {
        conditions.push(
            sql`strftime('%Y', ${voiceSessions.joinTime}) = ${String(year)}`,
        );
    }

    if (channelNames && channelNames.length > 0) {
        const quoted = channelNames.map((name) => sql`${name}`);
        conditions.push(
            sql`${voiceSessions.channelName} IN (${sql.join(quoted, sql`, `)})`,
        );
    }

    return db
        .select({
            userId: voiceSessions.userId,
            userName: voiceSessions.userName,
            channelName: voiceSessions.channelName,
            joinTime: voiceSessions.joinTime,
            leaveTime: voiceSessions.leaveTime,
        })
        .from(voiceSessions)
        .where(and(...conditions))
        .all() as SessionRow[];
}

function groupByChannel(sessions: SessionRow[]): Map<string, SessionRow[]> {
    const map = new Map<string, SessionRow[]>();
    for (const s of sessions) {
        const key = normalizeChannelName(s.channelName);
        const list = map.get(key) || [];
        list.push(s);
        map.set(key, list);
    }
    return map;
}

function buildSortedEvents(sessions: SessionRow[]): TimelineEvent[] {
    const events: TimelineEvent[] = [];
    for (const s of sessions) {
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
    events.sort(
        (a, b) => a.time - b.time || (a.type === "leave" ? -1 : 1),
    );
    return events;
}

export function getPairOverlapStats(
    userId1: string,
    userId2: string,
): PairOverlapStats {
    if (userId1 === userId2) {
        return { commonSec: 0, privateDuoSec: 0 };
    }

    const userChannelsRows = db
        .select({ channelName: voiceSessions.channelName })
        .from(voiceSessions)
        .where(
            and(
                sql`${voiceSessions.durationSec} > 0`,
                sql`${voiceSessions.userId} IN (${userId1}, ${userId2})`,
            ),
        )
        .groupBy(voiceSessions.channelName)
        .all() as { channelName: string }[];

    if (userChannelsRows.length === 0) {
        return { commonSec: 0, privateDuoSec: 0 };
    }

    const sessions = fetchSessions(
        undefined,
        userChannelsRows.map((r) => r.channelName),
    );
    const channelMap = groupByChannel(sessions);

    let commonMs = 0;
    let privateDuoMs = 0;

    for (const chanSessions of channelMap.values()) {
        const events = buildSortedEvents(chanSessions);
        const refCounts = new Map<string, number>();
        let prevTime: number | null = null;

        for (const ev of events) {
            if (prevTime !== null && ev.time > prevTime) {
                const has1 = refCounts.has(userId1);
                const has2 = refCounts.has(userId2);
                if (has1 && has2) {
                    const delta = ev.time - prevTime;
                    commonMs += delta;
                    if (refCounts.size === 2) {
                        privateDuoMs += delta;
                    }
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
        commonSec: Math.floor(commonMs / 1000),
        privateDuoSec: Math.floor(privateDuoMs / 1000),
    };
}

export function getAloneSecondsMap(year?: number): Map<string, AloneUserStat> {
    const sessions = fetchSessions(year);
    const channelMap = groupByChannel(sessions);
    const totalsMs = new Map<string, { userName: string; ms: number }>();

    for (const chanSessions of channelMap.values()) {
        const events = buildSortedEvents(chanSessions);
        const refCounts = new Map<string, number>();
        const userNames = new Map<string, string>();
        let prevTime: number | null = null;

        for (const ev of events) {
            if (prevTime !== null && ev.time > prevTime && refCounts.size === 1) {
                const soleUserId = refCounts.keys().next().value as string;
                const existing = totalsMs.get(soleUserId) || {
                    userName: userNames.get(soleUserId) || "Inconnu",
                    ms: 0,
                };
                existing.ms += ev.time - prevTime;
                existing.userName = userNames.get(soleUserId) || existing.userName;
                totalsMs.set(soleUserId, existing);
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

    const result = new Map<string, AloneUserStat>();
    for (const [userId, data] of totalsMs.entries()) {
        result.set(userId, {
            userId,
            userName: data.userName,
            totalSec: Math.floor(data.ms / 1000),
        });
    }
    return result;
}

export function getUserAloneSeconds(userId: string, year?: number): number {
    const channelRows = db
        .select({ channelName: voiceSessions.channelName })
        .from(voiceSessions)
        .where(
            and(
                eq(voiceSessions.userId, userId),
                sql`${voiceSessions.durationSec} > 0`,
                ...(year
                    ? [sql`strftime('%Y', ${voiceSessions.joinTime}) = ${String(year)}`]
                    : []),
            ),
        )
        .groupBy(voiceSessions.channelName)
        .all() as { channelName: string }[];

    if (channelRows.length === 0) {
        return 0;
    }

    const sessions = fetchSessions(
        year,
        channelRows.map((r) => r.channelName),
    );
    const channelMap = groupByChannel(sessions);
    let aloneMs = 0;

    for (const chanSessions of channelMap.values()) {
        const events = buildSortedEvents(chanSessions);
        const refCounts = new Map<string, number>();
        let prevTime: number | null = null;

        for (const ev of events) {
            if (
                prevTime !== null &&
                ev.time > prevTime &&
                refCounts.size === 1 &&
                refCounts.has(userId)
            ) {
                aloneMs += ev.time - prevTime;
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

    return Math.floor(aloneMs / 1000);
}

export function getTopAloneUsers(
    options: { year?: number; limit?: number } = {},
): AloneUserStat[] {
    const map = getAloneSecondsMap(options.year);
    const sorted = Array.from(map.values()).sort(
        (a, b) => b.totalSec - a.totalSec,
    );
    return options.limit ? sorted.slice(0, options.limit) : sorted;
}
