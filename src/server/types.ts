/**
 * Holds the first error a sink, a replay, or a transport retained, so a later call rethrows it.
 * @remarks
 * The wrapper keeps a thrown `undefined` apart from no retained error.
 */
export interface StudyFault {
	readonly error: unknown
}

/** Represents one relative file path and its exact bytes for deterministic study set hashing. */
export interface StudySetEntry {
	/** Portable slash-separated relative path identifying the entry in sorted digest order. */
	readonly path: string
	/** Exact UTF-8 text or raw bytes digested for the entry. */
	readonly bytes: string | Uint8Array
}
