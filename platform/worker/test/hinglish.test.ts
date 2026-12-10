import { describe, it, expect } from "vitest";
import { ensureRomanScript } from "../../frontend/src/lib/hinglish_transliterate";

const DEVANAGARI_RE = /[\u0900-\u097F]/;

describe("Roman Hinglish Transliterator (Zero Devanagari Guarantee)", () => {
  it("Fast-paths pure English and Roman Hinglish untouched", () => {
    const english = "NDRE is 0.312 and WBI is 0.991 with 68.4% healthy canopy.";
    const hinglish = "Is khet mein nitrogen kam hai, urea daalna chahiye.";
    expect(ensureRomanScript(english)).toBe(english);
    expect(ensureRomanScript(hinglish)).toBe(hinglish);
  });

  it("Applies conversational Hindi overrides and word-final schwa deletion", () => {
    expect(ensureRomanScript("खेत")).toBe("khet");
    expect(ensureRomanScript("कम")).toBe("kam");
    expect(ensureRomanScript("पानी")).toBe("paani");
    expect(ensureRomanScript("रिपोर्ट")).toBe("report");
    expect(ensureRomanScript("में")).toBe("mein");
    expect(ensureRomanScript("हैं")).toBe("hain");
    // General schwa-deletion on non-override words
    expect(ensureRomanScript("कमल")).toBe("kamal");
    expect(ensureRomanScript("नमक")).toBe("namak");
    expect(ensureRomanScript("ज़मीन")).toBe("zameen");
    expect(ensureRomanScript("सड़क")).toBe("sarak");
    expect(ensureRomanScript("कमरा")).toBe("kamra");
  });

  it("Transliterates full Hindi agricultural sentences with zero Devanagari characters", () => {
    const samples = [
      "मैं वर्धा में कपास का किसान हूँ, क्या खाद डालना चाहिए?",
      "पंजाब लुधियाना ले चलो, NDTI ऑन करो, और बीच वाले खेत का स्टबल चेक करके बताओ।",
      "इस खेत में नाइट्रोजन कम है और मिट्टी में नमी ठीक है।",
      "फसल की क्लोरोफिल गहराई ०.३८ और पानी की मात्रा ९७० nm पर सामान्य है।",
      "क्षत्रिय, विज्ञान, त्रिशूल, प्रणाम, स्वास्थ्य, क्रम",
    ];

    for (const s of samples) {
      const out = ensureRomanScript(s);
      expect(DEVANAGARI_RE.test(out)).toBe(false);
      expect(out.trim().length).toBeGreaterThan(0);
    }

    const wardhaOut = ensureRomanScript(samples[0]).toLowerCase();
    expect(wardhaOut).toContain("main");
    expect(wardhaOut).toContain("wardha");
    expect(wardhaOut).toContain("kapas");
    expect(wardhaOut).toContain("kisan");
    expect(wardhaOut).toContain("khad");
    expect(wardhaOut).toContain("chahiye");

    const digitOut = ensureRomanScript(samples[3]);
    expect(digitOut).toContain("0.38");
    expect(digitOut).toContain("970 nm");
  });
});
