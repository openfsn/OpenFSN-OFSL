/**
 * @ofsl.file.module ofsl.composite
 * @ofsl.file.idlModule composite
 * @ofsl.file.version 1.0.0
 */
/**
 * @ofsl.kind resource
 * @ofsl.lifecycle create=open destroy=close
 */
export interface SessionHandle {}

export interface Envelope {
  handle: SessionHandle;
  handles: Array<SessionHandle>;
  maybe: SessionHandle | null;
}

export default abstract class Composite {
  /**
   * @ofsl.requires composite.open
   */
  abstract open(): SessionHandle;

  /**
   * @ofsl.requires composite.close
   */
  abstract close(handle: SessionHandle): void;

  /**
   * @ofsl.requires composite.wrap
   */
  abstract wrap(handle: SessionHandle): Envelope;
}
