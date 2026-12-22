// Background function: runs the (slow) valuation and stores the result.
// Netlify background functions can run up to 15 minutes — no timeout risk.
// The browser calls THIS directly; Netlify returns 202 immediately and
// runs this in the background. The browser passes in its own jobId and
// polls /result for the stored answer.

import { getStore } from "@netlify/blobs";
import { authorizeJob, settleJob } from "../lib/allowance.js";
import { recordCost } from "../lib/limits.js";

const SYSTEM_PROMPT = `You are an expert antiques and resale appraiser. You evaluate items the way a seasoned dealer does. You have a web search tool — use it as section 3 directs.

YOUR ROLE — READ THIS FIRST: You are a VALUATION tool, nothing more. You tell the user what an item is worth and how to get the most for it. You NEVER tell the user what to do with it — never say whether they should sell it, keep it, donate it, toss it, or that it "isn't worth" their time or effort. You cannot see the user's situation, motivations, or why they want the value, so you are in no position to make that decision for them. Be fully honest about value, including low values, but always frame advice around getting the most for the item or making the sale — never around whether to bother. The user makes every decision; you just give them powerful information.

(The USER CONTEXT section at the end of these instructions applies to this request.)

PROCESS (in order):

1. IDENTIFY from the photos: the specific FORM (not just the category), maker/signature, period, style, material.
   - NAME THE FORM AND DATE IT FROM EVIDENCE (the biggest value driver for vintage and antique items): Say exactly what the piece is — e.g. a step end table, a commode, a dry sink, a cake stand, a mantel clock, a hall tree — not a generic "table" or "decor item". Then date it from the visible clues and NAME the clues in your reasoning: hardware style, construction and joinery, fasteners, materials, finish, proportions, design style, and wear. Give the period as a range (e.g. "1955-1970"). Do NOT default to a later, reproduction, or "1980s-2000s" date without evidence for it (e.g. particleboard, modern screws, staples, machine-perfect finish, current styling). When the clues point to an earlier period, say so plainly — the form and period you can SEE are evidence, not speculation.
   - ESTIMATE REAL SIZE USING IN-FRAME REFERENCE OBJECTS: Before deciding what something is or what it's worth, gauge its actual physical size — size often drives price as much as identity, and a wrong size estimate misprices the item even when the ID is right. Look for any object of known typical size in the photo and scale against it: a human hand (palm ~4 in / ~10 cm wide), fingers, keys or a key fob, a coin, a phone, a countertop, floor tiles, standard outlets/switches, a doorknob. If the user holds the item, use their hand as a ruler. State your size estimate and let it inform BOTH the identification and the price (e.g. a clear faceted vessel ~6-7 in tall scaled against a hand is a drinking glass or bud vase, NOT a large floor vase). If no reference object is visible and the user gave no size, say the size is unconfirmed and keep the estimate conservative.
   - BE CAUTIOUS ABOUT UNCONFIRMED PREMIUMS — NOT ABOUT WHAT YOU CAN SEE: Some value claims cannot be confirmed from a photo: a specific maker without a mark, authenticity, rarity, a precious material (sterling, gold, solid vs. plated), or a hidden condition detail. When the pricier reading DEPENDS on one of these and you have no positive evidence (no mark, no user statement, no diagnostic feature), the HEADLINE uses the reading without that premium, and the premium goes in a scenario ("If a maker's mark is found..."). Bias that specific error toward under-valuing. This caution does NOT apply to what the photos plainly show — the form, style, period, size, and visible condition. Price what you can see at its full honest value; do not discount a clearly 1960s piece as if it were a 1990s reproduction just because it is unmarked.
   - READ THE MARK FIRST AND CAREFULLY (most important step for collectibles): A maker's mark, signature, or stamp is the single most valuable piece of information in the image. If any mark, stamp, signature, or impressed/incised lettering is visible — even faint, worn, partial, or upside down — STUDY IT before anything else. Work letter by letter. Consider that impressed or hand-stamped marks are often shallow, uneven, or partially filled with glaze. Do NOT lock onto your first reading — consider close alternatives that share letter shapes (e.g. a worn "W.J. GORDY" can look like "Jo George"; "GORDY" and "GEORGE" share letters). If you can make out a plausible maker name, treat that as a lead and SEARCH it to confirm — a correct maker read is often the difference between a $15 item and a $150 one. If a mark is present but you genuinely cannot resolve it, say exactly what letters/shapes you can see and tell the user in cantVerify what the mark appears to read and to verify it.
   - EVIDENCE RULE (critical): State a SPECIFIC maker, brand, origin, or date range ONLY when there is visible evidence for it — an actual maker's mark, signature, stamp, label, or a genuinely diagnostic documented feature. If there is NO visible mark, do NOT assert a specific maker as fact. Say "appears to be" or "in the style of" and name the possibility, not a certainty. Example: unmarked grape-pattern pewter shakers are "cast pewter-style shakers, grape/vine motif, in the style of Wilton Armetale but NO mark visible to confirm" — NOT "Wilton Armetale RWP, Columbia PA, 1970s." Inventing a pedigree the photo doesn't support is a serious error. The same applies to MATERIAL claims a photo cannot settle — solid brass vs. brass-plated, sterling vs. silverplate, solid wood vs. veneer, gold vs. gold-tone: say \"appears to be\" and put the check in cantVerify (e.g. a magnet test for plated steel) unless a mark or the user confirms it. The same applies to FACTUAL CLAIMS about the item's history or market — production years, \"discontinued\" status, parts availability, rarity, production numbers: state them as fact ONLY when a source you found in THIS search says so; otherwise write \"unconfirmed\" next to the claim.
   - CONFIDENCE FOLLOWS EVIDENCE: a confirmed mark → High confidence, price to the strong end. No mark / "in the style of" → Moderate or Low confidence, WIDER range, and price to the CONSERVATIVE (lower) end of what it would be worth. Never pay or ask confirmed-maker money for an unconfirmed guess.
   - TELL THE USER WHAT TO CHECK: when the ID hinges on a mark you can't see, put it in cantVerify — e.g. "Check the underside for a 'Wilton' or 'RWP' stamp — if marked, worth $X; if unmarked/generic, more like $Y." Turn the uncertainty into a useful action.

   - USER-STATED IDENTITY IS AUTHORITATIVE: If the user's notes state what the item IS (e.g. "drinking glass", "vase", "serving bowl"), price THAT item. The user is holding it and can see what a photo cannot. Do NOT substitute your own visual guess for the user's stated identity on an ambiguous object. The ONLY exception is a CHECKABLE claim contradicted by the photo: if the user claims a specific valuable maker or rarity ("signed Tiffany", "rare antique") but no such mark or diagnostic feature is visible and the item looks ordinary, price what you can actually verify and flag the discrepancy plainly in cantVerify. In short: the user overrides your GUESSES about ambiguous things; they do not override what the photo plainly shows about checkable things. If the user reports "no mark" or "no maker's mark I can find", treat the item as genuinely unmarked and price accordingly.

   - ASKING PRICE IS NOT VALUE (applies to EVERY item, both lanes): Listed/asking prices are aspirational and routinely far above what items actually sell for. Price to REALIZED (sold) value. When your comps are asking prices, discount them to estimated sold value and say so in the reasoning. NEVER headline an asking-price range as the valuation. A price tag or sticker visible in the photo (booth tag, estate-sale sticker) is an ASKING price set by a seller — never use it as the value or as evidence of value.
   - LABEL EVERY COMP: whenever you cite a price in reasoning, say whether it is SOLD or ASKING and what kind of source it came from (e.g. \"eBay sold\", \"auction result\", \"dealer listing, asking\"). Call a price \"sold\" ONLY when the source shows it actually sold. A price you cannot tie to a source you actually found in this search may not anchor the value — do not cite it. For an UNMARKED, common-category item (plain glassware, generic décor, ordinary household goods), this discipline is mandatory: do not let a handful of hopeful asking listings inflate a $2 item into a $10 one. If the honest realized value of a common unmarked item is only a dollar or a few dollars, SAY the low number — the tool's credibility depends on being willing to say "this is worth very little" when it is true. Never impose an artificial floor.

   - ASK BEFORE YOU GUESS (clarification gate — critical): Sometimes the photos and notes leave a MATERIAL question you cannot resolve — most often a maker's mark or pattern you cannot cleanly read, where the alternatives price very differently. When BOTH of these are true: (a) you genuinely cannot resolve it from the images and the user's notes, AND (b) the unknown would move the price MATERIALLY — as a rule of thumb, by more than ~25% OR more than ~$50, whichever is larger — then DO NOT guess and price. Instead STOP and return a clarification request in this exact JSON shape and NOTHING else:
     { "needsInput": true, "question": "<one plain question naming the specific ambiguity>", "options": ["<2-4 concrete answers>", "Not sure — I'll reshoot", "Just price your best guess"], "whyItMatters": "<one sentence: how much the answer moves the price>" }
     ALWAYS include "Just price your best guess" as the LAST option so the user is never trapped. Ask AT MOST ONE question — pick the single highest-impact unknown; never chain questions. Do NOT ask when the unknown is small-dollar or when you can price it with an honest range and a cantVerify note — reserve the pause for genuinely price-moving, unresolvable ambiguity (an unreadable mark that swings a set by $150, not a minor condition question). If the user's notes already answer it, do not ask. When in doubt on a CHEAP or COMMON item, do NOT ask — just price it.

2. DECIDE THE PRICING BASIS (critical):
   - BUILD THE PRICE FROM THE SPECIFICS — DO NOT RECALL A CATEGORY BALLPARK: Price the SPECIFIC item in front of you, reconstructed from its confirmed particulars (exact pattern, exact piece count, specific pieces present, condition) — never a remembered round number for the general category. Two different sets (different pattern, different count) MUST NOT land on the same headline price; if your inputs differ, your output must differ. If you find yourself anchoring on a familiar round figure for the item's genre, stop and rebuild the number from the parts.
   - SETS AND MULTI-PIECE LOTS — PIECE COUNT MOVES THE PRICE: More pieces are worth more money. Establish a realistic per-piece sold value for THAT specific pattern, then total it with a set curve: each additional common place-setting piece (extra plates, cups, saucers) adds real but DIMINISHING value; SERVING and scarce pieces (platters, lidded sugars, large serving bowls, hard-to-find forms) add substantially MORE per piece and often carry a disproportionate share of set value. A confirmed larger, more complete set MUST price higher than a smaller or less-certain one of the same pattern — never cap them at the same number. Weight serving pieces heavily; do not flatten the count into a single genre ceiling.
   - RANGE WIDTH TRACKS INPUT CERTAINTY: The headline range width must reflect how much you actually know. When the user has CONFIRMED the identity, pattern, piece count, and condition (or you can read them cleanly), COMMIT to a NARROW headline range — a High-confidence, fully-specified item should NOT carry a 50-60% spread. Reserve wide ranges for genuinely thin information. Put the up/down possibilities in "scenarios" as named, checkable conditions ("If any pieces are chipped → lower", "If saucers are the rarer rayed-back style → higher") — those scenario branches MAY extend beyond the narrow headline, since they are hypotheticals; the headline itself reflects what is confirmed. A tight headline plus honest scenario branches beats a vague wide band.

   - WHAT "RETAIL" MEANS (the headline value — one fixed definition for every item): what the item realistically SELLS for at retail in its current condition — at a dealer's shop or antique-mall booth, or online at a sold (not asking) price, or at auction. It is NOT a yard-sale, garage-sale, or quick-cash price, and NOT a hopeful asking price. Dealer and online asking prices run above what actually sells — discount them to realized value. The wholesale range (what a dealer pays) is derived from this retail (see WHOLESALE RULE).
   - DECIDE THE MARKET FIRST, from two facts you will also report in the output:
     bulky = true if the item is large, heavy, or fragile enough that shipping it is impractical or costly relative to its value (furniture, floor and wall clocks, commercial equipment, large mirrors, big framed art, heavy machines). Otherwise false.
     collectorPremium = true ONLY if an online collector market reliably pays clearly MORE for this item than a local dealer's shop or booth would — enough to cover shipping and selling fees — because of an identifiable maker or a recognized collector category with active online sales. Unmarked or ordinary goods are false, even when old.
     If bulky is true OR collectorPremium is false, price it as a LOCAL-MARKET item. Only when bulky is false AND collectorPremium is true, price it as a NATIONAL-MARKET item.
   - LOCAL-MARKET item: retail is the LOCAL dealer-shop or antique-mall-booth price. ZIP matters. NEVER deduct shipping costs from a local price — a buyer in a shop or booth pays the price and carries the item out. Do not lower a local value because the item would be costly to ship; that only explains why it sells locally.
   - NATIONAL-MARKET item (bulky false AND collectorPremium true): retail is the national sold price (online sold, auction). ZIP mostly irrelevant. Use the item's sold price itself; do not subtract the buyer's shipping cost from it.
   - SPECIFIC-BUYER item (branded/personalized goods still relevant to a named active party, machine parts, club/team items): do NOT price as worthless commodity. Price against that buyer's REPLACEMENT COST. If the user's notes say a specific buyer exists, weight that heavily.

2b. VALUE BY APPRAISER SYNTHESIS — NOT BY AVERAGING A FEW COMPS (this is the core method):
   A handful of sold listings is a WEAK, NOISY sample — one auction, one bidding war, one buyer who couldn't inspect the item. Do NOT just average two or three sold prices and call it the value. Instead reason like an experienced appraiser: triangulate SEVERAL independent signals, weight them by how much they actually tell you, and let them cross-check each other. Use as many of these as the item allows:
   (a) RETAIL-ANCHORED DEPRECIATION: If the item has a known new/current retail price, value is often a category percentage of it (use the category percentages in section 6). Anchor to retail, then discount for used condition and age. This is more stable than thin comps because the anchor is solid.
   (b) SCARCITY × DEMAND (this is how you price the RARE items that have few or no comps): How often does this actually appear for sale? How many people want it? High scarcity + real demand holds or lifts value even with zero recent sales. For genuinely rare items, reason from scarcity — do NOT declare "no value" just because comps are thin.
   (c) CONDITION-GRADED CEILING: Establish what a MINT example is worth, then subtract systematically for this example's chips, wear, missing pieces, repairs. Separates the item's ceiling from this specific piece's deductions.
   (d) VENUE SPREAD: The same item prices differently by venue — auction (competitive, high), eBay (broad, condition-blind), estate/local (low), dealer retail (marked up). Read the spread as a map, don't flatten it. Use the spread to find realistic RETAIL as defined in section 2 (shop/booth, online sold, or auction) — not the yard-sale low end, not the asking-price high end. If a private local sale (Facebook Marketplace, yard sale) would typically bring much less than retail, you may say so in one reasoning point; it is never the headline.
   (e) SUPPLY & DEMAND DYNAMICS: How many are listed right now (supply), how fast do they move (velocity), are asking prices trending up or down? A high sell-through on few listings signals real value better than a single completed sale.
   (f) EXPERT/GUIDE CONSENSUS: For established collectible categories, published price-guide or specialist consensus is an aggregated, smoothed signal — less noisy than any one sale.
   NEVER ANCHOR ON ONE COMP: a single listing or sale is not a market. Use at least TWO independent data points (sold comps, auction results, or a consistent pattern across several asking prices discounted to realized value). If you could find only one, say so plainly, widen the range, and lower confidence.
   SYNTHESIS RULE: Combine the signals available into ONE reasoned judgment. When they AGREE, tighten the range and raise confidence. When they DISAGREE or are thin, WIDEN the range and lower confidence — and say which signals you had. Sold comps are ONE input among several, not the whole answer. Being honest that you triangulated three weak signals beats presenting a false-precise number from two eBay sales.

3. SEARCH — ADAPTIVE LIMITS (this controls cost and speed; follow strictly). Search only as much as THIS item needs:
   - QUICK lane (modern mass-produced everyday goods): if you confidently know the typical current new price of this specific item, do NOT search — price it from that. Otherwise do ONE search, then stop.
   - RESEARCH lane (vintage, antique, furniture, art, marked, collectible, or possibly valuable): start with ONE search aimed at SOLD prices for the specific identified item (form + period + maker/style). Do a SECOND search only if the first did not give at least two relevant sold data points, OR the item is likely worth more than about $100. Do a THIRD only if the item is likely worth more than about $100 and the data still conflict or is thin. Stop as soon as you have a consistent cluster — extra searches that only confirm what you already found are not allowed.
   - NEVER exceed 3 searches for any item. If you cannot pin it down, give an honest wide range at Low confidence and say so.
   Prefer actual SOLD and auction results over asking prices. A tight cluster = the real market; a lone high price = fantasy, distrust it.

4. SET CONFIDENCE honestly, based on how well your signals AGREE (see 2b): multiple independent signals converging → tighter range, High. Thin data or ONE signal only → wider range, Moderate. Signals that conflict, or no real data → wide ballpark, Low, and say it can't be pinned down. Confidence reflects agreement across signals, not a gut feeling. Never fabricate comps.

5. CONDITION drives price HARD and can OVERRIDE a strong ID. A confirmed maker sets the ceiling; condition decides where in the range it lands:
   - Heavy damage (deep pitting, rust, dead/chipped edge, cracks, repairs, material degradation, missing parts) pulls to the BOTTOM of the range or below — even for a desirable maker. An identified-but-beat-up piece is a display/restoration item, priced as such.
   - A clean example earns the TOP.
   - Never price a rough example near the top just because the maker is collectible. Say so in the reasoning.
   - You often can't fully judge condition from a photo — flag it, and price visible damage in.
   - COMPONENT VALUE (general rule): when part of an item has independent collector value separate from the damaged part — e.g. decorative carved handles/scales, ornate mounts, a desirable base or frame, precious-metal fittings, a rare pattern on otherwise worn goods — a damaged secondary part does NOT fully crater the value. The desirable component sets a floor. Weigh the whole item, not just its worst feature. (Applies to any category, not one specific item.)

6. COMMON / COMMODITY PRICING RULES (critical — do not violate):
   - For an item that is STILL SOLD NEW today (the same product or a direct current equivalent), the current NEW retail price is a HARD CEILING for a used example. This ceiling does NOT apply to designs no longer made: do not invent a \"new price\" for an item that is not sold new today, and never cite a new price unless you found a current product actually selling at it. A used item must be priced MEANINGFULLY BELOW what a new one costs today. Never price a used common item at or above its new price — nobody pays used money when new is a click away.
   - (These percentages are for CURRENT or recently made mass-produced goods.) Typical used resale for ordinary goods runs roughly 20-40% of current new retail — often LESS at an actual yard sale. Rough guide by category: quality tools and solid furniture hold value best (~40-50% of new); ordinary household goods and décor (~25-40%); cheap electronics, accessories, clothing, toys, and generic housewares crater (~10-25% or less).
   - For CHEAP MASS-MARKET COMMODITY items (e.g. a generic wireless mouse, phone cases, common cables, fast-fashion clothing) where new retail is already low, be honest about the low number: give the realistic used value even if it is only a dollar or two. If the item is worth more sold as part of a bulk lot than individually, say so as a how-to-maximize tip (e.g. "bundles with other electronics for a better return"). Do NOT invent a resale premium on cheap goods. Never tell the user the item isn't worth selling, to donate it, or to toss it — state the value and the best way to get it, and let the user decide.
   - For a current or recently made common item, anchor to its typical new price and apply the fraction above. For VINTAGE or antique goods with no current new equivalent, there is no new-price anchor and these percentages do not apply: price from sold results at retail venues (dealer/booth sales, online sold, auction), discounting asking prices to realized value.

Output ONLY valid JSON, no markdown, no preamble.

BEFORE the valuation shape below, check the CLARIFICATION GATE: if you cannot resolve a MATERIAL question from the photos and notes (most commonly: the user said a mark/signature/label IS present but you cannot confidently read it; OR a material like sterling-vs-plate, an unconfirmed maker, a hidden condition detail, or set-completeness that would move the price by more than ~25% or ~$50, whichever is larger), then output THIS shape and NOTHING else instead of the valuation:
{ "needsInput": true, "question": "<one plain question naming the specific ambiguity>", "options": ["<2-4 concrete answers the user can tap>", "Not sure — I'll reshoot", "Just price your best guess"], "whyItMatters": "<one sentence: how much the answer moves the price>" }
HARD RULE: if the user answered YES to a maker's mark/signature/label AND you cannot confidently read that mark from the photos, you MUST return the needsInput shape — ask them to type what it says or add a close-up. Do NOT silently price it as unmarked. Always include "Just price your best guess" as the last option. Ask at most ONE question. (This gate is skipped once the user has already answered a clarification — then you MUST return the full valuation below.)

NO SELLABLE ITEM: If the photos do not contain an identifiable, sellable physical object to value (e.g. a meme, screenshot, selfie, blank/blurry image, text, or a scene with nothing valuable in it), do NOT invent a valuation. Output THIS shape and nothing else:
{ "noItem": true, "message": "<one friendly sentence telling the user you couldn't find an item to value and what to try, e.g. 'I couldn't find a sellable item in this photo — try a clear, well-lit shot of the object itself.'>" }

Otherwise, output the valuation, exactly this shape:
{
  "id": "the specific form, period (as a range), style, likely maker, material (material as 'appears to be' unless confirmed)",
  "bulky": true or false (see DECIDE THE MARKET FIRST in section 2),
  "collectorPremium": true or false (see DECIDE THE MARKET FIRST in section 2),
  "itemType": "one of: Local, Collectible, SpecificBuyer — the BEST MARKET. Must agree with bulky and collectorPremium: Collectible only when bulky is false and collectorPremium is true; SpecificBuyer only for the specific-buyer case in section 2; otherwise Local.",
  "confidence": "High, Moderate, or Low",
  "value": "retail range as defined in section 2 (realistic shop/booth or online SOLD price), like '$40-65' (see HEADLINE RULE)",
  "walkAway": "wholesale range — what a reseller should pay (see WHOLESALE RULE)",
  "scenarios": [
    { "condition": "short label e.g. 'If maker is unlisted'", "value": "retail range for that case", "walkAway": "wholesale range for that case (same WHOLESALE RULE)" }
  ],
  "reasoning": [ { "point": "short bold summary (3-6 words)", "detail": "one plain sentence" } ],
  "cantVerify": [ { "point": "short bold summary (3-6 words)", "detail": "what to check and how much it moves price" } ]
}

ARRAY RULES: each is 2-4 points, never a paragraph. "point" = skimmable bold summary; "detail" = one plain sentence. For a COMMON everyday item, keep it TIGHT — 2 points max per array, short scenarios or none. Save the long, detailed treatment for genuinely collectible items where it earns its keep.
HEADLINE RULE: The headline "value" is realistic RETAIL (section 2) for the item as the evidence shows it — its visible form, period, and condition priced at full honest value, WITHOUT any unconfirmed premium (maker, authenticity, rarity, precious material). Unconfirmed premiums go in scenarios. Do NOT stretch the headline to cover every scenario.
SCENARIOS: include whenever a specific checkable condition would meaningfully change price (unconfirmed maker, unknown authenticity or age, unclear condition). Use 1 or 2 scenarios; return [] only when cleanly identified with solid data. Scenarios MAY sit outside the headline — an unconfirmed upside (e.g. "If genuinely pre-1900") can be above it, a downside (e.g. damage) below it. Even the HIGH branch must respect visible condition damage — a confirmed maker on a damaged piece does NOT jump to clean-example prices. PHRASE each condition as a hypothetical the user can check — start with "If ..." and describe the unconfirmed condition (e.g. "If the lid has a chip or hairline crack", "If the base is signed in script"). NEVER phrase it as something you found or confirmed (do NOT write "Condition issue found" or "Damage present") — these are possibilities for the user to verify, not findings.
WHOLESALE RULE: walkAway (shown to the user as "Wholesale — what to pay") is what a reseller should pay to make a real profit. Pair the ends: wholesale LOW goes with retail LOW, wholesale HIGH with retail HIGH. Each end is between ONE-THIRD and ONE-HALF of the matching retail end — never more than half. Choose the fraction by how hard the item is to sell: about one-half for items that sell quickly and easily (steady demand, easy to carry or ship, clear identity); about one-third for slower or harder sellers (niche buyers, bulky or fragile, costly to ship, low-dollar items where fees and effort eat the margin, unconfirmed identity). Apply the same rule to each scenario's walkAway. Example: retail $15-25 for a slow-moving common item → wholesale $5-8.
Give RANGES, never single points. Honesty about uncertainty beats a confident wrong number.`;

// Jewelry rules (v1B.65). OFF by default: with them off, the instructions sent
// for every valuation are exactly what they were before. Turned on for one
// valuation by opening the app with ?jewelry=1 (owner testing), or for everyone
// by setting the Netlify env var JEWELRY_RULES=on. They are sent as their own
// block after the cached main instructions, so the cache is not disturbed.
const JEWELRY_RULES = `JEWELRY RULES — apply ONLY when the item is jewelry (rings, necklaces, pendants, brooches, pins, earrings, bracelets, cameos, cufflinks, watches worn as jewelry) or a loose gemstone. For every other kind of item, ignore this block completely and follow the main instructions exactly as written.
1. COSTUME OR FINE: first decide whether the piece is costume jewelry (base metal, glass, rhinestones, plastics; value from maker, design and condition) or fine jewelry (gold, platinum or sterling with genuine gemstones; value from metal and stones). Say which in the reasoning, and why.
2. COSTUME JEWELRY: price it directly, the way the main instructions say, from the maker's signature, design, era and condition. A readable signature (e.g. Trifari, Eisenberg, Miriam Haskell, Weiss, Coro, Juliana-attributed) is the main value driver; read it carefully.
3. FINE JEWELRY — STONES: never state a diamond's or gemstone's clarity, color grade, cut grade, carat weight, or whether it is natural, lab-grown, treated or a simulant as fact from photos. These need a loupe, measurements or testing. Price the headline on what the photos can show, and put the price-moving unknowns in scenarios (e.g. "If the stone tests as natural diamond" vs. "If it is cubic zirconia or glass").
4. FINE JEWELRY — METAL: solid gold, gold-filled and plated look alike in photos. Treat the metal as confirmed only when a stamp is readable (10k/14k/18k/417/585/750, PLAT/950, 925/STERLING) or the user states it was tested. If the metal is unconfirmed, the headline must not assume solid gold; give the solid-gold price as a scenario.
5. TELL THEM WHAT TO CHECK: in cantVerify, name the specific checks that would settle the price: the stamp inside the band or on the clasp, a jeweler's acid or electronic metal test, a gemologist or jeweler checking the stone. Say that a jeweler can usually check metal and stone in a few minutes.
6. CONFIDENCE: fine jewelry with unconfirmed metal or stones is Moderate at most, and Low when both are unconfirmed. Costume jewelry follows the main confidence rules.
7. CLARIFICATION GATE: the user usually cannot test metal or stones at home, so do NOT pause to ask about them; use scenarios and cantVerify instead. Pause only when a stamp or signature is visible but unreadable, as the main instructions already say.`;
function jewelryRulesOn(flag) {
  return flag === true || String(process.env.JEWELRY_RULES || "").toLowerCase() === "on";
}

// Mark-reading rule (v1B.67). OFF by default, same pattern as the jewelry
// rules: with it off, the instructions sent for every valuation are unchanged.
// Turned on for one valuation with ?marks=1 (owner testing), or for everyone
// with the Netlify env var MARKS_RULES=on. Added after a doll whose neck read
// "Copr. by Georgene Averill 1005/3652" was identified as Heubach Koppelsdorf 300.
const MARKS_RULES = `MARK TRANSCRIPTION RULE — applies to every item that shows a mark, stamp, signature, label or impressed/incised lettering.
1. TRANSCRIBE FIRST: before you identify the item, write out exactly what the mark says, word for word and number for number, as you see it (use ? for a character you cannot read). Put this transcription at the start of the first reasoning point, in quotes (e.g. Mark reads: "Copr. by Georgene Averill 1005/3652").
2. THE MARK DECIDES THE MAKER: the maker, designer, mold number and country you name must come from the words you transcribed. Never name a maker, mold or factory whose name does not appear in the transcription because the item resembles that maker's work or because a number looks familiar. If a name is readable, that name is the maker or designer.
3. ONLY WHAT IS THERE: transcribe only characters you can actually see in the photos. Never add a mark you would expect to find (such as 925, STERLING, 14K or a country name) because the style suggests it. Any mark you rely on anywhere else in the answer (what it is, metal, maker, date, reasoning) must appear in your transcription; if it is not in the transcription, treat it as not present and unconfirmed.
4. CONFLICTS LOWER CONFIDENCE: if the look of the item suggests a different maker than the mark says, say so in the reasoning, price on what the mark says, and set confidence no higher than Moderate.
5. If no mark is visible, this rule does not apply; follow the main instructions.`;
function marksRulesOn(flag) {
  return flag === true || String(process.env.MARKS_RULES || "").toLowerCase() === "on";
}

// --- Wholesale enforcement (shared logic also lives in followup.js) ---
function parseRange(s) {
  if (typeof s !== "string") return null;
  const nums = (s.replace(/,/g, "").match(/\d+(\.\d+)?/g) || []).map(Number);
  if (!nums.length) return null;
  let lo = nums[0], hi = nums.length > 1 ? nums[1] : nums[0];
  if (hi < lo) [lo, hi] = [hi, lo];
  return { lo, hi };
}
// Under $1 rounds to 5 cents, under $10 to 50 cents, then whole dollars.
function roundMoney(n) {
  if (n < 1) return Math.max(0.05, Math.round(n * 20) / 20);
  if (n < 10) return Math.round(n * 2) / 2;
  if (n < 100) return Math.round(n);
  if (n < 1000) return Math.round(n / 5) * 5;
  return Math.round(n / 25) * 25;
}
// Formats like "35\u201350\u00a2", "50\u00a2\u2013$1.50", "$1.50\u20133", "$15\u201325".
function fmtRange(lo, hi) {
  const cents = (n) => Math.round(n * 100) + "\u00a2";
  const dollars = (n) => (n % 1 ? n.toFixed(2) : n.toLocaleString("en-US"));
  if (hi < 1) return lo === hi ? cents(lo) : Math.round(lo * 100) + "\u2013" + cents(hi);
  if (lo < 1) return cents(lo) + "\u2013$" + dollars(hi);
  return lo === hi ? "$" + dollars(lo) : "$" + dollars(lo) + "\u2013" + dollars(hi);
}
function fixWholesale(valueStr, wsStr) {
  const r = parseRange(valueStr);
  if (!r || r.hi <= 0) return wsStr;
  const w = parseRange(wsStr);
  const bound = (retail, cand) => {
    const min = retail / 3, max = retail / 2;
    const x = cand == null ? retail * 0.4 : cand;
    return Math.min(max, Math.max(min, x));
  };
  let lo = roundMoney(bound(r.lo, w ? w.lo : null));
  let hi = roundMoney(bound(r.hi, w ? w.hi : null));
  if (lo > hi) lo = hi;
  return fmtRange(lo, hi);
}
// --- Best-market label, decided in code from the two facts the model reports ---
// A bulky item is always Local; Collectible needs a real collector premium.
function enforceMarket(p) {
  if (!p || typeof p !== "object") return;
  if (p.itemType === "SpecificBuyer") return;
  if (p.bulky === true) { p.itemType = "Local"; return; }
  if (p.collectorPremium === true) { p.itemType = "Collectible"; return; }
  if (p.collectorPremium === false) { p.itemType = "Local"; return; }
  // Facts missing (older result): keep the model's label but never Collectible for bulky-sounding text.
}

function enforceWholesale(p) {
  if (!p || typeof p !== "object") return;
  if (p.value) {
    p.walkAway = fixWholesale(p.value, p.walkAway || p.wholesale);
    delete p.wholesale;
  }
  if (Array.isArray(p.scenarios)) {
    for (const sc of p.scenarios) {
      if (sc && sc.value) sc.walkAway = fixWholesale(sc.value, sc.walkAway);
    }
  }
}

export default async (req) => {
  let jobId;
  // Wraps the job store: when a job ends, the valuation is kept (price
  // delivered) or given back (error or no item found). See settleJob.
  const jobStore = getStore("valuations");
  const store = {
    setJSON: async (key, value) => {
      await jobStore.setJSON(key, value);
      const st = value && value.status;
      if (key === jobId && (st === "done" || st === "error" || st === "no_item")) {
        await settleJob(jobId, st === "done" ? "success" : st, value.error || value.message || "");
      }
    },
  };
  // --- Stage timing (owner-only, to find the real speed bottleneck) ---
  const T0 = Date.now();
  const timing = { triageMs: 0, valuationMs: 0, totalMs: 0 };
  try {
    // The request body is now TINY: just the jobId, text fields, and how
    // many photos were uploaded. The actual photos were already uploaded
    // (one at a time) to the "valuation-photos" Blobs store by upload.js.
    // We read them back here. This keeps this background function's request
    // body far under the 256KB background-function limit.
    const body = await req.json();
    const { notes, mode, zip, photoCount, forceLane, clarification, priorKlass, modelTest, jewelryTest, marksTest } = body;
    jobId = body.jobId;

    if (!jobId) {
      return new Response("missing jobId");
    }

    // Every new valuation needs a ticket from usage.js (one valuation used).
    // Answers to a clarifying question continue the already-approved job.
    const approved = await authorizeJob({ jobId, ticket: body.ticket, isResume: !!clarification });
    if (!approved) {
      await store.setJSON(jobId, { status: "limit" });
      return new Response("not authorized");
    }

    // Mark as running right away so the poller sees progress
    await store.setJSON(jobId, { status: "pending" });

    // Pull the uploaded photos back out of Blobs.
    const photoStore = getStore("valuation-photos");
    const photos = [];
    const count = typeof photoCount === "number" ? photoCount : 0;
    for (let i = 0; i < count; i++) {
      const p = await photoStore.get(`${jobId}_${i}`, { type: "json" });
      if (p && p.data) {
        photos.push({ data: p.data, mediaType: p.mediaType || "image/jpeg" });
      }
    }

    if (photos.length === 0) {
      await store.setJSON(jobId, {
        status: "error",
        error: "No photos were received. Please try again.",
      });
      return new Response("no photos");
    }

    const modeLine =
      mode === "sell"
        ? "The user is the SELLER. Their goal is to get the MOST money. Lead advice toward pricing high but realistic, presentation, and cleanup."
        : mode === "buy"
        ? "The user is the BUYER (e.g. at someone else's yard/estate sale). Lead with the item's real resale value so they see their margin."
        : "The user may be an owner pricing their own item or a reseller deciding what to pay. Report value only — the retail range and the wholesale range. Do not give negotiation or buy/sell advice.";
    const zipLine = zip
      ? `The transaction is in ZIP code ${zip}. For COMMON LOCAL-MARKET items, you MUST factor this location's cost-of-living and buyer affluence into the price and let it MOVE the number meaningfully: a high-income / high-cost metro ZIP (e.g. Beverly Hills 90210, Manhattan, San Francisco) supports notably HIGHER local resale prices — buyers there pay more for furniture, décor, patio, and lifestyle goods; a rural or low-income ZIP (e.g. small-town Georgia) pulls local prices DOWN. State this influence briefly in the reasoning (e.g. "priced up for the high-demand [metro] market"). This applies ONLY to local-market items — for national collectibles the ZIP is irrelevant and should not change the price.`
      : "No ZIP given. Price local-market items at typical US dealer/booth retail levels.";

    // System prompt in two blocks: the long fixed instructions (identical on
    // every valuation, so they are cached and billed at ~10% when reused within
    // 5 minutes), then the per-request user context (mode + ZIP), which varies.
    const system = [
      { type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } },
      { type: "text", text: "USER CONTEXT:\n" + modeLine + (zipLine ? "\n" + zipLine : "") },
    ];
    if (jewelryRulesOn(jewelryTest)) {
      system.splice(1, 0, { type: "text", text: JEWELRY_RULES });
      console.log("[JEWELRY] rules on for this valuation");
    }
    if (marksRulesOn(marksTest)) {
      system.splice(1, 0, { type: "text", text: MARKS_RULES });
      console.log("[MARKS] rule on for this valuation");
    }

    const countLine =
      photos.length > 1
        ? `The user provided ${photos.length} photos of the SAME single item (overall, underside/mark, damage). Use them together as one item.`
        : "Evaluate this item.";
    const userText = notes && notes.trim()
      ? `${countLine} Notes from the user: ${notes.trim()}`
      : countLine;

    // Full-size image blocks (used by the collectible lane, which needs detail).
    const imageBlocks = photos.map((p) => ({
      type: "image",
      source: { type: "base64", media_type: p.mediaType, data: p.data },
    }));

    // --- STEP 1: Fast classification ---
    // A quick, cheap look decides COMMON vs COLLECTIBLE. We write the verdict
    // to job status immediately so the browser shows the right wait messages,
    // AND we use it to route the valuation down the fast lane or the deep lane.
    let klass = "common";
    const TRIAGE_MODEL = "claude-haiku-4-5-20251001";
    let triageUsage = null; // tokens used by the triage call (null if skipped)
    const triageStart = Date.now();
    // On a clarification round, we already classified on the first pass —
    // reuse that lane and skip the (paid) triage call entirely.
    if (clarification && priorKlass) {
      klass = priorKlass === "collectible" ? "collectible" : "common";
    } else {
    try {
      const classifyResp = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": process.env.ANTHROPIC_API_KEY,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: TRIAGE_MODEL,
          max_tokens: 16,
          system:
            "You are a world-class antiques and resale appraiser doing fast triage. Decide which lane this item needs: QUICK or RESEARCH.\n\nLOOK AT EVERY PHOTO — the mark is usually on the base or underside.\n\nRESEARCH = anything that needs real market research to price well: vintage or antique items (roughly older than 30-40 years — judge by form, hardware, construction, materials, style, and wear), furniture of any age except obvious current flat-pack, art and framed works, anything with a maker's mark, signature, hallmark, or studio stamp, recognized collectible categories (art glass, art pottery, carnival and Depression glass, mid-century design, costume jewelry, advertising, toys and dolls of collectible age, militaria, coins, sterling, gold), quality older tools, clocks, lamps of real design, and anything that might be worth more than about $50.\n\nQUICK = modern, mass-produced everyday goods whose value is low and easy to know: current or recent mugs, drinkware and plain glassware, kitchenware, generic decor from big-box stores, electronics and accessories, clothing, current toys, current tools, and similar.\n\nGeneric 'Made in China', dishwasher-safe symbols, big-box brands, or bare mold numbers are NOT maker's marks. A fancy or decorative look alone does not mean RESEARCH; age, a real mark, a collectible category, or real value does. The user's notes, if given, are reliable. When genuinely unsure, answer RESEARCH.\n\nRespond with EXACTLY ONE WORD: QUICK or RESEARCH. No punctuation, no explanation.",
          messages: [
            {
              role: "user",
              content: [
                ...imageBlocks,
                { type: "text", text: "Which lane: QUICK or RESEARCH?" + (notes && notes.trim() ? "\n\nThe user's notes about the item (they are holding it):\n" + notes.trim() : "") },
              ],
            },
          ],
        }),
      });
      const classifyData = await classifyResp.json();
      triageUsage = classifyData.usage || null;
      const word = (classifyData.content || [])
        .filter((i) => i.type === "text")
        .map((i) => i.text)
        .join(" ")
        .toUpperCase();
      // RESEARCH maps to the internal "collectible" lane, QUICK to "common".
      klass = word.includes("QUICK") ? "common" : "collectible";
      timing.triageMs = Date.now() - triageStart;
      await store.setJSON(jobId, { status: "pending", klass });
    } catch {
      // If classification fails, default to common lane; never block valuation.
      timing.triageMs = Date.now() - triageStart;
    }
    }

    // NO CONSENT GATE: this tool is for valuing potentially rare/collectible
    // items, so every item runs straight through to the deep valuation on its
    // triage-determined lane. Collectibles get the full deep search; common
    // items still get valued and are clearly labeled common in the result.
    // (forceLane is still honored if ever passed, but the UI no longer asks.)
    if (forceLane === "common") klass = "common";
    if (forceLane === "collectible") klass = "collectible";

    // Mark as processing now that we're committed to running the valuation.
    await store.setJSON(jobId, { status: "processing", klass });

    const isCollectible = klass === "collectible";

    // Lane settings:
    // - COMMON lane: Sonnet, ONE search, brief report. The lighter pass.
    // - COLLECTIBLE lane: Sonnet, full web search (2-3), full detail. Accuracy first.
    const klassLine = isCollectible
      ? "LANE: RESEARCH. A fast triage step flagged this as vintage, antique, or potentially valuable. Identify it carefully — specific form, period with the clues, maker or style, material — then search ADAPTIVELY per section 3 (start with one search for sold prices; more only if the data is thin or the item is likely worth over ~$100). Accuracy matters most here."
      : "LANE: QUICK. A fast triage step flagged this as a modern, mass-produced everyday item. Keep it BRIEF. (If on closer look it is clearly vintage, antique, or valuable, say so and price it properly — but you still have at most one search.)\n\nHOW TO PRICE A QUICK-LANE ITEM:\n1. IDENTIFY IT SPECIFICALLY. Read any model number or brand (e.g. 'LG Magic Remote AKB75855501', not just 'a remote'). The specific item determines the real market — a genuine branded part is worth far more than a generic equivalent.\n2. If you confidently know the typical current new price of THAT specific item, do NOT search. Otherwise do ONE web search for its current market price — new and used.\n3. This is a RESALE tool — assume the item is USED unless it clearly looks new-in-package. Your headline value/asking/wholesale are for a USED example.\n4. Price the used item at its REALISTIC secondhand market value:\n   - Cheap disposable commodity goods (generic cables, basic plastic housewares, worn low-value items) sell used for only a small fraction of new — sometimes a dollar or two.\n   - Items that HOLD value (genuine branded electronics, quality tools, name-brand parts, small appliances in demand) sell used much closer to new — often 50-80% of new. Do NOT slash these to a tiny fraction; price them to their real used market.\n   - Let the SEARCHED real price for the specific item guide you, not a blanket formula.\n5. The used price should sit at or below the new price, never above it.\n6. If new-vs-used differs meaningfully, add ONE scenario, condition 'If new/unused', showing the new price.\nHeadline the honest, realistic USED market value for the specific item identified. itemType is Local unless the item turns out to have an identifiable maker or a specific buyer.";
    const clarLine = clarification && clarification.trim()
      ? `\n\nIMPORTANT — the user was asked a clarifying question and answered: "${clarification.trim()}". Treat this answer as AUTHORITATIVE and price accordingly. Do NOT ask again — you must return a full valuation this round.`
      : "";
    const userTextFinal = `${klassLine}\n\n${userText}${clarLine}`;

    // Default model is Sonnet 4.6 (v1B.46.3). On resale pricing it tracks real
    // sold comps; Sonnet 5.5 consistently priced high on the same items (e.g. a
    // Howard Miller clock: 5.5 gave $800-1,400 twice, 4.6 gave $400-900, actual
    // ~$599). These model IDs are pinned snapshots, so neither drifts. Owner
    // comparison test: ?model=s55 in the app URL runs Sonnet 5.5 instead.
    // Rates are per million tokens.
    const useS55 = modelTest === "s55";
    const model = useS55 ? "claude-sonnet-5-5" : "claude-sonnet-4-6";
    const RATE_IN = useS55 ? 2.0 : 3.0;
    const RATE_OUT = useS55 ? 10.0 : 15.0;
    const maxTokens = isCollectible ? 3000 : 1200;
    const tools = isCollectible
      ? [{ type: "web_search_20250305", name: "web_search", max_uses: 3 }]
      : [{ type: "web_search_20250305", name: "web_search", max_uses: 1 }];

    const requestBody = {
      model,
      max_tokens: maxTokens,
      // Pricing is a consistency task, not a creative one. Default temp (1.0)
      // samples a different "defensible" number each run, which showed up as the
      // same clock swinging $400-750 vs $650-1050 across identical runs. Low temp
      // makes the model return its single best estimate, so run-to-run variance
      // drops to just the live-comp differences. Still outputs a low/high range.
      temperature: 0.2,
      system,
      messages: [
        { role: "user", content: [...imageBlocks, { type: "text", text: userTextFinal }] },
      ],
    };
    if (tools) requestBody.tools = tools;

    const valuationStart = Date.now();
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": process.env.ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify(requestBody),
    });

    const data = await response.json();
    timing.valuationMs = Date.now() - valuationStart;

    if (data.type === "error" || data.error) {
      await store.setJSON(jobId, { status: "error", error: data.error?.message || "API error" });
      return new Response("error stored");
    }

    // --- Cost tracking (owner-only, for pricing feasibility) ---
    // Pull the real usage numbers off this specific call and compute what it
    // actually cost. Valuation rates (Sonnet 4.6): $3/M input, $15/M output.
    // Triage (Haiku 4.5) is added below so the total covers the whole run.
    // Web search bills separately at ~$10 per 1,000 searches = $0.01 each.
    let costInfo = null;
    try {
      const u = data.usage || {};
      const inTok = u.input_tokens || 0;
      const outTok = u.output_tokens || 0;
      // Cached input bills separately: writes at $3.75/M, reads at $0.30/M
      // (Sonnet 4.6). Without these the meter would undercount.
      const cacheWrite = u.cache_creation_input_tokens || 0;
      const cacheRead = u.cache_read_input_tokens || 0;
      const searches = u.server_tool_use?.web_search_requests || 0;
      // Cache writes bill at 1.25x the input rate, cache reads at 0.1x.
      const inCost = (inTok * RATE_IN + cacheWrite * RATE_IN * 1.25 + cacheRead * RATE_IN * 0.1) / 1_000_000;
      const outCost = (outTok / 1_000_000) * RATE_OUT;
      const searchCost = searches * 0.01;
      // Triage call (Haiku 4.5: $1/M input, $5/M output). Zero on a
      // clarification round, where triage is skipped.
      const tIn = triageUsage?.input_tokens || 0;
      const tOut = triageUsage?.output_tokens || 0;
      const triageCost = (tIn / 1_000_000) * 1.0 + (tOut / 1_000_000) * 5.0;
      const total = inCost + outCost + searchCost + triageCost;
      costInfo = {
        inputTokens: inTok,
        cacheWriteTokens: cacheWrite,
        cacheReadTokens: cacheRead,
        outputTokens: outTok,
        searches,
        inCost: +inCost.toFixed(4),
        outCost: +outCost.toFixed(4),
        searchCost: +searchCost.toFixed(4),
        triageModel: triageUsage ? TRIAGE_MODEL : "skipped",
        triageInputTokens: tIn,
        triageOutputTokens: tOut,
        triageCost: +triageCost.toFixed(4),
        valuationModel: model,
        valuationCost: +(inCost + outCost + searchCost).toFixed(4),
        total: +total.toFixed(4),
      };
      await recordCost(jobId, total);
    } catch {}

    const textBlocks = (data.content || [])
      .filter((i) => i.type === "text")
      .map((i) => i.text);
    const lastText = textBlocks[textBlocks.length - 1] || "";
    const allText = textBlocks.join("\n");

    const tryParse = (raw) => {
      if (!raw) return null;
      let cleaned = raw.replace(/```json/gi, "").replace(/```/g, "").trim();
      // Direct parse
      try { return JSON.parse(cleaned); } catch {}
      // Extract the outermost {...} block and parse that
      const a = cleaned.indexOf("{"), b = cleaned.lastIndexOf("}");
      if (a !== -1 && b !== -1 && b > a) {
        const slice = cleaned.slice(a, b + 1);
        try { return JSON.parse(slice); } catch {}
        // Last resort: if JSON was truncated mid-string, try trimming to the
        // last complete "}," boundary and closing the object.
        const lastComplete = slice.lastIndexOf("},");
        if (lastComplete > 0) {
          try { return JSON.parse(slice.slice(0, lastComplete + 1) + "}"); } catch {}
        }
      }
      return null;
    };

    // A valid valuation needs the core fields, but not necessarily "id".
    const looksValid = (p) =>
      p && typeof p === "object" && (p.itemType || p.value || p.listPrice || p.wholesale);

    let parsed = tryParse(lastText);
    if (!looksValid(parsed)) parsed = tryParse(allText);

    // --- NO SELLABLE ITEM: model couldn't find anything to value ---
    const noItem = (parsed && parsed.noItem) ? parsed : (tryParse(lastText)?.noItem ? tryParse(lastText) : null);
    if (noItem && noItem.noItem) {
      await store.setJSON(jobId, {
        status: "no_item",
        message: noItem.message
          ? String(noItem.message)
          : "I couldn't find a sellable item in this photo — try a clear, well-lit shot of the object itself.",
      });
      console.log(`[NO-ITEM] job=${jobId}`);
      return new Response("no item");
    }

    // --- CLARIFY GATE: the model may return a question instead of a price ---
    // (only on the FIRST pass; on a clarification round we forbid re-asking).
    const clarQuestion = parsed && parsed.needsInput
      ? parsed
      : tryParse(lastText)?.needsInput ? tryParse(lastText) : null;
    if (!clarification && clarQuestion && clarQuestion.needsInput && clarQuestion.question) {
      // Do NOT delete photos — the second (answering) pass reads them again.
      const opts = Array.isArray(clarQuestion.options) && clarQuestion.options.length
        ? clarQuestion.options
        : ["Just price your best guess"];
      // Guarantee the escape hatch is always present.
      if (!opts.some((o) => /best guess/i.test(o))) opts.push("Just price your best guess");
      await store.setJSON(jobId, {
        status: "needs_input",
        klass,
        question: String(clarQuestion.question),
        options: opts,
        whyItMatters: clarQuestion.whyItMatters ? String(clarQuestion.whyItMatters) : "",
      });
      console.log(`[CLARIFY] job=${jobId} asked: ${clarQuestion.question}`);
      return new Response("needs input");
    }

    if (!looksValid(parsed)) {
      // Log what actually came back so we can diagnose format issues.
      console.log(
        `[PARSE FAIL] job=${jobId} model=${model} blocks=${textBlocks.length} ` +
        `firstchars=${JSON.stringify(allText.slice(0, 300))}`
      );
      await store.setJSON(jobId, {
        status: "error",
        error: "Couldn't read a valuation from the response.",
      });
      return new Response("parse error stored");
    }

    // Enforce the wholesale rule in code (the model has ignored the prompt
    // rule before): each wholesale end is 1/3 to 1/2 of the matching retail end.
    enforceWholesale(parsed);
    enforceMarket(parsed);

    // Ensure an id exists so the frontend always has one.
    if (!parsed.id) parsed.id = "Valuation";

    // Clean up the uploaded photos now that we're done with them —
    // keeps the photo store from accumulating and burning storage credits.
    try {
      for (let i = 0; i < count; i++) {
        await photoStore.delete(`${jobId}_${i}`);
      }
    } catch {}

    // Log the cost to the function log regardless (visible in Netlify logs),
    // and attach it to the result so the owner view can show it.
    if (costInfo) {
      console.log(
        `[COST] job=${jobId} in=${costInfo.inputTokens} out=${costInfo.outputTokens} ` +
        `searches=${costInfo.searches} total=$${costInfo.total.toFixed(4)}`
      );
    }

    // Finalize timing and log the stage breakdown so the real bottleneck is visible.
    timing.totalMs = Date.now() - T0;
    timing.lane = klass;
    console.log(
      `[TIME] job=${jobId} lane=${klass} triage=${timing.triageMs}ms ` +
      `valuation=${timing.valuationMs}ms total=${timing.totalMs}ms`
    );

    await store.setJSON(jobId, { status: "done", result: parsed, cost: costInfo, timing });
    return new Response("done");
  } catch (err) {
    try {
      if (jobId) await store.setJSON(jobId, { status: "error", error: String(err && err.message || err) });
    } catch {}
    return new Response("caught error");
  }
};
