/** The icons to choose from, each with the words that find it. From Tabler Icons (MIT). */
const ICONS = Object.entries({
    folder: "folder katalog", code: "code kod programowanie", "terminal-2": "terminal konsola cli", browser: "browser przeglądarka web strona", world: "world globe świat internet",
    cloud: "cloud chmura aws", server: "server serwer backend", database: "database baza dane", box: "box package paczka pudełko", puzzle: "puzzle plugin wtyczka",
    rocket: "rocket rakieta start", bolt: "bolt lightning błyskawica szybki", flame: "flame fire ogień", bulb: "bulb idea pomysł żarówka", book: "book docs książka dokumentacja",
    "file-text": "file text plik dokument", checklist: "checklist tasks lista zadania", calendar: "calendar kalendarz", clock: "clock time zegar czas", bell: "bell dzwonek powiadomienia",
    mail: "mail poczta", message: "message chat wiadomość czat", users: "users people ludzie zespół użytkownicy", building: "building company budynek firma", "shopping-cart": "cart shop sklep koszyk",
    "credit-card": "card payment karta płatności", "chart-bar": "chart analytics wykres analityka", "device-mobile": "mobile phone telefon", "device-tv": "tv telewizor", movie: "movie film wideo",
    "player-play": "play player odtwarzacz", photo: "photo image zdjęcie obraz", microphone: "microphone mikrofon głos", headphones: "headphones audio słuchawki dźwięk", broadcast: "broadcast radio live nadawanie",
    camera: "camera aparat kamera", palette: "palette design paleta projektowanie", tool: "tool narzędzie", shield: "shield security tarcza bezpieczeństwo", lock: "lock kłódka",
    bug: "bug test błąd testy", flask: "flask experiment eksperyment laboratorium", heart: "heart serce", star: "star gwiazda", flag: "flag flaga", briefcase: "briefcase work teczka praca",
    planet: "planet planeta kosmos", leaf: "leaf nature liść natura",
}).map(([name, words]) => ({ name, words: `${name} ${words}` }));

/** Readable on a light and on a dark background. */
const COLORS = { gray: "#858b94", red: "#e5484d", orange: "#e5722c", yellow: "#b98a1a", green: "#3d9a50", teal: "#1f9c9c", blue: "#3b82f6", purple: "#8e62d9", pink: "#d6409f" };

/** The color a project has before one is chosen: always the same for its name. @param {string} name */
function colorOf(name) {
    const names = Object.keys(COLORS).filter((item) => item !== "gray");
    let sum = 0;
    for (const letter of name) sum = (sum * 31 + (letter.codePointAt(0) || 0)) % 9973;
    return names[sum % names.length];
}

/** How a project looks. `none` is the color of text. @param {{ name: string, directory?: string }} project Its color goes by its folder, so that it stays when the name changes. @param {{ icon?: string, color?: string } | undefined} chosen */
function lookOf(project, chosen) {
    const icon = chosen && ICONS.some((item) => item.name === chosen.icon) ? chosen.icon : "folder";
    const color = chosen && chosen.color && (chosen.color === "none" || COLORS[/** @type {keyof typeof COLORS} */ (chosen.color)]) ? chosen.color : colorOf((project.directory || project.name).split("/").pop() || project.name);
    return { icon, color, hex: COLORS[/** @type {keyof typeof COLORS} */ (color)] };
}

/** @param {string} text */
const find = (text) => {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    return ICONS.filter((item) => words.every((word) => item.words.includes(word)));
};

module.exports = { ICONS, COLORS, lookOf, find };
