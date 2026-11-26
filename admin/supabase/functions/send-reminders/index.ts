// Supabase Edge Function: send-reminders
// Time-based SMS — run once daily by pg_cron (see supabase/sms-cron.sql).
// Sends pickup reminders, return reminders, overdue alerts, and a daily admin summary.
// Delegates the actual send (and logging) to the send-sms function.
//
// Deploy:   supabase functions deploy send-reminders --no-verify-jwt
// Secrets:  supabase secrets set CRON_SECRET=<random>  ADMIN_PHONE=94XXXXXXXXX
// Trigger:  POST .../functions/v1/send-reminders?key=<CRON_SECRET>

import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY  = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ADMIN_PHONE  = Deno.env.get("ADMIN_PHONE") ?? "";
const CRON_SECRET  = Deno.env.get("CRON_SECRET") ?? "";
const BRAND = "Ceylon Rent a Cars - CRAC";
// The same wording as the admin app (src/lib/smsTemplates.ts); a change made on Settings → SMS templates
// is saved in app_settings 'sms_templates' and used here instead.
const DEFAULTS: Record<string, string> = {
  pickupReminder: `Dear {name},\nYour vehicle is ready for pickup.\n\nVehicle: {vehicle}\nDate: {start}[\nPlace: {place}]\n\nWe look forward to serving you.\n${BRAND}`,
  returnReminder: `Dear {name},\nA friendly reminder to return your vehicle on time.\n\nVehicle: {vehicle}\nReturn date: {end}\n\nThank you,\n${BRAND}`,
  overdueReturn: `Dear {name},\nYour vehicle is overdue. Late charges may apply.\n\nVehicle: {vehicle}\nWas due: {end}\n\nPlease return it or contact us today.\n${BRAND}`,
  adminOverdueReturn: `CRAC ALERT: Overdue return\n\nVehicle: {vehicle}\nCustomer: {customer}\nWas due: {end}\n\nAction required.`,
  adminDailySummary: `CRAC daily summary - {date}\n\nPickups: {pickups}\nReturns due: {returns}\nBooked today: {booked}`,
};
/** same rules as fillTemplate in the app: {value} filled in, a [part] dropped when a value in it is empty */
function fill(text: string, vals: Record<string, string | number | null | undefined>): string {
  const val = (k: string) => (vals[k] == null ? "" : String(vals[k]));
  const put = (s: string) => s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vals ? val(k) : m));
  return text
    .replace(/\[([^[\]]*\{\w+\}[^[\]]*)\]/g, (_m, inner: string) => ([...inner.matchAll(/\{(\w+)\}/g)].some(([, k]) => !val(k).trim()) ? "" : put(inner)))
    .replace(/\{(\w+)\}/g, (m, k: string) => (k in vals ? val(k) : m))
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}
const rs = (n: number) => `Rs ${Number(n || 0).toLocaleString()}`;

const admin = createClient(SUPABASE_URL, SERVICE_KEY);

// Sri Lanka local date (UTC+5:30) as yyyy-MM-dd.
const slDate = (offsetDays = 0) =>
  new Date(Date.now() + (5.5 * 3600 * 1000) + offsetDays * 86400000).toISOString().slice(0, 10);

async function sendOne(to: string, message: string, category: string, role: string, relatedId?: string) {
  if (!to) return;
  try {
    await fetch(`${SUPABASE_URL}/functions/v1/send-sms`, {
      method: "POST",
      headers: { Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ to, message, category, role, relatedId }),
    });
  } catch (_) { /* swallow — one failure shouldn't stop the batch */ }
}

serve(async (req) => {
  const url = new URL(req.url);
  // Fail closed: without CRON_SECRET set nobody can trigger a reminder run (it sends real SMS).
  const given = url.searchParams.get("key") ?? "";
  const same = CRON_SECRET.length > 0 && given.length === CRON_SECRET.length &&
    [...given].reduce((d, c, i) => d | (c.charCodeAt(0) ^ CRON_SECRET.charCodeAt(i)), 0) === 0;
  if (!same) return new Response("Unauthorized", { status: 401 });

  const today = slDate(0);
  const tomorrow = slDate(1);

  const [{ data: bookings }, { data: vehicles }, { data: optedOut }, { data: tpl }] = await Promise.all([
    admin.from("bookings").select("*"),
    admin.from("vehicles").select("id,brand,model,vehicle_number"),
    admin.from("customers").select("phone").eq("sms_opt_in", false),
    admin.from("app_settings").select("value").eq("key", "sms_templates").maybeSingle(),
  ]);
  const custom = ((tpl?.value as { texts?: Record<string, string> } | null)?.texts ?? {}) as Record<string, string>;
  const text = (key: string, vals: Record<string, string | number | null | undefined>) => fill(custom[key]?.trim() || DEFAULTS[key], vals);

  const vLabel = (id: string) => {
    const v = (vehicles ?? []).find((x: Record<string, string>) => x.id === id);
    return v ? `${v.brand} ${v.model} (${v.vehicle_number})` : "your vehicle";
  };
  const blocked = new Set((optedOut ?? []).map((c: { phone: string }) => c.phone));
  const rows = bookings ?? [];

  let pickups = 0, returns = 0, overdue = 0;

  for (const b of rows as Record<string, string>[]) {
    if (blocked.has(b.customer_phone)) continue;
    const veh = vLabel(b.vehicle_id);

    if (b.status === "Confirmed" && b.start_date === tomorrow) {
      pickups++;
      await sendOne(b.customer_phone,
        text("pickupReminder", { name: b.customer_name, vehicle: veh, start: b.start_date, place: b.pickup_location }),
        "pickupReminder", "customer", b.id);
    } else if (b.status === "Ongoing" && b.end_date === tomorrow) {
      returns++;
      await sendOne(b.customer_phone,
        text("returnReminder", { name: b.customer_name, vehicle: veh, end: b.end_date }),
        "returnReminder", "customer", b.id);
    } else if (b.status === "Ongoing" && b.end_date < today) {
      overdue++;
      await sendOne(b.customer_phone,
        text("overdueReturn", { name: b.customer_name, vehicle: veh, end: b.end_date }),
        "overdueReturn", "customer", b.id);
      if (ADMIN_PHONE) {
        await sendOne(ADMIN_PHONE,
          text("adminOverdueReturn", { vehicle: veh, customer: b.customer_name, end: b.end_date }),
          "adminOverdueReturn", "admin", b.id);
      }
    }
  }

  // Daily admin summary
  if (ADMIN_PHONE) {
    const pickupsToday = rows.filter((b: Record<string, string>) => b.start_date === today).length;
    const returnsToday = rows.filter((b: Record<string, string>) => b.status === "Ongoing" && b.end_date === today).length;
    const revenueToday = rows
      .filter((b: Record<string, string>) => b.start_date === today && b.status !== "Cancelled")
      .reduce((s: number, b: Record<string, number>) => s + Number(b.total_amount || 0), 0);
    await sendOne(ADMIN_PHONE,
      text("adminDailySummary", { date: today, pickups: pickupsToday, returns: returnsToday, booked: rs(revenueToday) }),
      "adminDailySummary", "admin");
  }

  return new Response(JSON.stringify({ ok: true, date: today, pickups, returns, overdue }), {
    status: 200, headers: { "Content-Type": "application/json" },
  });
});
