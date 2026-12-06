# Grocery aisles

Keep one household list. A shopper can type “lemons” and tap Add. The item appears under **Produce**. Quantity and unit stay optional. Apple Reminders automatically groups groceries and remembers when someone moves an item to a different section. [Apple’s guide to grocery lists](https://support.apple.com/en-ca/105086)

## Shopping experience

- Group pending items under the app’s existing aisles. Use the established order of Produce, Meat & fish, Dairy & eggs, Bakery, Pantry, Spices, Frozen, Beverages, Household, and Other. Show an aisle only when it has items. Start each aisle expanded and let the shopper tap its heading to collapse it. Keep items in their current order within each aisle.
- Put a single **Aisle** selector in Edit. If the household buys bread from the freezer, either member can move “bread” from Bakery to Frozen. Save the choice for the household, including the next time someone adds “bread.”
- Keep one **Checked off** section at the bottom with **Remove checked items**. Unchecking returns an item to its aisle. The purchase and undo rules stay the same.

## Implementation

1. Reuse the existing grocery-line category and ingredient matcher. On add or rename, classify the parsed item name. Use a household correction first, then an unambiguous catalog name or alias, then **Other**. Preserve distinguishing words such as “frozen” and “canned.” The catalog already distinguishes fresh tomatoes from canned tomatoes and assigns “kitchen roll” to Household. [Aisle definitions](../src/lib/shared/grocery-categories.ts) · [Ingredient matcher](../src/lib/server/ingredient-match.ts) · [Catalog](../scripts/catalog-data.mjs)
2. Save manual choices in a household preference table keyed by household and normalized item name. Update the preference and matching pending rows together. Keep this shopping preference separate from catalog ingredient categories so moving bread changes where the household shops for it. An unrelated rename starts a fresh lookup.
3. Return the aisle with each checklist row and group pending rows on the grocery page. For existing rows, keep assigned aisles and classify pending items still in Other when there is a confident match. Preserve explicit household choices of Other and historical purchases.

## Acceptance checks

- Adding “2 lemons” puts lemons in Produce with quantity 2. “Canned tomatoes” goes to Pantry. An unfamiliar brand stays visible in Other.
- Moving the unfamiliar brand to Beverages works for both household members and survives removing and re-adding it. Another household can choose a different aisle.
- Checking the last item in an aisle hides that heading. Unchecking restores it. Clearing checked items preserves pantry stock and leaves every pending aisle intact.
