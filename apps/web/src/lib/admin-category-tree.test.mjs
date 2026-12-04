import assert from "node:assert/strict";
import test from "node:test";

import { flattenTree } from "./admin-category-tree.ts";

const node = (id, name, extra = {}) => ({ id, name, slug: name.toLowerCase(), isActive: true, parentId: null, ...extra });

const tree = [
  node("1", "Fashion", {
    productCount: 4,
    children: [
      node("2", "Shoes", { parentId: "1", children: [node("3", "Sneakers", { parentId: "2" })] }),
      node("4", "Bags", { parentId: "1", isActive: false, status: "ARCHIVED" }),
    ],
  }),
  node("5", "Home"),
];

test("lists every category in display order, parents before their children", () => {
  assert.deepEqual(
    flattenTree(tree).map((c) => c.name),
    ["Fashion", "Shoes", "Sneakers", "Bags", "Home"],
  );
});

test("gives each row its depth, parent and full path", () => {
  const rows = flattenTree(tree);
  const sneakers = rows.find((r) => r.name === "Sneakers");
  assert.equal(sneakers.depth, 2);
  assert.equal(sneakers.parentName, "Shoes");
  assert.equal(sneakers.fullPath, "Fashion › Shoes › Sneakers");
  assert.equal(rows.find((r) => r.name === "Home").parentName, "Root");
});

test("counts children and defaults a missing product count to 0", () => {
  const rows = flattenTree(tree);
  assert.equal(rows.find((r) => r.name === "Fashion").childrenCount, 2);
  assert.equal(rows.find((r) => r.name === "Fashion").productCount, 4);
  assert.equal(rows.find((r) => r.name === "Shoes").productCount, 0);
});

test("reads the status, or works it out from isActive when there is none", () => {
  const rows = flattenTree(tree);
  assert.equal(rows.find((r) => r.name === "Bags").status, "ARCHIVED");
  assert.equal(rows.find((r) => r.name === "Home").status, "ACTIVE");
  assert.equal(flattenTree([node("9", "Old", { isActive: false })])[0].status, "INACTIVE");
});

test("understands the older subCategories field and an empty tree", () => {
  const legacy = [node("1", "Parent", { subCategories: [node("2", "Child", { parentId: "1" })] })];
  assert.deepEqual(flattenTree(legacy).map((c) => c.name), ["Parent", "Child"]);
  assert.deepEqual(flattenTree([]), []);
});
