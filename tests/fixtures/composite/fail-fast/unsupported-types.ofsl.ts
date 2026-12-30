/**
 * @ofsl.file.module ofsl.composite
 * @ofsl.file.idlModule composite
 * @ofsl.file.version 1.0.0
 */
export default abstract class Composite {
  /**
   * @ofsl.requires composite.reject
   */
  abstract reject(
    variant: string | Uint8Array,
    pair: [string, Uint8Array],
    merged: string & Uint8Array,
    conditional: string extends string ? string : Uint8Array,
    promise: Promise<Uint8Array>,
  ): Promise<Uint8Array>;
}
