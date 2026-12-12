import {
    SlashCommandBuilder,
    EmbedBuilder,
    CommandInteraction,
} from "discord.js";
import db from "../database/db";
import logger from "../utils/logger";
import { formatDurationDetailed } from "../utils/formatters";
import { voiceSessions, userAchievements } from "../database/schema";
import { sql, inArray } from "drizzle-orm";
import { ACHIEVEMENTS } from "../utils/achievementsList";
import {
    getOverlapSecondsInParisHourRange,
    getParisDayOfWeek,
} from "../utils/parisTime";
import { normalizeChannelName } from "../utils/channelAliases";

interface DBBadgeQuerySimple {
    userId: string;
    nightSec: number;
}
interface DBBadgeQueryMax {
    userId: string;
    maxSec: number;
}
interface DBBadgeQueryMorning {
    userId: string;
    morningSec: number;
}
interface DBBadgeQueryUnique {
    userId: string;
    uniqueChans: number;
}
interface DBBadgeQueryCount {
    userId: string;
    sessionsCount: number;
}
interface DBBadgeQueryShort {
    userId: string;
    shortCount: number;
}
interface DBBadgeQueryLong {
    userId: string;
    longCount: number;
}
interface DBBadgeQueryWeekend {
    userId: string;
    weekendSec: number;
}
interface DBBadgeQueryEvents {
    userId: string;
    totalEvents: number;
}
interface DBBadgeQueryHost {
    userId: string;
    hostSec: number;
}

export default {
    data: new SlashCommandBuilder()
        .setName("badges")
        .setDescription(
            "Découvre les rôles virtuels et trophées décernés aux membres",
        ),
    async execute(interaction: CommandInteraction): Promise<void> {
        await interaction.deferReply();
        try {
            const allSessions = db
                .select({
                    userId: voiceSessions.userId,
                    channelName: voiceSessions.channelName,
                    joinTime: voiceSessions.joinTime,
                    leaveTime: voiceSessions.leaveTime,
                    durationSec: voiceSessions.durationSec,
                })
                .from(voiceSessions)
                .where(sql`${voiceSessions.durationSec} > 0`)
                .orderBy(sql`${voiceSessions.joinTime} ASC`)
                .all() as {
                userId: string;
                channelName: string;
                joinTime: string;
                leaveTime: string;
                durationSec: number;
            }[];

            const nightTotals = new Map<string, number>();
            const morningTotals = new Map<string, number>();
            const lastLeaveByUser = new Map<string, { time: number; channel: string }>();
            const jumpCounts = new Map<string, number>();
            const channelMap = new Map<string, typeof allSessions>();

            const uniqueChansByUser = new Map<string, Set<string>>();

            for (const s of allSessions) {
                const normChan = normalizeChannelName(s.channelName);
                const startMs = Date.parse(s.joinTime);
                const endMs = Date.parse(s.leaveTime);
                if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
                    continue;
                }

                let userChans = uniqueChansByUser.get(s.userId);
                if (!userChans) {
                    userChans = new Set<string>();
                    uniqueChansByUser.set(s.userId, userChans);
                }
                userChans.add(normChan);

                const nSec = getOverlapSecondsInParisHourRange(startMs, endMs, 0, 6);
                if (nSec > 0) {
                    nightTotals.set(s.userId, (nightTotals.get(s.userId) || 0) + nSec);
                }

                const mSec = getOverlapSecondsInParisHourRange(startMs, endMs, 6, 12);
                if (mSec > 0) {
                    morningTotals.set(s.userId, (morningTotals.get(s.userId) || 0) + mSec);
                }

                const prev = lastLeaveByUser.get(s.userId);
                if (prev) {
                    const gapMs = startMs - prev.time;
                    if (gapMs >= 0 && gapMs <= 15 * 60 * 1000 && prev.channel !== normChan) {
                        jumpCounts.set(s.userId, (jumpCounts.get(s.userId) || 0) + 1);
                    } else if (gapMs >= 0 && gapMs <= 5 * 60 * 1000) {
                        jumpCounts.set(s.userId, (jumpCounts.get(s.userId) || 0) + 1);
                    }
                }
                if (!prev || endMs > prev.time) {
                    lastLeaveByUser.set(s.userId, { time: endMs, channel: normChan });
                }

                const list = channelMap.get(normChan) || [];
                list.push(s);
                channelMap.set(normChan, list);
            }

            const groupTotalsMs = new Map<string, number>();
            for (const chanSessions of channelMap.values()) {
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
                    if (prevTime !== null && ev.time > prevTime && refCounts.size >= 3) {
                        const delta = ev.time - prevTime;
                        for (const uid of refCounts.keys()) {
                            groupTotalsMs.set(uid, (groupTotalsMs.get(uid) || 0) + delta);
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

            const getTopFromMap = (map: Map<string, number>): { userId: string; value: number } | undefined => {
                let best: { userId: string; value: number } | undefined;
                for (const [userId, value] of map.entries()) {
                    if (!best || value > best.value) {
                        best = { userId, value };
                    }
                }
                return best;
            };

            const topNightEntry = getTopFromMap(nightTotals);
            const topNight: DBBadgeQuerySimple | undefined = topNightEntry
                ? { userId: topNightEntry.userId, nightSec: topNightEntry.value }
                : undefined;

            const topMarathon = db
                .select({
                    userId: voiceSessions.userId,
                    maxSec: sql<number>`MAX(${voiceSessions.durationSec})`,
                })
                .from(voiceSessions)
                .groupBy(voiceSessions.userId)
                .orderBy(sql`MAX(${voiceSessions.durationSec}) DESC`)
                .limit(1)
                .get() as DBBadgeQueryMax | undefined;

            const topMorningEntry = getTopFromMap(morningTotals);
            const topMorning: DBBadgeQueryMorning | undefined = topMorningEntry
                ? { userId: topMorningEntry.userId, morningSec: topMorningEntry.value }
                : undefined;

            let topCameleon: DBBadgeQueryUnique | undefined;
            for (const [userId, chans] of uniqueChansByUser.entries()) {
                if (!topCameleon || chans.size > topCameleon.uniqueChans) {
                    topCameleon = { userId, uniqueChans: chans.size };
                }
            }

            const topLone = db
                .select({
                    userId: voiceSessions.userId,
                    sessionsCount: sql<number>`COUNT(*)`,
                })
                .from(voiceSessions)
                .groupBy(voiceSessions.userId)
                .orderBy(sql`COUNT(*) DESC`)
                .limit(1)
                .get() as DBBadgeQueryCount | undefined;

            const topLizard = db
                .select({
                    userId: voiceSessions.userId,
                    shortCount: sql<number>`COUNT(*)`,
                })
                .from(voiceSessions)
                .where(sql`${voiceSessions.durationSec} < 120`)
                .groupBy(voiceSessions.userId)
                .orderBy(sql`COUNT(*) DESC`)
                .limit(1)
                .get() as DBBadgeQueryShort | undefined;

            const topTryhard = db
                .select({
                    userId: voiceSessions.userId,
                    longCount: sql<number>`COUNT(*)`,
                })
                .from(voiceSessions)
                .where(sql`${voiceSessions.durationSec} > 14400`)
                .groupBy(voiceSessions.userId)
                .orderBy(sql`COUNT(*) DESC`)
                .limit(1)
                .get() as DBBadgeQueryLong | undefined;

            const weekendTotals = new Map<string, number>();
            for (const s of allSessions) {
                const startMs = Date.parse(s.joinTime);
                if (Number.isNaN(startMs)) {
                    continue;
                }
                const day = getParisDayOfWeek(new Date(startMs));
                if (day === 0 || day === 6) {
                    weekendTotals.set(
                        s.userId,
                        (weekendTotals.get(s.userId) || 0) + s.durationSec,
                    );
                }
            }
            const topWeekendEntry = getTopFromMap(weekendTotals);
            const topWeekend: DBBadgeQueryWeekend | undefined = topWeekendEntry
                ? { userId: topWeekendEntry.userId, weekendSec: topWeekendEntry.value }
                : undefined;

            const topJumperEntry = getTopFromMap(jumpCounts);
            const topJumper: DBBadgeQueryEvents | undefined = topJumperEntry
                ? { userId: topJumperEntry.userId, totalEvents: topJumperEntry.value }
                : undefined;

            const topHostEntry = getTopFromMap(groupTotalsMs);
            const topHost: DBBadgeQueryHost | undefined = topHostEntry
                ? { userId: topHostEntry.userId, hostSec: Math.floor(topHostEntry.value / 1000) }
                : undefined;

            const bronzeIds = ACHIEVEMENTS.filter((a) => a.difficulty === "Bronze").map((a) => a.id);
            const argentIds = ACHIEVEMENTS.filter((a) => a.difficulty === "Argent").map((a) => a.id);
            const orIds = ACHIEVEMENTS.filter((a) => a.difficulty === "Or").map((a) => a.id);
            const platineIds = ACHIEVEMENTS.filter((a) => a.difficulty === "Platine").map((a) => a.id);

            const getBadgeUsers = (ids: string[]) => {
                if (ids.length === 0) {
                    return "Aucun";
                }
                const rows = db
                    .selectDistinct({ userId: userAchievements.userId })
                    .from(userAchievements)
                    .where(inArray(userAchievements.achievementId, ids))
                    .all() as { userId: string }[];
                if (rows.length === 0) {
                    return "Aucun";
                }

                const maxLen = 960;
                const shown: string[] = [];
                let currentLen = 0;
                for (const r of rows) {
                    const mention = `<@${r.userId}>`;
                    const extra = shown.length === 0 ? mention.length : mention.length + 2;
                    if (currentLen + extra > maxLen) {
                        const remaining = rows.length - shown.length;
                        return `${shown.join(", ")} et ${remaining} autre${remaining > 1 ? "s" : ""}`;
                    }
                    shown.push(mention);
                    currentLen += extra;
                }
                return shown.join(", ");
            };

            const bronzeUsers = getBadgeUsers(bronzeIds);
            const argentUsers = getBadgeUsers(argentIds);
            const orUsers = getBadgeUsers(orIds);
            const platineUsers = getBadgeUsers(platineIds);

            const embed = new EmbedBuilder()
                .setTitle("Rôles Virtuels & Trophées Actuels")
                .setColor("#FEE75C")
                .setDescription(
                    "Voici les champions actuels détenant les badges du serveur :",
                )
                .addFields([
                    {
                        name: "Le Hibou Suprême (Activité de nuit, 00h-06h)",
                        value: topNight
                            ? `<@${topNight.userId}>\n${formatDurationDetailed(topNight.nightSec)}`
                            : "Aucun",
                    },
                    {
                        name: "Le Marathonien (Plus longue session d'affilée)",
                        value: topMarathon
                            ? `<@${topMarathon.userId}>\n${formatDurationDetailed(topMarathon.maxSec)}`
                            : "Aucun",
                    },
                    {
                        name: "Le Coq du Matin (Activité matinale, 06h-12h)",
                        value: topMorning
                            ? `<@${topMorning.userId}>\n${formatDurationDetailed(topMorning.morningSec)}`
                            : "Aucun",
                    },
                    {
                        name: "Le Caméléon (A exploré le plus de salons différents)",
                        value: topCameleon
                            ? `<@${topCameleon.userId}> avec \`${topCameleon.uniqueChans}\` salons visités.`
                            : "Aucun",
                    },
                    {
                        name: "Le Loup Solitaire (Plus grand nombre de sessions vocales)",
                        value: topLone
                            ? `<@${topLone.userId}> avec \`${topLone.sessionsCount}\` sessions.`
                            : "Aucun",
                    },
                    {
                        name: "Le Pilier de Comptoir (Plus de sessions de moins de 2 minutes)",
                        value: topLizard
                            ? `<@${topLizard.userId}> avec \`${topLizard.shortCount}\` apparitions éclairs.`
                            : "Aucun",
                    },
                    {
                        name: "Le Tryharder (Plus grand nombre de sessions > 4 heures)",
                        value: topTryhard
                            ? `<@${topTryhard.userId}> avec \`${topTryhard.longCount}\` sessions.`
                            : "Aucun",
                    },
                    {
                        name: "Le Guerrier du Weekend (Le plus actif le samedi/dimanche)",
                        value: topWeekend
                            ? `<@${topWeekend.userId}>\n${formatDurationDetailed(topWeekend.weekendSec)}`
                            : "Aucun",
                    },
                    {
                        name: "L'Instable (Le plus d'allers-retours)",
                        value: topJumper
                            ? `<@${topJumper.userId}> avec \`${topJumper.totalEvents}\` sauts de connexion.`
                            : "Aucun",
                    },
                    {
                        name: "Le Chaperon (Plus de temps dans des sessions de discussion de groupe)",
                        value: topHost
                            ? `<@${topHost.userId}>\n${formatDurationDetailed(topHost.hostSec)}`
                            : "Aucun",
                    },
                    {
                        name: "Badge Bronze (Au moins 1 succès Bronze débloqué)",
                        value: bronzeUsers,
                    },
                    {
                        name: "Badge Argent (Au moins 1 succès Argent débloqué)",
                        value: argentUsers,
                    },
                    {
                        name: "Badge Or (Au moins 1 succès Or débloqué)",
                        value: orUsers,
                    },
                    {
                        name: "Badge Platine (Au moins 1 succès Platine débloqué)",
                        value: platineUsers,
                    },
                ])
                .setTimestamp();

            await interaction.editReply({ embeds: [embed] });
        } catch (err) {
            logger.error("Erreur sur /badges", err);
            await interaction.editReply("Une erreur est survenue.");
        }
    },
};
