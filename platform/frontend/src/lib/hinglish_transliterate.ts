/**
 * hinglish_transliterate.ts - Deterministic Streaming Devanagari -> Roman Hinglish Filter
 *
 * Enforces the Zero-Devanagari guarantee across live voice ASR captions,
 * chat bubbles, and diagnostic reports. Fast O(1) pass-through for Latin text.
 */

const DEVANAGARI_RE = /[\u0900-\u097F]/;

// High-frequency conversational Hindi words where natural Hinglish spelling differs from literal IAST
const WORD_OVERRIDES: Record<string, string> = {
  "में": "mein",
  "मैं": "main",
  "हैं": "hain",
  "है": "hai",
  "हूँ": "hoon",
  "हूं": "hoon",
  "नहीं": "nahin",
  "नही": "nahi",
  "क्या": "kya",
  "क्यों": "kyon",
  "और": "aur",
  "इस": "is",
  "उस": "us",
  "यह": "yeh",
  "ये": "ye",
  "वह": "woh",
  "वो": "wo",
  "के": "ke",
  "की": "ki",
  "का": "ka",
  "को": "ko",
  "से": "se",
  "पर": "par",
  "ने": "ne",
  "भी": "bhi",
  "तो": "toh",
  "था": "tha",
  "थी": "thi",
  "थे": "the",
  "हो": "ho",
  "कर": "kar",
  "करो": "karo",
  "करें": "karein",
  "चाहिए": "chahiye",
  "बताओ": "batao",
  "बताइए": "bataiye",
  "दिखाओ": "dikhao",
  "चलो": "chalo",
  "खेत": "khet",
  "किसान": "kisan",
  "फसल": "fasal",
  "पानी": "paani",
  "मिट्टी": "mitti",
  "खाद": "khad",
  "यूरिया": "urea",
  "कपास": "kapas",
  "गेहूं": "gehun",
  "गेहूँ": "gehun",
  "धान": "dhan",
  "पराली": "parali",
  "नमी": "nami",
  "कम": "kam",
  "ज़्यादा": "zyada",
  "ज्यादा": "zyada",
  "रिपोर्ट": "report",
  "नाइट्रोजन": "nitrogen",
  "क्लोरोफिल": "chlorophyll",
  "मॉइस्चर": "moisture",
  "स्टबल": "stubble",
  "पंजाब": "Punjab",
  "लुधियाना": "Ludhiana",
  "विदर्भ": "Vidarbha",
  "वर्धा": "Wardha",
  "गुजरात": "Gujarat",
  "आणंद": "Anand",
  "गोदावरी": "Godavari",
  "भारत": "Bharat",
  "बीज": "beej",
  "सिंचाई": "sinchai",
  "अच्छा": "accha",
  "ठीक": "theek",
  "बहुत": "bahut",
  "अभी": "abhi",
  "यहाँ": "yahan",
  "यहां": "yahan",
  "वहाँ": "wahan",
  "वहां": "wahan",
  "कितना": "kitna",
  "कितनी": "kitni",
  "कैसे": "kaise",
  "कैसा": "kaisa",
  "कैसी": "kaisi",
  "आप": "aap",
  "मुझे": "mujhe",
  "सकते": "sakte",
  "सकता": "sakta",
  "सकती": "sakti",
  "कॉरिडोर": "corridor",
  "कोरिडोर": "corridor",
  "ले": "le",
  "जा": "jaa",
  "करके": "karke",
  "ज़ूम": "zoom",
  "जूम": "zoom",
};

const INDEPENDENT_VOWELS: Record<string, string> = {
  "अ": "a",
  "आ": "aa",
  "इ": "i",
  "ई": "ee",
  "उ": "u",
  "ऊ": "oo",
  "ऋ": "ri",
  "ॠ": "ri",
  "ए": "e",
  "ऐ": "ai",
  "ओ": "o",
  "औ": "au",
  "ऑ": "o",
  "ऍ": "e",
  "ॲ": "a",
};

const MATRAS: Record<string, string> = {
  "\u093E": "aa", // ा
  "\u093F": "i",  // ि
  "\u0940": "ee", // ी
  "\u0941": "u",  // ु
  "\u0942": "oo", // ू
  "\u0943": "ri", // ृ
  "\u0944": "ri", // ॄ
  "\u0945": "e",  // ॅ
  "\u0947": "e",  // े
  "\u0948": "ai", // ै
  "\u0949": "o",  // ॉ
  "\u094B": "o",  // ो
  "\u094C": "au", // ौ
};

const CONSONANTS: Record<string, string> = {
  "क": "k",
  "ख": "kh",
  "ग": "g",
  "घ": "gh",
  "ङ": "ng",
  "च": "ch",
  "छ": "chh",
  "ज": "j",
  "झ": "jh",
  "ञ": "ny",
  "ट": "t",
  "ठ": "th",
  "ड": "d",
  "ढ": "dh",
  "ण": "n",
  "त": "t",
  "थ": "th",
  "द": "d",
  "ध": "dh",
  "न": "n",
  "प": "p",
  "फ": "ph",
  "ब": "b",
  "भ": "bh",
  "म": "m",
  "य": "y",
  "र": "r",
  "ल": "l",
  "ळ": "l",
  "व": "v",
  "श": "sh",
  "ष": "sh",
  "स": "s",
  "ह": "h",
  // Precomposed nukta consonants
  "क़": "q",
  "ख़": "kh",
  "ग़": "gh",
  "ज़": "z",
  "ड़": "r",
  "ढ़": "rh",
  "फ़": "f",
  "य़": "y",
  "क़": "q",
  "ख़": "kh",
  "ग़": "gh",
  "ज़": "z",
  "ड़": "r",
  "ढ़": "rh",
  "फ़": "f",
  "य़": "y",
};

const NUKTA_MAP: Record<string, string> = {
  "क": "q",
  "ख": "kh",
  "ग": "gh",
  "ज": "z",
  "ड": "r",
  "ढ": "rh",
  "फ": "f",
  "य": "y",
};

const LABIALS = new Set(["प", "फ", "ब", "भ", "म"]);

const DIGITS: Record<string, string> = {
  "०": "0",
  "१": "1",
  "२": "2",
  "३": "3",
  "४": "4",
  "५": "5",
  "६": "6",
  "७": "7",
  "८": "8",
  "९": "9",
};

const VIRAMA = "\u094D"; // ्
const NUKTA = "\u093C"; // ़
const ANUSVARA = "\u0902"; // ं
const CHANDRABINDU = "\u0901"; // ँ
const VISARGA = "\u0903"; // ः

function isConsonantChar(ch: string): boolean {
  return ch in CONSONANTS;
}

interface TokenUnit {
  kind: "consonant" | "vowel" | "other";
  base: string;
  hasExplicitVowel: boolean;
  hasVirama: boolean;
  vowelOut: string;
  nasalOut: string;
}

/**
 * Transliterates a single Devanagari word using conversational Hindi rules + schwa deletion.
 */
function transliterateDevanagariWord(word: string): string {
  if (word in WORD_OVERRIDES) {
    return WORD_OVERRIDES[word];
  }

  // Parse into consonant/vowel syllable units
  const units: TokenUnit[] = [];
  let i = 0;

  while (i < word.length) {
    const ch = word[i];

    // Special conjunct ligatures: क्ष, त्र, ज्ञ
    if (
      (ch === "क" && word[i + 1] === VIRAMA && word[i + 2] === "ष") ||
      (ch === "त" && word[i + 1] === VIRAMA && word[i + 2] === "र") ||
      (ch === "ज" && word[i + 1] === VIRAMA && word[i + 2] === "ञ")
    ) {
      const lig = ch === "क" ? "ksh" : ch === "त" ? "tr" : "gy";
      i += 3;
      const unit: TokenUnit = {
        kind: "consonant",
        base: lig,
        hasExplicitVowel: false,
        hasVirama: false,
        vowelOut: "",
        nasalOut: "",
      };
      if (word[i] === VIRAMA) {
        unit.hasVirama = true;
        i++;
      } else if (word[i] && word[i] in MATRAS) {
        unit.hasExplicitVowel = true;
        unit.vowelOut = MATRAS[word[i]];
        i++;
      }
      if (word[i] === ANUSVARA || word[i] === CHANDRABINDU) {
        const nextC = word[i + 1];
        unit.nasalOut = nextC && LABIALS.has(nextC) ? "m" : "n";
        i++;
      } else if (word[i] === VISARGA) {
        unit.nasalOut = "h";
        i++;
      }
      units.push(unit);
      continue;
    }

    if (isConsonantChar(ch)) {
      let roman = CONSONANTS[ch];
      i++;
      if (word[i] === NUKTA) {
        roman = NUKTA_MAP[ch] || roman;
        i++;
      }

      const unit: TokenUnit = {
        kind: "consonant",
        base: roman,
        hasExplicitVowel: false,
        hasVirama: false,
        vowelOut: "",
        nasalOut: "",
      };

      if (word[i] === VIRAMA) {
        unit.hasVirama = true;
        i++;
      } else if (word[i] && word[i] in MATRAS) {
        unit.hasExplicitVowel = true;
        unit.vowelOut = MATRAS[word[i]];
        i++;
      }

      if (word[i] === ANUSVARA || word[i] === CHANDRABINDU) {
        const nextC = word[i + 1];
        unit.nasalOut = nextC && LABIALS.has(nextC) ? "m" : "n";
        i++;
      } else if (word[i] === VISARGA) {
        unit.nasalOut = "h";
        i++;
      }

      units.push(unit);
      continue;
    }

    if (ch in INDEPENDENT_VOWELS) {
      let nasal = "";
      i++;
      if (word[i] === ANUSVARA || word[i] === CHANDRABINDU) {
        const nextC = word[i + 1];
        nasal = nextC && LABIALS.has(nextC) ? "m" : "n";
        i++;
      } else if (word[i] === VISARGA) {
        nasal = "h";
        i++;
      }
      units.push({
        kind: "vowel",
        base: INDEPENDENT_VOWELS[ch],
        hasExplicitVowel: true,
        hasVirama: false,
        vowelOut: "",
        nasalOut: nasal,
      });
      continue;
    }

    if (ch in DIGITS) {
      units.push({
        kind: "other",
        base: DIGITS[ch],
        hasExplicitVowel: true,
        hasVirama: false,
        vowelOut: "",
        nasalOut: "",
      });
      i++;
      continue;
    }

    if (ch === "।" || ch === "॥") {
      units.push({
        kind: "other",
        base: ".",
        hasExplicitVowel: true,
        hasVirama: false,
        vowelOut: "",
        nasalOut: "",
      });
      i++;
      continue;
    }

    // Standalone matra or nasal in streaming chunk boundary
    if (ch in MATRAS) {
      units.push({
        kind: "other",
        base: MATRAS[ch],
        hasExplicitVowel: true,
        hasVirama: false,
        vowelOut: "",
        nasalOut: "",
      });
      i++;
      continue;
    }

    if (ch === ANUSVARA || ch === CHANDRABINDU) {
      units.push({
        kind: "other",
        base: "n",
        hasExplicitVowel: true,
        hasVirama: false,
        vowelOut: "",
        nasalOut: "",
      });
      i++;
      continue;
    }

    // Skip stray Devanagari combining marks so zero U+0900..U+097F ever leaks
    if (!DEVANAGARI_RE.test(ch)) {
      units.push({
        kind: "other",
        base: ch,
        hasExplicitVowel: true,
        hasVirama: false,
        vowelOut: "",
        nasalOut: "",
      });
    }
    i++;
  }

  // Assemble syllables with Hindi word-final & medial schwa deletion
  let out = "";
  const totalConsonants = units.filter((u) => u.kind === "consonant").length;

  for (let idx = 0; idx < units.length; idx++) {
    const u = units[idx];
    if (u.kind !== "consonant") {
      out += u.base + u.nasalOut;
      continue;
    }

    out += u.base;

    if (u.hasVirama) {
      // Explicit halant suppresses inherent schwa
      out += u.nasalOut;
      continue;
    }

    if (u.hasExplicitVowel) {
      const isFinalLongA = idx === units.length - 1 && units.length >= 2 && u.vowelOut === "aa" && !u.nasalOut;
      out += (isFinalLongA ? "a" : u.vowelOut) + u.nasalOut;
      continue;
    }

    // Inherent schwa decision:
    const isLast = idx === units.length - 1;
    const prev = idx > 0 ? units[idx - 1] : null;
    const next = idx + 1 < units.length ? units[idx + 1] : null;

    if (isLast) {
      // Word-final schwa deletion: keep 'a' only for single-consonant words (e.g., न -> na)
      // or after conjuncts where trailing schwa aids readability (e.g., क्र, प्र, य after cluster)
      const keepFinalSchwa =
        totalConsonants === 1 ||
        Boolean(u.nasalOut) ||
        (prev !== null && prev.hasVirama && u.base === "y");
      if (keepFinalSchwa) {
        out += "a";
      }
      out += u.nasalOut;
      continue;
    }

    // Medial schwa deletion (e.g., कमरा -> kamra, करना -> karna, फसल -> fasal):
    // Delete medial schwa when preceded by an open vowel/schwa syllable and followed by a consonant with an explicit vowel,
    // except if previous unit was a virama conjunct or current unit carries a nasal.
    const prevHadVowel =
      prev !== null &&
      !prev.hasVirama &&
      (prev.kind === "vowel" || prev.kind === "consonant");
    const nextIsConsonantWithExplicitVowel =
      next !== null &&
      next.kind === "consonant" &&
      next.hasExplicitVowel &&
      !next.hasVirama &&
      idx + 1 < units.length;

    const deleteMedialSchwa =
      idx > 0 &&
      prevHadVowel &&
      !u.nasalOut &&
      nextIsConsonantWithExplicitVowel &&
      units.length >= 3 &&
      !(prev?.kind === "consonant" && prev.hasVirama);

    if (!deleteMedialSchwa) {
      out += "a";
    }
    out += u.nasalOut;
  }

  return out;
}

/**
 * Guarantees 100% Latin/Roman script output with zero Devanagari Unicode characters (U+0900..U+097F).
 * Fast O(1) pass-through when text already contains no Devanagari characters.
 */
export function ensureRomanScript(text: string): string {
  if (!text || !DEVANAGARI_RE.test(text)) {
    return text;
  }

  // Replace contiguous Devanagari runs word-by-word while preserving all Latin text, numbers & punctuation
  const replaced = text.replace(/[\u0900-\u097F]+/g, (segment) =>
    transliterateDevanagariWord(segment)
  );

  // Final safety sweep: guarantee zero Devanagari codepoints can ever escape
  return replaced.replace(/[\u0900-\u097F]/g, "");
}

export const transliterateToRomanHinglish = ensureRomanScript;
