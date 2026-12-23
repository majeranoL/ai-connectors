import { describe, expect, it } from "vitest";
import { brakeHit, brakeText, brakeUsed, goOnBrake, newBrake, readBrake, restBrake, ticketBrake } from "../src/core/brake.js";
import { usePlan } from "../src/core/plans.js";
import { parseRecipe, Recipe, recipeToYaml, starterRecipe } from "../src/core/recipe.js";

const NOON = "2026-12-23T12:00:00.000Z", FIVE = "2026-12-23T17:00:00.000Z";
const at = (usedPercent: number, resetsAt: string | null = NOON, name = "five_hour") => ({ at: NOON, windows: [{ name, usedPercent, resetsAt, windowMinutes: null }] });

describe("what a ticket used of the 5-hour limit", () => {
  it("is how far the limit moved since the ticket's first reading", () => {
    const b = newBrake(5);
    readBrake(b, at(5));
    expect([brakeUsed(b), brakeHit(b)]).toEqual([0, false]);
    readBrake(b, at(9));
    expect([brakeUsed(b), brakeHit(b)]).toEqual([4, false]);
    readBrake(b, at(10));
    expect([brakeUsed(b), brakeHit(b)]).toEqual([5, true]);
    expect(brakeText(b)).toBe("This ticket has used 5% of your 5-hour limit, from 5% to 10%. Your other Claude use in that time counts too. The work so far is saved. Go on gives it 5% more.");
  });

  it("hits at 5% also when the fractions Claude Code sends don't add up exactly", () => {
    const b = newBrake(5);
    readBrake(b, at(0.07 * 100));
    readBrake(b, at(0.12 * 100));
    expect(brakeHit(b)).toBe(true);
  });

  it("goes on in the new window after a reset, and what it used before still counts", () => {
    const b = newBrake(5);
    readBrake(b, at(95));
    readBrake(b, at(98));
    readBrake(b, at(1, FIVE));
    expect([brakeUsed(b), brakeHit(b)]).toEqual([4, false]);
    // A late reading from the window before says nothing about now.
    readBrake(b, at(99));
    expect(brakeUsed(b)).toBe(4);
    readBrake(b, at(2, FIVE));
    expect(brakeHit(b)).toBe(true);
    expect(brakeText(b)).toMatch(/^This ticket has used 5% of your 5-hour limit\. Your other/);
  });

  it("tells a new window from a reset time that only moved by seconds, or that isn't there", () => {
    const b = newBrake(5);
    readBrake(b, at(20));
    readBrake(b, at(22, "2026-12-23T12:00:01.000Z"));
    expect(brakeUsed(b)).toBe(2);
    const c = newBrake(5);
    readBrake(c, at(90, null));
    readBrake(c, at(3, null));
    expect(brakeUsed(c)).toBe(3);
  });

  it("looks at the 5-hour limit only, and never hits without a reading", () => {
    const b = newBrake(5);
    readBrake(b, at(10, NOON, "seven_day"));
    readBrake(b, at(90, NOON, "seven_day"));
    readBrake(b, { at: NOON, windows: [] });
    expect([brakeUsed(b), brakeHit(b)]).toEqual([0, false]);
  });

  it("doesn't count what you used elsewhere while the ticket rested", () => {
    const b = newBrake(5);
    readBrake(b, at(5));
    readBrake(b, at(8));
    restBrake(b);
    readBrake(b, at(40));
    expect(brakeUsed(b)).toBe(3);
    readBrake(b, at(42));
    expect(brakeHit(b)).toBe(true);
  });

  it("gets as much again when you say go on, counted from where it is", () => {
    const b = newBrake(5);
    readBrake(b, at(5));
    readBrake(b, at(12));
    goOnBrake(b);
    expect(brakeHit(b)).toBe(false);
    readBrake(b, at(12));
    readBrake(b, at(16));
    expect(brakeHit(b)).toBe(false);
    readBrake(b, at(17));
    expect([brakeUsed(b), brakeHit(b)]).toEqual([12, true]);
  });
});

describe("the brake's setting", () => {
  it("is 5% on Pro, also in a project that was on Pro before the brake, and off on Max and in older projects", () => {
    expect(ticketBrake(starterRecipe())).toBe(5);
    expect(ticketBrake(Recipe.parse({ saving: { on: true, oneSession: true } }))).toBe(5);
    expect(ticketBrake(usePlan(starterRecipe(), "max"))).toBeNull();
    expect(ticketBrake(parseRecipe("version: 1\n"))).toBeNull();
  });

  it("keeps your own number, or off, in the file", () => {
    for (const n of [12, null]) {
      const r = starterRecipe();
      r.usage.pauseTicketAt = n;
      expect(ticketBrake(parseRecipe(recipeToYaml(r)))).toBe(n);
    }
    expect(() => Recipe.parse({ usage: { pauseTicketAt: 0 } })).toThrow();
  });
});
