import {
    SlashCommandBuilder,
    EmbedBuilder,
    CommandInteraction,
} from "discord.js";
import db from "../database/db";
import logger from "../utils/logger";
import { formatDurationDetailed } from "../utils/formatters";
import { voiceSessions, userAchievements } from "../database/schema";
import { sql } from "drizzle-orm";
import { getParisDayOfWeek, getParisMonth } from "../utils/parisTime";
import { normalizeChannelName } from "../utils/channelAliases";

interface DBMaxSessionQuery {
    userId: string;
    durationSec: number;
    timestamp: string;
}

interface DBTopDayQuery {
    date: string;
    dailySec: number;
}

interface DBTopChanQuery {
    channelName: string;
    totalSec: number;
}

interface DBTopMonthQuery {
    month: string;
    totalSec: number;
}

interface DBWeekDayQuery {
    dayOfWeek: string;
    totalSec: number;
}

interface DBSeasonQuery {
    season: string;
    totalSec: number;
}

interface DBSessionRow {
    channelName: string;
    start: string;
    end: string;
}

export default {
    data: new SlashCommandBuilder()
        .setName("records")
        .setDescription("Affiche les records absolus du serveur en vocal"),
    async execute(interaction: CommandInteraction): Promise<void> {
        await interaction.deferReply();
        try {
            const maxSession = db
                .select({
                    userId: voiceSessions.userId,
                    durationSec: voiceSessions.durationSec,
                    timestamp: voiceSessions.leaveTime,
                })
                .from(voiceSessions)
                .orderBy(sql`${voiceSessions.durationSec} DESC`)
                .limit(1)
                .get() as DBMaxSessionQuery | undefined;

            const topDay = db
                .select({
                    date: sql<string>`strftime('%Y-%m-%d', ${voiceSessions.joinTime})`,
                    dailySec: sql<number>`SUM(${voiceSessions.durationSec})`,
                })
                .from(voiceSessions)
                .groupBy(sql`strftime('%Y-%m-%d', ${voiceSessions.joinTime})`)
                .orderBy(sql`SUM(${voiceSessions.durationSec}) DESC`)
                .limit(1)
                .get() as DBTopDayQuery | undefined;

            const topChanRows = db
                .select({
                    channelName: voiceSessions.channelName,
                    totalSec: sql<number>`SUM(${voiceSessions.durationSec})`,
                })
                .from(voiceSessions)
                .groupBy(voiceSessions.channelName)
                .all() as DBTopChanQuery[];

            const topChanTotals = new Map<string, number>();
            for (const r of topChanRows) {
                const norm = normalizeChannelName(r.channelName);
                topChanTotals.set(norm, (topChanTotals.get(norm) || 0) + r.totalSec);
            }
            const bestTopChan = Array.from(topChanTotals.entries()).sort(
                (a, b) => b[1] - a[1],
            )[0];
            const topChan: DBTopChanQuery | undefined = bestTopChan
                ? { channelName: bestTopChan[0], totalSec: bestTopChan[1] }
                : undefined;

            const topMonth = db
                .select({
                    month: sql<string>`strftime('%Y-%m', ${voiceSessions.joinTime})`,
                    totalSec: sql<number>`SUM(${voiceSessions.durationSec})`,
                })
                .from(voiceSessions)
                .groupBy(sql`strftime('%Y-%m', ${voiceSessions.joinTime})`)
                .orderBy(sql`SUM(${voiceSessions.durationSec}) DESC`)
                .limit(1)
                .get() as DBTopMonthQuery | undefined;

            const minSession = db
                .select({
                    userId: voiceSessions.userId,
                    durationSec: voiceSessions.durationSec,
                    timestamp: voiceSessions.leaveTime,
                })
                .from(voiceSessions)
                .where(sql`${voiceSessions.durationSec} > 0`)
                .orderBy(sql`${voiceSessions.durationSec} ASC`)
                .limit(1)
                .get() as DBMaxSessionQuery | undefined;

            const allForParisStats = db
                .select({
                    joinTime: voiceSessions.joinTime,
                    durationSec: voiceSessions.durationSec,
                })
                .from(voiceSessions)
                .where(sql`${voiceSessions.durationSec} > 0`)
                .all() as { joinTime: string; durationSec: number }[];

            const dayNames = [
                "Dimanche",
                "Lundi",
                "Mardi",
                "Mercredi",
                "Jeudi",
                "Vendredi",
                "Samedi",
            ];
            const weekDayTotals = new Map<string, number>();
            const seasonTotals = new Map<string, number>();

            for (const row of allForParisStats) {
                const startMs = Date.parse(row.joinTime);
                if (Number.isNaN(startMs)) {
                    continue;
                }
                const d = new Date(startMs);
                const dayLabel = dayNames[getParisDayOfWeek(d)];
                weekDayTotals.set(
                    dayLabel,
                    (weekDayTotals.get(dayLabel) || 0) + row.durationSec,
                );

                const m = getParisMonth(d);
                const season =
                    m >= 3 && m <= 5
                        ? "Printemps"
                        : m >= 6 && m <= 8
                          ? "Eté"
                          : m >= 9 && m <= 11
                            ? "Automne"
                            : "Hiver";
                seasonTotals.set(
                    season,
                    (seasonTotals.get(season) || 0) + row.durationSec,
                );
            }

            const topWeekDayEntry = Array.from(weekDayTotals.entries()).sort(
                (a, b) => b[1] - a[1],
            )[0];
            const weekDayQuery: DBWeekDayQuery | undefined = topWeekDayEntry
                ? { dayOfWeek: topWeekDayEntry[0], totalSec: topWeekDayEntry[1] }
                : undefined;

            const topSeasonEntry = Array.from(seasonTotals.entries()).sort(
                (a, b) => b[1] - a[1],
            )[0];
            const seasonQuery: DBSeasonQuery | undefined = topSeasonEntry
                ? { season: topSeasonEntry[0], totalSec: topSeasonEntry[1] }
                : undefined;

            const allSessions = db
                .select({
                    channelName: voiceSessions.channelName,
                    start: sql<string>`strftime('%s', ${voiceSessions.joinTime})`,
                    end: sql<string>`strftime('%s', ${voiceSessions.leaveTime})`,
                })
                .from(voiceSessions)
                .orderBy(sql`${voiceSessions.joinTime} ASC`)
                .all() as DBSessionRow[];

            const chanIntervals: Record<
                string,
                { start: number; end: number }[]
            > = {};
            allSessions.forEach((s) => {
                const normChan = normalizeChannelName(s.channelName);
                if (!chanIntervals[normChan]) {
                    chanIntervals[normChan] = [];
                }
                chanIntervals[normChan].push({
                    start: parseInt(s.start),
                    end: parseInt(s.end),
                });
            });

            let maxContinuousSec = 0;
            let maxContinuousChan = "Aucun";
            const MAX_GAP = 900;
            Object.entries(chanIntervals).forEach(([channel, intervals]) => {
                if (intervals.length === 0) {
                    return;
                }
                intervals.sort((a, b) => a.start - b.start);
                let current = {
                    start: intervals[0].start,
                    end: intervals[0].end,
                };
                for (let i = 1; i < intervals.length; i++) {
                    const next = intervals[i];
                    if (next.start <= current.end + MAX_GAP) {
                        current.end = Math.max(current.end, next.end);
                    } else {
                        const diff = current.end - current.start;
                        if (diff > maxContinuousSec) {
                            maxContinuousSec = diff;
                            maxContinuousChan = channel;
                        }
                        current = { start: next.start, end: next.end };
                    }
                }
                const diff = current.end - current.start;
                if (diff > maxContinuousSec) {
                    maxContinuousSec = diff;
                    maxContinuousChan = channel;
                }
            });

            const topHunter = db
                .select({
                    userId: userAchievements.userId,
                    count: sql<number>`COUNT(*)`
                })
                .from(userAchievements)
                .groupBy(userAchievements.userId)
                .orderBy(sql`COUNT(*) DESC`)
                .limit(1)
                .get() as { userId: string; count: number } | undefined;

            const embed = new EmbedBuilder()
                .setTitle("Hall of Fame - Records Vocaux")
                .setColor("#57F287")
                .addFields([
                    {
                        name: "Session individuelle la plus longue",
                        value: maxSession
                            ? `<@${maxSession.userId}> :\n${formatDurationDetailed(maxSession.durationSec)} (le ${new Date(maxSession.timestamp).toLocaleDateString("fr-FR")})`
                            : "Aucun",
                    },
                    {
                        name: "Chasseur de Trophées (Plus de succès débloqués)",
                        value: topHunter
                            ? `<@${topHunter.userId}> avec \`${topHunter.count}\` succès débloqués`
                            : "Aucun",
                    },
                    {
                        name: "Activité continue record d'un salon (tous membres confondus)",
                        value: `\`#${maxContinuousChan}\` :\n${formatDurationDetailed(maxContinuousSec)}`,
                    },
                    {
                        name: "Journée historique la plus active",
                        value: topDay
                            ? `\`${new Date(topDay.date).toLocaleDateString("fr-FR")}\` avec un cumul de :\n${formatDurationDetailed(topDay.dailySec)}`
                            : "Aucun",
                    },
                    {
                        name: "Le Salon Mythique (Salon le plus fréquenté)",
                        value: topChan
                            ? `\`#${topChan.channelName}\` avec un total de :\n${formatDurationDetailed(topChan.totalSec)}`
                            : "Aucun",
                    },
                    {
                        name: "Le Mois d'Or",
                        value: topMonth
                            ? `\`${topMonth.month}\` avec un total de :\n${formatDurationDetailed(topMonth.totalSec)}`
                            : "Aucun",
                    },
                    {
                        name: "Jour de la semaine le plus actif historiquement",
                        value: weekDayQuery
                            ? `\`${weekDayQuery.dayOfWeek}\` avec un cumul de :\n${formatDurationDetailed(weekDayQuery.totalSec)}`
                            : "Aucun",
                    },
                    {
                        name: "La Saison d'Or (Saison la plus active)",
                        value: seasonQuery
                            ? `${seasonQuery.season} avec un cumul de :\n${formatDurationDetailed(seasonQuery.totalSec)}`
                            : "Aucun",
                    },
                    {
                        name: "La Session Éclair (Record du miss-click le plus rapide)",
                        value: minSession
                            ? `<@${minSession.userId}> avec une session de seulement \`${minSession.durationSec}s\` (le ${new Date(minSession.timestamp).toLocaleDateString("fr-FR")})`
                            : "Aucun",
                    },
                ])
                .setTimestamp();

            await interaction.editReply({ embeds: [embed] });
        } catch (err) {
            logger.error("Erreur sur /records", err);
            await interaction.editReply("Une erreur est survenue.");
        }
    },
};
