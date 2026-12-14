-- ════════════════════════════════════════════════════════════════════
--  ربط التقويم: رابط اشتراك لكل مستخدم تنزل فيه جلساته ومهامّه تلقائياً
--
--  الرابط يحمل رمزاً سرّياً لصاحبه، لأن برامج التقويم لا تستطيع تسجيل
--  الدخول. فمن يملك الرابط يرى جلسات صاحبه ومهامّه — ولذلك يُعامَل
--  معاملة كلمة المرور، ويمكن إبطاله واستبداله في أي وقت.
-- ════════════════════════════════════════════════════════════════════

alter table staff add column if not exists calendar_token text;
create unique index if not exists staff_calendar_token_idx
  on staff (calendar_token) where calendar_token is not null;

-- رمز المستخدم الحالي، يُولَّد عند أول طلب
create or replace function my_calendar_token()
returns text language plpgsql security definer set search_path = public, extensions as $$
declare v_tok text;
begin
  if auth.uid() is null then
    raise exception 'يجب تسجيل الدخول أولاً';
  end if;
  select calendar_token into v_tok from staff where id = auth.uid();
  if not found then
    raise exception 'ربط التقويم متاح لحسابات المكتب';
  end if;
  if v_tok is null then
    v_tok := encode(gen_random_bytes(24), 'hex');
    update staff set calendar_token = v_tok where id = auth.uid();
  end if;
  return v_tok;
end;
$$;

-- إبطال الرابط القديم وإصدار رابط جديد
create or replace function reset_calendar_token()
returns text language plpgsql security definer set search_path = public, extensions as $$
declare v_tok text;
begin
  if auth.uid() is null then
    raise exception 'يجب تسجيل الدخول أولاً';
  end if;
  if not exists (select 1 from staff where id = auth.uid()) then
    raise exception 'ربط التقويم متاح لحسابات المكتب';
  end if;
  v_tok := encode(gen_random_bytes(24), 'hex');
  update staff set calendar_token = v_tok where id = auth.uid();
  return v_tok;
end;
$$;

do $g$
declare r record;
begin
  for r in
    select p.oid::regprocedure as f from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('my_calendar_token','reset_calendar_token')
  loop
    execute format('revoke all on function %s from public, anon', r.f);
    execute format('grant execute on function %s to authenticated', r.f);
  end loop;
end $g$;

select 'تم — نفّذ بعدها نشر دالة calendar' as النتيجة;
