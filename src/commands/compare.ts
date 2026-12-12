import {
    SlashCommandBuilder,
    EmbedBuilder,
    ChatInputCommandInteraction,
} from "discord.js";
import db from "../database/db";
import { formatDurationStandard } from "../utils/formatters";
import { voiceSessions, userAchievements } from "../database/schema";
import { sql, eq } from "drizzle-orm";
import { getOverlapSecondsInParisHourRange } from "../utils/parisTime";
import { normalizeChannelName } from "../utils/channelAliases";
import { ACHIEVEMENTS } from "../utils/achievementsList";
import {
    getPairOverlapStats,
    getUserAloneSeconds,
} from "../utils/overlapQueries";

interface DBCompareStats {
    totalSec: number | null;
    activeSec: number;
    sessions: number;
    maxSec: number;
    deafSec: number;
}

interface DBFavoriteChan {
    channelName: string;
    totalSec: number;
}

export default {
    data: new SlashCommandBuilder()
        .setName("compare")
        .setDescription(
            "Compare en détail les statistiques de présence vocale de deux membres",
        )
        .addUserOption((option) =>
            option
                .setName("membre1")
                .setDescription("Premier membre")
                .setRequired(true),
        )
        .addUserOption((option) =>
            option
                .setName("membre2")
                .setDescription("Second membre")
                .setRequired(true),
        ),
    async execute(interaction: ChatInputCommandInteraction): Promise<void> {
        await interaction.deferReply();

        const u1 = interaction.options.getUser("membre1");
        const u2 = interaction.options.getUser("membre2");

        if (!u1 || !u2) {
            await interaction.editReply(
                "Veuillez spécifier deux membres valides.",
            );
            return;
        }

        const stats1 = db
            .select({
                totalSec: sql<number>`SUM(${voiceSessions.durationSec})`,
                activeSec: sql<number>`SUM(${voiceSessions.activeSec})`,
                sessions: sql<number>`COUNT(*)`,
                maxSec: sql<number>`MAX(${voiceSessions.durationSec})`,
                deafSec: sql<number>`SUM(${voiceSessions.deafSec})`,
            })
            .from(voiceSessions)
            .where(eq(voiceSessions.userId, u1.id))
            .get() as DBCompareStats | undefined;

        const stats2 = db
            .select({
                totalSec: sql<number>`SUM(${voiceSessions.durationSec})`,
                activeSec: sql<number>`SUM(${voiceSessions.activeSec})`,
                sessions: sql<number>`COUNT(*)`,
                maxSec: sql<number>`MAX(${voiceSessions.durationSec})`,
                deafSec: sql<number>`SUM(${voiceSessions.deafSec})`,
            })
            .from(voiceSessions)
            .where(eq(voiceSessions.userId, u2.id))
            .get() as DBCompareStats | undefined;

        if (!stats1?.totalSec || !stats2?.totalSec) {
            await interaction.editReply(
                "L'un des deux membres ne possède aucune statistique vocale enregistrée.",
            );
            return;
        }

        const getFavoriteChannel = (userId: string): DBFavoriteChan | undefined => {
            const rows = db
                .select({
                    channelName: voiceSessions.channelName,
                    totalSec: sql<number>`SUM(${voiceSessions.durationSec})`,
                })
                .from(voiceSessions)
                .where(eq(voiceSessions.userId, userId))
                .groupBy(voiceSessions.channelName)
                .all() as DBFavoriteChan[];
            const totals = new Map<string, number>();
            for (const r of rows) {
                const norm = normalizeChannelName(r.channelName);
                totals.set(norm, (totals.get(norm) || 0) + r.totalSec);
            }
            const best = Array.from(totals.entries()).sort(
                (a, b) => b[1] - a[1],
            )[0];
            return best ? { channelName: best[0], totalSec: best[1] } : undefined;
        };

        const favChan1 = getFavoriteChannel(u1.id);
        const favChan2 = getFavoriteChannel(u2.id);

        const getNightSeconds = (userId: string): number => {
            const rows = db
                .select({
                    joinTime: voiceSessions.joinTime,
                    leaveTime: voiceSessions.leaveTime,
                })
                .from(voiceSessions)
                .where(eq(voiceSessions.userId, userId))
                .all() as { joinTime: string; leaveTime: string }[];
            let total = 0;
            for (const r of rows) {
                total += getOverlapSecondsInParisHourRange(
                    Date.parse(r.joinTime),
                    Date.parse(r.leaveTime),
                    0,
                    6,
                );
            }
            return total;
        };

        const n1 = getNightSeconds(u1.id);
        const n2 = getNightSeconds(u2.id);

        const { commonSec, privateDuoSec } = getPairOverlapStats(u1.id, u2.id);
        const alone1Sec = getUserAloneSeconds(u1.id);
        const alone2Sec = getUserAloneSeconds(u2.id);

        const achCount1Result = db
            .select({ count: sql<number>`COUNT(*)` })
            .from(userAchievements)
            .where(eq(userAchievements.userId, u1.id))
            .get() as { count: number } | undefined;

        const achCount2Result = db
            .select({ count: sql<number>`COUNT(*)` })
            .from(userAchievements)
            .where(eq(userAchievements.userId, u2.id))
            .get() as { count: number } | undefined;

        const achCount1 = achCount1Result?.count || 0;
        const achCount2 = achCount2Result?.count || 0;

        const t1 = stats1.totalSec;
        const t2 = stats2.totalSec;

        let diffText =
            t1 > t2
                ? `<@${u1.id}> a \`${formatDurationStandard(t1 - t2)}\` d'avance sur <@${u2.id}>.`
                : `<@${u2.id}> a \`${formatDurationStandard(t2 - t1)}\` d'avance sur <@${u1.id}>.`;

        diffText += `\nTemps passé ensemble en vocal : \`${formatDurationStandard(commonSec)}\` (dont \`${formatDurationStandard(privateDuoSec)}\` en tête-à-tête).`;

        const ratio1 = Math.round((stats1.deafSec / t1) * 100);
        const ratio2 = Math.round((stats2.deafSec / t2) * 100);

        const getValidSessionStats = (userId: string): { count: number; totalSec: number } => {
            const row = db
                .select({
                    count: sql<number>`COUNT(*)`,
                    totalSec: sql<number>`SUM(${voiceSessions.durationSec})`,
                })
                .from(voiceSessions)
                .where(
                    sql`${voiceSessions.userId} = ${userId} AND ${voiceSessions.durationSec} >= 10`,
                )
                .get() as { count: number; totalSec: number | null } | undefined;
            return {
                count: row?.count || 0,
                totalSec: row?.totalSec || 0,
            };
        };

        const valid1 = getValidSessionStats(u1.id);
        const valid2 = getValidSessionStats(u2.id);
        const avgMin1 =
            valid1.count > 0
                ? Math.round(valid1.totalSec / valid1.count / 60)
                : Math.round(t1 / stats1.sessions / 60);
        const avgMin2 =
            valid2.count > 0
                ? Math.round(valid2.totalSec / valid2.count / 60)
                : Math.round(t2 / stats2.sessions / 60);

        const embed = new EmbedBuilder()
            .setTitle("Comparatif de Temps Vocal")
            .setDescription(diffText)
            .setColor("#3498DB")
            .addFields([
                {
                    name: `👤 ${u1.username}`,
                    value:
                        `**Temps total :** \`${formatDurationStandard(t1)}\`\n` +
                        `**Temps actif :** \`${formatDurationStandard(stats1.activeSec)}\` (${100 - ratio1}%)\n` +
                        `**Sourdine :** \`${formatDurationStandard(stats1.deafSec)}\` (${ratio1}%)\n` +
                        `**Succès débloqués :** \`${achCount1} / ${ACHIEVEMENTS.length}\` (${Math.round((achCount1 / ACHIEVEMENTS.length) * 100)}%)\n` +
                        `**Sessions :** \`${stats1.sessions}\` (~${avgMin1}m/session)\n` +
                        `**Record d'affilée :** \`${formatDurationStandard(stats1.maxSec)}\`\n` +
                        `**Temps seul :** \`${formatDurationStandard(alone1Sec)}\` (${Math.round((alone1Sec / t1) * 100)}%)\n` +
                        `**Salon favori :** ${favChan1 ? `\`#${favChan1.channelName}\` (${formatDurationStandard(favChan1.totalSec)})` : "Aucun"}\n` +
                        `**Nuit (00h-06h) :** \`${formatDurationStandard(n1)}\` (${Math.round((n1 / t1) * 100)}%)`,
                    inline: true,
                },
                {
                    name: `👤 ${u2.username}`,
                    value:
                        `**Temps total :** \`${formatDurationStandard(t2)}\`\n` +
                        `**Temps actif :** \`${formatDurationStandard(stats2.activeSec)}\` (${100 - ratio2}%)\n` +
                        `**Sourdine :** \`${formatDurationStandard(stats2.deafSec)}\` (${ratio2}%)\n` +
                        `**Succès débloqués :** \`${achCount2} / ${ACHIEVEMENTS.length}\` (${Math.round((achCount2 / ACHIEVEMENTS.length) * 100)}%)\n` +
                        `**Sessions :** \`${stats2.sessions}\` (~${avgMin2}m/session)\n` +
                        `**Record d'affilée :** \`${formatDurationStandard(stats2.maxSec)}\`\n` +
                        `**Temps seul :** \`${formatDurationStandard(alone2Sec)}\` (${Math.round((alone2Sec / t2) * 100)}%)\n` +
                        `**Salon favori :** ${favChan2 ? `\`#${favChan2.channelName}\` (${formatDurationStandard(favChan2.totalSec)})` : "Aucun"}\n` +
                        `**Nuit (00h-06h) :** \`${formatDurationStandard(n2)}\` (${Math.round((n2 / t2) * 100)}%)`,
                    inline: true,
                },
            ])
            .setTimestamp();

        await interaction.editReply({ embeds: [embed] });
    },
};
