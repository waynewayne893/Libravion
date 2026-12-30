// One shape and one set of limits for putting material into the conversation.
//
// Every path that drops content into the draft — a terminal selection, a file
// excerpt, a document, a web page, a cloud artifact, a file added to the
// composer — writes the same shape, so a reader (and the model) sees one kind
// of reference. The limits differ because the destinations differ: a record
// the host rebuilds, a draft the user reads, an excerpt of a file. Each one
// is named here and used from here.

/** The shape of an excerpt in the draft: the heading, then the quoted lines. */
export function quote(title: string, text: string) {
  return (
    '引用 · ' +
    title +
    '\n' +
    text
      .trim()
      .split('\n')
      .map((line) => '> ' + line)
      .join('\n')
  )
}

/**
 * The shape of a whole file in the draft: the same heading, but the body is
 * the file itself. A file is not a quotation, and marking every line of one
 * would double what it costs in the draft — a two thousand row table would
 * no longer fit at all.
 */
export function quoteWhole(title: string, text: string) {
  return '引用 · ' + title + '\n' + text.trim()
}

/** The draft, and everything quoted into it, share one character budget. */
export const DRAFT_BUDGET = 10000
/** The draft is bounded in bytes as well. */
export const DRAFT_BYTES = 32768
/** One attachment excerpt, before it enters the draft. */
export const ATTACHMENT_EXCERPT = 7000
/** One file excerpt in a project record. The host rebuilds it from the file. */
export const FILE_EXCERPT_BYTES = 4096
/** A file added to the composer as text. */
export const COMPOSER_FILE_BYTES = 8192
