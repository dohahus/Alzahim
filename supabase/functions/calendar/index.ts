// ═══════════════════════════════════════════════════════════════════
//  تغذية تقويم (ICS) لكل مستخدم: جلساته ومهامّه تنزل في تقويمه وتتحدّث
//  وحدها، بلا زر ولا تصدير. برامج التقويم لا تسجّل دخولاً، فالتصريح
//  يكون برمز سرّي في الرابط: ?t=...
//
//  تُنشر بلا تحقّق من الـ JWT، وإلّا ردّ الخادم على برنامج التقويم بالرفض:
//    supabase functions deploy calendar --no-verify-jwt
// ═══════════════════════════════════════════════════════════════════
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY  = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const TZ = 'Asia/Riyadh';

// ───────── أدوات ICS ─────────
const esc = (s: unknown) => String(s ?? '')
  .replace(/\\/g, '\\\\').replace(/;/g, '\;')
  .replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

// الطيّ عند ٧٥ بايتاً لا ٧٥ حرفاً: الحرف العربي بايتان، والطيّ بالحروف
// يتجاوز الحدّ فترفضه بعض البرامج. ويُمرّ على النقاط الرمزية كيلا يُشقّ حرف.
function fold(line: string): string {
  const enc = new TextEncoder();
  let out = '', cur = '', len = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    if (len + n > 73) { out += cur + '\r\n '; cur = ''; len = 1; }
    cur += ch; len += n;
  }
  return out + cur;
}

const ymd = (d: string) => d.replace(/-/g, '');
const nextDay = (d: string) => {
  const x = new Date(d + 'T00:00:00Z');
  x.setUTCDate(x.getUTCDate() + 1);
  return x.toISOString().slice(0, 10).replace(/-/g, '');
};
const hhmm = (t: string) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(t || '').trim());
  return m ? String(m[1]).padStart(2, '0') + m[2] + '00' : null;
};
const plusHour = (t: string) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(t || '').trim());
  if (!m) return null;
  const h = (+m[1] + 1) % 24;
  return String(h).padStart(2, '0') + m[2] + '00';
};
const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');

// الرياض بلا توقيت صيفي: إزاحة ثابتة +٣
const VTIMEZONE = [
  'BEGIN:VTIMEZONE', `TZID:${TZ}`, 'BEGIN:STANDARD',
  'DTSTART:19700101T000000', 'TZOFFSETFROM:+0300', 'TZOFFSETTO:+0300',
  'TZNAME:+03', 'END:STANDARD', 'END:VTIMEZONE',
];

Deno.serve(async (req) => {
  const token = new URL(req.url).searchParams.get('t') || '';
  if (!/^[0-9a-f]{32,64}$/.test(token)) {
    return new Response('رابط غير صالح', { status: 404 });
  }
  const sb = createClient(SUPABASE_URL, SERVICE_KEY);

  const { data: me } = await sb.from('staff')
    .select('id, name, perms').eq('calendar_token', token).maybeSingle();
  if (!me) return new Response('رابط غير صالح', { status: 404 });

  const owner = (me.perms || {})['users'] === true;
  // الماضي البعيد لا يُحمَّل: التقويم للمتابعة لا للأرشيف
  const from = new Date(Date.now() - 90 * 86400000).toISOString().slice(0, 10);

  // ───── الجلسات: لمدير المكتب كلّها، ولغيره جلسات قضاياه ─────
  let hq = sb.from('hearings')
    .select('id, date, time, court, purpose, notes, cases(num, title, lawyer_id, opponent)')
    .gte('date', from);
  const { data: hearings } = await hq;
  const mine = (hearings ?? []).filter((h: any) =>
    owner || (h.cases && h.cases.lawyer_id === me.id));

  // ───── المهام: خاصّة بأصحابها حتى عن مدير المكتب ─────
  const { data: tasks } = await sb.from('tasks')
    .select('id, title, description, due, done, assignee_id, creator_id, task_assignees(staff_id), cases(num, title)')
    .eq('done', false).not('due', 'is', null).gte('due', from);
  const myTasks = (tasks ?? []).filter((t: any) =>
    t.assignee_id === me.id || t.creator_id === me.id
    || (t.task_assignees ?? []).some((a: any) => a.staff_id === me.id));

  const L: string[] = [
    'BEGIN:VCALENDAR', 'VERSION:2.0',
    'PRODID:-//Alzahim Law//Portal Calendar//AR',
    'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${esc('مكتب الزاحم — ' + me.name)}`,
    `X-WR-TIMEZONE:${TZ}`,
    // يطلب من برنامج التقويم أن يعيد الجلب كل ربع ساعة
    'REFRESH-INTERVAL;VALUE=DURATION:PT15M', 'X-PUBLISHED-TTL:PT15M',
    ...VTIMEZONE,
  ];
  const now = stamp();

  for (const h of mine as any[]) {
    const c = h.cases || {};
    const start = h.time ? hhmm(h.time) : null;
    L.push('BEGIN:VEVENT');
    L.push(`UID:hearing-${h.id}@alzahimlaw.com`);
    L.push(`DTSTAMP:${now}`);
    if (start) {
      L.push(`DTSTART;TZID=${TZ}:${ymd(h.date)}T${start}`);
      L.push(`DTEND;TZID=${TZ}:${ymd(h.date)}T${plusHour(h.time)}`);
    } else {
      L.push(`DTSTART;VALUE=DATE:${ymd(h.date)}`);
      L.push(`DTEND;VALUE=DATE:${nextDay(h.date)}`);
    }
    L.push(`SUMMARY:${esc('⚖️ جلسة: ' + (c.title || 'قضية'))}`);
    const desc = [
      c.num ? 'رقم القضية: ' + c.num : '',
      h.purpose ? 'الغرض: ' + h.purpose : '',
      c.opponent ? 'الخصم: ' + c.opponent : '',
      h.notes || '',
    ].filter(Boolean).join('\n');
    if (desc) L.push(`DESCRIPTION:${esc(desc)}`);
    if (h.court) L.push(`LOCATION:${esc(h.court)}`);
    // تنبيهان: قبل يوم، وقبل ساعتين
    L.push('BEGIN:VALARM', 'ACTION:DISPLAY',
           `DESCRIPTION:${esc('جلسة غداً: ' + (c.title || ''))}`,
           start ? 'TRIGGER:-P1D' : 'TRIGGER:-PT15H', 'END:VALARM');
    if (start) {
      L.push('BEGIN:VALARM', 'ACTION:DISPLAY',
             `DESCRIPTION:${esc('جلسة بعد ساعتين: ' + (c.title || ''))}`,
             'TRIGGER:-PT2H', 'END:VALARM');
    }
    L.push('END:VEVENT');
  }

  for (const t of myTasks as any[]) {
    const c = t.cases || {};
    L.push('BEGIN:VEVENT');
    L.push(`UID:task-${t.id}@alzahimlaw.com`);
    L.push(`DTSTAMP:${now}`);
    L.push(`DTSTART;VALUE=DATE:${ymd(t.due)}`);
    L.push(`DTEND;VALUE=DATE:${nextDay(t.due)}`);
    L.push(`SUMMARY:${esc('✅ مهمة: ' + t.title)}`);
    const desc = [t.description || '', c.num ? 'القضية: ' + c.num + ' — ' + (c.title || '') : '']
      .filter(Boolean).join('\n');
    if (desc) L.push(`DESCRIPTION:${esc(desc)}`);
    // المهام ليوم كامل: الإزاحة ١٥ ساعة قبل البداية = التاسعة صباح اليوم السابق
    L.push('BEGIN:VALARM', 'ACTION:DISPLAY',
           `DESCRIPTION:${esc('تستحقّ غداً: ' + t.title)}`,
           'TRIGGER:-PT15H', 'END:VALARM');
    L.push('END:VEVENT');
  }

  L.push('END:VCALENDAR');
  const body = L.map(fold).join('\r\n') + '\r\n';

  return new Response(body, {
    headers: {
      'content-type': 'text/calendar; charset=utf-8',
      'content-disposition': 'inline; filename="alzahim.ics"',
      'cache-control': 'no-cache, max-age=0',
      'access-control-allow-origin': '*',
    },
  });
});
