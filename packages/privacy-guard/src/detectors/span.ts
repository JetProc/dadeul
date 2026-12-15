/** A piece of text found by a detector. `start` is inclusive, `end` exclusive (UTF-16 indices). */
export interface TextSpan {
  start: number;
  end: number;
  /** The matched text exactly as it appears in the input. */
  value: string;
}
