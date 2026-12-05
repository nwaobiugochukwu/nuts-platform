import assert from "node:assert/strict";
import test from "node:test";

import { findMatchingCategories } from "./category-tree.ts";

const node = (id, name, depth, children = []) => ({
  id,
  name,
  slug: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
  path: id,
  depth,
  children,
});

const tree = [
  node("fashion", "Fashion & Apparel", 0, [
    node("womens", "Women's Clothing", 1, [node("dresses", "Dresses", 2)]),
    node("mens", "Men's Clothing", 1),
    node("bags", "Bags and Accessories", 1),
  ]),
  node("food", "Food & Drinks", 0, [node("snacks", "Snacks", 1)]),
];

const ids = (found) => found.map((c) => c.id);

test("finds categories at any depth by name", () => {
  assert.deepEqual(ids(findMatchingCategories(tree, "dress")), ["dresses"]);
  assert.deepEqual(ids(findMatchingCategories(tree, "clothing")).sort(), ["mens", "womens"]);
});

test("every word typed has to match, in any order", () => {
  assert.deepEqual(ids(findMatchingCategories(tree, "clothing women")), ["womens"]);
  assert.deepEqual(findMatchingCategories(tree, "women shoes"), []);
});

test("ignores case and extra spaces", () => {
  assert.deepEqual(ids(findMatchingCategories(tree, "  SNACKS ")), ["snacks"]);
});

test("a blank search finds nothing", () => {
  assert.deepEqual(findMatchingCategories(tree, ""), []);
  assert.deepEqual(findMatchingCategories(tree, "   "), []);
});

test("names that start with the text come before names that only contain it, even if deeper", () => {
  const shop = [
    node("healthy", "Healthy Snacks", 0, [node("bars", "Snack Bars", 1)]),
  ];
  assert.deepEqual(ids(findMatchingCategories(shop, "snack")), ["bars", "healthy"]);
});

test("at equal rank the shallower category comes first, then alphabetical", () => {
  const shop = [
    node("deep-root", "Gift Sets", 0, [node("deep", "Gift Cards", 1)]),
    node("shallow", "Gift Boxes", 0),
  ];
  assert.deepEqual(ids(findMatchingCategories(shop, "gift")), ["shallow", "deep-root", "deep"]);
});

test("results are capped", () => {
  const many = [node("root", "Items", 0, Array.from({ length: 20 }, (_, i) => node(`i${i}`, `Item ${i}`, 1)))];
  assert.equal(findMatchingCategories(many, "item").length, 8);
  assert.equal(findMatchingCategories(many, "item", 3).length, 3);
});
