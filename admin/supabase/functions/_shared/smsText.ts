// The wording of a text the server sends, from Settings → SMS templates.
// A change saved there is in app_settings 'sms_templates' ({ texts: { key: wording } }); without one, the default
// given here is used — the same default as the admin app (src/lib/smsTemplates.ts), so keep the two in step.
// Same rules as the app: {value} is filled in, a [part] is dropped when a {value} inside it is empty.
// A saved wording that lost a {value} the text can't do without (a link, a code) falls back to the default.

// deno-lint-ignore no-explicit-any
type Db = { from: (t: string) => any };

export function fill(text: string, vals: Record<string, string | number | null | undefined>): string {
  const val = (k: string) => (vals[k] == null ? "" : String(vals[k]));
  const put = (s: string) => s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vals ? val(k) : m));
  return text
    .replace(/\[([^[\]]*\{\w+\}[^[\]]*)\]/g, (_m, inner: string) => ([...inner.matchAll(/\{(\w+)\}/g)].some(([, k]) => !val(k).trim()) ? "" : put(inner)))
    .replace(/\{(\w+)\}/g, (m, k: string) => (k in vals ? val(k) : m))
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

export async function smsText(db: Db, key: string, fallback: string, vals: Record<string, string | number | null | undefined>, required: string[] = []): Promise<string> {
  let saved = "";
  try {
    const { data } = await db.from("app_settings").select("value").eq("key", "sms_templates").maybeSingle();
    saved = String(((data?.value as { texts?: Record<string, string> } | null)?.texts ?? {})[key] ?? "").trim();
  } catch { /* the default below */ }
  const usable = saved && required.every((k) => saved.includes(`{${k}}`));
  return fill(usable ? saved : fallback, vals);
}
