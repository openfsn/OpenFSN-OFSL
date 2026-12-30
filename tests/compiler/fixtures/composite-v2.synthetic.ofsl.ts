/**
 * @ofsl.file.module ofsl.composite_fixture
 * @ofsl.file.idlModule composite_fixture
 * @ofsl.file.version 2.0.0
 */

/**
 * @ofsl.kind struct
 * @ofsl.action add
 * @ofsl.exposure value_type
 * @ofsl.public_owner composite_fixture.Profile
 */
export interface Profile {
  name: string;
  blob: bytes;
  scores: Record<string, int64>;
  tags: ReadonlyArray<string>;
  note: string | null;
  labels: Record<string, Array<string | null>>;
  ratio: float64;
}

/**
 * @ofsl.target_support web=supported
 */
export default abstract class CompositeFixture {
  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner composite_fixture.CompositeFixture
   * @ofsl.public_subject project_profile
   * @ofsl.public_verb execute
   * @ofsl.c_symbol ofsn_project_profile_execute
   * @ofsl.public_method projectProfile
   * @ofsl.generated_core_anchor ofsl::composite_fixture::projectProfile
   * @ofsl.authorization_route legacy_literal
 * @ofsl.thread_safe true
   * @ofsl.requires []
   */
  abstract projectProfile(profile: Profile, tags: ReadonlyArray<string>, note: string | null): Profile;

  /**
   * @ofsl.action add
   * @ofsl.exposure portable_api
   * @ofsl.public_owner composite_fixture.CompositeFixture
   * @ofsl.public_subject maybe_profile
   * @ofsl.public_verb execute
   * @ofsl.c_symbol ofsn_maybe_profile_execute
   * @ofsl.public_method maybeProfile
   * @ofsl.generated_core_anchor ofsl::composite_fixture::maybeProfile
   * @ofsl.authorization_route legacy_literal
 * @ofsl.thread_safe true
   * @ofsl.requires []
   */
  abstract maybeProfile(profile: Profile): Profile | null;
}
