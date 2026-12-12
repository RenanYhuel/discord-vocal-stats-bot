const PARIS_TZ = "Europe/Paris";

const dateFmt = new Intl.DateTimeFormat("fr-CA", {
    timeZone: PARIS_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
});

const dateTimeFmt = new Intl.DateTimeFormat("fr-FR", {
    timeZone: PARIS_TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
});

const hourFmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: PARIS_TZ,
    hour: "2-digit",
    hour12: false,
});

const monthFmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: PARIS_TZ,
    month: "numeric",
});

const weekdayFmt = new Intl.DateTimeFormat("en-US", {
    timeZone: PARIS_TZ,
    weekday: "short",
});

const WEEKDAY_MAP: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
};

export function getParisDateStr(date: Date): string {
    return dateFmt.format(date);
}

export function getParisDateTimeStr(date: Date): string {
    return dateTimeFmt.format(date);
}

export function getParisHour(date: Date): number {
    const h = parseInt(hourFmt.format(date), 10);
    return h === 24 ? 0 : h;
}

export function getParisMonth(date: Date): number {
    return parseInt(monthFmt.format(date), 10);
}

export function getParisDayOfWeek(date: Date): number {
    return WEEKDAY_MAP[weekdayFmt.format(date)] ?? date.getUTCDay();
}

export function getParisYearChoices(): { name: string; value: number }[] {
    const currentYear = new Date().getFullYear();
    const startYear = 2025;
    const endYear = Math.max(currentYear, 2027);
    const choices: { name: string; value: number }[] = [];
    for (let y = endYear; y >= startYear; y--) {
        choices.push({ name: String(y), value: y });
    }
    return choices;
}

export function getPreviousParisDateStr(dateStr: string): string {
    const d = new Date(`${dateStr}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 1);
    return getParisDateStr(d);
}

export function getParisDateRange(startMs: number, endMs: number): string[] {
    if (endMs <= startMs) {
        return [];
    }
    const days = new Set<string>();
    const stepMs = 60 * 60 * 1000;
    for (let t = startMs; t < endMs; t += stepMs) {
        days.add(getParisDateStr(new Date(t)));
    }
    days.add(getParisDateStr(new Date(endMs - 1)));
    return Array.from(days);
}

export function getOverlapSecondsInParisHourRange(
    startMs: number,
    endMs: number,
    rangeStartHour: number,
    rangeEndHour: number,
): number {
    if (endMs <= startMs) {
        return 0;
    }

    let matchedMs = 0;
    let cursor = startMs;

    while (cursor < endMs) {
        const current = new Date(cursor);
        const nextHour = new Date(cursor);
        nextHour.setUTCMinutes(0, 0, 0);
        nextHour.setUTCHours(nextHour.getUTCHours() + 1);
        const segmentEnd = Math.min(endMs, nextHour.getTime());

        const h = getParisHour(current);
        const inRange =
            rangeStartHour < rangeEndHour
                ? h >= rangeStartHour && h < rangeEndHour
                : h >= rangeStartHour || h < rangeEndHour;

        if (inRange) {
            matchedMs += segmentEnd - cursor;
        }
        cursor = segmentEnd;
    }

    return Math.floor(matchedMs / 1000);
}
