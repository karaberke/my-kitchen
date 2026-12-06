import { AMOUNT_LIMIT, parseAmount, VULGAR_CLASS } from './amount-parse';
import type { Dec } from './decimal';
import type { RecipeIngredientInput } from './recipe-input';
import { collapseSpaces, normalizeName } from './text';
import { normalizeUnitInput, readUnitToken } from './units';

/**
 * One quantity: "200", "1.5", "1,5", "1/2", "1 1/2", "½", "1½", "2-3".
 * Longest forms first, so "1½" is not read as a bare "1". Not anchored; the
 * steps (`step-amounts.ts`) look for it anywhere in a sentence.
 */
export const QUANTITY_PATTERN =
	'(' +
	[
		`\\d+\\s*${VULGAR_CLASS}`, // 1½
		'\\d+\\s+\\d+/\\d+', // 1 1/2
		'\\d+/\\d+', // 1/2
		VULGAR_CLASS, // ½
		'\\d+(?:[.,]\\d+)?(?:\\s*[-–—]\\s*\\d+(?:[.,]\\d+)?)?' // 200, 1.5, 2-3
	].join('|') +
	')';

/** The dash between the two ends of a range such as "2-3" or "2 – 3". */
export const RANGE_SEPARATOR = /\s*[-–—]\s*/;

/** A leading quantity and the space after it. */
const LEADING_QUANTITY = new RegExp(`^${QUANTITY_PATTERN}\\s*`);

const BULLET = /^[-*•]\s+/;
const INGREDIENT_LABEL = /^([^:]{1,100}):\s*(.+)$/;
const SIZED_CONTAINERS = new Set(['bag', 'bottle', 'box', 'can', 'jar', 'package']);

export interface SplitIngredient {
	amount: string;
	unit: string;
	name: string;
	/** the line exactly as the source wrote it */
	original: string;
}

/** `SplitIngredient` with the amount still a Dec; null when there is none. */
interface ParsedLine extends Omit<SplitIngredient, 'amount'> {
	amount: Dec | null;
}

/** A range ("2-3 tbsp") keeps its low end, which is the safe amount to shop for. */
function lowEnd(quantity: string): string {
	return quantity.split(RANGE_SEPARATOR)[0];
}

function parseLine(line: string): ParsedLine {
	const original = collapseSpaces(line);
	const empty = { amount: null, unit: '', name: original, original };
	if (!original) return { ...empty, name: '' };
	const written = original.replace(BULLET, '');
	const labelled = INGREDIENT_LABEL.exec(written);
	if (labelled && LEADING_QUANTITY.test(labelled[2])) {
		const parsed = parseLine(labelled[2]);
		// An explicit ingredient name beats a section label. A size alone is
		// not an identity ("Eggs: 2 large"), so the label supplies that name.
		if (
			parsed.amount &&
			!/^(?:(?:extra[- ]?)?small|medium|(?:extra[- ]?)?large|jumbo)$/i.test(parsed.name)
		)
			return { ...parsed, original };
		return { ...parseLine(`${labelled[2]} ${labelled[1]}`), name: labelled[1].trim(), original };
	}

	const m = LEADING_QUANTITY.exec(written);
	if (!m) return empty;

	const parsed = parseAmount(lowEnd(m[1]));
	if (!parsed.ok || parsed.value === null) return empty;

	let rest = written.slice(m[0].length).trim();
	let unit = '';
	const words = rest.split(' ');
	const token = readUnitToken(words);
	if (token) {
		unit = token.unit;
		rest = words.slice(token.words).join(' ').trim();
	}
	rest = rest.replace(/^of\s+/i, '').trim();

	let amount = parsed.value;
	const paren = /^\(\s*([^)]+?)\s*\)\s*/.exec(rest);
	if (paren) {
		const container = SIZED_CONTAINERS.has(unit);
		const label = container ? paren[1].replace(/\s+(each|total)$/i, '') : paren[1];
		const inner = LEADING_QUANTITY.exec(label);
		const innerAmount = inner ? parseAmount(lowEnd(inner[1])) : ({ ok: false } as const);
		const innerUnit = inner ? normalizeUnitInput(label.slice(inner[0].length)) : null;
		if (inner && innerAmount.ok && innerAmount.value !== null && innerUnit) {
			// Container labels give the size of each package. Other measures can
			// restate the total in another unit, as in "2 lb (907 g) flour".
			if (container && !/\s+total$/i.test(paren[1])) {
				if (RANGE_SEPARATOR.test(m[1]) || RANGE_SEPARATOR.test(inner[1])) return empty;
				amount = amount.mul(innerAmount.value);
				if (amount.gte(AMOUNT_LIMIT)) return empty;
			} else {
				amount = innerAmount.value;
			}
			unit = innerUnit;
			rest = rest.slice(paren[0].length).trim();
		}
	}

	// Without a name there is nothing to track; keep the line as written.
	if (!rest) return empty;
	return { amount, unit, name: rest, original };
}

/**
 * Split "200 g red lentils" into amount, unit and name so imported recipes can
 * scale and match the pantry like hand-entered ones. Anything it cannot read
 * confidently stays in the name — it never guesses a quantity.
 */
export function splitIngredientLine(line: string): SplitIngredient {
	const parsed = parseLine(line);
	return { ...parsed, amount: parsed.amount ? parsed.amount.toString() : '' };
}

/** A count written as a multiplier: "2x tins", "3 × 400 g". */
const MULTIPLIER = new RegExp(`^${QUANTITY_PATTERN}\\s*[x×](?=\\s|$)`, 'i');

/**
 * Read an item typed on a grocery list with no amount fields, such as
 * "400 g chopped tomatoes", into amount, unit and name. Null when the text is
 * not that plain: a multiplier ("2x tins …"), a second number in the name
 * ("tins chopped tomatoes 400g"), a name that does not start with a letter, or
 * a number joined to a word that is not a unit ("7up"). Then the item stays as
 * typed; this never guesses.
 */
export function parseGroceryEntry(
	text: string
): { amount: Dec; unit: string | null; name: string } | null {
	const split = parseLine(text);
	if (!split.amount || !split.name) return null;
	if (MULTIPLIER.test(split.original)) return null;
	if (!/^\p{L}/u.test(split.name) || /\d/.test(split.name)) return null;
	if (!split.unit && !split.original.endsWith(` ${split.name}`)) return null;
	if (!split.amount.isPositive()) return null;
	return { amount: split.amount, unit: split.unit || null, name: split.name };
}

/** A split ingredient line as a form row. */
export function ingredientFromSplit(split: SplitIngredient): RecipeIngredientInput {
	return {
		name: split.name,
		ingredientId: null,
		amount: split.amount,
		unit: split.unit,
		// Keep the source's exact wording so nothing is lost in the split.
		preparation: split.name === split.original ? '' : split.original,
		group: '',
		optional: false,
		createIdentity: false
	};
}

/** One written ingredient line as a form row, split into amount, unit and name. */
export function ingredientFromLine(line: string): RecipeIngredientInput {
	return ingredientFromSplit(splitIngredientLine(line));
}

/**
 * Split a compound list only at top-level separators followed by another
 * independently measured, named ingredient. Parentheses and alternatives stay
 * intact; an ambiguous list is kept verbatim for review.
 */
export function ingredientRowsFromLine(line: string): RecipeIngredientInput[] {
	const original = collapseSpaces(line);
	const written = original.replace(BULLET, '');
	const labelled = INGREDIENT_LABEL.exec(written);
	const body = labelled?.[2] ?? written;
	const parts: string[] = [];
	const separators = /[,;]\s*(?:and\s+)?|\s+and\s+/gi;
	let depth = 0;
	let scanned = 0;
	let start = 0;
	for (const match of body.matchAll(separators)) {
		for (; scanned < match.index; scanned++) {
			if (body[scanned] === '(') depth++;
			if (body[scanned] === ')') depth = Math.max(0, depth - 1);
		}
		const next = match.index + match[0].length;
		// A comma between digits belongs to a decimal, never a list boundary.
		if (/\d/.test(body[match.index - 1] ?? '') && /^,\d/.test(body.slice(match.index))) continue;
		if (depth || !LEADING_QUANTITY.test(body.slice(next))) continue;
		parts.push(body.slice(start, match.index).trim());
		start = next;
	}
	if (!parts.length) {
		if (labelled && /\s(?:and|&)\s/i.test(labelled[1]))
			return [ingredientFromSplit({ amount: '', unit: '', name: original, original })];
		return [ingredientFromLine(original)];
	}
	parts.push(body.slice(start).trim());
	const splits = parts.map(splitIngredientLine);
	if (
		!splits.every(
			(split) =>
				!!split.amount &&
				/^\p{L}/u.test(split.name) &&
				// A usage clause modifies the preceding ingredient; it is not
				// a separately named food, even when it starts with a measure.
				!/^(?:for|to|as|plus|at|per|more)\b/i.test(split.name)
		)
	)
		return [ingredientFromSplit({ amount: '', unit: '', name: original, original })];
	return splits.map((split) => ({
		...ingredientFromSplit(split),
		group: labelled?.[1].trim() ?? ''
	}));
}

/**
 * One ingredient as a single line: "200 g onion, diced".
 *
 * An import keeps the original wording in `preparation` ("2 tbsp cream cheese"),
 * which the quantity and the name already say, so a note is appended only when
 * it adds something: one that repeats the name and carries an amount is dropped.
 */
export function ingredientLine(input: {
	quantity: string;
	name: string;
	preparation: string;
}): string {
	const head = `${input.quantity ? input.quantity + ' ' : ''}${input.name}`;
	const prep = input.preparation.trim();
	const repeatsLine = /\d/.test(prep) && normalizeName(prep).includes(normalizeName(input.name));
	return prep && !repeatsLine ? `${head}, ${prep}` : head;
}
