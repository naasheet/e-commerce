// Keyset pagination (docs/PERF.md rule 7). A cursor is the sort values of the last row a page
// showed, so the next page starts with WHERE (sort columns) < (cursor) and never scans skipped rows.
// Queries select those values as "_cursor" (json_build_array, timestamps as text so microseconds
// survive) and fetch limit + 1 rows: the extra one only says that a next page exists.
import { z } from 'zod';
import { AppError } from './AppError.js';

export const MAX_PAGE_SIZE = 48;

const invalid = () => new AppError(400, 'INVALID_CURSOR', 'cursor: is not valid for this list');

/** An optional, opaque cursor from a previous page's nextCursor. */
export const cursorSchema = z
  .string()
  .max(600)
  .optional()
  .transform((value, ctx) => {
    if (!value) return undefined;
    try {
      const values = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
      if (Array.isArray(values) && values.every((v) => typeof v === 'string' || typeof v === 'number')) return values;
    } catch {
      // reported below
    }
    ctx.addIssue({ code: 'custom', message: 'is not a valid cursor' });
    return z.NEVER;
  });

/** The cursor's values, checked to be the count this list sorts by; [] on the first page. */
export function cursorValues(cursor, count) {
  if (cursor === undefined) return [];
  if (cursor.length !== count) throw invalid();
  return cursor;
}

/** { items, nextCursor } from rows fetched with limit + 1. */
export function keysetPage(rows, limit) {
  const more = rows.length > limit;
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    items: page.map(({ _cursor, ...row }) => row),
    nextCursor: more ? Buffer.from(JSON.stringify(last._cursor)).toString('base64url') : null,
  };
}

/** Postgres rejects a malformed value in a cursor; that is the caller's mistake, not ours. */
export async function withCursorErrors(work) {
  try {
    return await work();
  } catch (error) {
    // invalid_text_representation, invalid_datetime_format, numeric_value_out_of_range
    if (['22P02', '22007', '22008', '22003'].includes(error.code)) throw invalid();
    throw error;
  }
}
