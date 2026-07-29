console.log("script.js geladen");

/* ============================================================
   Thema Wisselaar (Light / Dark mode)
   ============================================================ */
const $themeToggle = document.getElementById("theme-toggle");
const THEME_KEY = "domeingen_theme";

// Kijk of er al een voorkeur is opgeslagen, of wat de systeemvoorkeur is
const savedTheme = localStorage.getItem(THEME_KEY);
if (savedTheme === "light" || (!savedTheme && window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches)) {
  document.documentElement.classList.add("light-theme");
  $themeToggle.textContent = "🌙";
}

$themeToggle.addEventListener("click", () => {
  document.documentElement.classList.toggle("light-theme");
  const isLight = document.documentElement.classList.contains("light-theme");
  $themeToggle.textContent = isLight ? "🌙" : "☀️";
  localStorage.setItem(THEME_KEY, isLight ? "light" : "dark");
});

/* ============================================================
   Regex helpers
   ============================================================ */
const RE_STRIP_LEGAL = /\b(b\.?v\.?|n\.?v\.?|vof|gmbh|inc\.?|ltd\.?|llc|co\.?|s\.?a\.?)\b\.?/gi;
const RE_NON_ALNUM   = /[^a-z0-9\s-]/g;
const RE_WHITESPACE  = /\s+/g;
const RE_VOWELS      = /[aeiou]/g;
const RE_LABEL_VALID = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;   // dns label rule
const RE_TLD_SHAPE   = /^[a-z]{2,24}$/;

/* ============================================================
   Altijd-beschikbare korte domeinextensies.
   tld.json is de hoofdbron, maar deze lijst wordt er altijd
   bovenop gemerged (en gebruikt als volledige fallback als
   tld.json niet geladen kan worden) — zo werkt bv. "daylink"
   -> "dayl.ink" gegarandeerd, ook als tld.json .ink niet kent
   of helemaal niet bereikbaar is.
   ============================================================ */
const ESSENTIAL_TLDS = [
  "ink","io","co","me","ai","gg","so","is","im","to","fm","ly",
  "sh","cc","tv","cx","gd","gl","re","st","nu","vc","ws","bz",
  "app","dev","biz","one","live","team","world","today","site",
  "life","run","fyi","zone","press","news","tech","club","cool",
  "link","shop","store","fun","fan","vip","pro","xyz","guru",
  "tips","email","chat","cloud","online","blog","expert","company"
];
const ESSENTIAL_POPULAR = ["io","co","me","ai","app","dev","link","shop"];

let TLD_DATA = { all: [], popular: [] };
let TLD_SET = new Set();
let FUZZY_TLDS = [];   // kleinere, curated lijst extensies die we gebruiken voor "bijna"-varianten

/* ============================================================
   Fuzzy-match: is suffix precies 1 letter verwijderd van tld
   (1 vervanging, 1 toevoeging, of 1 weglating)? Zo ja, dan is
   het een "bijna"-variant — bv. "inq" is 1 letter (q->k) van "ink".
   We zoeken alleen binnen FUZZY_TLDS (bekende/populaire extensies),
   niet binnen alle ~1500 extensies, anders levert dit te veel ruis op.
   ============================================================ */
function isEditDistanceOne(a, b){
  if(a === b) return false;
  const la = a.length, lb = b.length;
  if(Math.abs(la - lb) > 1) return false;

  if(la === lb){
    let diff = 0;
    for(let i = 0; i < la; i++){
      if(a[i] !== b[i]){
        diff++;
        if(diff > 1) return false;
      }
    }
    return diff === 1;
  }

  const shortStr = la < lb ? a : b;
  const longStr  = la < lb ? b : a;
  let i = 0, j = 0, skipped = false;
  while(i < shortStr.length && j < longStr.length){
    if(shortStr[i] === longStr[j]){ i++; j++; }
    else{
      if(skipped) return false;
      skipped = true;
      j++;
    }
  }
  return true;
}

function closeTldMatches(suffix){
  const out = [];
  for(const tld of FUZZY_TLDS){
    if(Math.abs(tld.length - suffix.length) > 1) continue;
    if(isEditDistanceOne(suffix, tld)){
      out.push(tld);
      if(out.length >= 2) break;   // niet te veel bijna-varianten per positie
    }
  }
  return out;
}

function slugify(raw){
  let s = raw.toLowerCase().trim();
  s = s.replace(RE_STRIP_LEGAL, "");
  s = s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");   // strip accents
  s = s.replace(RE_NON_ALNUM, "");
  s = s.replace(RE_WHITESPACE, "");
  return s;
}

function isValidLabel(str){
  return RE_LABEL_VALID.test(str) && str.length <= 63;
}

/* ============================================================
   1. Korte domeinnamen: split de naam zelf zodat het staartje
   een bestaande domeinextensie vormt (bv. "daylinq" -> "dayl.ink")
   ============================================================ */
function findDomainHacks(slug){
  const results = [];
  for(let i = 1; i < slug.length; i++){
    const prefix = slug.slice(0, i);
    const suffix = slug.slice(i);
    if(!RE_TLD_SHAPE.test(suffix)) continue;
    if(!TLD_SET.has(suffix)) continue;
    if(!isValidLabel(prefix)) continue;
    results.push({ prefix, tld: suffix, full: prefix + "." + suffix, splitAt: i });
  }
  results.sort((a,b) => b.prefix.length - a.prefix.length);
  return results;
}

// zelfde als findDomainHacks, maar dan voor staartjes die GEEN exacte
// extensie zijn, maar er wel 1 letter vanaf zitten (toegevoegd, weggehaald
// of verwisseld) — bv. "daylinq" -> geen exacte match, maar "inq" ligt 1
// letter van "ink" af, dus we stellen "dayl.ink" toch voor, gemarkeerd als
// bijna-match.
function findFuzzyDomainHacks(slug){
  const results = [];
  for(let i = 1; i < slug.length; i++){
    const prefix = slug.slice(0, i);
    const suffix = slug.slice(i);
    if(!RE_TLD_SHAPE.test(suffix)) continue;
    if(TLD_SET.has(suffix)) continue;      // al een exacte match, niet nodig
    if(!isValidLabel(prefix)) continue;
    closeTldMatches(suffix).forEach(tld => {
      results.push({ prefix, tld, full: prefix + "." + tld, splitAt: i, fuzzy: true, original: suffix });
    });
  }
  return results;
}

/* ============================================================
   2. Korte versies van de (volledige, aan elkaar geplakte) naam
   bv. jonsen -> jons
   ============================================================ */
function generateShortNames(slug) {
  const shorts = new Set();

  shorts.add(slug);

  const endings = [
    "ing", "en", "er", "ers", "or", "ors",
    "ion", "ions", "iq", "iqs", "ly", "ify"
  ];

  endings.forEach(end => {
    if (slug.endsWith(end) && slug.length - end.length >= 4) {
      shorts.add(slug.slice(0, -end.length));
    }
  });

  // trapsgewijs inkorten vanaf het eind — levert in één keer meerdere korte,
  // uitspreekbare varianten op (bv. "daylinq" -> "daylin", "dayli", "dayl")
  // i.p.v. maar twee vaste stapjes van -1 en -2 letters.
  const minTail = Math.max(3, slug.length - 5);
  for(let len = slug.length - 1; len >= minTail; len--){
    shorts.add(slug.slice(0, len));
  }

  return [...shorts];
}

/* ============================================================
   3. Woorden splitsen + korte/merkbare vorm per woord bepalen
   Alles hieronder is puur regelgebaseerd (woordenboek + suffix-
   stripping + string-algoritmes) — er wordt geen AI gebruikt.
   ============================================================ */

// splits op camelCase-grenzen, spaties, underscores en streepjes
function splitWords(raw){
  let s = String(raw || "").trim();
  s = s.replace(/([a-z0-9])([A-Z])/g, "$1 $2");     // internationaleTechnologie -> internationale Technologie
  s = s.replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2");  // NASAModule -> NASA Module
  s = s.replace(/[_\-]+/g, " ");
  return s.split(/\s+/).filter(Boolean);
}

function cleanWord(w){
  let s = w.toLowerCase();
  s = s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  s = s.replace(/[^a-z0-9]/g, "");
  return s;
}

// woordenboek: veelgebruikte NL/EN zakelijke termen -> gangbare korte merkvorm
const BRAND_DICTIONARY = {
  "technologies":"tech","technology":"tech","technologie":"techno","technologieen":"techno",
  "solutions":"sol","solution":"sol","oplossingen":"sol","oplossing":"sol",
  "systems":"sys","system":"sys","systemen":"sys",
  "digital":"digi","digitale":"digi",
  "business":"biz","bedrijfs":"biz","bedrijf":"biz","onderneming":"ent",
  "intelligence":"intel",
  "artificial":"smart","kunstmatige":"smart",
  "automation":"auto","automatisering":"auto","automatiserings":"auto",
  "cloud":"cloud",
  "security":"sec","beveiliging":"sec",
  "cyber":"cyber",
  "healthcare":"health","gezondheidszorg":"health","health":"health",
  "medical":"med","medisch":"med","medische":"med",
  "research":"research","onderzoek":"research",
  "innovation":"nova","innovative":"innova","innovatieve":"innova","innovaties":"innova","innovatie":"innova",
  "global":"glo","globale":"glo","internationale":"intl","international":"intl","internationaal":"intl",
  "renewable":"green","hernieuwbare":"green",
  "energy":"ergy","energie":"ergy",
  "sustainable":"eco","duurzame":"eco","duurzaam":"eco",
  "logistics":"logi","logistiek":"logi","logistieke":"logi",
  "management":"man","beheer":"man",
  "marketing":"mark",
  "agency":"agy","bureau":"agy",
  "financial":"fin","financiele":"fin","financieel":"fin","finance":"fin",
  "education":"edu","educational":"edu","educatie":"edu","onderwijs":"edu",
  "learning":"learn",
  "commerce":"com","handel":"com","ecommerce":"ecom",
  "platform":"lab",
  "infrastructure":"infra","infrastructuur":"infra",
  "services":"serv","diensten":"serv",
  "group":"grp","groep":"grp",
  "partners":"partner","partner":"partner",
  "center":"center","centre":"center","centrum":"center",
  "institute":"inst","instituut":"inst",
  "network":"net","netwerk":"net",
  "fulfillment":"fulfill",
  "construction":"build","bouw":"build",
  "engineering":"eng",
  "agricultural":"agri","agriculture":"agri","agrarische":"agri","landbouw":"agri",
  "industrial":"ind","industriele":"ind",
  "labs":"labs","laboratory":"labs","laboratorium":"labs",
  "generation":"gen","generatie":"gen",
  "smart":"smart","slimme":"smart",
  "premium":"prem",
  "advanced":"adv","geavanceerde":"adv",
  "creative":"crea","creatieve":"crea",
  "modern":"mod","moderne":"mod",
  "universal":"uni","universele":"uni",
  "enterprise":"ent",
  "resource":"res",
  "planning":"plan",
  "development":"dev","ontwikkeling":"dev",
  "software":"soft",
  "studio":"studio",
  "hyper":"hyper",
  "connected":"connect","verbonden":"connect",
  "transformation":"trans","transformatie":"trans",
  "next":"next","volgende":"next",
  "future":"future","toekomst":"future"
};

// bekende, herkenbare afkortingen/koosnaampjes voor veelgebruikte woorden en
// merknamen — bv. "instagram" -> "insta", "professioneel" -> "pro". Dit is
// bewust apart van BRAND_DICTIONARY (dat is voor zakelijke jargon-termen);
// dit woordenboek gaat over de manier waarop mensen woorden in het dagelijks
// taalgebruik afkorten, ook als losstaand woord (bv. een bedrijf dat gewoon
// "Instagram" of "Professioneel" heet).
const NICKNAME_DICTIONARY = {
  "instagram":"insta", "facebook":"fb", "whatsapp":"wapp", "youtube":"yt",
  "linkedin":"linked", "snapchat":"snap", "telegram":"tg", "pinterest":"pin",
  "spotify":"spot", "wikipedia":"wiki", "microsoft":"msft", "amazon":"amzn",
  "professional":"pro", "professioneel":"pro", "professionele":"pro",
  "application":"app", "applicatie":"app",
  "information":"info", "informatie":"info",
  "communication":"comm", "communicatie":"comm",
  "administration":"admin", "administratie":"admin",
  "organization":"org", "organisatie":"org",
  "photography":"photo", "fotografie":"foto",
  "restaurant":"resto",
  "laboratory":"lab", "laboratorium":"lab",
  "university":"uni", "universiteit":"uni",
  "apartment":"apart", "appartement":"apart",
  "advertisement":"ad", "advertentie":"ad",
  "subscription":"sub", "abonnement":"abo",
  "influencer":"influ", "influencers":"influs",
  "entertainment":"ent",
  "magazine":"mag", "tijdschrift":"mag",
  "veterinary":"vet", "dierenarts":"vet",
  "mathematics":"math", "wiskunde":"wisk",
  "psychology":"psych", "psychologie":"psych",
  "economics":"econ", "economie":"econ",
  "gymnasium":"gym",
  "delicatessen":"deli",
  "automobile":"auto", "automobiel":"auto",
  "telephone":"tel", "telefoon":"tel",
  "television":"tv", "televisie":"tv",
  "encyclopedia":"encyclo", "encyclopedie":"encyclo",
  "cryptocurrency":"crypto", "cryptovaluta":"crypto",
  "microphone":"mic", "microfoon":"mic",
  "refrigerator":"fridge", "koelkast":"fridge",
  "vegetables":"veggies", "groenten":"veggies",
  "vegetarian":"veggie", "vegetarisch":"veggie",
  "specialist":"spec", "gespecialiseerd":"spec",
  "kilometer":"km", "kilometers":"km",
  "familiebedrijf":"fam", "family":"fam"
};

// genereert varianten waarbij een woord (los, of binnen een samengestelde
// naam) vervangen is door zijn bekende afkorting — werkt zowel bij één
// enkel woord ("Instagram" -> "insta") als bij meerdere woorden samen
// ("InstaGrafie" -> "instagrafie" blijft, maar "GroentenWinkel" -> "veggieswinkel")
function generateNicknames(raw){
  const words = splitWords(raw).map(cleanWord).filter(w => w.length > 0);
  if(words.length === 0) return [];

  const out = new Set();

  words.forEach((w, i) => {
    const nick = NICKNAME_DICTIONARY[w];
    if(!nick || nick === w) return;

    if(words.length === 1){
      out.add(nick);
    } else {
      const combo = words.map((ww, j) => j === i ? nick : ww).join("");
      if(isValidLabel(combo)) out.add(combo);
      out.add(nick);
    }
  });

  return [...out].filter(c => c.length >= 2 && c.length <= 20 && isValidLabel(c));
}

// veelvoorkomende NL/EN woorduitgangen, langste/specifiekste eerst
// (breed genoeg om ook onbekende woorden buiten het woordenboek te verkorten)
const ROOT_SUFFIXES = [
  "izationen", "izations", "isations", "ization", "isation",
  "ications", "ication",
  "iseringen", "isering",
  "schappen", "iteiten", "ismen", "ingen", "heden",
  "ancy", "ency", "ments", "ment", "ness", "ship",
  "ographies", "ography", "ologies", "ology",
  "grafie", "sofie", "metrie", "logie",
  "ations", "ation", "tions", "tion",
  "ties", "tie", "ence", "ance",
  "schap", "iteit", "isme", "heid",
  "istics", "ics", "ing"
];

const FALLBACK_ENDINGS = [
  "ing", "en", "er", "ers", "or", "ors",
  "ion", "ions", "iq", "iqs", "ly", "ify"
];

function findRoot(wordClean){
  for(const suf of ROOT_SUFFIXES){
    if(wordClean.length - suf.length >= 3 && wordClean.endsWith(suf)){
      return wordClean.slice(0, -suf.length);
    }
  }
  for(const end of FALLBACK_ENDINGS){
    if(wordClean.length - end.length >= 4 && wordClean.endsWith(end)){
      return wordClean.slice(0, -end.length);
    }
  }
  return wordClean;
}

// korte/merkbare vorm van een woord: eerst woordenboek, dan suffix-stripping,
// en als laatste redmiddel altijd afkappen op maxLen — zo blijft dit werken
// voor élk woord, ook eentje dat nergens in de lijsten hierboven voorkomt
function shortForm(wordClean, maxLen = 7){
  if(BRAND_DICTIONARY[wordClean]) return BRAND_DICTIONARY[wordClean];
  const root = findRoot(wordClean);
  return root.length > maxLen ? root.slice(0, maxLen) : root;
}

// plakt twee strings aan elkaar en versmelt een gedeelde overlap
// bv. "green" + "energy" -> "greenergy" (de "en" overlapt)
function mergeOverlap(a, b){
  const maxOverlap = Math.min(a.length, b.length, 4);
  for(let len = maxOverlap; len >= 2; len--){
    if(a.slice(-len) === b.slice(0, len)){
      return a + b.slice(len);
    }
  }
  return a + b;
}

/* ============================================================
   3b. Foneem/leetspeak-substitutie: klanken die als cijfer of
   losse letter geschreven kunnen worden, zoals in domeinnamen
   gebruikelijk is (bv. "wait" -> "w8", "for" -> "4", "to" -> "2").
   ============================================================ */

const PHONETIC_WHOLE_WORD = {
  "you":"u", "your":"ur", "youre":"ur",
  "be":"b", "are":"r", "see":"c", "sea":"c",
  "why":"y", "and":"n", "oh":"o", "queue":"q",
  "eye":"i", "aye":"i", "em":"m", "en":"n",
  "okay":"ok", "kay":"k", "jay":"j", "gee":"g",
  "great":"gr8", "before":"b4", "double":"2ble", "again":"agn",
  "through":"thru", "though":"tho", "although":"altho", "thorough":"thoro",
  "because":"cuz", "please":"plz", "people":"ppl", "love":"luv",
  "excellent":"xlnt", "with":"w", "without":"w/o", "friend":"frnd"
};

const PHONETIC_PATTERNS = [
  [/aight/g, "8"],
  [/eight/g, "8"],
  [/ate/g,   "8"],
  [/ait/g,   "8"],
  [/ight/g,  "ite"],
  [/acht/g,  "8"],
  [/voor/g,  "4"],
  [/four/g,  "4"],
  [/fore/g,  "4"],
  [/for/g,   "4"],
  [/two/g,   "2"],
  [/too/g,   "2"],
  [/to/g,    "2"],
  [/one/g,   "1"],
  [/won/g,   "1"],
  [/zero/g,  "0"],
  [/three/g, "3"],
  [/five/g,  "5"],
  [/six/g,   "6"],
  [/seven/g, "7"],
  [/nine/g,  "9"],
  [/nul/g,    "0"],
  [/een/g,    "1"],
  [/twee/g,   "2"],
  [/drie/g,   "3"],
  [/vier/g,   "4"],
  [/vijf/g,   "5"],
  [/zes/g,    "6"],
  [/zeven/g,  "7"],
  [/negen/g,  "9"],
  [/ten/g,    "10"],
  [/tien/g,   "10"],
  [/cross/g, "x"],
  [/ex/g,    "x"],
  [/ph/g,    "f"],
  [/que/g,   "k"],
  [/ck/g,    "k"]
];

function leetifyWord(wordClean){
  if(PHONETIC_WHOLE_WORD[wordClean]) return PHONETIC_WHOLE_WORD[wordClean];
  let out = wordClean;
  for(const [pattern, sub] of PHONETIC_PATTERNS){
    out = out.replace(pattern, sub);
  }
  return out;
}

function generatePhoneticVariants(raw){
  const words = splitWords(raw).map(cleanWord).filter(w => w.length > 0);
  if(words.length === 0) return [];

  const original = words.join("");
  const out = new Set();

  const fullLeet = words.map(leetifyWord).join("");
  if(fullLeet !== original) out.add(fullLeet);

  words.forEach((w, i) => {
    const lw = leetifyWord(w);
    if(lw !== w){
      const combo = words.map((ww, j) => j === i ? lw : ww).join("");
      if(combo !== original) out.add(combo);
    }
  });

  return [...out].filter(c => c.length >= 2 && c.length <= 20 && isValidLabel(c));
}

/* ============================================================
   3c. Klinker-varianten: dezelfde naam maar met één klinker of
   alle klinkers weggehaald — een klassieke, herkenbare manier om
   tot een kortere domeinnaam te komen (bv. "daylinq" -> "dylinq",
   "daylnq", of helemaal zonder klinkers "dylnq").
   ============================================================ */
function generateVowelVariants(slug){
  const out = new Set();
  if(!slug || slug.length < 4) return [];

  // helemaal zonder klinkers
  const allGone = slug.replace(RE_VOWELS, "");
  if(allGone.length >= 3 && allGone !== slug) out.add(allGone);

  // per klinker: precies die ene weglaten (de eerste letter van het woord
  // laten we altijd staan, anders wordt het al te onherkenbaar)
  for(let i = 1; i < slug.length; i++){
    if(/[aeiou]/.test(slug[i])){
      const variant = slug.slice(0, i) + slug.slice(i + 1);
      if(variant.length >= 3 && variant !== slug) out.add(variant);
    }
  }

  // dubbele klinkers/veelvoorkomende klinkercombinaties inkorten tot 1 letter
  // (bv. "daylinq" -> "aa"/"ee" bestaat hier niet, maar dit vangt gevallen
  // zoals "aa", "ee", "oo", "ie" elders wel af)
  const collapsed = slug.replace(/([aeiou])\1+/g, "$1");
  if(collapsed.length >= 3 && collapsed !== slug) out.add(collapsed);

  return [...out].filter(v => v.length >= 3 && v.length <= 20 && isValidLabel(v));
}

function findWordBoundaryHacks(raw){
  const words = splitWords(raw).map(cleanWord).filter(w => w.length > 0);
  const results = [];
  const seen = new Set();

  function addHack(prefix, tld){
    if(!prefix || !isValidLabel(prefix)) return;
    const full = prefix + "." + tld;
    if(seen.has(full)) return;
    seen.add(full);
    results.push({ prefix, tld, full, splitAt: prefix.length });
  }

  for(let i = 1; i < words.length; i++){
    const candidateTld = words[i];
    if(!RE_TLD_SHAPE.test(candidateTld)) continue;
    if(!TLD_SET.has(candidateTld)) continue;

    const before = words.slice(0, i);
    const nearWord = before[before.length - 1];

    addHack(nearWord, candidateTld);

    const nearShort = shortForm(nearWord);
    if(nearShort !== nearWord) addHack(nearShort, candidateTld);

    const fullBefore = before.join("");
    if(fullBefore !== nearWord && fullBefore.length <= 16) addHack(fullBefore, candidateTld);
  }

  return results;
}

function getAllTldHacks(raw, slug){
  // exacte matches eerst, dan bijna-matches — bij een dubbele "full" wint de exacte
  const merged = [...findDomainHacks(slug), ...findWordBoundaryHacks(raw), ...findFuzzyDomainHacks(slug)];
  const seen = new Set();
  const unique = [];
  merged.forEach(h => {
    if(!seen.has(h.full)){ seen.add(h.full); unique.push(h); }
  });
  unique.sort((a,b) =>
    a.full.length - b.full.length ||
    (a.fuzzy ? 1 : 0) - (b.fuzzy ? 1 : 0) ||
    a.full.localeCompare(b.full)
  );
  return unique;
}

function generateBrandRoots(raw){
  const words = splitWords(raw).map(cleanWord).filter(w => w.length > 0);
  if(words.length <= 1) return [];

  const roots = [];
  const seen = new Set();
  const ordered = [...words].reverse();

  ordered.forEach(w => {
    const root = shortForm(w);
    if(root.length >= 3 && root.length <= 12 && isValidLabel(root) && !seen.has(root)){
      seen.add(root);
      roots.push(root);
    }

    // extra: een paar kortere afkappingen van hetzelfde woord, zodat er
    // meer bruikbare shortcuts per woord ontstaan (bv. "logistiek" ->
    // "logis", "logi", "log")
    [5, 4, 3].forEach(len => {
      if(w.length > len){
        const cut = w.slice(0, len);
        if(!seen.has(cut) && isValidLabel(cut)){
          seen.add(cut);
          roots.push(cut);
        }
      }
    });
  });

  return roots.slice(0, 12);
}

function generateSmartBrands(raw){
  const words = splitWords(raw).map(cleanWord).filter(w => w.length > 0);
  if(words.length < 2) return [];

  const shorts = words.map(shortForm);
  const initials = words.map(w => w[0]);
  const candidates = new Set();

  if(initials.length >= 3) candidates.add(initials.slice(0, 3).join(""));
  if(initials.length >= 4) candidates.add(initials.slice(0, 4).join(""));
  if(initials.length <= 5) candidates.add(initials.join(""));

  if(words.length >= 3){
    const acroPart = initials.slice(0, -1).join("");
    candidates.add(acroPart + shorts[shorts.length - 1]);
  }

  const firstShort = shorts[0];
  const lastShort = shorts[shorts.length - 1];
  candidates.add(mergeOverlap(firstShort, lastShort));
  candidates.add(firstShort + lastShort);

  candidates.add(words[0].slice(0, 8) + lastShort);

  // combinaties van élk paar opeenvolgende woorden, niet alleen het eerste
  // en laatste woord — levert veel meer bruikbare shortcuts op bij namen
  // van 3+ woorden
  for(let i = 0; i < shorts.length - 1; i++){
    candidates.add(mergeOverlap(shorts[i], shorts[i + 1]));
    candidates.add(shorts[i] + shorts[i + 1]);
    candidates.add(shorts[i] + initials[i + 1]);
    candidates.add(initials[i] + shorts[i + 1]);
  }

  let merged = shorts[0];
  for(let i = 1; i < shorts.length && merged.length <= 10; i++){
    merged = mergeOverlap(merged, shorts[i]);
  }
  candidates.add(merged);

  const fullWord = words.join("");
  return [...candidates].filter(c =>
    c.length >= 3 && c.length <= 14 && isValidLabel(c) && c !== fullWord
  );
}

function generateFullWordOptions(raw){
  const words = splitWords(raw).map(cleanWord).filter(w => w.length > 0);
  if(words.length === 0) return [];

  const out = new Set();

  words.forEach(w => {
    if(w.length >= 3 && w.length <= 20 && isValidLabel(w)) out.add(w);
  });

  for(let i = 0; i < words.length - 1; i++){
    const a = words[i], b = words[i + 1];
    const comboAB = a + shortForm(b);
    const comboBA = shortForm(a) + b;
    [comboAB, comboBA].forEach(c => {
      if(c.length >= 4 && c.length <= 18 && isValidLabel(c)) out.add(c);
    });
  }

  return [...out];
}

/* ============================================================
   4. Andere naam-opties
   Bewust géén losse "get/try/my/hey" of "app/hub/studio" plak-
   varianten meer — die voelden voor een gewone gebruiker te
   willekeurig aan. Alles hieronder bouwt voort op de bedrijfs-
   naam zelf: afkortingen, kortere schrijfwijzen en logische
   samentrekkingen.
   ============================================================ */
function generateAlternatives(slug, raw){
  if(!slug) return [];
  const bases = new Map();

  generateNicknames(raw).forEach(n => {
    if(!bases.has(n)) bases.set(n, "afkorting");
  });

  generatePhoneticVariants(raw).forEach(v => {
    if(!bases.has(v)) bases.set(v, "foneem");
  });

  generateSmartBrands(raw).forEach(b => {
    if(!bases.has(b)) bases.set(b, "creatief");
  });

  generateFullWordOptions(raw).forEach(w => {
    if(!bases.has(w)) bases.set(w, "woord");
  });

  generateBrandRoots(raw).forEach(root => {
    if(!bases.has(root)) bases.set(root, "merk");
  });

  generateVowelVariants(slug).forEach(v => {
    if(!bases.has(v)) bases.set(v, "variant");
  });

  bases.set(slug, "kern");

  const noVowels = slug.replace(RE_VOWELS, "");
  if(noVowels.length >= 3 && !bases.has(noVowels)) bases.set(noVowels, "variant");

  generateShortNames(slug).forEach(short => {
    if(short && short !== slug && !bases.has(short)) bases.set(short, "kort");
  });

  const order = { afkorting: 0, foneem: 1, creatief: 2, woord: 3, merk: 4, kern: 5, kort: 6, variant: 7 };
  const out = [];
  bases.forEach((kind, base) => {
    if(!isValidLabel(base)) return;
    out.push({ base, kind });
  });
  out.sort((a,b) =>
    order[a.kind] - order[b.kind] ||
    a.base.length - b.base.length ||
    a.base.localeCompare(b.base)
  );
  return out.slice(0, 60);
}

/* ============================================================
   5. Favorieten (bewaard in de browser van dit apparaat)
   ============================================================ */
const FAV_KEY = "domeingen_favorieten_v1";

function loadFavorites(){
  try{
    const raw = localStorage.getItem(FAV_KEY);
    if(!raw) return new Map();
    const arr = JSON.parse(raw);
    return new Map(arr.map(item => [item.full, item]));
  }catch(e){
    return new Map();
  }
}

function saveFavorites(){
  try{
    localStorage.setItem(FAV_KEY, JSON.stringify([...FAVORITES.values()]));
  }catch(e){ /* opslag niet beschikbaar — favorieten blijven wel werken binnen deze sessie */ }
}

let FAVORITES = loadFavorites();

function toggleFavorite(item){
  if(FAVORITES.has(item.full)){
    FAVORITES.delete(item.full);
  } else {
    FAVORITES.set(item.full, { full: item.full, tld: item.tld, kind: item.kind, label: item.label });
  }
  saveFavorites();
  updateFavCount();
}

/* ============================================================
   Rendering: state + helpers
   ============================================================ */
const $preview     = document.getElementById("preview");
const $previewCopy = document.getElementById("preview-copy");
const $domeinRes    = document.getElementById("domein-results");
const $favRes       = document.getElementById("fav-results");
const $domeinCount  = document.getElementById("domein-count");
const $favCount     = document.getElementById("fav-count");
const $domeinStats  = document.getElementById("domein-stats");
const $favStats     = document.getElementById("fav-stats");
const $inputWrap    = document.getElementById("input-wrap");
const $input        = document.getElementById("bedrijfsnaam");
const $inputClear   = document.getElementById("input-clear");
const $charCount    = document.getElementById("char-count");
const $button       = document.getElementById("genereer");
const $sessionCount = document.getElementById("session-count");
const $log          = document.getElementById("log");

let currentHacks = [];  // genormaliseerde lijst { full, tld, kind:"hack", label }
let currentAlts  = [];  // genormaliseerde lijst { base, kind, label } — extensie wordt per kaart gekozen
let sessionTotal = 0;

// welke extensie is per andere naam (base) op dit moment gekozen?
// waarde is altijd een extensie-string (uit tld.json óf handmatig getypt)
const altSelections = new Map();

const viewState = {
  domein: { q: "", sort: "length" },
  fav:  { q: "", sort: "length" }
};

// simpele, klantvriendelijke omschrijving per soort resultaat —
// geen technisch jargon zoals "tld-hack" of "slug"
function labelFor(kind){
  switch(kind){
    case "hack": return "Slimme splitsing";
    case "afkorting": return "Bekende afkorting";
    case "foneem": return "Kort geschreven";
    case "creatief": return "Creatieve variant";
    case "woord": return "Bevat jouw naam";
    case "merk": return "Korte naam";
    case "kern": return "Jouw bedrijfsnaam";
    case "kort": return "Verkorte naam";
    case "variant": return "Zonder klinker(s)";
    default: return "Variant";
  }
}

function normalizeHacks(hacks){
  return hacks.map(h => h.fuzzy
    ? { full: h.full, tld: h.tld, kind: "hack", fuzzy: true,
        label: `Lijkt op .${h.original}` }
    : { full: h.full, tld: h.tld, kind: "hack",
        label: "Slimme splitsing" }
  );
}
function normalizeAlts(alts){
  return alts.map(a => ({ base: a.base, kind: a.kind, label: labelFor(a.kind) }));
}

// bepaalt de op dit moment gekozen extensie voor een base, en bouwt full/tld op
function resolveAltItem(item){
  const sel = altSelections.get(item.base);
  const tld = sel || (TLD_DATA.popular && TLD_DATA.popular[0]) || "com";
  const full = tld ? item.base + "." + tld : item.base;
  return { ...item, tld, full };
}

// combineert de Slimme splitsingen en de Andere namen tot één lijst voor de
// samengevoegde "Domeinnamen"-kolom. Alt-items worden hier al door
// resolveAltItem gehaald zodat filter/sort op `full` kunnen werken;
// welke kaart-vorm (statisch vs. interactieve extensie-kiezer) gebruikt
// wordt, blijft afhangen van item.kind ("hack" vs. de rest).
function getDomeinItems(){
  return [...currentHacks, ...currentAlts.map(resolveAltItem)];
}

function applyFilterSort(items, state){
  let list = items;
  if(state.q){
    const q = state.q.toLowerCase();
    list = list.filter(it => it.full.toLowerCase().includes(q));
  }
  list = [...list];
  
  list.sort((a, b) => {
    // Slimme splitsingen (de gele) altijd bovenaan
    if (a.kind === "hack" && b.kind !== "hack") return -1;
    if (a.kind !== "hack" && b.kind === "hack") return 1;

    // Daarna sorteren op basis van de gekozen optie in de selectbox
    if (state.sort === "length") {
      // Kortste eerst, bij gelijke lengte alfabetisch
      if (a.full.length !== b.full.length) {
        return a.full.length - b.full.length;
      }
      return a.full.localeCompare(b.full);
    } else if (state.sort === "alpha") {
      // Alfabetisch
      return a.full.localeCompare(b.full);
    }
    
    return 0;
  });
  
  return list;
}

/* ============================================================
   Kaarten
   ============================================================ */
function card(item){
  const isFav = FAVORITES.has(item.full);
  const wrap = document.createElement("div");
  wrap.className = "card " + (item.kind === "hack" ? "hack" : "alt") + (item.fuzzy ? " fuzzy" : "");
  const parts = item.full.split(".");
  const tld = parts.pop();
  const base = parts.join(".");

  wrap.innerHTML = `
    <div class="domain">${base}<b>.${tld}</b></div>
    <div class="meta">
      <div class="meta-left">
        <button class="star-btn${isFav ? " active" : ""}" type="button"
          aria-pressed="${isFav}"
          title="${isFav ? "verwijder uit favorieten" : "bewaar als favoriet"}">${isFav ? "★" : "☆"}</button>
        <span class="label">${item.label}</span>
      </div>
      <div class="meta-right">
        <span class="len-badge">${item.full.length}t</span>
        <button class="copy-btn" type="button">kopieer</button>
      </div>
    </div>`;

  wrap.querySelector(".copy-btn").addEventListener("click", (e) => {
    navigator.clipboard.writeText(item.full).then(() => {
      e.target.textContent = "gekopieerd";
      e.target.classList.add("copied");
      setTimeout(() => { e.target.textContent = "kopieer"; e.target.classList.remove("copied"); }, 1400);
    });
  });

  wrap.querySelector(".star-btn").addEventListener("click", (e) => {
    toggleFavorite(item);
    const nowFav = FAVORITES.has(item.full);
    e.target.classList.toggle("active", nowFav);
    e.target.textContent = nowFav ? "★" : "☆";
    e.target.setAttribute("aria-pressed", nowFav);
    e.target.title = nowFav ? "verwijder uit favorieten" : "bewaar als favoriet";
    renderFavView();
  });

  return wrap;
}

/* ============================================================
   Doorzoekbare extensie-kiezer
   ------------------------------------------------------------
   Eén gedeeld dropdown-paneel (aan <body> gehangen, fixed
   gepositioneerd) wordt hergebruikt door alle kaarten met een
   "Andere naam". Zo blijft de pagina licht ondanks 1400+
   extensies, en wordt het paneel nooit afgesneden door de
   scrollbare resultaten-kolom.
   ============================================================ */
const TLD_DD_CAP = 200; // max. gerenderde opties per keer — voorkomt een logge lijst

let $ddPanel = null;
let ddState = null; // { base, $field, $input, options: [...tld strings...], activeIndex }

function ensureDdPanel(){
  if($ddPanel) return $ddPanel;
  $ddPanel = document.createElement("div");
  $ddPanel.className = "tld-dd-panel";
  $ddPanel.setAttribute("role", "listbox");
  $ddPanel.hidden = true;
  document.body.appendChild($ddPanel);

  // muisklik op een optie mag het inputveld niet laten blur'en vóórdat
  // de klik verwerkt is — daarom preventDefault op mousedown.
  $ddPanel.addEventListener("mousedown", (e) => {
    const opt = e.target.closest(".tld-dd-option");
    if(opt) e.preventDefault();
  });
  $ddPanel.addEventListener("click", (e) => {
    const opt = e.target.closest(".tld-dd-option");
    if(!opt || !ddState) return;
    commitTldSelection(opt.dataset.tld);
  });

  document.addEventListener("scroll", () => { if(ddState) positionDdPanel(); }, true);
  window.addEventListener("resize", () => { if(ddState) positionDdPanel(); });
  document.addEventListener("mousedown", (e) => {
    if(!ddState) return;
    if(e.target.closest(".tld-dd-panel") || e.target.closest(".tld-combo")) return;
    closeTldCombo(true);
  });

  return $ddPanel;
}

function getPopularTlds(){
  return (TLD_DATA.popular && TLD_DATA.popular.length) ? TLD_DATA.popular : ESSENTIAL_POPULAR;
}
function getAllTlds(){
  return (TLD_DATA.all && TLD_DATA.all.length) ? TLD_DATA.all : ESSENTIAL_TLDS;
}

// bouwt de gefilterde/gesorteerde optie-set voor het huidige zoekwoord.
// leeg zoekwoord -> "Populair" bovenaan + "Overige" alfabetisch eronder.
// met zoekwoord -> platte lijst, matches die met de query beginnen eerst.
function buildTldOptions(query){
  const all = getAllTlds();
  const popular = getPopularTlds();
  const popularSet = new Set(popular);

  if(!query){
    const rest = all.filter(t => !popularSet.has(t)).sort((a,b) => a.localeCompare(b));
    return {
      groups: [
        { label: "Populair", items: popular },
        { label: "Alle extensies (alfabetisch)", items: rest.slice(0, TLD_DD_CAP), truncatedBy: Math.max(0, rest.length - TLD_DD_CAP) }
      ],
      flat: [...popular, ...rest.slice(0, TLD_DD_CAP)]
    };
  }

  const matches = all
    .filter(t => t.includes(query))
    .sort((a,b) => {
      const aStarts = a.startsWith(query), bStarts = b.startsWith(query);
      if(aStarts !== bStarts) return aStarts ? -1 : 1;
      return a.length - b.length || a.localeCompare(b);
    });

  return {
    groups: [
      { label: `Resultaten voor "${query}"`, items: matches.slice(0, TLD_DD_CAP), truncatedBy: Math.max(0, matches.length - TLD_DD_CAP) }
    ],
    flat: matches.slice(0, TLD_DD_CAP)
  };
}

function highlightMatch(tld, query){
  if(!query) return tld;
  const idx = tld.indexOf(query);
  if(idx === -1) return tld;
  return tld.slice(0, idx) + "<b>" + tld.slice(idx, idx + query.length) + "</b>" + tld.slice(idx + query.length);
}

// sticky balk bovenaan de dropdown die laat zien dat je kunt typen om
// tussen alle extensies te zoeken (verandert lichtjes van tekst zodra er
// al een zoekwoord is ingetypt, zodat het altijd relevant blijft)
function searchHintHtml(query){
  const icon = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"></circle><line x1="21" y1="21" x2="16.4" y2="16.4"></line></svg>`;
  const text = query
    ? `zoeken naar "<b>${query}</b>" — blijf typen om te verfijnen`
    : `<b>typ</b> om te zoeken tussen alle extensies`;
  return `<div class="tld-dd-search-hint">${icon}<span>${text}</span></div>`;
}

function renderDdOptions(query){
  const panel = ensureDdPanel();
  const { groups, flat } = buildTldOptions(query);
  const popularSet = new Set(getPopularTlds());
  const currentTld = ddState.$input.value.trim().toLowerCase();

  if(flat.length === 0){
    panel.innerHTML = searchHintHtml(query) +
      `<div class="tld-dd-empty">geen extensies gevonden voor "<b>${query}</b>"` +
      (RE_TLD_SHAPE.test(query) ? `<div class="tld-dd-custom-hint">druk op <b>Enter</b> om "${query}" toch te gebruiken</div>` : "") +
      `</div>`;
    ddState.options = [];
    ddState.activeIndex = -1;
    return;
  }

  let html = searchHintHtml(query);
  groups.forEach(group => {
    if(group.items.length === 0) return;
    html += `<div class="tld-dd-group">${group.label}</div>`;
    group.items.forEach(tld => {
      const selected = tld === currentTld;
      const star = popularSet.has(tld) && group.label.indexOf("Populair") === -1 ? `<span class="tld-dd-star">★</span>` : "";
      html += `<div class="tld-dd-option${selected ? " selected" : ""}" role="option" data-tld="${tld}" aria-selected="${selected}">` +
        `<span class="tld-dd-name">.${highlightMatch(tld, query)}</span>${star}</div>`;
    });
    if(group.truncatedBy){
      html += `<div class="tld-dd-hint">+${group.truncatedBy} meer — blijf typen om te verfijnen</div>`;
    }
  });
  panel.innerHTML = html;

  ddState.options = flat;
  ddState.activeIndex = flat.indexOf(currentTld);
  if(ddState.activeIndex === -1) ddState.activeIndex = 0;
  applyActiveOption();
}

function applyActiveOption(){
  const panel = ensureDdPanel();
  const opts = panel.querySelectorAll(".tld-dd-option");
  opts.forEach((el, i) => {
    const active = i === ddState.activeIndex;
    el.classList.toggle("active", active);
    if(active) el.scrollIntoView({ block: "nearest" });
  });
}

function positionDdPanel(){
  if(!ddState) return;
  const panel = ensureDdPanel();
  const rect = ddState.$field.getBoundingClientRect();
  const vh = window.innerHeight;
  const spaceBelow = vh - rect.bottom - 12;
  const spaceAbove = rect.top - 12;
  const width = Math.max(rect.width, 220);
  panel.style.width = width + "px";
  panel.style.left = Math.min(rect.left, window.innerWidth - width - 8) + "px";

  if(spaceBelow >= 180 || spaceBelow >= spaceAbove){
    panel.style.top = (rect.bottom + 6) + "px";
    panel.style.bottom = "auto";
    panel.style.maxHeight = Math.max(120, Math.min(320, spaceBelow)) + "px";
  } else {
    panel.style.bottom = (vh - rect.top + 6) + "px";
    panel.style.top = "auto";
    panel.style.maxHeight = Math.max(120, Math.min(320, spaceAbove)) + "px";
  }
}

function openTldCombo(base, $field, $input){
  if(ddState && ddState.$input === $input) return; // al open voor dit veld
  if(ddState) closeTldCombo(false);

  ddState = { base, $field, $input, options: [], activeIndex: -1 };
  $field.classList.add("open");
  $input.setAttribute("aria-expanded", "true");

  const panel = ensureDdPanel();
  panel.hidden = false;
  positionDdPanel();
  renderDdOptions("");

  // selecteer de huidige waarde zodat de eerste toetsaanslag meteen een
  // nieuwe zoekopdracht start, i.p.v. achter de bestaande extensie te typen
  $input.select();
}

// commitOnBlur: als er geen optie is aangeklikt, proberen we de getypte
// waarde te bewaren (als het een geldige extensie-vorm is), anders terug
// naar de eerder gekozen waarde. Bij expliciet annuleren (Escape) wordt
// nooit gecommit — dan gaat de waarde altijd terug naar de vorige keuze.
function closeTldCombo(commitOnBlur){
  if(!ddState) return;
  const { base, $field, $input } = ddState;
  const previous = altSelections.get(base) || getPopularTlds()[0] || "com";

  if(commitOnBlur){
    const typed = $input.value.trim().toLowerCase();
    if(typed && RE_TLD_SHAPE.test(typed) && typed !== previous){
      altSelections.set(base, typed);
      $field.classList.remove("open");
      $input.setAttribute("aria-expanded", "false");
      if($ddPanel) $ddPanel.hidden = true;
      ddState = null;
      renderDomeinView();
      return;
    }
  }

  $input.value = previous;
  $field.classList.remove("open", "invalid");
  $input.setAttribute("aria-expanded", "false");
  if($ddPanel) $ddPanel.hidden = true;
  ddState = null;
}

// annuleert de kiezer zonder de getypte tekst ooit te bewaren (Escape)
function cancelTldCombo(){
  if(!ddState) return;
  const { base, $field, $input } = ddState;
  const previous = altSelections.get(base) || getPopularTlds()[0] || "com";
  $input.value = previous;
  $field.classList.remove("open", "invalid");
  $input.setAttribute("aria-expanded", "false");
  if($ddPanel) $ddPanel.hidden = true;
  ddState = null;
}

function commitTldSelection(tld){
  if(!ddState) return;
  const { base } = ddState;
  altSelections.set(base, tld);
  ddState.$field.classList.remove("open", "invalid");
  ddState.$input.setAttribute("aria-expanded", "false");
  if($ddPanel) $ddPanel.hidden = true;
  ddState = null;
  renderDomeinView();
}

function handleComboKeydown(e){
  if(!ddState) return;
  const panel = ensureDdPanel();

  if(e.key === "ArrowDown"){
    e.preventDefault();
    if(ddState.options.length === 0) return;
    ddState.activeIndex = (ddState.activeIndex + 1) % ddState.options.length;
    applyActiveOption();
  } else if(e.key === "ArrowUp"){
    e.preventDefault();
    if(ddState.options.length === 0) return;
    ddState.activeIndex = (ddState.activeIndex - 1 + ddState.options.length) % ddState.options.length;
    applyActiveOption();
  } else if(e.key === "Enter"){
    e.preventDefault();
    if(ddState.activeIndex >= 0 && ddState.options[ddState.activeIndex]){
      commitTldSelection(ddState.options[ddState.activeIndex]);
    } else {
      const typed = ddState.$input.value.trim().toLowerCase();
      if(RE_TLD_SHAPE.test(typed)) commitTldSelection(typed);
    }
  } else if(e.key === "Escape"){
    e.preventDefault();
    cancelTldCombo();
  } else if(e.key === "Tab"){
    closeTldCombo(true);
  }
}

// live filteren tijdens typen — valideert meteen de extensie-vorm zodat de
// gebruiker visuele feedback krijgt vóór het committen.
function handleComboInput(){
  if(!ddState) return;
  const query = ddState.$input.value.trim().toLowerCase();
  const looksValid = query.length === 0 || /^[a-z]{1,24}$/.test(query);
  ddState.$field.classList.toggle("invalid", !looksValid);
  renderDdOptions(query.replace(/[^a-z]/g, ""));
}

// interactieve kaart voor een "Andere naam" (binnen de Domeinnamen-kolom):
// 1 naam + een doorzoekbare extensie-kiezer waarmee de gebruiker uit alle
// (1400+) beschikbare extensies kan kiezen, zonder dat de kolom zelf
// rommelig wordt.
function altCard(item){
  const wrap = document.createElement("div");
  wrap.className = "card alt";
  wrap.dataset.base = item.base;

  const isFav = FAVORITES.has(item.full);

  wrap.innerHTML = `
    <div class="domain-row">
      <span class="domain-base" title="${item.base}">${item.base}</span>
      <div class="tld-combo">
        <div class="tld-combo-field">
          <span class="tld-combo-dot">.</span>
          <input type="text" class="tld-combo-input" value="${item.tld}"
            autocomplete="off" spellcheck="false" placeholder="extensie"
            role="combobox" aria-expanded="false" aria-autocomplete="list"
            aria-label="kies extensie voor ${item.base}">
          <span class="tld-combo-caret" aria-hidden="true">▾</span>
        </div>
      </div>
    </div>
    <div class="meta">
      <div class="meta-left">
        <button class="star-btn${isFav ? " active" : ""}" type="button"
          aria-pressed="${isFav}"
          title="${isFav ? "verwijder uit favorieten" : "bewaar als favoriet"}">${isFav ? "★" : "☆"}</button>
        <span class="label">${item.label}</span>
      </div>
      <div class="meta-right">
        <span class="len-badge">${item.full.length}t</span>
        <button class="copy-btn" type="button">kopieer</button>
      </div>
    </div>`;

  const $field    = wrap.querySelector(".tld-combo-field");
  const $comboIn  = wrap.querySelector(".tld-combo-input");
  const $lenBadge = wrap.querySelector(".len-badge");
  const $starBtn  = wrap.querySelector(".star-btn");
  const $copyBtn  = wrap.querySelector(".copy-btn");

  function currentSelection(){
    const tld = $comboIn.value.trim().toLowerCase();
    return { tld, full: tld ? item.base + "." + tld : item.base, valid: RE_TLD_SHAPE.test(tld) };
  }

  function refreshMeta(){
    const cur = currentSelection();
    $lenBadge.textContent = cur.full.length + "t";
    const fav = FAVORITES.has(cur.full);
    $starBtn.classList.toggle("active", fav);
    $starBtn.textContent = fav ? "★" : "☆";
    $starBtn.setAttribute("aria-pressed", fav);
    $starBtn.title = fav ? "verwijder uit favorieten" : "bewaar als favoriet";
  }

  $comboIn.addEventListener("focus", () => openTldCombo(item.base, $field, $comboIn));
  $comboIn.addEventListener("click", () => openTldCombo(item.base, $field, $comboIn));
  $comboIn.addEventListener("input", handleComboInput);
  $comboIn.addEventListener("keydown", handleComboKeydown);
  $comboIn.addEventListener("blur", () => closeTldCombo(true));

  $copyBtn.addEventListener("click", (e) => {
    const cur = currentSelection();
    if(!cur.valid || !cur.tld) return;
    navigator.clipboard.writeText(cur.full).then(() => {
      e.target.textContent = "gekopieerd";
      e.target.classList.add("copied");
      setTimeout(() => { e.target.textContent = "kopieer"; e.target.classList.remove("copied"); }, 1400);
    });
  });

  $starBtn.addEventListener("click", () => {
    const cur = currentSelection();
    if(!cur.valid || !cur.tld) return;
    toggleFavorite({ full: cur.full, tld: cur.tld, kind: item.kind, label: item.label });
    refreshMeta();
    renderFavView();
  });

  return wrap;
}

/* ============================================================
   Views
   ============================================================ */
function renderStatsLine($el, shown, total, list){
  if(total === 0){ $el.textContent = ""; return; }
  const avg = list.length ? Math.round(list.reduce((s,i) => s + i.full.length, 0) / list.length) : 0;
  $el.innerHTML = `<b>${shown}</b> van <b>${total}</b> getoond · gem. lengte <b>${avg}</b> tekens`;
}

function renderGeneric(items, state, $grid, $count, $stats, emptyRaw, emptyFiltered){
  const filtered = applyFilterSort(items, state);
  $count.textContent = items.length + " resultaat" + (items.length === 1 ? "" : "en");
  $grid.innerHTML = "";

  if(items.length === 0){
    $grid.innerHTML = `<div class="empty">${emptyRaw}</div>`;
    renderStatsLine($stats, 0, 0, []);
    return;
  }
  if(filtered.length === 0){
    $grid.innerHTML = `<div class="empty">${emptyFiltered}<span class="empty-sub">probeer een andere zoekterm of wis het filter</span></div>`;
    renderStatsLine($stats, 0, items.length, []);
    return;
  }
  filtered.forEach(item => $grid.appendChild(card(item)));
  renderStatsLine($stats, filtered.length, items.length, filtered);
}

// gecombineerde weergave: Slimme splitsingen en Andere namen samen in één
// kolom, gefilterd/gesorteerd als één geheel. De kaart-vorm (statisch vs.
// interactieve extensie-kiezer) volgt uit item.kind — zo blijft het
// kleurverschil (amber voor slimme splitsingen, teal voor andere namen)
// behouden.
function renderDomeinView(){
  if(ddState) closeTldCombo(false);

  const allItems = getDomeinItems();
  const filtered = applyFilterSort(allItems, viewState.domein);

  $domeinCount.textContent = allItems.length + " resultaat" + (allItems.length === 1 ? "" : "en");
  $domeinRes.innerHTML = "";

  if(allItems.length === 0){
    $domeinRes.innerHTML = `<div class="empty">Voer een bedrijfsnaam in om domeinnamen te genereren.</div>`;
    renderStatsLine($domeinStats, 0, 0, []);
    return;
  }
  if(filtered.length === 0){
    $domeinRes.innerHTML = `<div class="empty">geen domeinnamen gevonden voor dit filter.<span class="empty-sub">probeer een andere zoekterm of wis het filter</span></div>`;
    renderStatsLine($domeinStats, 0, allItems.length, []);
    return;
  }
  filtered.forEach(item => {
    $domeinRes.appendChild(item.kind === "hack" ? card(item) : altCard(item));
  });
  renderStatsLine($domeinStats, filtered.length, allItems.length, filtered);
}

function renderFavView(){
  const favItems = [...FAVORITES.values()];
  renderGeneric(
    favItems, viewState.fav, $favRes, $favCount, $favStats,
    "Nog geen favorieten — klik op de ☆ bij een resultaat om het te bewaren.",
    "geen favorieten gevonden voor dit filter."
  );
}

function renderPreview(raw, slug){
  if(!slug){
    $preview.classList.remove("has-result");
    $preview.querySelector(".preview-text").innerHTML = '<span class="ph">typ een naam om domeinnaam suggesties te zien</span>';
    return;
  }
  const hacks = getAllTldHacks(raw, slug);
  const $text = $preview.querySelector(".preview-text");
  if(hacks.length === 0){
    $preview.classList.remove("has-result");
    $text.innerHTML = `<span class="base">${slug}</span><span class="tag">geen korte domeinnaam gevonden — zie de andere namen hieronder</span>`;
    return;
  }
  const best = hacks[0];
  $preview.classList.add("has-result");
  const tagText = best.fuzzy
    ? `lijkt op .${best.original} · ${hacks.length} optie${hacks.length===1?"":"s"} gevonden`
    : `beste optie · ${hacks.length} optie${hacks.length===1?"":"s"} gevonden`;
  $text.innerHTML =
    `<span class="base">${best.prefix}</span><span class="dot">.</span><span class="tld">${best.tld}</span>` +
    `<span class="tag">${tagText}</span>`;
  $previewCopy.dataset.value = best.full;
}

function updateFavCount(){
  $favCount.textContent = FAVORITES.size + " resultaat" + (FAVORITES.size === 1 ? "" : "en");
}

/* ============================================================
   Live logboek
   ============================================================ */
function log(lines){
  $log.innerHTML = "";
  lines.forEach((text, i) => {
    setTimeout(() => {
      const div = document.createElement("div");
      div.textContent = "$ " + text;
      $log.appendChild(div);
    }, i * 90);
  });
}

/* ============================================================
   Hoofd run-functie
   ============================================================ */
function run(){
  const raw = $input.value;
  const slug = slugify(raw);

  $inputWrap.classList.toggle("has-value", raw.length > 0);
  $charCount.textContent = raw.length + " tekens";

  renderPreview(raw, slug);

  const hacks = getAllTldHacks(raw, slug);
  const alts  = generateAlternatives(slug, raw);
  currentHacks = normalizeHacks(hacks);
  currentAlts  = normalizeAlts(alts);
  altSelections.clear();

  renderDomeinView();
  renderFavView();

  if(slug){
    sessionTotal += hacks.length + alts.length;
    $sessionCount.innerHTML = `<b>${sessionTotal}</b> gegenereerd`;
    log([
      `"${raw}" verwerkt`,
      `${hacks.length} korte domeinnaam${hacks.length===1?"":"en"} gevonden`,
      `${alts.length} andere naam${alts.length===1?"":"en"} gegenereerd`
    ]);
  } else {
    $log.innerHTML = '<div class="log-idle">klaar om te zoeken</div>';
  }
}

/* ============================================================
   Kopieer-alles
   ============================================================ */
function copyAllFrom(items, state, $btn){
  const filtered = applyFilterSort(items, state);
  if(filtered.length === 0) return;
  const text = filtered.map(i => i.full).join("\n");
  navigator.clipboard.writeText(text).then(() => {
    const original = $btn.textContent;
    $btn.textContent = `${filtered.length} gekopieerd`;
    $btn.classList.add("copied");
    setTimeout(() => { $btn.textContent = original; $btn.classList.remove("copied"); }, 1600);
  });
}

/* ============================================================
   Toolbar wiring (filter, sort, copy-all) per kolom
   ============================================================ */
function wireToolbar(key, itemsGetter, renderFn){
  const $filter = document.getElementById(`filter-${key}`);
  const $filterWrap = document.getElementById(`filterwrap-${key}`);
  const $filterClear = document.getElementById(`filterclear-${key}`);
  const $sort = document.getElementById(`sort-${key}`);
  const $copyAll = document.getElementById(`copyall-${key}`);

  $filter.addEventListener("input", () => {
    viewState[key].q = $filter.value;
    $filterWrap.classList.toggle("has-value", $filter.value.length > 0);
    renderFn();
  });
  $filterClear.addEventListener("click", () => {
    $filter.value = "";
    viewState[key].q = "";
    $filterWrap.classList.remove("has-value");
    renderFn();
    $filter.focus();
  });
  $sort.addEventListener("change", () => {
    viewState[key].sort = $sort.value;
    renderFn();
  });
  $copyAll.addEventListener("click", () => copyAllFrom(itemsGetter(), viewState[key], $copyAll));
}

/* ============================================================
   Init: koppelt alle events. Wordt aangeroepen zodra we weten
   welke extensies we hebben (via tld.json, of via de fallback
   als dat bestand ontbreekt/faalt).
   ============================================================ */
function initApp(){
  $input.addEventListener("input", run);
  $button.addEventListener("click", run);
  $input.addEventListener("keydown", (e) => { if(e.key === "Enter") run(); });

  $inputClear.addEventListener("click", () => {
    $input.value = "";
    run();
    $input.focus();
  });

  $previewCopy.addEventListener("click", () => {
    const val = $previewCopy.dataset.value;
    if(!val) return;
    navigator.clipboard.writeText(val).then(() => {
      $previewCopy.textContent = "gekopieerd";
      $previewCopy.classList.add("copied");
      setTimeout(() => { $previewCopy.textContent = "kopieer"; $previewCopy.classList.remove("copied"); }, 1400);
    });
  });

  wireToolbar("domein", () => getDomeinItems(), renderDomeinView);
  wireToolbar("fav",  () => [...FAVORITES.values()], renderFavView);

  // "/" focust het invoerveld, tenzij er al ergens getypt wordt
  document.addEventListener("keydown", (e) => {
    if(e.key === "/" && document.activeElement.tagName !== "INPUT"){
      e.preventDefault();
      $input.focus();
    }
    if(e.key === "Escape" && document.activeElement === $input){
      $input.blur();
    }
  });

  updateFavCount();
  $input.value = "";
  run();
}

/* ============================================================
   Laad tld.json, en merge daar altijd ESSENTIAL_TLDS in — zo
   werken bekende korte extensies (.ink, .io, .co, .me, ...) altijd,
   ongeacht wat er precies in tld.json staat. Als tld.json niet
   geladen kan worden, draait de app volledig op de fallback.
   ============================================================ */
fetch("tld.json")
  .then(res => res.json())
  .then(data => {
    const allSet = new Set([...(data.all || []), ...ESSENTIAL_TLDS]);
    const popularSet = new Set([...(data.popular || []), ...ESSENTIAL_POPULAR]);
    TLD_DATA = { all: [...allSet], popular: [...popularSet] };
    TLD_SET = allSet;
    FUZZY_TLDS = [...new Set([...ESSENTIAL_TLDS, ...TLD_DATA.popular])];
    initApp();
  })
  .catch(err => {
    console.error("tld.json kon niet geladen worden, val terug op ingebouwde extensielijst.", err);
    TLD_DATA = { all: [...ESSENTIAL_TLDS], popular: [...ESSENTIAL_POPULAR] };
    TLD_SET = new Set(TLD_DATA.all);
    FUZZY_TLDS = [...new Set([...ESSENTIAL_TLDS, ...ESSENTIAL_POPULAR])];
    initApp();
  });

  window.addEventListener("load", () => {
  const input = document.getElementById("bedrijfsnaam");
  input.focus();
});

/* ============================================================
   Sleepbare kolom (Volledige rechter rand)
   ============================================================ */
const $colDomein = document.getElementById('col-domein');
const $dragHandle = document.getElementById('drag-handle');
let isResizing = false;

if ($colDomein && $dragHandle) {
  // 1. Zodra je klikt op de balk, begin met slepen
  $dragHandle.addEventListener('mousedown', (e) => {
    isResizing = true;
    $dragHandle.classList.add('is-resizing');
    document.body.style.cursor = 'ew-resize'; // Muiscursor vastzetten
    document.body.style.userSelect = 'none'; // Voorkom dat tekst per ongeluk blauw wordt
  });

  // 2. Beweeg de muis over het scherm
  document.addEventListener('mousemove', (e) => {
    if (!isResizing) return;
    
    // Bereken de nieuwe breedte vanaf de linkerkant van de kolom tot de muis
    const newWidth = e.clientX - $colDomein.getBoundingClientRect().left;
    
    // Zorg dat hij niet te klein wordt
    if (newWidth > 320) {
      $colDomein.style.width = newWidth + 'px';
      $colDomein.style.flex = 'none'; // Dwing flexbox om onze nieuwe breedte te accepteren
    }
  });

  // 3. Laat de muis weer los
  document.addEventListener('mouseup', () => {
    if (isResizing) {
      isResizing = false;
      $dragHandle.classList.remove('is-resizing');
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    }
  });
}
