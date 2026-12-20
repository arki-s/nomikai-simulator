import type { Character } from "./types";

// 本人が編集できる項目だけ。プリセットIDやゲームの補正値は含めない。
export type AvatarProfile = {
  displayName: string;
  speakingStyle: string;
  alcoholPolicy: Character["alcoholPolicy"];
};

export const AVATAR_PROFILE_LIMITS = { displayName: 40, speakingStyle: 200 } as const;
type FieldError = "invalid" | "required" | "too_long";
type ProfileErrors = Partial<Record<keyof AvatarProfile | "input", FieldError>>;
export type AvatarProfileResult =
  | { ok: true; profile: AvatarProfile }
  | { ok: false; errors: ProfileErrors };

export function parseAvatarProfile(input: unknown): AvatarProfileResult {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { ok: false, errors: { input: "invalid" } };
  }
  if (Object.keys(input).some((key) => key !== "displayName" && key !== "speakingStyle" && key !== "alcoholPolicy")) {
    return { ok: false, errors: { input: "invalid" } };
  }

  const value = input as Record<string, unknown>;
  const errors: ProfileErrors = {};
  function readText(field: "displayName" | "speakingStyle", required: boolean): string {
    if (!Object.hasOwn(value, field) || typeof value[field] !== "string") {
      errors[field] = "invalid";
      return "";
    }
    const text = value[field].trim();
    if (required && !text) errors[field] = "required";
    let length = 0;
    for (const character of text) {
      // Display limits count Unicode code points, not UTF-16 units.
      if (character && ++length > AVATAR_PROFILE_LIMITS[field]) {
        errors[field] = "too_long";
        break;
      }
    }
    return text;
  }

  const displayName = readText("displayName", true);
  const speakingStyle = readText("speakingStyle", false);
  const alcoholPolicy = Object.hasOwn(value, "alcoholPolicy") ? value.alcoholPolicy : undefined;
  if (alcoholPolicy !== "allowed" && alcoholPolicy !== "non_alcohol_only") {
    return { ok: false, errors: { ...errors, alcoholPolicy: "invalid" } };
  }
  return Object.keys(errors).length === 0
    ? { ok: true, profile: { displayName, speakingStyle, alcoholPolicy } }
    : { ok: false, errors };
}
