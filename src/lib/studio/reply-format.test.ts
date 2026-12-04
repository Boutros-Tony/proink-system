import { describe, expect, it } from "vitest";
import { parseCostLine, parsePricedItem, parseReplyBlocks, splitTopLevel } from "./reply-format";

const SAMPLE_REPLY = `Priced:

Checkout N1 front unit, 89 × 38 × 130 cm overall (left tall bay 34 × 38 × 130 cm, right low bay 55 × 25 × 87 cm), painted 17 mm MDF body with double-layer LED-lit side cheeks, 7 backlit circular opal acrylic logos (15 cm diameter), non-lit printed Extra header, and two 50 mm front chrome bumper rails
Rear upper countertop section, 47 × 18 × 40 cm, painted 17 mm MDF with non-lit printed header
14 bent white powder-coated 1.1 mm sheet metal trays (left bay: 2 flat upper, 4 tilted, 1 base liner; right bay: 4 tilted, 1 base liner; rear upper section: 2 tilted)

MDF 17 mm, 3660 × 1830: 1 board at $40.00 (28 pieces; 56% used).
Metal 1.1 mm, 2440 × 1220, 2500 × 1250 mm: 1 board at $51.22 (14 pieces; 68% used).
Acrylic opal (milky) 4 mm, 2440 × 1220 mm: 1 board at $57.00 (9 pieces; 24% used).
Edge banding, 42.8 m of cut edge on 28 pieces: $64.80.
Primer, 2 coats on 7.3 m² on 22 pieces: $22.00.
Paint, 2 coats on 7.3 m² on 22 pieces: $18.50.

Other costs: $1,579.31 (metal bending and powder coating, bumper rails, LED lighting and driver, print and lamination, hardware, CNC, carpentry, painting, electrician, packaging).

Estimated: sheet metal bending and white powder coating ($12.00 per tray, $168.00 total), mains power cord with plug and strain relief ($8.00).

Assumed: 17 mm MDF carcass with double-layer CNC-routed side cheeks, 1.1 mm sheet metal trays, 4 mm opal acrylic diffuser layers and logo discs, 18 cm depth on rear upper section, 50 mm front bumper rail, interchangeable plastic shelf graphic strips, 6 leveling feet, single blue paint color, protective packaging included for workshop pickup.`;

describe("reply-format", () => {
  it("parses the full estimator pricing reply into clean structured blocks", () => {
    const blocks = parseReplyBlocks(SAMPLE_REPLY);
    expect(blocks.map((block) => block.kind)).toEqual(["priced-list", "cost-table", "estimated", "assumed"]);

    const priced = blocks[0];
    expect(priced.kind).toBe("priced-list");
    if (priced.kind === "priced-list") {
      expect(priced.title).toBe("Priced");
      expect(priced.items).toHaveLength(3);
      expect(priced.items[0].title).toBe("Checkout N1 front unit");
      expect(priced.items[0].size).toBe("89 × 38 × 130 cm overall");
      expect(priced.items[1]).toEqual({
        title: "Rear upper countertop section",
        size: "47 × 18 × 40 cm",
        detail: "painted 17 mm MDF with non-lit printed header",
      });
      expect(priced.items[2].title).toBe("14 bent white powder-coated 1.1 mm sheet metal trays");
      expect(priced.items[2].size).toBeNull();
      expect(priced.items[2].detail).toContain("left bay: 2 flat upper");
    }

    const costs = blocks[1];
    expect(costs.kind).toBe("cost-table");
    if (costs.kind === "cost-table") {
      expect(costs.rows).toHaveLength(6);
      expect(costs.rows[0]).toEqual({
        material: "MDF 17 mm",
        spec: "3660 × 1830",
        qty: "1 board",
        usage: "28 pieces · 56% used",
        cost: "$40.00",
        kind: "board",
      });
      expect(costs.rows[3]).toEqual({
        material: "Edge banding",
        spec: null,
        qty: null,
        usage: "42.8 m of cut edge on 28 pieces",
        cost: "$64.80",
        kind: "finish",
      });
      expect(costs.otherCosts).toEqual({
        amount: "$1,579.31",
        details:
          "metal bending and powder coating, bumper rails, LED lighting and driver, print and lamination, hardware, CNC, carpentry, painting, electrician, packaging",
      });
    }

    const estimated = blocks[2];
    expect(estimated.kind).toBe("estimated");
    if (estimated.kind === "estimated") {
      expect(estimated.items).toEqual([
        { label: "sheet metal bending and white powder coating", price: "$12.00 per tray, $168.00 total" },
        { label: "mains power cord with plug and strain relief", price: "$8.00" },
      ]);
    }

    const assumed = blocks[3];
    expect(assumed.kind).toBe("assumed");
    if (assumed.kind === "assumed") {
      expect(assumed.items).toHaveLength(9);
      expect(assumed.items[0]).toBe("17 mm MDF carcass with double-layer CNC-routed side cheeks");
      expect(assumed.items[8]).toBe("protective packaging included for workshop pickup");
    }
  });

  it("handles bulleted Priced lists identically", () => {
    const bulleted = `Priced:\n- Main stand, 120 × 50 × 200 cm, painted 18 mm MDF\n- Acrylic header, 120 × 30 cm, 4 mm opal acrylic`;
    const blocks = parseReplyBlocks(bulleted);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].kind).toBe("priced-list");
    if (blocks[0].kind === "priced-list") {
      expect(blocks[0].items).toHaveLength(2);
      expect(blocks[0].items[0].title).toBe("Main stand");
      expect(blocks[0].items[0].size).toBe("120 × 50 × 200 cm");
    }
  });

  it("upgrades uniform key-value bullet lists into kv-table and keeps plain lists as list", () => {
    const kv = parseReplyBlocks("- Overall size: 89 × 38 × 130 cm\n- Material: 17 mm MDF\n- Finish: Blue spray paint");
    expect(kv).toHaveLength(1);
    expect(kv[0]).toEqual({
      kind: "kv-table",
      rows: [
        { label: "Overall size", value: "89 × 38 × 130 cm" },
        { label: "Material", value: "17 mm MDF" },
        { label: "Finish", value: "Blue spray paint" },
      ],
    });

    const plain = parseReplyBlocks("- Add LED strip on top shelf\n- Paint back panel matte white");
    expect(plain).toHaveLength(1);
    expect(plain[0].kind).toBe("list");
  });

  it("parses standard markdown tables with alignments", () => {
    const md = `| Part | Qty | Cost |\n| --- | :---: | ---: |\n| Side panel | 2 | $40.00 |\n| Shelf | 4 | $60.00 |`;
    const blocks = parseReplyBlocks(md);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toEqual({
      kind: "table",
      headers: ["Part", "Qty", "Cost"],
      alignments: ["left", "center", "right"],
      rows: [
        ["Side panel", "2", "$40.00"],
        ["Shelf", "4", "$60.00"],
      ],
    });
  });

  it("parses Past jobs lines with PI codes and none similar", () => {
    const found = parseReplyBlocks("Past jobs: PI2401 $1,420 (Extra checkout), PI2318 $1,250.00 (Counter unit).");
    expect(found[0]).toEqual({
      kind: "past-jobs",
      raw: "PI2401 $1,420 (Extra checkout), PI2318 $1,250.00 (Counter unit).",
      items: [
        { code: "PI2401", amount: "$1,420", name: "Extra checkout" },
        { code: "PI2318", amount: "$1,250.00", name: "Counter unit" },
      ],
    });

    const none = parseReplyBlocks("Past jobs: none similar.");
    expect(none[0]).toEqual({
      kind: "past-jobs",
      raw: "none similar.",
      items: [],
    });
  });

  it("keeps top-level commas intact inside parentheses and handles partial streaming lines safely", () => {
    expect(splitTopLevel("item a ($10, $20 total), item b ($5)")).toEqual(["item a ($10, $20 total)", "item b ($5)"]);
    expect(parseCostLine("MDF 17 mm, 3660 × 1830: 1 boa")).toBeNull();
    expect(parsePricedItem("Simple shelf")).toEqual({ title: "Simple shelf", size: null, detail: null });
  });
});
