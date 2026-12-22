"use client";

import { useState, type SubmitEvent } from "react";
import {
  AVATAR_PROFILE_LIMITS,
  parseAvatarProfile,
  type AvatarProfile,
  type AvatarProfileResult,
} from "@/features/nomikai/avatar-profile";

type FieldErrors = Extract<AvatarProfileResult, { ok: false }>["errors"];

const example: AvatarProfile = {
  displayName: "アオ",
  speakingStyle: "ゆっくり、短めに話す",
  alcoholPolicy: "non_alcohol_only",
};
const fieldClass =
  "w-full rounded-lg border border-stone-400 bg-transparent px-3 py-2 aria-invalid:border-red-600 dark:aria-invalid:border-red-400";
const errorClass = "text-sm text-red-700 dark:text-red-300";

export default function AgentProfilePreview() {
  const [draft, setDraft] = useState(example);
  const [checked, setChecked] = useState<AvatarProfile | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});

  function edit<K extends keyof AvatarProfile>(field: K, value: AvatarProfile[K]) {
    setDraft((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
    setChecked(null);
  }

  function validate(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    // 既存の検証をそのまま使い、結果は画面内で確認するだけ。保存や通信はしない。
    const result = parseAvatarProfile(draft);
    setErrors(result.ok ? {} : result.errors);
    setChecked(result.ok ? result.profile : null);
  }

  return (
    <main className="mx-auto max-w-xl space-y-6 px-4 py-8 sm:px-6">
      <header className="space-y-2">
        <p className="text-sm font-bold text-amber-800 dark:text-amber-300">開発専用・未保存</p>
        <h1 className="text-2xl font-bold">Agent設定のプレビュー</h1>
        <p className="text-sm text-stone-700 dark:text-stone-300">
          架空のAgentを使った確認画面です。入力は保存されず、ページを再読み込みすると元に戻ります。
        </p>
      </header>

      <form className="space-y-5 rounded-xl border border-stone-300 p-4 dark:border-stone-700"
        noValidate onSubmit={validate}>
        <div className="space-y-1">
          <label htmlFor="display-name" className="block font-semibold">表示名（必須）</label>
          <input id="display-name" className={fieldClass} value={draft.displayName} required
            aria-invalid={!!errors.displayName}
            aria-describedby={errors.displayName ? "display-name-hint display-name-error" : "display-name-hint"}
            onChange={(event) => edit("displayName", event.target.value)} />
          <p id="display-name-hint" className="text-sm">{AVATAR_PROFILE_LIMITS.displayName}文字まで</p>
          {errors.displayName && (
            <p id="display-name-error" role="alert" className={errorClass}>
              {errors.displayName === "too_long" ? "表示名が長すぎます。" : "表示名を入力してください。"}
            </p>
          )}
        </div>

        <div className="space-y-1">
          <label htmlFor="speaking-style" className="block font-semibold">口調（任意）</label>
          <textarea id="speaking-style" className={fieldClass} rows={3} value={draft.speakingStyle}
            aria-invalid={!!errors.speakingStyle}
            aria-describedby={errors.speakingStyle ? "speaking-style-hint speaking-style-error" : "speaking-style-hint"}
            onChange={(event) => edit("speakingStyle", event.target.value)} />
          <p id="speaking-style-hint" className="text-sm">{AVATAR_PROFILE_LIMITS.speakingStyle}文字まで</p>
          {errors.speakingStyle && <p id="speaking-style-error" role="alert" className={errorClass}>口調が長すぎます。</p>}
        </div>

        <div className="space-y-1">
          <label htmlFor="alcohol-policy" className="block font-semibold">飲酒方針</label>
          <select id="alcohol-policy" className={fieldClass} value={draft.alcoholPolicy}
            aria-invalid={!!errors.alcoholPolicy}
            aria-describedby={errors.alcoholPolicy ? "alcohol-policy-error" : undefined}
            onChange={(event) => edit("alcoholPolicy", event.target.value === "allowed" ? "allowed" : "non_alcohol_only")}>
            <option value="non_alcohol_only">ノンアルコールのみ</option>
            <option value="allowed">アルコール可</option>
          </select>
          {errors.alcoholPolicy && (
            <p id="alcohol-policy-error" role="alert" className={errorClass}>飲酒方針を選択してください。</p>
          )}
        </div>

        <button type="submit" className="rounded-xl bg-amber-700 px-4 py-2 font-bold text-white hover:bg-amber-800">
          入力を確認
        </button>
      </form>

      <div role="status">
        {checked && (
          <section className="space-y-2 rounded-xl border border-stone-300 p-4 dark:border-stone-700">
            <h2 className="font-bold">確認結果（未保存）</h2>
            <dl className="space-y-1 break-words text-sm">
              <div><dt className="inline font-semibold">表示名：</dt><dd className="inline">{checked.displayName}</dd></div>
              <div><dt className="inline font-semibold">口調：</dt><dd className="inline whitespace-pre-wrap">{checked.speakingStyle || "未設定"}</dd></div>
              <div><dt className="inline font-semibold">飲酒方針：</dt><dd className="inline">
                {checked.alcoholPolicy === "allowed" ? "アルコール可" : "ノンアルコールのみ"}
              </dd></div>
            </dl>
          </section>
        )}
      </div>
    </main>
  );
}
