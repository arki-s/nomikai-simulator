import assert from "node:assert/strict";
import { test } from "node:test";
import { AVATAR_PROFILE_LIMITS, parseAvatarProfile } from "./avatar-profile";

const profile = { displayName: "アオ", speakingStyle: "落ち着いた口調", alcoholPolicy: "allowed" };

test("前後の空白を除き、本人の設定だけを返す", () => {
  assert.deepEqual(parseAvatarProfile({ ...profile, displayName: "　アオ ", speakingStyle: " 落ち着いた口調 " }), {
    ok: true, profile,
  });
});

test("口調は空欄でもよく、ノンアル限定を選べる", () => {
  const nonAlcohol = { ...profile, speakingStyle: "　", alcoholPolicy: "non_alcohol_only" };
  assert.deepEqual(parseAvatarProfile(nonAlcohol), { ok: true, profile: { ...nonAlcohol, speakingStyle: "" } });
});

test("空の表示名と定義外の飲酒方針を同時に返す", () => {
  assert.deepEqual(parseAvatarProfile({ ...profile, displayName: "　 ", alcoholPolicy: "sometimes" }), {
    ok: false, errors: { displayName: "required", alcoholPolicy: "invalid" },
  });
});

test("文字数の境界はUnicodeコードポイントで数える", () => {
  const displayName = "🍵".repeat(AVATAR_PROFILE_LIMITS.displayName);
  const speakingStyle = "穏".repeat(AVATAR_PROFILE_LIMITS.speakingStyle);
  assert.equal(parseAvatarProfile({ ...profile, displayName, speakingStyle }).ok, true);
  assert.deepEqual(parseAvatarProfile({ ...profile, displayName: displayName + "🍵", speakingStyle: speakingStyle + "穏" }), {
    ok: false, errors: { displayName: "too_long", speakingStyle: "too_long" },
  });
});

test("内部設定や所有者を入力に混ぜられない", () => {
  for (const key of ["id", "ownerId", "actionBias", "alcoholMultiplier"]) {
    assert.deepEqual(parseAvatarProfile({ ...profile, [key]: "unexpected" }), {
      ok: false, errors: { input: "invalid" },
    });
  }
});

test("欠けた値、誤った型、オブジェクト以外を拒否する", () => {
  assert.deepEqual(parseAvatarProfile({ displayName: 42, alcoholPolicy: null }), {
    ok: false, errors: { displayName: "invalid", speakingStyle: "invalid", alcoholPolicy: "invalid" },
  });
  for (const input of [null, [], "avatar"]) {
    assert.deepEqual(parseAvatarProfile(input), { ok: false, errors: { input: "invalid" } });
  }
});

test("非表示文字だけの名前は拒否し、見える名前の結合文字は保持する", () => {
  assert.deepEqual(parseAvatarProfile({ ...profile, displayName: " \u200B\u200D\u00AD\u0001" }), {
    ok: false, errors: { displayName: "required" },
  });
  const displayName = "👩\u200D💻";
  assert.deepEqual(parseAvatarProfile({ ...profile, displayName }), { ok: true, profile: { ...profile, displayName } });
});
