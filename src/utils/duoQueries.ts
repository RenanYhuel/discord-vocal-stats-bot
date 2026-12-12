import db from "../database/db";
import { voiceSessions } from "../database/schema";
import { sql } from "drizzle-orm";
import { getParisHour } from "./parisTime";
import { normalizeChannelName } from "./channelAliases";

export interface DuoCompatibilityResult {
    score: number;
    title: string;
    description: string;
    sharedSeconds: number;
    privateDuoSeconds: number;
    sharedChannels: { name: string; sec: number }[];
    favoriteCommonChannel: string;
    commonHourRange: string;
}

export interface DuoMatchResult {
    targetUserId: string;
    targetUserName: string;
    score: number;
    sharedSeconds: number;
    privateDuoSeconds: number;
}

interface SessionRow {
    userId: string;
    userName: string;
    channelName: string;
    joinTime: string;
    leaveTime: string;
    durationSec: number;
}

interface TimelineEvent {
    time: number;
    type: "leave" | "join";
    userId: string;
}

function buildSortedEvents(sessions: SessionRow[]): TimelineEvent[] {
    const events: TimelineEvent[] = [];
    for (const s of sessions) {
        const start = Date.parse(s.joinTime);
        const end = Date.parse(s.leaveTime);
        if (Number.isNaN(start) || Number.isNaN(end) || end <= start) {
            continue;
        }
        events.push({ time: start, type: "join", userId: s.userId });
        events.push({ time: end, type: "leave", userId: s.userId });
    }
    events.sort((a, b) => a.time - b.time || (a.type === "leave" ? -1 : 1));
    return events;
}

function computeScore(
    totalSec1: number,
    totalSec2: number,
    sharedSeconds: number,
    privateDuoSeconds: number,
    chanSec1: Map<string, number>,
    chanSec2: Map<string, number>,
): number {
    let overlapScore = 0;
    let privateDuoScore = 0;

    if (totalSec1 > 0 && totalSec2 > 0 && sharedSeconds > 0) {
        const ratio1 = sharedSeconds / totalSec1;
        const ratio2 = sharedSeconds / totalSec2;
        const mutualRatio = (2 * ratio1 * ratio2) / (ratio1 + ratio2);
        const volumeHours = sharedSeconds / 3600;
        const volumeBonus = Math.min(20, Math.log10(volumeHours + 1) * 12);
        overlapScore = Math.min(55, Math.round(mutualRatio * 35 + volumeBonus));

        if (privateDuoSeconds > 0) {
            const privateRatio = Math.min(1, privateDuoSeconds / sharedSeconds);
            const privateHours = privateDuoSeconds / 3600;
            const privateVolumeBonus = Math.min(
                10,
                Math.log10(privateHours + 1) * 10,
            );
            privateDuoScore = Math.min(
                20,
                Math.round(privateRatio * 10 + privateVolumeBonus),
            );
        }
    }

    let channelOverlapRatio = 0;
    if (totalSec1 > 0 && totalSec2 > 0) {
        for (const [chan, sec1] of chanSec1.entries()) {
            const sec2 = chanSec2.get(chan);
            if (sec2 && sec2 > 0) {
                channelOverlapRatio += Math.min(
                    sec1 / totalSec1,
                    sec2 / totalSec2,
                );
            }
        }
    }
    const channelScore = Math.min(15, Math.round(channelOverlapRatio * 15));

    const basePresenceScore =
        sharedSeconds > 0
            ? Math.min(10, Math.round((sharedSeconds / 1800) * 10))
            : 0;

    return Math.max(
        1,
        Math.min(
            100,
            overlapScore + privateDuoScore + channelScore + basePresenceScore,
        ),
    );
}

function getScoreVerdict(score: number): { title: string; description: string } {
    if (score >= 90) {
        return {
            title: "Âmes Sœurs Vocales",
            description:
                "Une symbiose totale. L'un ne commence pas une session sans l'autre.",
        };
    }
    if (score >= 75) {
        return {
            title: "Duo Inséparable",
            description:
                "Une très grande complicité. Les mêmes salons, les mêmes heures, toujours au rendez-vous.",
        };
    }
    if (score >= 55) {
        return {
            title: "Complices Réguliers",
            description:
                "De très bons moments passés ensemble et des habitudes bien partagées.",
        };
    }
    if (score >= 35) {
        return {
            title: "Camarades de Salon",
            description:
                "Vous vous croisez souvent dans les mêmes espaces mais sans être collés 24h/24.",
        };
    }
    if (score >= 15) {
        return {
            title: "Connaissances Vocales",
            description:
                "Vous avez déjà partagé quelques échanges mais vos rythmes diffèrent.",
        };
    }
    return {
        title: "Inconnus de couloir",
        description:
            "Vos chemins se croisent à peine. Une discussion s'impose !",
    };
}

export function calculateDuoCompatibility(
    userId1: string,
    userId2: string,
): DuoCompatibilityResult {
    const sessions = db
        .select({
            userId: voiceSessions.userId,
            userName: voiceSessions.userName,
            channelName: voiceSessions.channelName,
            joinTime: voiceSessions.joinTime,
            leaveTime: voiceSessions.leaveTime,
            durationSec: voiceSessions.durationSec,
        })
        .from(voiceSessions)
        .where(sql`${voiceSessions.durationSec} > 0`)
        .all() as SessionRow[];

    let totalSec1 = 0;
    let totalSec2 = 0;
    const chanSec1 = new Map<string, number>();
    const chanSec2 = new Map<string, number>();
    const channelMap = new Map<string, SessionRow[]>();

    for (const s of sessions) {
        const normChan = normalizeChannelName(s.channelName);
        if (s.userId === userId1) {
            totalSec1 += s.durationSec;
            chanSec1.set(normChan, (chanSec1.get(normChan) || 0) + s.durationSec);
        } else if (s.userId === userId2) {
            totalSec2 += s.durationSec;
            chanSec2.set(normChan, (chanSec2.get(normChan) || 0) + s.durationSec);
        }
        const list = channelMap.get(normChan) || [];
        list.push(s);
        channelMap.set(normChan, list);
    }

    let sharedMs = 0;
    let privateDuoMs = 0;
    const commonChannelsMap = new Map<string, number>();
    const commonHoursMap = new Map<number, number>();

    for (const [channelName, chanSessions] of channelMap.entries()) {
        if (!chanSec1.has(channelName) || !chanSec2.has(channelName)) {
            continue;
        }

        const events = buildSortedEvents(chanSessions);
        const refCounts = new Map<string, number>();
        let prevTime: number | null = null;

        for (const ev of events) {
            if (prevTime !== null && ev.time > prevTime) {
                if (refCounts.has(userId1) && refCounts.has(userId2)) {
                    const delta = ev.time - prevTime;
                    sharedMs += delta;
                    commonChannelsMap.set(
                        channelName,
                        (commonChannelsMap.get(channelName) || 0) + delta,
                    );
                    const hour = getParisHour(new Date(prevTime));
                    commonHoursMap.set(
                        hour,
                        (commonHoursMap.get(hour) || 0) + delta,
                    );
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

    const sharedSeconds = Math.floor(sharedMs / 1000);
    const privateDuoSeconds = Math.floor(privateDuoMs / 1000);

    const score = computeScore(
        totalSec1,
        totalSec2,
        sharedSeconds,
        privateDuoSeconds,
        chanSec1,
        chanSec2,
    );
    const { title, description } = getScoreVerdict(score);

    const sortedChans = Array.from(commonChannelsMap.entries())
        .map(([name, ms]) => ({ name, sec: Math.floor(ms / 1000) }))
        .sort((a, b) => b.sec - a.sec);

    const favoriteCommonChannel =
        sortedChans.length > 0 ? sortedChans[0].name : "Aucun salon commun";

    let commonHourRange = "Variable";
    if (commonHoursMap.size > 0) {
        let bestStart = 0;
        let bestSum = -1;
        for (let h = 0; h < 24; h++) {
            const sum =
                (commonHoursMap.get(h) || 0) +
                (commonHoursMap.get((h + 1) % 24) || 0) +
                (commonHoursMap.get((h + 2) % 24) || 0);
            if (sum > bestSum) {
                bestSum = sum;
                bestStart = h;
            }
        }
        commonHourRange = `${bestStart}h - ${(bestStart + 3) % 24}h`;
    }

    return {
        score,
        title,
        description,
        sharedSeconds,
        privateDuoSeconds,
        sharedChannels: sortedChans,
        favoriteCommonChannel,
        commonHourRange,
    };
}

export function findBestDuoMatch(userId: string): DuoMatchResult | null {
    const sessions = db
        .select({
            userId: voiceSessions.userId,
            userName: voiceSessions.userName,
            channelName: voiceSessions.channelName,
            joinTime: voiceSessions.joinTime,
            leaveTime: voiceSessions.leaveTime,
            durationSec: voiceSessions.durationSec,
        })
        .from(voiceSessions)
        .where(sql`${voiceSessions.durationSec} > 0`)
        .all() as SessionRow[];

    const userTotals = new Map<string, number>();
    const userNames = new Map<string, string>();
    const userChanSecs = new Map<string, Map<string, number>>();
    const channelMap = new Map<string, SessionRow[]>();

    for (const s of sessions) {
        const normChan = normalizeChannelName(s.channelName);
        userTotals.set(s.userId, (userTotals.get(s.userId) || 0) + s.durationSec);
        userNames.set(s.userId, s.userName);
        let chanSecs = userChanSecs.get(s.userId);
        if (!chanSecs) {
            chanSecs = new Map<string, number>();
            userChanSecs.set(s.userId, chanSecs);
        }
        chanSecs.set(normChan, (chanSecs.get(normChan) || 0) + s.durationSec);

        const list = channelMap.get(normChan) || [];
        list.push(s);
        channelMap.set(normChan, list);
    }

    const targetChanSecs = userChanSecs.get(userId);
    const targetTotal = userTotals.get(userId) || 0;
    if (!targetChanSecs || targetTotal === 0) {
        return null;
    }

    const pairSharedMs = new Map<string, number>();
    const pairPrivateMs = new Map<string, number>();

    for (const [channelName, chanSessions] of channelMap.entries()) {
        if (!targetChanSecs.has(channelName)) {
            continue;
        }

        const events = buildSortedEvents(chanSessions);
        const refCounts = new Map<string, number>();
        let prevTime: number | null = null;

        for (const ev of events) {
            if (prevTime !== null && ev.time > prevTime && refCounts.has(userId)) {
                const delta = ev.time - prevTime;
                const isPrivateDuo = refCounts.size === 2;
                for (const otherId of refCounts.keys()) {
                    if (otherId === userId) {
                        continue;
                    }
                    pairSharedMs.set(
                        otherId,
                        (pairSharedMs.get(otherId) || 0) + delta,
                    );
                    if (isPrivateDuo) {
                        pairPrivateMs.set(
                            otherId,
                            (pairPrivateMs.get(otherId) || 0) + delta,
                        );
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

    let bestMatch: DuoMatchResult | null = null;
    let bestWeight = -1;

    for (const [candId, sharedMs] of pairSharedMs.entries()) {
        const sharedSeconds = Math.floor(sharedMs / 1000);
        if (sharedSeconds < 600) {
            continue;
        }
        const privateDuoSeconds = Math.floor(
            (pairPrivateMs.get(candId) || 0) / 1000,
        );
        const score = computeScore(
            targetTotal,
            userTotals.get(candId) || 0,
            sharedSeconds,
            privateDuoSeconds,
            targetChanSecs,
            userChanSecs.get(candId) || new Map<string, number>(),
        );
        const weight = score * Math.sqrt(sharedSeconds);

        if (weight > bestWeight) {
            bestWeight = weight;
            bestMatch = {
                targetUserId: candId,
                targetUserName: userNames.get(candId) || "Inconnu",
                score,
                sharedSeconds,
                privateDuoSeconds,
            };
        }
    }

    if (!bestMatch) {
        let maxSec = -1;
        for (const [candId, sharedMs] of pairSharedMs.entries()) {
            const sharedSeconds = Math.floor(sharedMs / 1000);
            if (sharedSeconds > maxSec && sharedSeconds > 0) {
                const privateDuoSeconds = Math.floor(
                    (pairPrivateMs.get(candId) || 0) / 1000,
                );
                const score = computeScore(
                    targetTotal,
                    userTotals.get(candId) || 0,
                    sharedSeconds,
                    privateDuoSeconds,
                    targetChanSecs,
                    userChanSecs.get(candId) || new Map<string, number>(),
                );
                maxSec = sharedSeconds;
                bestMatch = {
                    targetUserId: candId,
                    targetUserName: userNames.get(candId) || "Inconnu",
                    score,
                    sharedSeconds,
                    privateDuoSeconds,
                };
            }
        }
    }

    return bestMatch;
}
