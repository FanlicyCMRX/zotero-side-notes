/**
 * Pure note-binding policy and duplicate-insert guard.
 * All functions are deterministic and side-effect free except IdempotencyGuard.
 */

import type {
  BindingResolution,
  BindingState,
  NoteSummary,
  PaperContext,
  StableItemKey,
} from "../types";

export function makeStableKey(libraryID: number, itemKey: string): StableItemKey {
  return `${libraryID}:${itemKey}`;
}

export function parseStableKey(
  stableKey: StableItemKey
): { libraryID: number; itemKey: string } | null {
  const parts = stableKey.split(":");
  if (parts.length !== 2) return null;
  const libraryPart = parts[0] ?? "";
  const itemKey = parts[1] ?? "";
  if (!/^\d+$/.test(libraryPart)) return null;
  if (itemKey.length === 0) return null;
  const libraryID = Number(libraryPart);
  if (!Number.isSafeInteger(libraryID)) return null;
  return { libraryID, itemKey };
}

function parseDateMs(value: string): number {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
}

function isMoreRecent(candidate: NoteSummary, current: NoteSummary): boolean {
  const candidateMs = parseDateMs(candidate.dateModified);
  const currentMs = parseDateMs(current.dateModified);
  if (candidateMs !== currentMs) return candidateMs > currentMs;
  return candidate.dateModified > current.dateModified;
}

export function resolveTargetNote(
  paper: PaperContext | null,
  availableNotes: NoteSummary[],
  state: BindingState
): BindingResolution {
  const findNote = (stableKey: StableItemKey): NoteSummary | null =>
    availableNotes.find((note) => note.stableKey === stableKey) ?? null;

  // 1) Explicit global pin (e.g. Better Notes Main Note).
  if (state.pinMode && state.pinnedNoteStableKey) {
    const pinned = findNote(state.pinnedNoteStableKey);
    if (pinned) {
      return {
        selectedNote: pinned,
        reason: "pinned",
        staleBindingCleared: false,
        needsCreation: false,
      };
    }
  }

  let staleBindingCleared = false;

  // 2) Remembered per-paper binding.
  if (
    paper &&
    Object.prototype.hasOwnProperty.call(state.perPaperBindings, paper.targetStableKey)
  ) {
    const rememberedKey = state.perPaperBindings[paper.targetStableKey];
    if (rememberedKey) {
      const remembered = findNote(rememberedKey);
      if (remembered) {
        return {
          selectedNote: remembered,
          reason: "remembered",
          staleBindingCleared: false,
          needsCreation: false,
        };
      }
      staleBindingCleared = true;
    }
  }

  // 3) Child notes of the current paper.
  const childNotes = paper
    ? availableNotes.filter(
        (note) =>
          note.kind === "child" && note.parentStableKey === paper.targetStableKey
      )
    : [];

  if (childNotes.length === 1) {
    const onlyChild = childNotes[0];
    if (onlyChild) {
      return {
        selectedNote: onlyChild,
        reason: "single-child",
        staleBindingCleared,
        needsCreation: false,
      };
    }
  }

  if (childNotes.length >= 2) {
    const firstChild = childNotes[0];
    if (firstChild) {
      let latest = firstChild;
      for (const note of childNotes) {
        if (isMoreRecent(note, latest)) {
          latest = note;
        }
      }
      return {
        selectedNote: latest,
        reason: "latest-child",
        staleBindingCleared,
        needsCreation: false,
      };
    }
  }

  // 4) Better Notes Main Note fallback when there are no child notes.
  if (childNotes.length === 0) {
    const betterNotesMain = availableNotes.find(
      (note) => note.kind === "better-notes-main"
    );
    if (betterNotesMain) {
      return {
        selectedNote: betterNotesMain,
        reason: "better-notes-main",
        staleBindingCleared,
        needsCreation: false,
      };
    }
  }

  // 5) Nothing suitable found.
  return {
    selectedNote: null,
    reason: "none",
    staleBindingCleared,
    needsCreation: Boolean(paper && paper.editable),
  };
}

export class IdempotencyGuard {
  private readonly windowMs: number;
  private readonly records = new Map<StableItemKey, Map<string, number>>();

  constructor(windowMs = 5000) {
    this.windowMs = Number.isFinite(windowMs) ? Math.max(0, windowMs) : 5000;
  }

  isDuplicate(
    noteStableKey: StableItemKey,
    contentHash: string,
    nowMs: number = Date.now()
  ): boolean {
    const perNote = this.records.get(noteStableKey);
    if (!perNote) return false;
    const recordedAt = perNote.get(contentHash);
    if (recordedAt === undefined) return false;
    const elapsed = nowMs - recordedAt;
    if (elapsed >= this.windowMs) return false;
    return true;
  }

  record(
    noteStableKey: StableItemKey,
    contentHash: string,
    nowMs: number = Date.now()
  ): void {
    let perNote = this.records.get(noteStableKey);
    if (!perNote) {
      perNote = new Map<string, number>();
      this.records.set(noteStableKey, perNote);
    }
    perNote.set(contentHash, nowMs);

    for (const [key, entries] of this.records) {
      for (const [hash, timestamp] of entries) {
        if (nowMs - timestamp >= this.windowMs) entries.delete(hash);
      }
      if (!entries.size) this.records.delete(key);
    }
  }

  clear(): void {
    this.records.clear();
  }
}
