const BROKEN_CARLBOT_PREFIX = /^\d+\*\*\s+joined\s+#(.+)$/i;

function makeLookupKey(raw: string): string {
    return raw
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[\p{Extended_Pictographic}\u200d\ufe0f]/gu, "")
        .replace(/[・_]+/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .toLowerCase();
}

const CANONICAL_CHANNELS: Record<string, string> = {
    general: "🎙・Général",
    "général": "🎙・Général",
    "-general": "🎙・Général",
    minecraft: "⛏・minecraft",
    "-minecraft": "⛏・minecraft",
    valorant: "/̵͇̿̿/’̿’̿ ̿ ̿̿ ̿̿ ̿̿・ Valorant/CS",
    "counter-strike": "/̵͇̿̿/’̿’̿ ̿ ̿̿ ̿̿ ̿̿・ Valorant/CS",
    "counter strike": "/̵͇̿̿/’̿’̿ ̿ ̿̿ ̿̿ ̿̿・ Valorant/CS",
    "valorant/cs": "/̵͇̿̿/’̿’̿ ̿ ̿̿ ̿̿ ̿̿・ Valorant/CS",
    acc: "🏎️・Asseto Corsa Competizione 🤌🍕",
    "asseto corsa competizione": "🏎️・Asseto Corsa Competizione 🤌🍕",
    "assetto corsa competizione": "🏎️・Asseto Corsa Competizione 🤌🍕",
    "the finals": "🧨・ The Finals",
};

const EXACT_ALIASES: Record<string, string> = {
    "🎙-général": "🎙・Général",
    "⛏-minecraft": "⛏・minecraft",
    "🔫・ Valorant": "/̵͇̿̿/’̿’̿ ̿ ̿̿ ̿̿ ̿̿・ Valorant/CS",
    "🔫・Counter-Strike": "/̵͇̿̿/’̿’̿ ̿ ̿̿ ̿̿ ̿̿・ Valorant/CS",
    "🚗 ACC": "🏎️・Asseto Corsa Competizione 🤌🍕",
    "The finals": "🧨・ The Finals",
};

export function normalizeChannelName(rawName: string): string {
    if (!rawName) {
        return rawName;
    }

    let cleaned = rawName.trim();
    const brokenMatch = cleaned.match(BROKEN_CARLBOT_PREFIX);
    if (brokenMatch) {
        cleaned = brokenMatch[1].trim();
    }

    const exact = EXACT_ALIASES[cleaned];
    if (exact) {
        return exact;
    }

    const key = makeLookupKey(cleaned);
    if (key.endsWith("valorant/cs")) {
        return "/̵͇̿̿/’̿’̿ ̿ ̿̿ ̿̿ ̿̿・ Valorant/CS";
    }

    const withoutLeadingDash = key.replace(/^[-\s]+/, "");
    return (
        CANONICAL_CHANNELS[key] ||
        CANONICAL_CHANNELS[withoutLeadingDash] ||
        cleaned
    );
}
