import { isReviewAction, type ReviewAction, type ReviewJob, type ReviewPreferences } from '../domain/coach-review';
import { canonicalJson, stableHash } from '../domain/transfer';
import { KEYS } from './storageKeys';

export interface ReviewEntry { id: string; source: 'device' | 'rule' | 'custom'; action: ReviewAction }
export interface ReviewBook { prefs: ReviewPreferences; entries: ReviewEntry[] }
export const emptyBook = (): ReviewBook => ({ prefs: { training: 'off', nutrition: 'off' }, entries: [] });

/** Fingerprint the observed, closed window, not a timestamp of when it was viewed. */
export function reviewId(job: ReviewJob): string {
  return stableHash(canonicalJson([job.key, job.start, job.end, job.facts]));
}

export function readBook(dataset: string): ReviewBook {
  const book = emptyBook();
  try {
    const raw = localStorage.getItem(KEYS.coachReviews + dataset);
    if (!raw || raw.length > 100000) return book;
    const input = JSON.parse(raw);
    if (['session','week','month'].includes(input?.prefs?.training)) book.prefs.training = input.prefs.training;
    if (['day','week','month'].includes(input?.prefs?.nutrition)) book.prefs.nutrition = input.prefs.nutrition;
    if (Array.isArray(input?.entries)) for (const entry of input.entries.slice(0, 48)) {
      // Legacy free-form summaries are intentionally not displayed. Keep period preferences.
      if (!entry || typeof entry.id !== 'string' || !/^[0-9a-f]{16}-[0-9a-f]+$/.test(entry.id) ||
          !['device','rule','custom'].includes(entry.source) || !isReviewAction(entry.action)) continue;
      book.entries.push({ id: entry.id, source: entry.source, action: entry.action });
    }
  } catch { return emptyBook(); }
  return book;
}

export function saveBook(dataset: string, book: ReviewBook): boolean {
  try {
    localStorage.setItem(KEYS.coachReviews + dataset, JSON.stringify({ prefs: book.prefs, entries: book.entries.slice(0, 48) }));
    return true;
  } catch { return false; }
}
