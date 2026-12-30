/**
 * @ofsl.file.module ofsl.composite
 * @ofsl.file.idlModule composite
 * @ofsl.file.version 1.0.0
 */
export interface Profile {
  name: string;
  blob: Uint8Array;
  scores: Record<string, int64>;
  tags: ReadonlyArray<string>;
  note: string | null;
  labels: Record<string, Array<string | null>>;
  ratio: float64;
}

export default abstract class Composite {
  /**
   * @ofsl.requires composite.project_profile
   */
  abstract projectProfile(profile: Profile, tags: ReadonlyArray<string>, note: string | null): Profile;

  /**
   * @ofsl.requires composite.maybe_profile
   */
  abstract maybeProfile(profile: Profile): Profile | null;
}
