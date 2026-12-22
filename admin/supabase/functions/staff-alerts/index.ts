// Supabase Edge Function: staff-alerts
// Employee notifications: words what the database noted (public.staff_alerts, see security/45_staff_alerts.sql),
// picks who gets each one (their job + their own switches — never the person who did it), saves that for their
// bell, and sends it to each of their devices as a browser / phone notification (Web Push).
// Every 5 minutes it also checks the times: today's and tomorrow's lists, pickups and returns, money, expiries.
//
// Deploy:   supabase functions deploy staff-alerts --no-verify-jwt     (callers are checked below)
// Secrets:  supabase secrets set VAPID_PUBLIC_KEY=… VAPID_PRIVATE_KEY=… VAPID_SUBJECT=mailto:you@example.com
//           (CRON_SECRET is the one the SMS reminders use)
// Called:   every minute by pg_cron  POST …/staff-alerts?key=<CRON_SECRET>
//           by the admin app after a save  POST { action: 'flush' }  (signed-in team only — sends what is waiting)
//           Settings → My notifications     POST { action: 'test' }   (a test message to my own devices)

import { serve } from "https://deno.land/std@0.224.0/http/server.ts";
import { serviceClient, staffCaller } from "../_shared/staff.ts";
import { sendPush, type Vapid } from "../_shared/webpush.ts";
import {
  alertForBreakdown, alertForCarStatus, alertForDeleted, alertForInquiry, alertForNewBooking, alertForReport, alertsForActivity,
  recipients, timedAlerts, type Draft, type StaffMember,
} from "../_shared/staffAlerts.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const CRON_SECRET = Deno.env.get("CRON_SECRET") ?? "";
const VAPID: Vapid = {
  publicKey: Deno.env.get("VAPID_PUBLIC_KEY") ?? "",
  privateKey: Deno.env.get("VAPID_PRIVATE_KEY") ?? "",
  subject: Deno.env.get("VAPID_SUBJECT") ?? "mailto:it@ceylonrentacars.com",
};
const sameSecret = (given: string) => CRON_SECRET.length > 0 && given.length === CRON_SECRET.length &&
  [...given].reduce((d, c, i) => d | (c.charCodeAt(0) ^ CRON_SECRET.charCodeAt(i)), 0) === 0;

const db = serviceClient();
// deno-lint-ignore no-explicit-any
type Row = Record<string, any>;
const BOOKING_KINDS = new Set(["booking_dates", "booking_car", "booking_place", "booking_cancelled", "booking_edit", "booking_money"]);

/** everyone on the team (admins + staff logins) with their switches */
async function team(): Promise<StaffMember[]> {
  const users: Row[] = [];
  for (let page = 1; page < 20; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    users.push(...data.users);
    if (data.users.length < 1000) break;
  }
  const { data: prefs } = await db.from("staff_alert_prefs").select("user_id,on_kinds,off_kinds");
  const byUser = new Map((prefs ?? []).map((p: Row) => [p.user_id, { on: p.on_kinds ?? [], off: p.off_kinds ?? [] }]));
  return users
    .filter((u) => u.app_metadata?.role === "admin" || u.app_metadata?.role === "staff")
    .map((u) => ({
      id: u.id, role: u.app_metadata.role, job: u.app_metadata.job, name: u.app_metadata.name ?? u.app_metadata.username,
      disabled: !!u.banned_until && new Date(u.banned_until) > new Date(), prefs: byUser.get(u.id),
    }));
}

/** send one alert to every device of these people; drop devices that unsubscribed */
async function push(ids: string[], a: { id: number; title: string; body: string; url?: string; kind: string; booking_id?: string }): Promise<number> {
  if (!ids.length || !VAPID.publicKey || !VAPID.privateKey) return 0;
  const { data: subs } = await db.from("push_subscriptions").select("id,endpoint,p256dh,auth,failures").in("user_id", ids);
  let sent = 0;
  await Promise.all((subs ?? []).map(async (s: Row) => {
    try {
      const r = await sendPush(s as never, { id: a.id, title: a.title, body: a.body, url: a.url ?? "/notifications", tag: `${a.kind}:${a.booking_id ?? a.id}` }, VAPID);
      if (r.ok) { sent++; await db.from("push_subscriptions").update({ last_ok_at: new Date().toISOString(), failures: 0 }).eq("id", s.id); }
      else if (r.gone || (s.failures ?? 0) >= 20) await db.from("push_subscriptions").delete().eq("id", s.id);
      else await db.from("push_subscriptions").update({ failures: (s.failures ?? 0) + 1 }).eq("id", s.id);
    } catch (_) { /* one device failing doesn't stop the rest */ }
  }));
  return sent;
}

/** the timed checks: new lines (once each, thanks to their dedupe key) waiting to be sent */
async function queueTimed() {
  const [{ data: bookings }, { data: vehicles }, { data: drivers }] = await Promise.all([
    db.from("bookings").select("*").in("status", ["Confirmed", "Ongoing", "Completed"]).gte("end_date", new Date(Date.now() - 20 * 86400_000).toISOString().slice(0, 10)),
    db.from("vehicles").select("id,brand,model,vehicle_number,status,insurance"),
    db.from("drivers").select("id,name,status,license_expiry"),
  ]);
  const drafts = timedAlerts(new Date(), { bookings: bookings ?? [], vehicles: vehicles ?? [], drivers: drivers ?? [] });
  if (!drafts.length) return 0;
  const rows = drafts.map((d) => ({ source: "timed", dedupe: d.dedupe, kind: d.kind, title: d.title, body: d.body, url: d.url, booking_id: d.bookingId ?? null }));
  const { data } = await db.from("staff_alerts").upsert(rows, { onConflict: "dedupe", ignoreDuplicates: true }).select("id");
  return data?.length ?? 0;
}

/** word, address and send everything waiting */
async function flush(): Promise<{ handled: number; pushed: number }> {
  const { data: queue } = await db.from("staff_alerts").select("*").is("processed_at", null)
    .gte("at", new Date(Date.now() - 2 * 86400_000).toISOString()).order("id").limit(300);
  if (!queue?.length) return { handled: 0, pushed: 0 };
  const members = await team();
  const bookingIds = [...new Set(queue.map((q: Row) => q.booking_id ?? q.payload?.booking_id).filter(Boolean))];
  const [{ data: bookings }, { data: vehicles }] = await Promise.all([
    bookingIds.length ? db.from("bookings").select("*").in("id", bookingIds) : Promise.resolve({ data: [] as Row[] }),
    db.from("vehicles").select("id,brand,model,vehicle_number,status"),
  ]);
  const booking = (id?: string) => (bookings ?? []).find((b: Row) => b.id === id);
  const car = (id?: string) => (vehicles ?? []).find((v: Row) => v.id === id);
  let pushed = 0;

  for (const q of queue as Row[]) {
    const b = booking(q.booking_id);
    const p = q.payload ?? {};
    let drafts: Draft[] = [];
    let only: string[] | undefined;
    switch (q.source) {
      case "activity": drafts = b ? alertsForActivity(p, b, car(b.vehicle_id)) : []; break;
      case "booking_insert": { const d = b && alertForNewBooking(b, car(b.vehicle_id)); drafts = d ? [d] : []; break; }
      case "booking_delete": drafts = [alertForDeleted(p, car(p.vehicle_id), q.actor_name)]; break;
      case "payment_report": drafts = b ? [alertForReport(p, b, car(b.vehicle_id))] : []; break;
      case "vehicle_status": { const v = car(p.vehicle_id); const d = v && alertForCarStatus(v, p.from, p.to, q.actor_name); drafts = d ? [d] : []; break; }
      case "inquiry": drafts = [alertForInquiry(p)]; break;
      case "breakdown": { const bb = booking(p.booking_id); drafts = [alertForBreakdown(p, bb, car(p.vehicle_id))]; break; }
      case "undo":
        only = q.target_ids ?? [];
        drafts = [{ kind: "change_undone", title: "Your change was undone", body: [p.label, p.table && `(${p.table})`, p.by && `— by ${p.by}`].filter(Boolean).join("\n"), url: "/changes" }];
        break;
      default:   // timed / direct: already worded
        if (q.kind && q.title) drafts = [{ kind: q.kind, title: q.title, body: q.body ?? "", url: q.url ?? undefined, bookingId: q.booking_id ?? undefined }];
    }

    if (!drafts.length) {
      await db.from("staff_alerts").update({ kind: "none", processed_at: new Date().toISOString() }).eq("id", q.id);
      continue;
    }
    for (let i = 0; i < drafts.length; i++) {
      const d = drafts[i];
      const to = recipients(members, d.kind, {
        actorId: q.actor_id, actorName: q.actor_name ?? q.payload?.by, only,
        alsoNames: BOOKING_KINDS.has(d.kind) && b?.created_by ? [b.created_by] : undefined,
      });
      const fields = { kind: d.kind, title: d.title, body: d.body, url: d.url ?? null, booking_id: d.bookingId ?? q.booking_id ?? null, recipients: to, processed_at: new Date().toISOString() };
      let id = q.id as number;
      if (i === 0) await db.from("staff_alerts").update(fields).eq("id", q.id);
      else {
        // a second alert from the same change (e.g. the damage noted at a return)
        const { data } = await db.from("staff_alerts").upsert({ ...fields, source: q.source, actor_id: q.actor_id, actor_name: q.actor_name, dedupe: d.dedupe ?? null },
          { onConflict: "dedupe", ignoreDuplicates: true }).select("id");
        if (!data?.length) continue;
        id = data[0].id;
      }
      const n = await push(to, { id, ...d, booking_id: fields.booking_id ?? undefined });
      if (n) { pushed += n; await db.from("staff_alerts").update({ pushed: n }).eq("id", id); }
    }
  }
  return { handled: queue.length, pushed };
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ ok: false, error: "Method not allowed" }, 405);
  const url = new URL(req.url);
  const cron = sameSecret(url.searchParams.get("key") ?? "");
  // deno-lint-ignore no-explicit-any
  let body: any = {};
  try { body = await req.json(); } catch { /* cron sends {} */ }

  try {
    if (!cron) {
      const caller = await staffCaller(req, db);
      if (!caller || caller.kind !== "staff" || (caller.role !== "admin" && caller.role !== "staff")) return json({ ok: false, error: "Sign in to the admin." }, 401);
      if (body.action === "key") return json({ ok: true, publicKey: VAPID.publicKey });
      if (body.action === "test") {
        if (!VAPID.publicKey) return json({ ok: false, error: "Notifications are not set up on the server yet (VAPID keys)." }, 500);
        const n = await push([caller.user!.id], { id: 0, kind: "test", title: "Notifications are on ✔", body: "You will get the alerts you switched on here.", url: "/notifications" });
        return json({ ok: n > 0, sent: n, ...(n ? {} : { error: "No device of yours answered. Turn notifications on again on this device." }) });
      }
      return json({ ok: true, ...(await flush()) });
    }
    const minute = new Date().getUTCMinutes();
    const queued = minute % 5 === 0 || url.searchParams.get("timed") === "1" ? await queueTimed() : 0;
    return json({ ok: true, queued, ...(await flush()) });
  } catch (e) {
    console.error("[staff-alerts]", e);
    return json({ ok: false, error: String((e as Error)?.message ?? e) }, 500);
  }
});
