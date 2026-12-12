import {
    SlashCommandBuilder,
    EmbedBuilder,
    ChatInputCommandInteraction,
} from "discord.js";
import { formatDurationDetailed, formatDurationStandard } from "../utils/formatters";
import {
    getUserStatsForYear,
    getUserRankForYear,
    getUserFavChannelForYear,
    getUserBestDayForYear,
    getUserBestMonthForYear,
    getUserTopPartnersForYear,
    getUserYearBreakdown,
} from "../utils/timeQueries";
import { getYearLockedEmbed } from "../utils/lock2026";
import { getParisYearChoices } from "../utils/parisTime";

const MONTH_NAMES = [
    "Janvier",
    "Février",
    "Mars",
    "Avril",
    "Mai",
    "Juin",
    "Juillet",
    "Août",
    "Septembre",
    "Octobre",
    "Novembre",
    "Décembre",
];

export function buildWrappedEmbed(userId: string, username: string, avatarUrl: string, year: number): EmbedBuilder | null {
    const stats = getUserStatsForYear(userId, year);
    if (!stats || stats.totalSec === null || stats.totalSec === 0) {
        return null;
    }

    const rank = getUserRankForYear(userId, year);
    const favChan = getUserFavChannelForYear(userId, year);
    const bestDay = getUserBestDayForYear(userId, year);
    const bestMonth = getUserBestMonthForYear(userId, year);
    const topPartners = getUserTopPartnersForYear(userId, year, 3);
    const breakdown = getUserYearBreakdown(userId, year);

    const totalHours = Math.round((stats.totalSec / 3600) * 10) / 10;
    const now = new Date();
    const yearStartMs = Date.UTC(year, 0, 1);
    const yearEndMs = Date.UTC(year + 1, 0, 1);
    const effectiveStartMs =
        year === 2025 ? Date.UTC(2025, 4, 31, 22, 46, 0) : yearStartMs;
    const effectiveEndMs =
        year === now.getUTCFullYear() ? Math.min(now.getTime(), yearEndMs) : yearEndMs;
    const elapsedHours = Math.max(1, (effectiveEndMs - effectiveStartMs) / 3600000);
    const yearPct = ((stats.totalSec / 3600 / elapsedHours) * 100).toFixed(2);
    const pctLabel =
        year === 2025
            ? `de la période suivie en ${year}`
            : year === now.getUTCFullYear()
              ? "de l'année écoulée"
              : "de l'année entière";

    const breakdownTotal = breakdown.aloneSec + breakdown.duoSec + breakdown.groupSec;
    let archetype = "Le Pilier du vocal";
    if (topPartners.length > 0 && topPartners[0].overlapSec / stats.totalSec >= 0.5) {
        archetype = "Le Duo fusionnel";
    } else if (stats.maxSessionSec >= 28800) {
        archetype = "Le Marathonien de l'extrême";
    } else if (breakdown.nightSec / stats.totalSec >= 0.35) {
        archetype = "Le Hibou nocturne";
    } else if (breakdownTotal > 0 && breakdown.aloneSec / breakdownTotal >= 0.4) {
        archetype = "Le Loup solitaire";
    } else if (breakdownTotal > 0 && breakdown.groupSec / breakdownTotal >= 0.6) {
        archetype = "L'Ambianceur de groupe";
    } else if (breakdown.validSessions >= 200) {
        archetype = "L'Habitué insatiable";
    } else if (breakdown.validSessions <= 15) {
        archetype = "L'Apparition discrète";
    }

    const embed = new EmbedBuilder()
        .setTitle(`Rétrospective Vocale ${year} - ${username}`)
        .setColor(year === now.getFullYear() ? "#F1C40F" : "#3498DB")
        .setThumbnail(avatarUrl)
        .setDescription(`Voici le récapitulatif officiel de ton année **${year}** passée avec nous en vocal !`)
        .addFields([
            {
                name: "Temps cumulé",
                value: `**${formatDurationDetailed(stats.totalSec)}**\n*(soit **${totalHours}h** passées en vocal, représentant **${yearPct}%** ${pctLabel})*`,
                inline: false,
            },
            {
                name: "Rang de l'année",
                value: `**#${rank}** du serveur en ${year}`,
                inline: true,
            },
            {
                name: "Sessions",
                value: `\`${stats.totalSessions}\` sessions\n(Record : \`${formatDurationStandard(stats.maxSessionSec)}\`)`,
                inline: true,
            },
            {
                name: "Profil vocal",
                value: `**${archetype}**`,
                inline: true,
            },
        ]);

    if (breakdownTotal > 0) {
        const alonePct = Math.round((breakdown.aloneSec / breakdownTotal) * 100);
        const duoPct = Math.round((breakdown.duoSec / breakdownTotal) * 100);
        const groupPct = Math.round((breakdown.groupSec / breakdownTotal) * 100);
        embed.addFields([
            {
                name: "Répartition sociale",
                value:
                    `Seul : \`${formatDurationStandard(breakdown.aloneSec)}\` (${alonePct}%) • ` +
                    `Tête-à-tête : \`${formatDurationStandard(breakdown.duoSec)}\` (${duoPct}%) • ` +
                    `Groupe (3+) : \`${formatDurationStandard(breakdown.groupSec)}\` (${groupPct}%)`,
                inline: false,
            },
        ]);
    }

    if (favChan) {
        const chanPct = Math.round((favChan.totalSec / stats.totalSec) * 100);
        embed.addFields([
            {
                name: "Le Quartier Général",
                value: `**${favChan.channelName}** (${chanPct}% de ton temps vocal)`,
                inline: true,
            },
        ]);
    }

    if (bestMonth) {
        const mIdx = parseInt(bestMonth.monthStr, 10) - 1;
        const mName = MONTH_NAMES[mIdx] || bestMonth.monthStr;
        embed.addFields([
            {
                name: "Mois le plus actif",
                value: `**${mName}** avec \`${formatDurationStandard(bestMonth.totalSec)}\``,
                inline: true,
            },
        ]);
    }

    if (bestDay) {
        embed.addFields([
            {
                name: "Journée record",
                value: `\`${bestDay.dayStr}\` avec \`${formatDurationStandard(bestDay.totalSec)}\``,
                inline: true,
            },
        ]);
    }

    if (topPartners.length > 0) {
        const partnerLines = topPartners
            .map((p, idx) => {
                const medal = idx === 0 ? "Âme sœur vocale" : `#${idx + 1}`;
                const duoNote =
                    p.privateDuoSec > 0
                        ? `, dont ${formatDurationStandard(p.privateDuoSec)} en tête-à-tête`
                        : "";
                return `**${medal}** : <@${p.userId}> (${formatDurationStandard(p.overlapSec)} ensemble${duoNote})`;
            })
            .join("\n");
        embed.addFields([{ name: "Cercle rapproché", value: partnerLines, inline: false }]);
    }

    embed.setFooter({ text: `DVSB • Rétrospective ${year}` }).setTimestamp();
    return embed;
}

export default {
    data: new SlashCommandBuilder()
        .setName("wrapped")
        .setDescription("Affiche ta rétrospective vocale annuelle personnalisée (style Spotify Wrapped)")
        .addIntegerOption((option) =>
            option
                .setName("annee")
                .setDescription("L'année de la rétrospective")
                .addChoices(...getParisYearChoices())
        )
        .addUserOption((option) =>
            option
                .setName("cible")
                .setDescription("Le membre dont tu souhaites consulter le Wrapped (optionnel)")
        ),
    async execute(interaction: ChatInputCommandInteraction): Promise<void> {
        const currentYear = new Date().getFullYear();
        const requestedYear = interaction.options.getInteger("annee") || currentYear;

        const lockedEmbed = getYearLockedEmbed(requestedYear);
        if (lockedEmbed) {
            await interaction.reply({ embeds: [lockedEmbed], ephemeral: true });
            return;
        }

        await interaction.deferReply();

        const target = interaction.options.getUser("cible") || interaction.user;

        const embed = buildWrappedEmbed(
            target.id,
            target.username,
            target.displayAvatarURL(),
            requestedYear
        );

        if (!embed) {
            await interaction.editReply(
                `Aucune statistique vocale enregistrée pour <@${target.id}> sur l'année ${requestedYear}.`
            );
            return;
        }

        await interaction.editReply({ embeds: [embed] });
    },
};
