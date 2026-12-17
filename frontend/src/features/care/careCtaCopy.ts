/**
 * Guide-specific sentences for the care guide sign-up box, keyed by slug.
 *
 * The two holiday bulb guides are where phone searchers land in December, and
 * their reason to share the app is the household one: a bulb watered by
 * several people rots. That reason sat near the foot of the amaryllis page,
 * about eight phone screens down. Here it replaces the box's generic sentence;
 * the button and its `landing_cta_click` event are unchanged.
 *
 * Owner-approved copy (2026-12-09). Each claim was checked against the code:
 * - "your whole home and 8 plants": the free Seedling caps (no member cap, 8 plants) in backend/src/models/plans.ts.
 * - "no card": registration asks for no payment details.
 * - "last watered, and by whom": the plant page's last-watered line, which
 *   every household member sees.
 * - "anyone can claim it": unassigned tasks show Claim to every member.
 * Change a sentence only after re-checking it the same way.
 *
 * English only: these guides are served in English (`contentLang="en"`).
 */
export const CARE_CTA_SENTENCE: Readonly<Record<string, string>> = Object.freeze({
  amaryllis:
    'More than one person watering? Too much water can rot a bulb. Family Greenhouse shows everyone when your amaryllis was last watered, and by whom. Free for your whole home and 8 plants, no card.',
  paperwhite:
    "More than one person topping up the bowl? Family Greenhouse shows everyone when it was last done, and by whom, and anyone can claim it so it's done once. Free for your whole home and 8 plants, no card.",
});

/** The guide's own sentence for the sign-up box, or undefined for the default. */
export function careCtaSentence(slug: string): string | undefined {
  return Object.hasOwn(CARE_CTA_SENTENCE, slug) ? CARE_CTA_SENTENCE[slug] : undefined;
}
